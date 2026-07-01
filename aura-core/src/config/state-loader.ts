import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { childLogger } from '../logger/index.js';

const log = childLogger('state-loader');

const rssFeedSchema = z.object({
  name: z.string(),
  url: z.string().url(),
  priority: z.number().int().min(1).max(10).default(5),
  category: z.string().optional(),
});

const stateConfigSchema = z.object({
  state: z.string(),
  displayName: z.string(),
  language: z.string(),
  priority: z.number().int().default(5),
  districts: z.array(z.string()).default([]),
  rssFeeds: z.array(rssFeedSchema).default([]),
  trustedWebsites: z
    .array(z.object({ name: z.string(), domain: z.string(), trust: z.number().default(0.8) }))
    .default([]),
  governmentWebsites: z.array(z.object({ name: z.string(), url: z.string() })).default([]),
});

export type StateConfig = z.infer<typeof stateConfigSchema>;

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATES_DIR = join(__dirname, '..', '..', 'states');

const cache = new Map<string, StateConfig>();

export async function loadStateConfig(state: string): Promise<StateConfig | null> {
  const key = state.toLowerCase();
  if (cache.has(key)) return cache.get(key)!;
  try {
    const raw = await readFile(join(STATES_DIR, `${key}.json`), 'utf-8');
    const parsed = stateConfigSchema.parse(JSON.parse(raw));
    cache.set(key, parsed);
    return parsed;
  } catch (err) {
    log.warn({ state, err: (err as Error).message }, 'Failed to load state config');
    return null;
  }
}

export async function loadAllStates(): Promise<StateConfig[]> {
  try {
    const files = await readdir(STATES_DIR);
    const jsonFiles = files.filter((f) => f.endsWith('.json'));
    const out: StateConfig[] = [];
    for (const f of jsonFiles) {
      const key = f.replace(/\.json$/, '');
      const cfg = await loadStateConfig(key);
      if (cfg) out.push(cfg);
    }
    return out;
  } catch (err) {
    log.error({ err: (err as Error).message }, 'Failed to list states');
    return [];
  }
}

export function clearStateCache() {
  cache.clear();
}
