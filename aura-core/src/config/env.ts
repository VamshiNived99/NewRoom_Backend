import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

  EMERGENT_AI_URL: z.string().default('http://127.0.0.1:8001/internal/ai/generate'),
  GEMINI_API_KEY: z.string().optional().default(''),
  OPENROUTER_API_KEY: z.string().optional().default(''),
  OPENROUTER_MODEL: z.string().default('google/gemini-2.0-flash-exp:free'),
  OLLAMA_URL: z.string().optional().default(''),
  OLLAMA_MODEL: z.string().default('llama3.1'),

  AI_PROVIDER_PRIORITY: z.string().default('emergent,openrouter,ollama,stub'),

  DISCOVERY_CRON: z.string().default('*/30 * * * *'),
  PIPELINE_CRON: z.string().default('*/5 * * * *'),
  ENABLE_SCHEDULER: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() === 'true'),

  STATES_ENABLED: z.string().default('telangana'),
  DEFAULT_LANGUAGES: z.string().default('en,te,hi,ta,kn,ml'),
  MIN_CONTENT_LENGTH: z.coerce.number().default(200),
  REQUIRE_AUTH: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export const providerPriority = env.AI_PROVIDER_PRIORITY.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Resolve enabled states. If STATES_ENABLED === 'all' (or '*'), returns null,
 * meaning "iterate every JSON file in states/". Otherwise a lowercased list.
 */
export function resolveEnabledStates(): string[] | null {
  const v = env.STATES_ENABLED.trim().toLowerCase();
  if (v === 'all' || v === '*') return null;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

export const enabledStates = resolveEnabledStates();
export const isAllStatesEnabled = enabledStates === null;

export const defaultLanguages = env.DEFAULT_LANGUAGES.split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
