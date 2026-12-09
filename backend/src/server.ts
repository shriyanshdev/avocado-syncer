import Fastify from 'fastify';
import { loadConfig, loadEnvFile } from './config.js';
import { buildApp } from './application.js';

loadEnvFile();

const config = loadConfig();
const app = await buildApp({ config, fastify: Fastify });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'Shutdown failed');
    process.exit(1);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
  console.log(`Avocado API listening on http://${config.host}:${config.port}`);
  console.log(`Docs: http://127.0.0.1:${config.port}/api/docs`);
} catch (error) {
  app.log.error({ err: error }, 'Failed to start');
  process.exit(1);
}
