import { buildServer } from './server.js';
import { env } from './config/env.js';
import { logger } from './logger/index.js';
import { scheduler } from './agent-sdk/scheduler.js';
import { agentRegistry } from './agent-sdk/registry.js';
import { startupDatabaseCheck } from './database/verify.js';
import { DiscoveryAgent } from './agents/discovery/index.js';
import { ExtractionAgent } from './agents/extractor/index.js';
import { AIProcessorAgent } from './agents/ai-processor/index.js';
import { TranslatorAgent } from './agents/translator/index.js';
import { QualityAgent } from './agents/quality/index.js';
import { PublisherAgent } from './agents/publisher/index.js';
import { HealthAgent } from './agents/health/index.js';
import { MetricsAgent } from './agents/metrics/index.js';
import { ImageStorageAgent } from './agents/image-storage/index.js';
import {
  WeatherAgent, JobsAgent, SportsAgent, FinanceAgent, ElectionAgent, NotificationAgent,
} from './agents/placeholders/index.js';

async function main() {
  // Boot-time DB verification: proves aura schema + all required tables exist
  // before we register agents. Logs a clear error but still boots so the
  // admin UI (which shows a fix banner) is reachable.
  const dbStatus = await startupDatabaseCheck();
  if (!dbStatus.ok) {
    logger.warn(
      { missing: dbStatus.missing_tables, err: dbStatus.error },
      'Database is not fully ready — API will boot but agents may fail. See /api/database/status',
    );
  }

  // Register agents
  const discovery = new DiscoveryAgent();
  const extraction = new ExtractionAgent();
  const aiProcessor = new AIProcessorAgent();
  const translator = new TranslatorAgent();
  const quality = new QualityAgent();
  const publisher = new PublisherAgent();
  const health = new HealthAgent();
  const metricsAgent = new MetricsAgent();
  const imageStorage = new ImageStorageAgent();
  const placeholders = [
    new WeatherAgent(), new JobsAgent(), new SportsAgent(),
    new FinanceAgent(), new ElectionAgent(), new NotificationAgent(),
  ];
  [discovery, extraction, aiProcessor, translator, quality, publisher, health, metricsAgent, imageStorage, ...placeholders].forEach((a) =>
    agentRegistry.register(a),
  );

  // Scheduler
  scheduler.setEnabled(env.ENABLE_SCHEDULER);
  scheduler.register('discovery', env.DISCOVERY_CRON, async () => {
    await discovery.run();
  });
  scheduler.register('pipeline', env.PIPELINE_CRON, async () => {
    await extraction.run();
    await aiProcessor.run();
    await translator.run();
    await quality.run();
    await publisher.run();
  });
  scheduler.register('images', '*/10 * * * *', async () => {
    await imageStorage.run();
  });
  scheduler.register('metrics', '*/2 * * * *', async () => {
    await metricsAgent.run();
  });
  scheduler.start();

  // Server
  const app = await buildServer();
  const address = await app.listen({ host: env.HOST, port: env.PORT });
  logger.info({ address, env: env.NODE_ENV }, 'Aura Core API listening');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    scheduler.stop();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandledRejection'));
  process.on('uncaughtException', (err) => logger.error({ err }, 'uncaughtException'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Fatal boot error');
  process.exit(1);
});
