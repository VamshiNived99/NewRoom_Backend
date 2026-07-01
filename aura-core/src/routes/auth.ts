import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { supabase } from '../database/client.js';

export type Role = 'admin' | 'developer' | 'read_only';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const PUBLIC_PREFIXES = ['/api/health', '/api/docs', '/api/config', '/api/states', '/api/categories', '/api/articles', '/api/stats'];

function hashKey(k: string): string {
  return createHash('sha256').update(k).digest('hex');
}

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const raw = randomBytes(24).toString('hex'); // 48 chars
  const key = `aura_${raw}`;
  return { key, prefix: key.slice(0, 12), hash: hashKey(key) };
}

interface ApiKeyRow { id: string; role: Role; is_active: boolean; user_id: string | null }

async function findKey(rawKey: string): Promise<ApiKeyRow | null> {
  const h = hashKey(rawKey);
  const { data, error } = await supabase.from('api_keys').select('id, role, is_active, user_id').eq('key_hash', h).maybeSingle();
  if (error || !data) return null;
  if (!data.is_active) return null;
  return data as ApiKeyRow;
  // Touch last_used_at best-effort
}

function isReadPath(req: FastifyRequest): boolean {
  if (!READ_METHODS.has(req.method)) return false;
  return PUBLIC_PREFIXES.some((p) => req.url.startsWith(p));
}

/**
 * Fastify plugin: requires a bearer API key for write endpoints and privileged
 * reads. Public GETs stay open. Set AURA_REQUIRE_AUTH=false to disable entirely
 * (dev mode).
 */
export function registerAuth(app: FastifyInstance, opts: { requireAuth: boolean }) {
  app.decorateRequest('auth', null);
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!opts.requireAuth) return;
    if (isReadPath(req)) return;
    // Only guard /api/*; internal routes are on the Python side already
    if (!req.url.startsWith('/api')) return;
    const header = req.headers.authorization ?? '';
    const rawKey = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.headers['x-api-key'] as string | undefined) ?? '';
    if (!rawKey) return reply.code(401).send({ error: 'auth_required', hint: 'Send Authorization: Bearer <api_key>' });
    const row = await findKey(rawKey);
    if (!row) return reply.code(401).send({ error: 'invalid_api_key' });
    // Role check for admin-only actions
    const path = req.url;
    const needsAdmin =
      path.startsWith('/api/sources') && !READ_METHODS.has(req.method) ||
      path.startsWith('/api/agents/run') ||
      path.startsWith('/api/retry') ||
      path.startsWith('/api/scheduler/run') ||
      path.startsWith('/api/feeds/');
    if (needsAdmin && row.role !== 'admin' && row.role !== 'developer') {
      return reply.code(403).send({ error: 'forbidden', role: row.role, needs: 'admin|developer' });
    }
    (req as FastifyRequest & { auth: ApiKeyRow }).auth = row;
  });
}
