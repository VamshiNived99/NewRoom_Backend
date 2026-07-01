import { supabase } from './client.js';
import { childLogger } from '../logger/index.js';

const log = childLogger('db-verify');

export const REQUIRED_TABLES = [
  'news_sources',
  'raw_articles',
  'processed_articles',
  'translations',
  'article_sources',
  'agent_runs',
  'ai_logs',
  'scheduler_logs',
  'metrics',
  'users',
  'api_keys',
  'settings',
  'feed_health',
] as const;

export const AURA_SCHEMA = 'aura';

export interface DatabaseStatus {
  ok: boolean;
  schema: string;
  connected: boolean;
  schema_exists: boolean;
  missing_tables: string[];
  tables: Array<{ name: string; rows: number | null; error?: string }>;
  totals: { known: number; found: number; total_rows: number };
  checked_at: string;
  error?: string;
}

/**
 * Confirms the aura schema exists and lists every required table with its
 * row count. Used both at startup (fail-fast) and as /api/database/status.
 */
export async function verifyDatabase(): Promise<DatabaseStatus> {
  const status: DatabaseStatus = {
    ok: false,
    schema: AURA_SCHEMA,
    connected: false,
    schema_exists: false,
    missing_tables: [],
    tables: [],
    totals: { known: REQUIRED_TABLES.length, found: 0, total_rows: 0 },
    checked_at: new Date().toISOString(),
  };

  // 1. Connectivity probe (via the same client used at runtime — proves
  //    schema + service_role auth end-to-end)
  try {
    const { error } = await supabase.from('settings').select('key').limit(1);
    // PGRST205 = table not found; PGRST116 = 0 rows (fine)
    if (error && error.code !== 'PGRST116') {
      // Probe failed but distinguish "table missing" from "auth/network"
      if (error.code === 'PGRST205' || /schema.*not exposed|Could not find the table/i.test(error.message)) {
        status.connected = true; // request reached PostgREST
        status.schema_exists = false;
      } else {
        status.error = error.message;
        return status;
      }
    } else {
      status.connected = true;
      status.schema_exists = true;
    }
  } catch (err) {
    status.error = (err as Error).message;
    return status;
  }

  // 2. Table-by-table probe with row counts
  let totalRows = 0;
  let found = 0;
  for (const t of REQUIRED_TABLES) {
    const { count, error } = await supabase.from(t).select('*', { count: 'exact', head: true });
    if (error) {
      status.tables.push({ name: t, rows: null, error: error.message.slice(0, 200) });
      status.missing_tables.push(t);
    } else {
      const c = count ?? 0;
      status.tables.push({ name: t, rows: c });
      totalRows += c;
      found += 1;
    }
  }

  status.totals.found = found;
  status.totals.total_rows = totalRows;
  status.ok = status.connected && status.schema_exists && status.missing_tables.length === 0;
  return status;
}

/**
 * Boot-time check. Logs a clear message and returns whether the app should
 * proceed. Never throws — the API still boots so users can see the error page.
 */
export async function startupDatabaseCheck(): Promise<DatabaseStatus> {
  log.info({ schema: AURA_SCHEMA, expecting: REQUIRED_TABLES.length }, 'Verifying database…');
  const s = await verifyDatabase();
  if (!s.connected) {
    log.error({ err: s.error }, 'Database not reachable at startup');
  } else if (!s.schema_exists) {
    log.error({ schema: AURA_SCHEMA }, "'aura' schema does not exist — run migrations 001+002");
  } else if (s.missing_tables.length > 0) {
    log.error({ missing: s.missing_tables }, 'Missing required tables — run migration 002_phase3.sql');
  } else {
    log.info({ tables: s.totals.found, rows: s.totals.total_rows }, 'Database verified — all Aura tables present');
  }
  return s;
}
