import bcrypt from 'bcryptjs';
import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { ensureSchema, getPool } from '../db/pool.js';
import { AUTH_COOKIE_NAME, requireAuth, signAuthToken } from '../middleware/auth.js';

export const authRouter: ExpressRouter = Router();

const signupSchema = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

function setAuthCookie(res: Parameters<typeof authRouter.post>[1] extends never ? never : any, token: string) {
  const isProd = env.NODE_ENV === 'production';
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

authRouter.post('/signup', async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup input' });
      return;
    }

    await ensureSchema();
    const pool = getPool();
    const email = parsed.data.email.trim().toLowerCase();
    const name = parsed.data.name.trim();

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const insertRes = await pool.query(
      `INSERT INTO users (email, name, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, name, passwordHash]
    );

    const row = insertRes.rows[0];
    const user = {
      id: row.id as string,
      email: row.email as string,
      name: row.name as string,
      createdAt: new Date(row.created_at).toISOString(),
    };

    const token = signAuthToken({ id: user.id, email: user.email, name: user.name });
    setAuthCookie(res, token);
    res.status(201).json({ user, token });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
      return;
    }

    await ensureSchema();
    const pool = getPool();
    const email = parsed.data.email.trim().toLowerCase();

    const result = await pool.query(
      'SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1',
      [email]
    );

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const row = result.rows[0];
    const valid = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = {
      id: row.id as string,
      email: row.email as string,
      name: row.name as string,
      createdAt: new Date(row.created_at).toISOString(),
    };

    const token = signAuthToken({ id: user.id, email: user.email, name: user.name });
    setAuthCookie(res, token);
    res.json({ user, token });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (_req, res) => {
  const isProd = env.NODE_ENV === 'production';
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    await ensureSchema();
    const pool = getPool();
    const result = await pool.query(
      'SELECT id, email, name, created_at FROM users WHERE id = $1',
      [req.user!.id]
    );
    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Account not found' });
      return;
    }
    const row = result.rows[0];
    res.json({
      user: {
        id: row.id,
        email: row.email,
        name: row.name,
        createdAt: new Date(row.created_at).toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});
