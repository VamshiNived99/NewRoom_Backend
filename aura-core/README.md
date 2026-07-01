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

```bash
# From aura-core/
yarn migrate           # prints migration SQL and (if EMERGENT_AI_URL is set) POSTs it
```

Or paste `src/database/migrations/001_init.sql` into the Supabase SQL editor.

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
