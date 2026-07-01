import axios from 'axios';
import { supabase } from '../database/client.js';
import { env } from '../config/env.js';
import { childLogger } from '../logger/index.js';
import { sha256 } from '../utils/hash.js';

const log = childLogger('storage');
const BUCKET = 'aura-images';

let bucketReady: boolean | null = null;

/** Ensure the public bucket exists; safe to call every startup. */
export async function ensureBucket(): Promise<boolean> {
  if (bucketReady !== null) return bucketReady;
  try {
    // Attempt to fetch metadata; if 404, create it
    const url = `${env.SUPABASE_URL}/storage/v1/bucket/${BUCKET}`;
    const headers = { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY };
    const probe = await axios.get(url, { headers, validateStatus: () => true, timeout: 10_000 });
    if (probe.status === 200) { bucketReady = true; return true; }
    // Create
    const create = await axios.post(
      `${env.SUPABASE_URL}/storage/v1/bucket`,
      { id: BUCKET, name: BUCKET, public: true, file_size_limit: 5_000_000, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] },
      { headers: { ...headers, 'Content-Type': 'application/json' }, validateStatus: () => true, timeout: 10_000 },
    );
    bucketReady = create.status < 400 || create.status === 409;
    log.info({ status: create.status, body: create.data }, 'Bucket create attempt');
    return bucketReady;
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'ensureBucket failed');
    bucketReady = false;
    return false;
  }
}

/**
 * Downloads an image URL, validates MIME + size, and uploads to Supabase Storage.
 * Returns `{ path, publicUrl }` on success, or null on non-fatal failure.
 */
export async function uploadImageFromUrl(imageUrl: string): Promise<{ path: string; publicUrl: string } | null> {
  if (!imageUrl) return null;
  if (!(await ensureBucket())) return null;
  const key = sha256(imageUrl).slice(0, 40);
  try {
    // De-dup: if key already exists, short-circuit
    const existing = await supabase.storage.from(BUCKET).list('', { search: key });
    if (existing.data && existing.data.length > 0) {
      const path = existing.data[0].name;
      return { path, publicUrl: publicUrlFor(path) };
    }
    const resp = await axios.get<ArrayBuffer>(imageUrl, {
      responseType: 'arraybuffer',
      timeout: 15_000,
      maxContentLength: 5_000_000,
      headers: { 'User-Agent': 'AuraNewsBot/1.0' },
      validateStatus: (s) => s < 400,
    });
    const contentType = String(resp.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowed.has(contentType)) {
      log.debug({ url: imageUrl, contentType }, 'Skip image upload: unsupported mime');
      return null;
    }
    const ext = contentType.split('/')[1] || 'jpg';
    const path = `${key}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, Buffer.from(resp.data), {
      contentType, upsert: true, cacheControl: '86400',
    });
    if (error) {
      log.warn({ err: error.message, url: imageUrl }, 'Storage upload failed');
      return null;
    }
    return { path, publicUrl: publicUrlFor(path) };
  } catch (err) {
    log.debug({ err: (err as Error).message, url: imageUrl }, 'Image download/upload failed');
    return null;
  }
}

export function publicUrlFor(path: string): string {
  return `${env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;
}
