import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';
import { childLogger } from '../logger/index.js';

const log = childLogger('supabase');

export const supabase: SupabaseClient = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'x-application-name': 'aura-core' } },
    db: { schema: 'aura' },
  },
);

export async function testDbConnection(): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase.from('settings').select('key').limit(1);
    if (error && error.code !== 'PGRST116') {
      log.warn({ error }, 'DB probe failed');
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
