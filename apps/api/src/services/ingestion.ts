import crypto from 'node:crypto';
import type { DocumentDTO, DocumentVersionDTO } from '@virallens/shared';
import { withTransaction } from '../db/pool.js';
import { embedTexts, generateDocumentBrief } from './ai.js';
import { chunkParsedSections } from './chunker.js';
import { parseDocumentBuffer } from './parser.js';
import { formatVectorLiteral } from './rag.js';

export function normalizeDocumentName(filename: string): string {
  return filename.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function mapVersionRow(row: Record<string, any>): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: Number(row.version_number),
    filename: row.filename,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    sha256: row.sha256,
    status: row.status,
    errorMessage: row.error_message ?? null,
    summary: row.summary ?? null,
    keyTopics: Array.isArray(row.key_topics) ? row.key_topics : [],
    suggestedQuestions: Array.isArray(row.suggested_questions)
      ? row.suggested_questions
      : [],
    pageCount: Number(row.page_count ?? 1),
    chunkCount: Number(row.chunk_count ?? 0),
    isActive: Boolean(row.is_active),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function ingestDocumentBuffer(params: {
  userId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  buffer: Buffer;
  replaceDocumentId?: string;
}): Promise<DocumentDTO> {
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const parsed = await parseDocumentBuffer(
    params.filename,
    params.mimeType,
    params.buffer
  );
  const chunks = chunkParsedSections(parsed.sections);

  if (chunks.length === 0) {
    throw new Error(
      'No extractable text was found in this document. Please upload a text-based PDF, DOCX, XLSX, CSV, MD, or TXT file.'
    );
  }

  // Run batch embeddings and automatic document intelligence summary in parallel
  const [embeddings, brief] = await Promise.all([
    embedTexts(
      chunks.map((c) => {
        const prefix = [
          `Document: ${params.filename}`,
          c.sectionTitle ? `Section: ${c.sectionTitle}` : null,
          c.pageNumber ? `Page: ${c.pageNumber}` : null,
        ]
          .filter(Boolean)
          .join(' | ');
        return `${prefix}\n${c.content}`;
      }),
      'RETRIEVAL_DOCUMENT'
    ),
    generateDocumentBrief(params.filename, parsed.plainPreview),
  ]);

  if (embeddings.length !== chunks.length) {
    throw new Error('Embedding count mismatch during document ingestion');
  }

  const normalizedName = normalizeDocumentName(params.filename);

  return withTransaction(async (client) => {
    let documentId: string;
    let docCreatedAt: Date;

    if (params.replaceDocumentId) {
      const existing = await client.query(
        'SELECT id, created_at FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [params.replaceDocumentId, params.userId]
      );
      if (existing.rows.length === 0) {
        throw new Error('Target document not found for version update');
      }
      documentId = existing.rows[0].id;
      docCreatedAt = new Date(existing.rows[0].created_at);
    } else {
      const byName = await client.query(
        'SELECT id, created_at FROM documents WHERE user_id = $1 AND normalized_name = $2 FOR UPDATE',
        [params.userId, normalizedName]
      );
      if (byName.rows.length > 0) {
        documentId = byName.rows[0].id;
        docCreatedAt = new Date(byName.rows[0].created_at);
      } else {
        const created = await client.query(
          `INSERT INTO documents (user_id, title, normalized_name)
           VALUES ($1, $2, $3)
           RETURNING id, created_at`,
          [params.userId, params.filename, normalizedName]
        );
        documentId = created.rows[0].id;
        docCreatedAt = new Date(created.rows[0].created_at);
      }
    }

    const verRes = await client.query(
      'SELECT COALESCE(MAX(version_number), 0)::int AS max_ver FROM document_versions WHERE document_id = $1',
      [documentId]
    );
    const nextVersionNumber = Number(verRes.rows[0].max_ver) + 1;

    // Atomically supersede all prior versions so old answers can never leak
    await client.query(
      `UPDATE document_versions
       SET is_active = FALSE,
           status = CASE WHEN status = 'ready' THEN 'superseded' ELSE status END
       WHERE document_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [documentId, params.userId]
    );

    const insertVersionRes = await client.query(
      `INSERT INTO document_versions (
        document_id, user_id, version_number, filename, mime_type, file_size,
        sha256, storage_path, status, summary, key_topics, suggested_questions,
        page_count, chunk_count, is_active
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ready', $9, $10::jsonb, $11::jsonb, $12, $13, TRUE)
      RETURNING *`,
      [
        documentId,
        params.userId,
        nextVersionNumber,
        params.filename,
        params.mimeType,
        params.fileSize,
        sha256,
        params.storagePath,
        brief.summary,
        JSON.stringify(brief.keyTopics),
        JSON.stringify(brief.suggestedQuestions),
        parsed.pageCount,
        chunks.length,
      ]
    );
    const newVersionRow = insertVersionRes.rows[0];
    const newVersionId = newVersionRow.id as string;

    // Batch insert chunks (50 rows per query to keep parameter count well under PG 65535 limit)
    const batchSize = 50;
    for (let start = 0; start < chunks.length; start += batchSize) {
      const slice = chunks.slice(start, start + batchSize);
      const valuesSql: string[] = [];
      const values: unknown[] = [];

      slice.forEach((chunk, idx) => {
        const offset = idx * 10;
        valuesSql.push(
          `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}::vector)`
        );
        values.push(
          params.userId,
          documentId,
          newVersionId,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.sectionTitle,
          chunk.contentType,
          chunk.content,
          chunk.tokenEstimate,
          formatVectorLiteral(embeddings[start + idx])
        );
      });

      await client.query(
        `INSERT INTO document_chunks (
          user_id, document_id, version_id, chunk_index, page_number,
          section_title, content_type, content, token_estimate, embedding
        ) VALUES ${valuesSql.join(', ')}`,
        values
      );
    }

    const updatedDocRes = await client.query(
      `UPDATE documents
       SET current_version_id = $1,
           title = $2,
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING updated_at`,
      [newVersionId, params.filename, documentId, params.userId]
    );

    return {
      id: documentId,
      title: params.filename,
      normalizedName,
      currentVersionId: newVersionId,
      activeVersion: mapVersionRow(newVersionRow),
      versionCount: nextVersionNumber,
      createdAt: docCreatedAt.toISOString(),
      updatedAt: new Date(updatedDocRes.rows[0].updated_at).toISOString(),
    };
  });
}
