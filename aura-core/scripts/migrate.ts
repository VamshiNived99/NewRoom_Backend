/**
 * Migration script — outputs the SQL to stdout and, if EMERGENT_AI_URL is
 * reachable and its host also exposes /internal/db/execute-sql, POSTs the
 * SQL to that endpoint (backed by Supabase service key on the Python side).
 * Otherwise the operator can copy the SQL into the Supabase SQL editor.
 */
import 'dotenv/config';
import axios from 'axios';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, '..', 'src', 'database', 'migrations');
const files = ['001_init.sql'];

async function main() {
  const executor = process.env.EMERGENT_AI_URL?.replace(/\/internal\/.*$/, '/internal/db/execute-sql');
  for (const f of files) {
    const sql = await readFile(join(migrationsDir, f), 'utf-8');
    // eslint-disable-next-line no-console
    console.log(`\n--- ${f} ---`);
    // eslint-disable-next-line no-console
    console.log(sql);
    if (executor) {
      try {
        const res = await axios.post(executor, { sql }, { timeout: 60_000 });
        // eslint-disable-next-line no-console
        console.log(`[${f}] executed via ${executor}:`, res.data);
      } catch (err) {
        const message = axios.isAxiosError(err)
          ? err.response?.data ?? err.message
          : (err as Error).message;
        // eslint-disable-next-line no-console
        console.warn(`[${f}] executor failed:`, message);
        // eslint-disable-next-line no-console
        console.warn('Copy the SQL above into the Supabase SQL editor.');
      }
    } else {
      // eslint-disable-next-line no-console
      console.warn('No executor URL configured. Copy the SQL into the Supabase SQL editor.');
    }
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
