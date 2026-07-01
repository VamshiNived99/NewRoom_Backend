import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { processedRepo, sourcesRepo, rawArticlesRepo, agentRunsRepo, aiLogsRepo } from '../database/repositories.js';
import { feedHealthRepo } from '../database/feed-health-repo.js';
import { agentRegistry } from '../agent-sdk/registry.js';
import { scheduler } from '../agent-sdk/scheduler.js';
import { metrics } from '../agent-sdk/metrics.js';
import { aiManager } from '../ai/provider-manager.js';
import { loadAllStates, loadStateConfig } from '../config/state-loader.js';
import { env, enabledStates, isAllStatesEnabled, defaultLanguages } from '../config/env.js';
import { testDbConnection, supabase } from '../database/client.js';
import { generateApiKey } from './auth.js';
import { ensureBucket } from '../storage/images.js';
import { verifyDatabase, AURA_SCHEMA } from '../database/verify.js';

const listArticlesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  state: z.string().optional(),
  category: z.string().optional(),
  language: z.string().optional(),
});

const listRawArticlesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  state: z.string().optional(),
  status: z.string().optional(),
});

const runAgentBody = z.object({
  agent: z.string(),
  context: z.record(z.unknown()).optional(),
});

const runAllBody = z.object({
  states: z.array(z.string()).optional(),
  stages: z.array(z.enum(['discovery', 'extraction', 'ai-processor', 'translator', 'quality', 'publisher'])).optional(),
  batchSize: z.number().int().min(1).max(200).optional(),
});

const retryBody = z.object({
  status: z.enum(['extraction_failed', 'ai_failed', 'rejected']).optional(),
  scope: z.enum(['raw', 'processed']).default('processed'),
  limit: z.number().int().min(1).max(500).default(100),
});

const createSourceBody = z.object({
  state: z.string(),
  name: z.string(),
  url: z.string().url(),
  type: z.string().default('rss'),
  category: z.string().optional().nullable(),
  language: z.string().optional().nullable(),
  priority: z.number().int().min(1).max(10).default(5),
  is_active: z.boolean().default(true),
});

const updateSourceBody = createSourceBody.partial();

const DEFAULT_STAGES = ['discovery', 'extraction', 'ai-processor', 'translator', 'quality', 'publisher'] as const;

export async function registerRoutes(app: FastifyInstance) {
  // GET /api/health
  app.get('/api/health', async () => {
    const db = await testDbConnection();
    return {
      status: db.ok ? 'ok' : 'degraded',
      service: 'aura-core',
      timestamp: new Date().toISOString(),
      version: '0.2.0',
      db,
      providers: aiManager.status(),
      scheduler: {
        enabled: env.ENABLE_SCHEDULER,
        jobs: scheduler.status(),
      },
      uptimeSec: Math.round(process.uptime()),
      memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
      states: {
        enabled: isAllStatesEnabled ? 'all' : enabledStates,
        allStates: isAllStatesEnabled,
      },
    };
  });

  // GET /api/stats
  app.get('/api/stats', async () => {
    const [rawCount, procTotal, published, extracted, translated, aiProcessed, rejected] = await Promise.all([
      rawArticlesRepo.count().catch(() => 0),
      processedRepo.count().catch(() => 0),
      processedRepo.count('published').catch(() => 0),
      processedRepo.count('extracted').catch(() => 0),
      processedRepo.count('translated').catch(() => 0),
      processedRepo.count('ai_processed').catch(() => 0),
      processedRepo.count('rejected').catch(() => 0),
    ]);
    return {
      raw: rawCount,
      processed: procTotal,
      published,
      by_status: {
        extracted,
        ai_processed: aiProcessed,
        translated,
        published,
        rejected,
      },
      ai_usage: await aiLogsRepo.usageByProvider().catch(() => ({})),
      metrics: metrics.snapshot(),
    };
  });

  // GET /api/articles
  app.get('/api/articles', async (req) => {
    const q = listArticlesQuery.parse(req.query);
    const { data, total } = await processedRepo.listPublished(q);
    return { total, limit: q.limit, offset: q.offset, items: data };
  });

  // GET /api/articles/raw — inspect ingestion pipeline
  app.get('/api/articles/raw', async (req) => {
    const q = listRawArticlesQuery.parse(req.query);
    let sb = supabase.from('raw_articles').select('*', { count: 'exact' }).order('discovered_at', { ascending: false });
    if (q.state) sb = sb.eq('state', q.state);
    if (q.status) sb = sb.eq('status', q.status);
    sb = sb.range(q.offset, q.offset + q.limit - 1);
    const { data, error, count } = await sb;
    if (error) throw new Error(error.message);
    return { total: count ?? 0, limit: q.limit, offset: q.offset, items: data ?? [] };
  });

  // GET /api/articles/:id
  app.get('/api/articles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await processedRepo.findById(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return row;
  });

  // GET /api/feeds — feed health across all sources
  app.get('/api/feeds', async () => {
    const sources = await sourcesRepo.list();
    const stats24h = await feedHealthRepo.statsBySource().catch(() => ({}));
    const nowMs = Date.now();
    const classify = (s: typeof sources[number]) => {
      if (!s.is_active) return 'disabled';
      if (s.blocked) return 'blocked';
      const fc = s.failure_count ?? 0;
      if (fc > 0 && fc < 5) return 'temporary_failure';
      const lastMs = s.last_success_at ? nowMs - new Date(s.last_success_at).getTime() : Infinity;
      if (lastMs < 3600_000) return 'healthy';
      return 'stale';
    };
    const buckets = { healthy: 0, temporary_failure: 0, blocked: 0, disabled: 0, stale: 0 };
    const items = sources.map((s) => {
      const cls = classify(s);
      buckets[cls] = (buckets[cls] ?? 0) + 1;
      const st = s.id ? stats24h[s.id] : undefined;
      return {
        id: s.id, state: s.state, name: s.name, url: s.url,
        priority: s.priority, is_active: s.is_active, blocked: !!s.blocked,
        blocked_at: s.blocked_at ?? null,
        last_http_status: s.last_http_status ?? null,
        last_error: s.last_error ?? null,
        failure_count: s.failure_count ?? 0,
        last_fetched_at: s.last_fetched_at, last_success_at: s.last_success_at,
        avg_response_ms: st?.avg_ms ?? null,
        success_rate_24h: st ? (st.total ? Math.round((st.ok / st.total) * 100) : null) : null,
        status: cls,
      };
    });
    return {
      total: sources.length,
      active: sources.filter((s) => s.is_active).length,
      buckets,
      failing: buckets.temporary_failure + buckets.blocked,
      items,
    };
  });

  // POST /api/feeds/:id/unblock
  app.post('/api/feeds/:id/unblock', async (req) => {
    const { id } = req.params as { id: string };
    await sourcesRepo.unblock(id);
    return { ok: true, id };
  });

  // POST /api/feeds/:id/enable
  app.post('/api/feeds/:id/enable', async (req) => {
    const { id } = req.params as { id: string };
    await sourcesRepo.setActive(id, true);
    return { ok: true, id };
  });

  // POST /api/feeds/:id/disable
  app.post('/api/feeds/:id/disable', async (req) => {
    const { id } = req.params as { id: string };
    await sourcesRepo.setActive(id, false);
    return { ok: true, id };
  });

  // GET /api/feeds/health/history
  app.get('/api/feeds/health/history', async () => {
    const rows = await feedHealthRepo.recent(200);
    return { total: rows.length, items: rows };
  });

  // GET /api/states
  app.get('/api/states', async () => {
    const cfgs = await loadAllStates();
    return {
      enabled: isAllStatesEnabled ? cfgs.map((c) => c.state) : (enabledStates ?? []),
      allStates: isAllStatesEnabled,
      total: cfgs.length,
      items: cfgs.map((c) => ({
        state: c.state,
        displayName: c.displayName,
        language: c.language,
        priority: c.priority,
        districts: c.districts.length,
        feeds: c.rssFeeds.length,
      })),
    };
  });

  // GET /api/states/:state
  app.get('/api/states/:state', async (req, reply) => {
    const { state } = req.params as { state: string };
    const cfg = await loadStateConfig(state);
    if (!cfg) return reply.code(404).send({ error: 'not_found' });
    return cfg;
  });

  // GET /api/categories
  app.get('/api/categories', async () => ({
    items: [
      'politics', 'sports', 'business', 'technology', 'entertainment',
      'health', 'education', 'crime', 'weather', 'general', 'national', 'international',
    ],
  }));

  // Sources CRUD
  app.get('/api/sources', async () => {
    const items = await sourcesRepo.list();
    return { total: items.length, items };
  });

  app.post('/api/sources', async (req, reply) => {
    const body = createSourceBody.parse(req.body);
    const created = await sourcesRepo.create(body);
    return reply.code(201).send(created);
  });

  app.put('/api/sources/:id', async (req) => {
    const { id } = req.params as { id: string };
    const patch = updateSourceBody.parse(req.body);
    return sourcesRepo.update(id, patch);
  });

  app.delete('/api/sources/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    await sourcesRepo.remove(id);
    return reply.code(204).send();
  });

  // Agent operations
  app.get('/api/agents', async () => ({ items: agentRegistry.list() }));

  app.post('/api/agents/run', async (req, reply) => {
    const body = runAgentBody.parse(req.body);
    const agent = agentRegistry.get(body.agent);
    if (!agent) return reply.code(404).send({ error: 'unknown_agent' });
    const result = await agent.run(body.context ?? {});
    return result;
  });

  /**
   * POST /api/agents/run-all
   * Body: { states?: string[], stages?: string[], batchSize?: number, wait?: boolean }
   * By default, runs the pipeline in the background and returns immediately.
   * Set { wait: true } to block until every stage finishes (may take minutes).
   */
  app.post('/api/agents/run-all', async (req) => {
    const body = runAllBody.parse(req.body ?? {});
    const stages = body.stages ?? DEFAULT_STAGES;
    const context: Record<string, unknown> = { batchSize: body.batchSize ?? 25 };
    if (body.states && body.states.length > 0) context.states = body.states;

    const runStages = async () => {
      const results: Array<{ stage: string; ok: boolean; result?: unknown; error?: string; durationMs: number }> = [];
      for (const stage of stages) {
        const agent = agentRegistry.get(stage);
        if (!agent) {
          results.push({ stage, ok: false, error: 'unknown_agent', durationMs: 0 });
          continue;
        }
        const r = await agent.run(context);
        results.push({ stage, ok: r.ok, result: r.result, error: r.error, durationMs: r.durationMs });
        if (!r.ok) req.log.warn({ stage, err: r.error }, 'run-all: stage failed, continuing');
      }
      return results;
    };

    if (body.wait) {
      const results = await runStages();
      return { ok: results.every((r) => r.ok), results, states: body.states ?? 'default', stages };
    }
    // Fire-and-forget so the caller doesn't hang for minutes.
    runStages().catch((err) => req.log.error({ err }, 'run-all background failure'));
    return { ok: true, started: true, states: body.states ?? 'default', stages, hint: 'Check /api/runs for progress' };
  });

  /**
   * POST /api/agents/run/:state
   * Runs the full pipeline restricted to a single state. Async by default;
   * pass ?wait=true to block until finished.
   */
  app.post('/api/agents/run/:state', async (req, reply) => {
    const { state } = req.params as { state: string };
    const q = req.query as { wait?: string };
    const cfg = await loadStateConfig(state);
    if (!cfg) return reply.code(404).send({ error: 'unknown_state' });
    const context = { states: [state.toLowerCase()], batchSize: 25 };

    const runStages = async () => {
      const results = [];
      for (const stage of DEFAULT_STAGES) {
        const agent = agentRegistry.get(stage);
        if (!agent) continue;
        const r = await agent.run(context);
        results.push({ stage, ok: r.ok, result: r.result, error: r.error, durationMs: r.durationMs });
      }
      return results;
    };

    if (q.wait === 'true') {
      const results = await runStages();
      return { ok: results.every((r) => r.ok), state, results };
    }
    runStages().catch((err) => req.log.error({ err, state }, 'run/:state background failure'));
    return { ok: true, started: true, state, hint: 'Check /api/runs for progress' };
  });

  /**
   * POST /api/retry
   * Body: { status?: 'extraction_failed'|'ai_failed'|'rejected', scope: 'raw'|'processed', limit?: number }
   * Resets failed items to a re-runnable status so the next pipeline pass picks them up.
   */
  app.post('/api/retry', async (req) => {
    const body = retryBody.parse(req.body ?? {});
    if (body.scope === 'raw') {
      const status = body.status ?? 'extraction_failed';
      const { data, error } = await supabase
        .from('raw_articles')
        .update({ status: 'discovered' })
        .eq('status', status)
        .select('id')
        .limit(body.limit);
      if (error) throw new Error(error.message);
      return { scope: 'raw', reset: (data ?? []).length, status_from: status, status_to: 'discovered' };
    }
    const status = body.status ?? 'ai_failed';
    const nextStatus = status === 'rejected' ? 'ai_processed' : 'extracted';
    const { data, error } = await supabase
      .from('processed_articles')
      .update({ status: nextStatus, rejection_reason: null })
      .eq('status', status)
      .select('id')
      .limit(body.limit);
    if (error) throw new Error(error.message);
    return { scope: 'processed', reset: (data ?? []).length, status_from: status, status_to: nextStatus };
  });

  // Runs
  app.get('/api/runs', async () => {
    const items = await agentRunsRepo.recent(50);
    return { total: items.length, items };
  });

  // Metrics
  app.get('/api/metrics', async () => {
    return {
      snapshot: metrics.snapshot(),
      ai_logs: await aiLogsRepo.recent(50).catch(() => []),
    };
  });

  // Config
  app.get('/api/config', async () => ({
    node_env: env.NODE_ENV,
    states_enabled: isAllStatesEnabled ? 'all' : enabledStates,
    all_states: isAllStatesEnabled,
    default_languages: defaultLanguages,
    scheduler: { enabled: env.ENABLE_SCHEDULER, discovery: env.DISCOVERY_CRON, pipeline: env.PIPELINE_CRON },
    ai: { priority: env.AI_PROVIDER_PRIORITY.split(','), providers: aiManager.status() },
    min_content_length: env.MIN_CONTENT_LENGTH,
  }));

  // Scheduler control
  app.get('/api/scheduler/status', async () => ({ enabled: env.ENABLE_SCHEDULER, jobs: scheduler.status() }));
  app.post('/api/scheduler/run/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const res = await scheduler.runNow(name);
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  // ------------- API key management (admin) -------------
  const createKeyBody = z.object({
    name: z.string().min(1).max(80),
    role: z.enum(['admin', 'developer', 'read_only']).default('read_only'),
  });
  app.post('/api/admin/api-keys', async (req, reply) => {
    const body = createKeyBody.parse(req.body);
    const { key, prefix, hash } = generateApiKey();
    const { data, error } = await supabase
      .from('api_keys')
      .insert({ name: body.name, role: body.role, key_hash: hash, key_prefix: prefix, is_active: true })
      .select('id, name, role, key_prefix, created_at')
      .single();
    if (error) return reply.code(500).send({ error: error.message });
    // Return the raw key ONCE. Never stored plaintext.
    return reply.code(201).send({ ...data, api_key: key, warning: 'Save this key — it will not be shown again.' });
  });

  app.get('/api/admin/api-keys', async () => {
    const { data, error } = await supabase.from('api_keys').select('id, name, role, key_prefix, is_active, created_at, last_used_at').order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return { items: data ?? [] };
  });

  app.delete('/api/admin/api-keys/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { error } = await supabase.from('api_keys').update({ is_active: false }).eq('id', id);
    if (error) throw new Error(error.message);
    return reply.code(200).send({ ok: true, id, disabled: true });
  });

  // ------------- Storage bootstrap -------------
  app.post('/api/admin/storage/bootstrap', async () => {
    const ok = await ensureBucket();
    return { bucket: 'aura-images', ready: ok };
  });

  /**
   * GET /api/database/status
   * Live schema + table + row-count report. Use to confirm the aura schema
   * is fully provisioned and every required table exists.
   */
  app.get('/api/database/status', async () => {
    const status = await verifyDatabase();
    return {
      schema: AURA_SCHEMA,
      ok: status.ok,
      connected: status.connected,
      schema_exists: status.schema_exists,
      missing_tables: status.missing_tables,
      tables: status.tables,
      totals: status.totals,
      checked_at: status.checked_at,
      hint: status.ok
        ? undefined
        : 'To view tables in Supabase dashboard, switch the schema selector from "public" to "aura" (Table Editor top-left dropdown).',
    };
  });
}
