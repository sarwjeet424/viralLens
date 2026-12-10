import type { ChunkCitationDTO } from '@virallens/shared';
import { env } from '../config/env.js';
import { ensureSchema, getPool } from '../db/pool.js';

export interface HybridCandidate {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  contentType: 'text' | 'table';
  content: string;
  similarityScore: number;
  ftsRank: number;
  rrfScore: number;
}

export function formatVectorLiteral(embedding: number[]): string {
  return `[${embedding.map((v) => Number(v).toFixed(6)).join(',')}]`;
}

/**
 * Combines dense vector rankings and lexical full-text rankings using
 * Reciprocal Rank Fusion (RRF).
 */
export function fuseHybridResults(
  vectorHits: Array<Omit<HybridCandidate, 'ftsRank' | 'rrfScore'>>,
  ftsHits: Array<Omit<HybridCandidate, 'similarityScore' | 'rrfScore'>>,
  k = 60,
  limit = 8
): HybridCandidate[] {
  const byId = new Map<string, HybridCandidate>();

  vectorHits.forEach((hit, idx) => {
    const rrf = 1 / (k + idx + 1);
    byId.set(hit.chunkId, {
      ...hit,
      ftsRank: 0,
      rrfScore: rrf,
    });
  });

  ftsHits.forEach((hit, idx) => {
    const rrf = 1 / (k + idx + 1);
    const existing = byId.get(hit.chunkId);
    if (existing) {
      existing.ftsRank = hit.ftsRank;
      existing.rrfScore += rrf;
    } else {
      byId.set(hit.chunkId, {
        ...hit,
        similarityScore: 0,
        rrfScore: rrf,
      });
    }
  });

  return Array.from(byId.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);
}

/**
 * Determines whether retrieved evidence is too weak to answer safely.
 * Returns true if the system should abstain rather than risk hallucinating.
 */
export function shouldAbstainFromRetrieval(
  candidates: HybridCandidate[],
  minSimilarity = env.MIN_SIMILARITY_THRESHOLD
): boolean {
  if (candidates.length === 0) return true;
  const maxSimilarity = Math.max(...candidates.map((c) => c.similarityScore));
  const maxFtsRank = Math.max(...candidates.map((c) => c.ftsRank));
  return maxSimilarity < minSimilarity && maxFtsRank <= 0;
}

export async function retrieveRelevantChunks(params: {
  userId: string;
  queryText: string;
  queryEmbedding: number[];
  scopedDocumentIds?: string[];
  limit?: number;
}): Promise<ChunkCitationDTO[]> {
  await ensureSchema();
  const pool = getPool();
  const vectorLiteral = formatVectorLiteral(params.queryEmbedding);
  const scopedIds = params.scopedDocumentIds?.filter(Boolean) ?? [];
  const hasScope = scopedIds.length > 0;

  const vectorSql = `
    SELECT
      dc.id AS "chunkId",
      dc.document_id AS "documentId",
      dc.version_id AS "versionId",
      d.title AS "documentTitle",
      dv.version_number AS "versionNumber",
      dc.page_number AS "pageNumber",
      dc.section_title AS "sectionTitle",
      dc.content_type AS "contentType",
      dc.content AS "content",
      (1 - (dc.embedding <=> $2::vector))::float AS "similarityScore"
    FROM document_chunks dc
    INNER JOIN document_versions dv ON dv.id = dc.version_id
    INNER JOIN documents d ON d.id = dc.document_id
    WHERE dc.user_id = $1
      AND dv.user_id = $1
      AND dv.is_active = TRUE
      AND dv.status = 'ready'
      ${hasScope ? 'AND dc.document_id = ANY($3::uuid[])' : ''}
    ORDER BY dc.embedding <=> $2::vector ASC
    LIMIT 16
  `;

  const ftsSql = `
    SELECT
      dc.id AS "chunkId",
      dc.document_id AS "documentId",
      dc.version_id AS "versionId",
      d.title AS "documentTitle",
      dv.version_number AS "versionNumber",
      dc.page_number AS "pageNumber",
      dc.section_title AS "sectionTitle",
      dc.content_type AS "contentType",
      dc.content AS "content",
      ts_rank_cd(dc.tsv, websearch_to_tsquery('english', $2))::float AS "ftsRank"
    FROM document_chunks dc
    INNER JOIN document_versions dv ON dv.id = dc.version_id
    INNER JOIN documents d ON d.id = dc.document_id
    WHERE dc.user_id = $1
      AND dv.user_id = $1
      AND dv.is_active = TRUE
      AND dv.status = 'ready'
      AND dc.tsv @@ websearch_to_tsquery('english', $2)
      ${hasScope ? 'AND dc.document_id = ANY($3::uuid[])' : ''}
    ORDER BY "ftsRank" DESC
    LIMIT 16
  `;

  const vectorParams = hasScope
    ? [params.userId, vectorLiteral, scopedIds]
    : [params.userId, vectorLiteral];
  const ftsParams = hasScope
    ? [params.userId, params.queryText, scopedIds]
    : [params.userId, params.queryText];

  const [vecRes, ftsRes] = await Promise.all([
    pool.query(vectorSql, vectorParams),
    pool.query(ftsSql, ftsParams),
  ]);

  const fused = fuseHybridResults(vecRes.rows, ftsRes.rows, 60, params.limit ?? 8);

  if (shouldAbstainFromRetrieval(fused)) {
    return [];
  }

  return fused.map((item, idx) => ({
    index: idx + 1,
    chunkId: item.chunkId,
    documentId: item.documentId,
    versionId: item.versionId,
    documentTitle: item.documentTitle,
    versionNumber: item.versionNumber,
    pageNumber: item.pageNumber,
    sectionTitle: item.sectionTitle,
    contentType: item.contentType,
    content: item.content,
    similarityScore: Number(item.similarityScore.toFixed(4)),
    rrfScore: Number(item.rrfScore.toFixed(5)),
  }));
}
