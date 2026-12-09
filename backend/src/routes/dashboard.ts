import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';

const html = readFileSync(new URL('../../web/avocado.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../web/avocado.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../web/avocado.js', import.meta.url), 'utf8');

export function registerDashboardRoutes(app: FastifyInstance, googleSignIn: boolean) {
  const google = 'https://accounts.google.com/gsi/';
  const scripts = googleSignIn ? ` ${google}client` : '';
  const stylesheets = googleSignIn ? ` ${google}style` : '';
  const googleConnections = googleSignIn ? ` ${google}; frame-src ${google}` : '';
  const pageHtml = googleSignIn ? html.replace('<body>', '<body data-google-sign-in>') : html;
  const page = (_request: unknown, reply: FastifyReply) => reply
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', googleSignIn ? 'strict-origin-when-cross-origin' : 'no-referrer')
    .header('Cross-Origin-Opener-Policy', googleSignIn ? 'same-origin-allow-popups' : 'same-origin')
    .header('Content-Security-Policy', `default-src 'none'; script-src 'self'${scripts}; style-src 'self'${stylesheets}; connect-src 'self'${googleConnections}; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`)
    .type('text/html; charset=utf-8')
    .send(pageHtml);
  app.get('/', page);
  app.get('/schedule', page);
  app.get('/avocado.css', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/css; charset=utf-8').send(styles));
  app.get('/avocado.js', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(script));
}
