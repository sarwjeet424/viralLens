import type { ChatMessageDTO, ChatSessionDTO, ChatStreamEvent } from '@virallens/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { ensureSchema, getPool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { embedTexts, streamGroundedAnswer } from '../services/ai.js';
import { retrieveRelevantChunks } from '../services/rag.js';

export const chatRouter: ExpressRouter = Router();
chatRouter.use(requireAuth);

const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopedDocumentIds: z.array(z.string().uuid()).optional(),
});

const updateSessionSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopedDocumentIds: z.array(z.string().uuid()).optional(),
});

const askSchema = z.object({
  sessionId: z.string().uuid().optional(),
  question: z.string().trim().min(1).max(4000),
  scopedDocumentIds: z.array(z.string().uuid()).optional(),
});

function mapSessionRow(row: Record<string, any>): ChatSessionDTO {
  return {
    id: row.id,
    title: row.title,
    scopedDocumentIds: Array.isArray(row.scoped_document_ids)
      ? row.scoped_document_ids
      : [],
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapMessageRow(row: Record<string, any>): ChatMessageDTO {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    citations: Array.isArray(row.citations) ? row.citations : [],
    abstained: Boolean(row.abstained),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function sendSse(res: any, event: ChatStreamEvent): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

chatRouter.get('/sessions', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const result = await pool.query(
      `SELECT * FROM chat_sessions
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 50`,
      [req.user!.id]
    );
    res.json({ sessions: result.rows.map(mapSessionRow) });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/sessions', async (req, res, next) => {
  try {
    const parsed = createSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid session payload' });
      return;
    }

    await ensureSchema();
    const pool = getPool();
    const title = parsed.data.title ?? 'New conversation';
    const scoped = parsed.data.scopedDocumentIds ?? [];

    const result = await pool.query(
      `INSERT INTO chat_sessions (user_id, title, scoped_document_ids)
       VALUES ($1, $2, $3::jsonb)
       RETURNING *`,
      [req.user!.id, title, JSON.stringify(scoped)]
    );

    res.status(201).json({ session: mapSessionRow(result.rows[0]) });
  } catch (err) {
    next(err);
  }
});

chatRouter.patch('/sessions/:id', async (req, res, next) => {
  try {
    const parsed = updateSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid session update' });
      return;
    }

    await ensureSchema();
    const pool = getPool();
    const existing = await pool.query(
      'SELECT * FROM chat_sessions WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.id]
    );
    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Chat session not found' });
      return;
    }

    const row = existing.rows[0];
    const nextTitle = parsed.data.title ?? row.title;
    const nextScoped = parsed.data.scopedDocumentIds ?? row.scoped_document_ids;

    const updated = await pool.query(
      `UPDATE chat_sessions
       SET title = $1, scoped_document_ids = $2::jsonb, updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING *`,
      [nextTitle, JSON.stringify(nextScoped), req.params.id, req.user!.id]
    );

    res.json({ session: mapSessionRow(updated.rows[0]) });
  } catch (err) {
    next(err);
  }
});

chatRouter.get('/sessions/:id/messages', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const sessionRes = await pool.query(
      'SELECT id FROM chat_sessions WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.id]
    );
    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: 'Chat session not found' });
      return;
    }

    const messagesRes = await pool.query(
      `SELECT * FROM chat_messages
       WHERE session_id = $1 AND user_id = $2
       ORDER BY created_at ASC`,
      [req.params.id, req.user!.id]
    );

    res.json({ messages: messagesRes.rows.map(mapMessageRow) });
  } catch (err) {
    next(err);
  }
});

chatRouter.delete('/sessions/:id', async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const deleted = await pool.query(
      'DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user!.id]
    );
    if (deleted.rows.length === 0) {
      res.status(404).json({ error: 'Chat session not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/ask', async (req, res, next) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid question' });
    return;
  }

  try {
    await ensureSchema();
    const pool = getPool();
    const userId = req.user!.id;
    const { question } = parsed.data;

    let sessionRow: Record<string, any>;
    if (parsed.data.sessionId) {
      const found = await pool.query(
        'SELECT * FROM chat_sessions WHERE id = $1 AND user_id = $2',
        [parsed.data.sessionId, userId]
      );
      if (found.rows.length === 0) {
        res.status(404).json({ error: 'Chat session not found' });
        return;
      }
      sessionRow = found.rows[0];
    } else {
      const title = question.length > 60 ? `${question.slice(0, 57)}...` : question;
      const created = await pool.query(
        `INSERT INTO chat_sessions (user_id, title, scoped_document_ids)
         VALUES ($1, $2, $3::jsonb)
         RETURNING *`,
        [userId, title, JSON.stringify(parsed.data.scopedDocumentIds ?? [])]
      );
      sessionRow = created.rows[0];
    }

    const session = mapSessionRow(sessionRow);
    const effectiveScope =
      parsed.data.scopedDocumentIds ?? session.scopedDocumentIds;

    // Persist user message immediately
    await pool.query(
      `INSERT INTO chat_messages (session_id, user_id, role, content)
       VALUES ($1, $2, 'user', $3)`,
      [session.id, userId, question]
    );

    // Fetch recent turn history before streaming
    const historyRes = await pool.query(
      `SELECT role, content FROM chat_messages
       WHERE session_id = $1 AND user_id = $2
       ORDER BY created_at DESC
       LIMIT 7`,
      [session.id, userId]
    );
    const history = historyRes.rows
      .slice(1) // exclude the message we just inserted
      .reverse()
      .map((r) => ({ role: r.role as 'user' | 'assistant', content: r.content as string }));

    // Begin SSE stream
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sendSse(res, { type: 'session', session });

    // Check if user has any active ready documents at all
    const activeDocRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM document_versions
       WHERE user_id = $1 AND is_active = TRUE AND status = 'ready'`,
      [userId]
    );
    const activeCount = Number(activeDocRes.rows[0]?.cnt ?? 0);

    if (activeCount === 0) {
      const msgText =
        'You do not have any ready documents uploaded yet. Upload a PDF, DOCX, spreadsheet, or text file first, and I will answer strictly from its contents.';
      sendSse(res, { type: 'citations', citations: [] });
      sendSse(res, { type: 'delta', text: msgText });
      const saved = await pool.query(
        `INSERT INTO chat_messages (session_id, user_id, role, content, citations, abstained)
         VALUES ($1, $2, 'assistant', $3, '[]'::jsonb, TRUE)
         RETURNING *`,
        [session.id, userId, msgText]
      );
      await pool.query('UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1', [
        session.id,
      ]);
      sendSse(res, { type: 'done', message: mapMessageRow(saved.rows[0]) });
      res.end();
      return;
    }

    const [queryEmbedding] = await embedTexts([question], 'RETRIEVAL_QUERY');
    const citations = await retrieveRelevantChunks({
      userId,
      queryText: question,
      queryEmbedding,
      scopedDocumentIds: effectiveScope,
      limit: 8,
    });

    if (citations.length === 0) {
      const abstainText =
        "I couldn't find reliable supporting evidence for that question in your active documents. Rather than guessing, I'm abstaining—try rephrasing with exact terms from the document or uploading the relevant file.";
      sendSse(res, { type: 'citations', citations: [] });
      sendSse(res, { type: 'delta', text: abstainText });
      const saved = await pool.query(
        `INSERT INTO chat_messages (session_id, user_id, role, content, citations, abstained)
         VALUES ($1, $2, 'assistant', $3, '[]'::jsonb, TRUE)
         RETURNING *`,
        [session.id, userId, abstainText]
      );
      await pool.query('UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1', [
        session.id,
      ]);
      sendSse(res, { type: 'done', message: mapMessageRow(saved.rows[0]) });
      res.end();
      return;
    }

    sendSse(res, { type: 'citations', citations });

    let fullAnswer = '';
    await streamGroundedAnswer({
      question,
      citations,
      history,
      onDelta: (delta) => {
        fullAnswer += delta;
        sendSse(res, { type: 'delta', text: delta });
      },
    });

    const trimmedAnswer = fullAnswer.trim();
    const abstained = trimmedAnswer.toUpperCase().startsWith('ABSTAIN:');
    const finalContent = abstained
      ? trimmedAnswer.replace(/^ABSTAIN:\s*/i, '').trim()
      : trimmedAnswer;

    const saved = await pool.query(
      `INSERT INTO chat_messages (session_id, user_id, role, content, citations, abstained)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5)
       RETURNING *`,
      [
        session.id,
        userId,
        finalContent,
        JSON.stringify(abstained ? [] : citations),
        abstained,
      ]
    );

    await pool.query('UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1', [
      session.id,
    ]);

    sendSse(res, { type: 'done', message: mapMessageRow(saved.rows[0]) });
    res.end();
  } catch (err) {
    if (res.headersSent) {
      sendSse(res, {
        type: 'error',
        error: err instanceof Error ? err.message : 'Failed to answer question',
      });
      res.end();
      return;
    }
    next(err);
  }
});
