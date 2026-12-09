import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import type { AppConfig } from './config.js';
import { loadConfig } from './config.js';
import { docsHtml } from './lib/docs.js';
import { createDatabase, type Database } from './db/index.js';
import { ensureSchema } from './db/schema.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerSyncRoutes } from './routes/sync.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerScheduleRoutes } from './routes/schedule.js';
import { registerDashboardRoutes } from './routes/dashboard.js';

export interface BuildAppOptions {
  config?: AppConfig;
  database?: Database;
  fastify?: typeof Fastify;
  logger?: boolean;
  allowPeer?: (address: string | undefined) => boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const ownsDatabase = !options.database;
  const db = options.database ?? (await createDatabase(config.databaseUrl));
  if (config.dbAutoCreate) await ensureSchema(db);

  const app = (options.fastify ?? Fastify)({
    logger:
      options.logger === false
        ? false
        : {
            level: config.environment === 'production' ? 'info' : 'warn',
            redact: ['req.headers.authorization', 'req.headers.cookie', 'body.password', 'body.current_password', 'body.new_password', 'body.credential']
          },
    bodyLimit: config.snapshotMaxBytes + 2 * 1024 * 1024,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 128
        ? incoming
        : randomUUID();
    },
    requestIdHeader: 'x-request-id',
    trustProxy: config.environment === 'production' && !options.allowPeer
  });

  const allowPeer = options.allowPeer;
  if (allowPeer) {
    app.addHook('onRequest', async (request, reply) => {
      if (!allowPeer(request.socket.remoteAddress)) {
        return reply.code(403).send({ detail: 'The desktop sync bridge is available on the local network.' });
      }
    });
  }

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' }
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      callback(null, config.corsOrigins.includes(origin));
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-ID'],
    exposedHeaders: ['X-Request-ID'],
    maxAge: 600
  });

  await app.register(rateLimit, {
    max: config.rateLimitPerMinute,
    timeWindow: '1 minute',
    allowList: (request) =>
      request.url === '/api/v1/health' || request.url === '/api/v1/ready' || request.url.startsWith('/api/docs'),
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: () => ({ detail: 'Too many requests. Please slow down.' })
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Avocado Sync API',
        description:
          'Local accounts, rotating refresh tokens, immutable encrypted snapshots and read-only diff endpoints for the Avocado desktop viewer.',
        version: config.version
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
        }
      },
      security: [{ bearerAuth: [] }]
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-ID', request.id);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    if (!reply.hasHeader('Referrer-Policy')) reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'microphone=(), camera=(), geolocation=()');
    if (request.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      if (config.apiResponseMaxBytes && typeof payload === 'string' &&
          Buffer.byteLength(payload) > config.apiResponseMaxBytes) {
        reply.code(413).type('application/json');
        return JSON.stringify({ detail: 'This result is too large for the hosted sync service.' });
      }
    }
    return payload;
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({ detail: `Route ${request.method} ${request.url} not found.` });
  });

  app.setErrorHandler((rawError, request, reply) => {
    const error = rawError as Error & { statusCode?: number; code?: string };
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'Unhandled request error');
    if (status === 400 && error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      return reply.code(415).send({ detail: 'Content-Type must be application/json.' });
    }
    return reply.code(status).send({
      detail: status >= 500 ? 'Internal server error.' : error.message,
      request_id: request.id
    });
  });

  const deps = { db, config };
  await registerHealthRoutes(app, deps);
  await registerAuthRoutes(app, deps);
  await registerSyncRoutes(app, deps);
  await registerAuditRoutes(app, deps);
  await registerScheduleRoutes(app, deps);
  registerDashboardRoutes(app, Boolean(config.googleClientId));

  app.get('/api/docs', async (_request, reply) => {
    return reply.type('text/html; charset=utf-8').send(docsHtml);
  });
  app.get('/api/docs/json', async () => app.swagger());

  app.addHook('onClose', async () => {
    if (ownsDatabase) await db.close();
  });

  return app;
}
