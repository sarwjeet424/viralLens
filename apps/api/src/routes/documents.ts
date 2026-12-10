import path from 'node:path';
import type { DeleteDocumentResultDTO, DocumentDTO } from '@virallens/shared';
import { Router, type Router as ExpressRouter } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env.js';
import { ensureSchema, getPool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { ingestDocumentBuffer, mapVersionRow } from '../services/ingestion.js';
import { SUPPORTED_EXTENSIONS } from '../services/parser.js';
import {
  assertUserOwnsStoragePath,
  createSignedUploadUrl,
  deleteStoredFiles,
  readStoredFile,
  saveBuffer,
} from '../services/storage.js';

export const documentsRouter: ExpressRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

const uploadUrlSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(200),
  fileSize: z.number().int().positive().max(env.MAX_FILE_SIZE_MB * 1024 * 1024),
});

const ingestSchema = z.object({
  storagePath: z.string().trim().min(1).max(500),
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(200),
  fileSize: z.number().int().positive().max(env.MAX_FILE_SIZE_MB * 1024 * 1024),
  replaceDocumentId: z.string().uuid().optional(),
});

function validateExtension(filename: string): void {
  const ext = path.extname(filename).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file extension "${ext || 'none'}". Supported: PDF, DOCX, XLSX, CSV, MD, TXT.`
    );
  }
}

documentsRouter.get('/', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const result = await pool.query(
      `SELECT
         d.id,
         d.title,
         d.normalized_name,
         d.current_version_id,
         d.created_at AS doc_created_at,
         d.updated_at AS doc_updated_at,
         (SELECT COUNT(*)::int FROM document_versions dv_cnt WHERE dv_cnt.document_id = d.id) AS version_count,
         row_to_json(dv.*) AS active_version
       FROM documents d
       LEFT JOIN document_versions dv ON dv.id = d.current_version_id AND dv.user_id = d.user_id
       WHERE d.user_id = $1
       ORDER BY d.updated_at DESC`,
      [req.user!.id]
    );

    const documents: DocumentDTO[] = result.rows.map((r) => ({
      id: r.id,
      title: r.title,
      normalizedName: r.normalized_name,
      currentVersionId: r.current_version_id,
      activeVersion: r.active_version ? mapVersionRow(r.active_version) : null,
      versionCount: Number(r.version_count ?? 0),
      createdAt: new Date(r.doc_created_at).toISOString(),
      updatedAt: new Date(r.doc_updated_at).toISOString(),
    }));

    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/versions', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const docCheck = await pool.query(
      'SELECT id FROM documents WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.id]
    );
    if (docCheck.rows.length === 0) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const versionsRes = await pool.query(
      `SELECT * FROM document_versions
       WHERE document_id = $1 AND user_id = $2
       ORDER BY version_number DESC`,
      [req.params.id, req.user!.id]
    );

    res.json({ versions: versionsRes.rows.map(mapVersionRow) });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/upload-url', async (req, res, next) => {
  try {
    const parsed = uploadUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid upload request' });
      return;
    }
    validateExtension(parsed.data.filename);

    const result = await createSignedUploadUrl(req.user!.id, parsed.data.filename);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/ingest', async (req, res, next) => {
  try {
    const parsed = ingestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingest request' });
      return;
    }

    validateExtension(parsed.data.filename);
    assertUserOwnsStoragePath(req.user!.id, parsed.data.storagePath);

    const buffer = await readStoredFile(req.user!.id, parsed.data.storagePath);
    try {
      const document = await ingestDocumentBuffer({
        userId: req.user!.id,
        filename: parsed.data.filename,
        mimeType: parsed.data.mimeType,
        fileSize: buffer.length,
        storagePath: parsed.data.storagePath,
        buffer,
        replaceDocumentId: parsed.data.replaceDocumentId,
      });
      res.status(201).json({ document });
    } catch (ingestErr) {
      // Clean up orphaned file if ingestion fails
      await deleteStoredFiles(req.user!.id, [parsed.data.storagePath]).catch(() => {});
      throw ingestErr;
    }
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/upload', upload.single('file'), async (req, res, next) => {
  let storedPath: string | null = null;
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    validateExtension(req.file.originalname);

    const replaceDocumentId =
      typeof req.body?.replaceDocumentId === 'string' && req.body.replaceDocumentId
        ? req.body.replaceDocumentId
        : undefined;

    storedPath = await saveBuffer(
      req.user!.id,
      req.file.originalname,
      req.file.buffer,
      req.file.mimetype || 'application/octet-stream'
    );

    const document = await ingestDocumentBuffer({
      userId: req.user!.id,
      filename: req.file.originalname,
      mimeType: req.file.mimetype || 'application/octet-stream',
      fileSize: req.file.size,
      storagePath: storedPath,
      buffer: req.file.buffer,
      replaceDocumentId,
    });

    res.status(201).json({ document });
  } catch (err) {
    if (storedPath) {
      await deleteStoredFiles(req.user!.id, [storedPath]).catch(() => {});
    }
    next(err);
  }
});

documentsRouter.delete('/:id', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const documentId = req.params.id;
    const userId = req.user!.id;

    const versionsRes = await pool.query(
      'SELECT storage_path FROM document_versions WHERE document_id = $1 AND user_id = $2',
      [documentId, userId]
    );
    if (versionsRes.rows.length === 0) {
      const docOnly = await pool.query(
        'SELECT id FROM documents WHERE id = $1 AND user_id = $2',
        [documentId, userId]
      );
      if (docOnly.rows.length === 0) {
        res.status(404).json({ error: 'Document not found' });
        return;
      }
    }

    const chunkCountRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM document_chunks WHERE document_id = $1 AND user_id = $2',
      [documentId, userId]
    );
    const purgedChunks = Number(chunkCountRes.rows[0]?.cnt ?? 0);

    const deleteDocRes = await pool.query(
      'DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING id',
      [documentId, userId]
    );
    if (deleteDocRes.rows.length === 0) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const storagePaths = versionsRes.rows
      .map((r) => r.storage_path as string)
      .filter(Boolean);
    const purgedFiles = await deleteStoredFiles(userId, storagePaths);

    const payload: DeleteDocumentResultDTO = {
      deleted: true,
      documentId,
      purgedVersions: versionsRes.rows.length,
      purgedChunks,
      purgedFiles,
    };

    res.json(payload);
  } catch (err) {
    next(err);
  }
});
