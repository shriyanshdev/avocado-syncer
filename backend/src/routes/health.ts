import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: { db: Database; config: AppConfig }
) {
  const { db, config } = deps;

  app.get('/api/v1/health', async () => ({
    status: 'ok',
    environment: config.environment,
    version: config.version
  }));

  app.get('/api/v1/ready', async (_request, reply) => {
    try {
      await db.get('SELECT 1 AS ok');
      return {
        status: 'ok',
        environment: config.environment,
        version: config.version
      };
    } catch {
      return reply.code(503).send({
        status: 'unavailable',
        environment: config.environment,
        version: config.version
      });
    }
  });
}
