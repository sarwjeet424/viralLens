import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isSupabaseStorageConfigured } from '../config/env.js';

const LOCAL_UPLOAD_DIR = path.resolve(process.cwd(), '.local-uploads');

let supabaseAdmin: SupabaseClient | null = null;
let bucketEnsured = false;

function getSupabase(): SupabaseClient {
  if (!supabaseAdmin) {
    supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseAdmin;
}

async function ensureBucket(): Promise<void> {
  if (bucketEnsured) return;
  const supabase = getSupabase();
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    throw new Error(`Failed to list Supabase buckets: ${error.message}`);
  }
  const exists = buckets?.some((b) => b.name === env.SUPABASE_STORAGE_BUCKET);
  if (!exists) {
    const { error: createErr } = await supabase.storage.createBucket(
      env.SUPABASE_STORAGE_BUCKET,
      {
        public: false,
        fileSizeLimit: env.MAX_FILE_SIZE_MB * 1024 * 1024,
      }
    );
    if (createErr && !createErr.message.toLowerCase().includes('already exists')) {
      throw new Error(`Failed to create Supabase storage bucket: ${createErr.message}`);
    }
  }
  bucketEnsured = true;
}

export function sanitizeFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document';
}

export function buildStoragePath(userId: string, filename: string): string {
  const safeName = sanitizeFilename(filename);
  const uid = crypto.randomUUID();
  return `${userId}/${uid}-${safeName}`;
}

export function assertUserOwnsStoragePath(userId: string, storagePath: string): void {
  const normalized = path.posix.normalize(storagePath);
  if (!normalized.startsWith(`${userId}/`) || normalized.includes('..')) {
    throw new Error('Access denied: storage path does not belong to user');
  }
}

export async function createSignedUploadUrl(
  userId: string,
  filename: string
): Promise<{
  mode: 'supabase' | 'direct';
  storagePath: string;
  signedUrl?: string;
  token?: string;
}> {
  const storagePath = buildStoragePath(userId, filename);
  if (!isSupabaseStorageConfigured) {
    return { mode: 'direct', storagePath };
  }

  await ensureBucket();
  const supabase = getSupabase();
  const { data, error } = await supabase.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (error || !data) {
    throw new Error(`Failed to create signed upload URL: ${error?.message ?? 'unknown error'}`);
  }

  return {
    mode: 'supabase',
    storagePath,
    signedUrl: data.signedUrl,
    token: data.token,
  };
}

export async function saveBuffer(
  userId: string,
  filename: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  const storagePath = buildStoragePath(userId, filename);

  if (isSupabaseStorageConfigured) {
    await ensureBucket();
    const supabase = getSupabase();
    const { error } = await supabase.storage
      .from(env.SUPABASE_STORAGE_BUCKET)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
      });
    if (error) {
      throw new Error(`Failed to upload to Supabase Storage: ${error.message}`);
    }
    return storagePath;
  }

  const fullPath = path.resolve(LOCAL_UPLOAD_DIR, storagePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
  return storagePath;
}

export async function readStoredFile(userId: string, storagePath: string): Promise<Buffer> {
  assertUserOwnsStoragePath(userId, storagePath);

  if (isSupabaseStorageConfigured) {
    const supabase = getSupabase();
    const { data, error } = await supabase.storage
      .from(env.SUPABASE_STORAGE_BUCKET)
      .download(storagePath);
    if (error || !data) {
      throw new Error(`Failed to download file from storage: ${error?.message ?? 'not found'}`);
    }
    return Buffer.from(await data.arrayBuffer());
  }

  const fullPath = path.resolve(LOCAL_UPLOAD_DIR, storagePath);
  return fs.readFile(fullPath);
}

export async function deleteStoredFiles(
  userId: string,
  storagePaths: string[]
): Promise<number> {
  if (storagePaths.length === 0) return 0;

  for (const sp of storagePaths) {
    assertUserOwnsStoragePath(userId, sp);
  }

  if (isSupabaseStorageConfigured) {
    const supabase = getSupabase();
    const { error } = await supabase.storage
      .from(env.SUPABASE_STORAGE_BUCKET)
      .remove(storagePaths);
    if (error) {
      throw new Error(`Failed to purge files from storage: ${error.message}`);
    }
    return storagePaths.length;
  }

  let deletedCount = 0;
  for (const sp of storagePaths) {
    const fullPath = path.resolve(LOCAL_UPLOAD_DIR, sp);
    try {
      await fs.unlink(fullPath);
      deletedCount += 1;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }
  return deletedCount;
}
