import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { processedRepo, sourcesRepo, rawArticlesRepo, agentRunsRepo, aiLogsRepo } from '../database/repositories.js';
import { agentRegistry } from '../agent-sdk/registry.js';
import { scheduler } from '../agent-sdk/scheduler.js';
import { metrics } from '../agent-sdk/metrics.js';
import { aiManager } from '../ai/provider-manager.js';
import { loadAllStates, loadStateConfig } from '../config/state-loader.js';
import { env, enabledStates, defaultLanguages } from '../config/env.js';
import { testDbConnection } from '../database/client.js';

const listArticlesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  state: z.string().optional(),
  category: z.string().optional(),
  language: z.string().optional(),
});

const runAgentBody = z.object({
  agent: z.string(),
  context: z.record(z.unknown()).optional(),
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

export async function registerRoutes(app: FastifyInstance) {
  // GET /api/health
  app.get('/api/health', async () => {
    const db = await testDbConnection();
    return {
      status: db.ok ? 'ok' : 'degraded',
      service: 'aura-core',
      timestamp: new Date().toISOString(),
      version: '0.1.0',
      db,
      providers: aiManager.status(),
      scheduler: {
        enabled: env.ENABLE_SCHEDULER,
        jobs: scheduler.status(),
      },
      uptimeSec: Math.round(process.uptime()),
      memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
      states: enabledStates,
    };
  });

  // GET /api/stats
  app.get('/api/stats', async () => {
    const [rawCount, procTotal, published, pending, translated, aiProcessed] = await Promise.all([
      rawArticlesRepo.count().catch(() => 0),
      processedRepo.count().catch(() => 0),
      processedRepo.count('published').catch(() => 0),
      processedRepo.count('extracted').catch(() => 0),
      processedRepo.count('translated').catch(() => 0),
      processedRepo.count('ai_processed').catch(() => 0),
    ]);
    return {
      raw: rawCount,
      processed: procTotal,
      published,
      by_status: {
        extracted: pending,
        ai_processed: aiProcessed,
        translated,
        published,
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

  // GET /api/articles/:id
  app.get('/api/articles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await processedRepo.findById(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return row;
  });

  // GET /api/states
  app.get('/api/states', async () => {
    const cfgs = await loadAllStates();
    return {
      enabled: enabledStates,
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
    enabled_states: enabledStates,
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
}
