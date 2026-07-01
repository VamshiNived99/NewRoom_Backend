-- Aura Core - Database verification script
-- Run this in the Supabase SQL editor (or via psql) to confirm the
-- aura schema is fully provisioned. Copy the output back to the team.
--
-- Expected: 13 rows, one per Aura table.

\echo '--- 1. schema exists? ---'
select nspname
from pg_namespace
where nspname = 'aura';

\echo '--- 2. all aura tables + row counts ---'
select
  table_name,
  (xpath(
    '/row/c/text()',
    query_to_xml(format('select count(*) as c from aura.%I', table_name), false, true, '')
  ))[1]::text::bigint as rows,
  pg_size_pretty(pg_total_relation_size(format('aura.%I', table_name)::regclass)) as size
from information_schema.tables
where table_schema = 'aura'
order by table_name;

\echo '--- 3. required tables coverage ---'
with expected(name) as (values
  ('news_sources'), ('raw_articles'), ('processed_articles'),
  ('translations'), ('article_sources'), ('agent_runs'),
  ('ai_logs'), ('scheduler_logs'), ('metrics'),
  ('users'), ('api_keys'), ('settings'), ('feed_health')
)
select
  e.name as required_table,
  case when t.table_name is not null then 'OK' else 'MISSING' end as status
from expected e
left join information_schema.tables t
  on t.table_schema = 'aura' and t.table_name = e.name
order by e.name;

\echo '--- 4. indexes on aura tables ---'
select tablename, indexname
from pg_indexes
where schemaname = 'aura'
order by tablename, indexname;

\echo '--- 5. RLS status per table ---'
select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'aura' and c.relkind = 'r'
order by c.relname;

\echo '--- 6. PostgREST exposed schemas (must include aura) ---'
\echo 'Note: pgrst.db_schemas is only visible when connected as the authenticator role.'
\echo 'If this block errors, run instead:'
\echo '  select rolname, rolconfig from pg_roles where rolname = ''authenticator'';'
show pgrst.db_schemas;
