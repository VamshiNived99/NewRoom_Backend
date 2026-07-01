-- Aura Core initial schema
-- Puts everything in a dedicated `aura` schema so it never conflicts
-- with other apps/tables in the same Supabase project.

create extension if not exists "pgcrypto";
create schema if not exists aura;

-- News sources (RSS feeds, websites, gov sites)
create table if not exists aura.news_sources (
  id uuid primary key default gen_random_uuid(),
  state text not null,
  name text not null,
  url text not null,
  type text not null default 'rss',
  category text,
  language text,
  is_active boolean default true,
  priority integer default 5,
  last_fetched_at timestamptz,
  last_success_at timestamptz,
  failure_count integer default 0,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique(state, url)
);
create index if not exists idx_aura_news_sources_state on aura.news_sources(state);
create index if not exists idx_aura_news_sources_active on aura.news_sources(is_active);

-- Raw articles discovered from feeds
create table if not exists aura.raw_articles (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references aura.news_sources(id) on delete set null,
  state text,
  title text not null,
  url text not null,
  url_hash text not null,
  description text,
  content_snippet text,
  author text,
  image_url text,
  published_at timestamptz,
  discovered_at timestamptz default now(),
  status text default 'discovered',
  language text,
  metadata jsonb default '{}'::jsonb,
  unique(url_hash)
);
create index if not exists idx_aura_raw_status on aura.raw_articles(status);
create index if not exists idx_aura_raw_state on aura.raw_articles(state);
create index if not exists idx_aura_raw_discovered on aura.raw_articles(discovered_at desc);

-- Processed articles (after extraction + AI enrichment)
create table if not exists aura.processed_articles (
  id uuid primary key default gen_random_uuid(),
  raw_id uuid references aura.raw_articles(id) on delete cascade,
  title text not null,
  slug text,
  content text,
  author text,
  published_at timestamptz,
  extracted_at timestamptz,
  image_url text,
  language text default 'en',
  summary_en text,
  category text,
  subcategory text,
  keywords text[],
  tags text[],
  reading_time integer,
  importance_score numeric,
  district text,
  state text,
  entities jsonb default '[]'::jsonb,
  seo_title text,
  seo_description text,
  sentiment text,
  duplicate_similarity numeric,
  fact_confidence numeric,
  quality_score numeric,
  status text default 'pending',
  rejection_reason text,
  published_at_platform timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists idx_aura_processed_status on aura.processed_articles(status);
create index if not exists idx_aura_processed_state on aura.processed_articles(state);
create index if not exists idx_aura_processed_category on aura.processed_articles(category);
create index if not exists idx_aura_processed_published on aura.processed_articles(published_at_platform desc);
create index if not exists idx_aura_processed_slug on aura.processed_articles(slug);

-- Multi-language translations
create table if not exists aura.translations (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references aura.processed_articles(id) on delete cascade,
  language text not null,
  title text not null,
  summary text not null,
  created_at timestamptz default now(),
  unique(article_id, language)
);
create index if not exists idx_aura_translations_article on aura.translations(article_id);

-- Multiple raw sources may map to a single processed article (dedup)
create table if not exists aura.article_sources (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references aura.processed_articles(id) on delete cascade,
  source_id uuid references aura.news_sources(id) on delete set null,
  url text not null,
  created_at timestamptz default now()
);

-- Agent run history
create table if not exists aura.agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent_name text not null,
  started_at timestamptz default now(),
  completed_at timestamptz,
  status text default 'running',
  duration_ms integer,
  items_processed integer default 0,
  items_success integer default 0,
  items_failed integer default 0,
  error text,
  metadata jsonb default '{}'::jsonb
);
create index if not exists idx_aura_runs_agent on aura.agent_runs(agent_name);
create index if not exists idx_aura_runs_started on aura.agent_runs(started_at desc);

-- AI provider call logs
create table if not exists aura.ai_logs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  model text,
  prompt_type text,
  duration_ms integer,
  status text,
  error text,
  input_chars integer,
  output_chars integer,
  created_at timestamptz default now()
);
create index if not exists idx_aura_ai_logs_provider on aura.ai_logs(provider);
create index if not exists idx_aura_ai_logs_created on aura.ai_logs(created_at desc);

-- Scheduler job logs
create table if not exists aura.scheduler_logs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  status text,
  error text,
  created_at timestamptz default now()
);

-- Time-series metrics
create table if not exists aura.metrics (
  id uuid primary key default gen_random_uuid(),
  metric_name text not null,
  value numeric,
  tags jsonb default '{}'::jsonb,
  recorded_at timestamptz default now()
);
create index if not exists idx_aura_metrics_name_time on aura.metrics(metric_name, recorded_at desc);

-- Users & API keys
create table if not exists aura.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  name text,
  role text default 'user',
  created_at timestamptz default now()
);

create table if not exists aura.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references aura.users(id) on delete cascade,
  key_hash text unique not null,
  name text,
  is_active boolean default true,
  last_used_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists aura.settings (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);

-- Grant service_role access to the schema (required for PostgREST via supabase-js)
grant usage on schema aura to service_role, anon, authenticated;
grant all on all tables in schema aura to service_role;
grant all on all sequences in schema aura to service_role;
alter default privileges in schema aura grant all on tables to service_role;
alter default privileges in schema aura grant all on sequences to service_role;
