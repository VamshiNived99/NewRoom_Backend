# Aura Core

Production-ready **AI-native news backend** — the platform powering the Aura mobile app.

Fully automated pipeline: **Discovery → Extraction → AI enrichment → Translation → Quality → Publisher.**

## Highlights

- **Node.js 20+/TypeScript · Fastify · Supabase Postgres · Drizzle-style repositories**
- **Clean architecture:** Agent SDK, Repository Pattern, Service Layer, DI
- **Modular monorepo layout** (`agents/`, `ai/`, `database/`, `agent-sdk/`, `states/`)
- **AI Provider Manager** with automatic fallback:
  `emergent` (Universal LLM Key → Gemini) → `openrouter` (free models) → `ollama` (local) → `stub`
- **State-driven configuration:** add `states/karnataka.json` and enable it via env — no code change
- **Auto-scheduler** (node-cron) with overlap protection and crash recovery
- **Swagger/OpenAPI** at `/api/docs`
- **Security:** Helmet · rate limiting · Zod input validation
- **Logging:** Pino (pretty in dev, JSON in prod)

## Project layout

```
aura-core/
├─ src/
│  ├─ index.ts                 # boot + scheduler wiring
│  ├─ server.ts                # Fastify app
│  ├─ config/                  # env, state-loader
│  ├─ database/                # supabase client + repositories + SQL migrations
│  ├─ logger/                  # Pino
│  ├─ agent-sdk/               # BaseAgent, scheduler, retry, metrics, registry
│  ├─ agents/                  # discovery, extractor, ai-processor, translator,
│  │                           #  quality, publisher, health, metrics, placeholders/
│  ├─ ai/                      # provider-manager + 5 providers + prompt templates
│  ├─ routes/                  # /api/* Fastify routes
│  └─ utils/                   # hash, url helpers
├─ states/                     # per-state JSON configs (telangana.json today)
├─ scripts/migrate.ts          # migration runner
├─ tests/                      # Vitest
├─ docker/                     # Dockerfile + docker-compose
└─ .github/workflows/ci.yml    # lint + test + build
```

## Environment

Copy `.env.example` → `.env` and fill in:

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | required |
| `EMERGENT_AI_URL` | HTTP endpoint that runs Gemini via Emergent LLM key |
| `GEMINI_API_KEY` | *(optional)* direct Google Gemini API key |
| `OPENROUTER_API_KEY` | *(optional)* OpenRouter free-tier fallback |
| `OLLAMA_URL` / `OLLAMA_MODEL` | *(optional)* local Ollama |
| `AI_PROVIDER_PRIORITY` | comma list, e.g. `emergent,openrouter,stub` |
| `STATES_ENABLED` | e.g. `telangana,karnataka` |
| `DISCOVERY_CRON` | default `*/30 * * * *` |
| `PIPELINE_CRON` | default `*/5 * * * *` |
| `ENABLE_SCHEDULER` | `true` / `false` |

## Database setup (one time)

**Aura Core's tables live in a dedicated `aura` schema** (not `public`) so we
never conflict with tables from other apps you might have in the same Supabase
project.

### Viewing tables in the Supabase dashboard

The Table Editor defaults to `public`. To see the 13 Aura tables:

1. Open the [Table Editor](https://supabase.com/dashboard/project/_/editor)
2. Click the **schema dropdown** at the top-left (it says **`public`** by default)
3. Select **`aura`** — you'll see: `agent_runs`, `ai_logs`, `api_keys`,
   `article_sources`, `feed_health`, `metrics`, `news_sources`,
   `processed_articles`, `raw_articles`, `scheduler_logs`, `settings`,
   `translations`, `users`.

Or from the SQL editor:

```sql
select table_schema, table_name
from information_schema.tables
where table_schema = 'aura'
order by table_name;
```

### Verifying the database

Three options — pick whichever is easiest:

- **From code:** run `yarn migrate` from `aura-core/`. Prints migration SQL and
  (if `DATABASE_URL` is set) executes it via psycopg.
- **From the app:** hit `GET /api/database/status` — returns schema, table
  list, row counts, and any missing tables. There's also a startup log line
  `Database verified — all Aura tables present`.
- **From the Supabase SQL editor:** paste
  `aura-core/scripts/verify_database.sql`. It prints the schema, per-table
  row counts + sizes, index list, RLS status, and confirms
  `pgrst.db_schemas` includes `aura`.

### Applying migrations manually

Paste `src/database/migrations/001_init.sql` then `002_phase3.sql` into the
Supabase SQL editor. Both are idempotent.

## Development

```bash
yarn install --ignore-engines
yarn dev               # tsx watch
```

Then hit `http://localhost:3001/api/docs`.

## Production

```bash
yarn build
node dist/index.js
# or:
docker compose -f docker/docker-compose.yml up -d
```

## Adding a new state

1. Create `states/<state>.json` (see `states/telangana.json`)
2. Add the state key to `STATES_ENABLED`
3. Restart — Discovery Agent will seed sources on next tick

## REST API (summary)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness + provider + scheduler status |
| GET | `/api/database/status` | `aura` schema + table + row-count report |
| GET | `/api/stats` | Article counters + AI usage |
| GET | `/api/articles` | Published articles (with translations) |
| GET | `/api/articles/:id` | Single article |
| GET | `/api/states` / `/api/states/:state` | State configs |
| GET | `/api/categories` | Static category list |
| GET/POST/PUT/DELETE | `/api/sources[/:id]` | Manage RSS sources |
| GET | `/api/agents` | Registered agents |
| POST | `/api/agents/run` | Body `{agent, context}` |
| GET | `/api/runs` | Agent run history |
| GET | `/api/metrics` | In-process metrics snapshot |
| GET | `/api/config` | Effective runtime configuration |
| POST | `/api/scheduler/run/:name` | Manual job trigger |

Full OpenAPI: `/api/docs`.
