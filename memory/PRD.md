# Aura Core - PRD

## Original problem statement
Build production-ready AI-native news backend "Aura Core" powering the Aura mobile app.
Full pipeline: Discovery -> Extraction -> AI enrichment -> Translation (6 Indian langs)
-> Quality -> Publisher. Modular monorepo, TypeScript, Fastify, Supabase Postgres,
Drizzle-style repos, node-cron scheduler, Swagger, Docker, GitHub Actions.

## Architecture
- Node.js/TypeScript Fastify service at `/app/aura-core` (internal port 3001).
- Python FastAPI at `/app/backend` proxies `/api/*` -> Node and exposes
  `/internal/ai/generate` for Emergent LLM (Universal Key -> Gemini).
- Supabase Postgres via `@supabase/supabase-js` (service_role key).
- React admin UI at `/app/frontend` with DB migration helper.

## Implemented
- Agent SDK: BaseAgent, retry, scheduler (no-overlap), metrics, registry
- Agents: discovery, extraction, ai-processor, translator, quality, publisher,
  health, metrics + 6 placeholder agents
- AI Provider Manager: emergent (default) / gemini / openrouter / ollama / stub
- Full Supabase schema (12 tables) + migration SQL + auto-migrate endpoint
- REST API: /api/health, /api/stats, /api/articles(+:id), /api/states(+:state),
  /api/categories, /api/sources (CRUD), /api/agents (list+run),
  /api/runs, /api/metrics, /api/config, /api/scheduler/*
- Swagger docs at /api/docs
- Telangana state config with 7 real RSS feeds + 33 districts
- Scheduler: discovery (*/30), pipeline (*/5), metrics (*/2)
- Admin dashboard: KPIs, agent runner, DB migration wizard, articles/runs/sources/system tabs
- Docker + docker-compose + GitHub Actions CI + Vitest smoke tests

## Deferred (P1/P2)
- Placeholder agents impl: weather, jobs, sports, finance, election, notification
- API key auth for /api/sources CRUD
- Object storage upload for extracted images
- More states (andhra, karnataka, etc.) - schema-only, just needs JSON
- Realtime WebSocket updates to admin UI
