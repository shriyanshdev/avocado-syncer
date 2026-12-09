import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';

const html = readFileSync(new URL('../../web/avocado.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../web/avocado.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../web/avocado.js', import.meta.url), 'utf8');

export function registerDashboardRoutes(app: FastifyInstance) {
  const page = (_request: unknown, reply: FastifyReply) => reply
    .header('Cache-Control', 'no-store')
    .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
    .type('text/html; charset=utf-8')
    .send(html);
  app.get('/', page);
  app.get('/schedule', page);
  app.get('/avocado.css', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/css; charset=utf-8').send(styles));
  app.get('/avocado.js', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(script));
}
