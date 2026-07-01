import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { env } from './config/env.js';
import { logger } from './logger/index.js';
import { registerRoutes } from './routes/index.js';
import { registerAuth } from './routes/auth.js';

export async function buildServer() {
  const app = Fastify({
    logger,
    trustProxy: true,
    disableRequestLogging: env.NODE_ENV === 'production',
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  // API key authentication for write endpoints (opt-in via env)
  registerAuth(app, { requireAuth: env.REQUIRE_AUTH });

  await app.register(swagger, {
    openapi: {
      openapi: '3.0.0',
      info: { title: 'Aura Core API', description: 'AI-native news backend', version: '0.3.0' },
      servers: [{ url: '/' }],
      tags: [
        { name: 'health' }, { name: 'articles' }, { name: 'sources' }, { name: 'agents' }, { name: 'admin' },
      ],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs', uiConfig: { docExpansion: 'list' } });

  await registerRoutes(app);

  app.setErrorHandler((err, req, reply) => {
    req.log.error({ err }, 'Request failed');
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({ error: err.name ?? 'error', message: err.message });
  });

  return app;
}
