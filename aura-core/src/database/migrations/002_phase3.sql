-- Aura Core Phase 3 - Feed health + image storage columns
-- Idempotent; safe to run repeatedly.

-- 1. Extend news_sources with intelligent-block signals
alter table aura.news_sources add column if not exists blocked boolean default false;
alter table aura.news_sources add column if not exists last_http_status integer;
alter table aura.news_sources add column if not exists last_error text;
alter table aura.news_sources add column if not exists blocked_at timestamptz;
alter table aura.news_sources add column if not exists avg_response_ms numeric;
create index if not exists idx_aura_news_sources_blocked on aura.news_sources(blocked);

-- 2. Dedicated feed_health table (append-only per-run history)
create table if not exists aura.feed_health (
  id uuid primary key default gen_random_uuid(),
  feed_id uuid references aura.news_sources(id) on delete cascade,
  ok boolean,
  http_status integer,
  error text,
  response_ms integer,
  items_fetched integer default 0,
  items_inserted integer default 0,
  recorded_at timestamptz default now()
);
create index if not exists idx_aura_feed_health_feed on aura.feed_health(feed_id, recorded_at desc);
create index if not exists idx_aura_feed_health_time on aura.feed_health(recorded_at desc);

-- 3. Image storage tracking on processed_articles
alter table aura.processed_articles add column if not exists image_storage_path text;
alter table aura.processed_articles add column if not exists image_original_url text;

-- 4. API keys — add role for RBAC and prefix for display
alter table aura.api_keys add column if not exists role text default 'read_only';
alter table aura.api_keys add column if not exists key_prefix text;

grant all on all tables in schema aura to service_role;
grant all on all sequences in schema aura to service_role;
notify pgrst, 'reload schema';
