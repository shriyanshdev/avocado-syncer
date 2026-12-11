import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';

const html = readFileSync(new URL('../../web/avocado.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../web/avocado.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../web/avocado.js', import.meta.url), 'utf8');
const logo = readFileSync(new URL('../../web/logo.svg', import.meta.url), 'utf8');
const returnPage = readFileSync(new URL('../../web/return-to-avocado.html', import.meta.url), 'utf8');
const returnStyles = readFileSync(new URL('../../web/return-to-avocado.css', import.meta.url), 'utf8');
const returnScript = readFileSync(new URL('../../web/return-to-avocado.js', import.meta.url), 'utf8');

export function registerDashboardRoutes(app: FastifyInstance, googleSignIn: boolean) {
  const google = 'https://accounts.google.com/gsi/';
  const scripts = googleSignIn ? ` ${google}client` : '';
  const stylesheets = googleSignIn ? ` ${google}style` : '';
  const googleConnections = googleSignIn ? ` ${google}; frame-src ${google}` : '';
  const pageHtml = googleSignIn ? html.replace('<body>', '<body data-google-sign-in>') : html;
  const sendPage = (reply: FastifyReply, content: string) => reply
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', googleSignIn ? 'strict-origin-when-cross-origin' : 'no-referrer')
    .header('Cross-Origin-Opener-Policy', googleSignIn ? 'same-origin-allow-popups' : 'same-origin')
    .header('Content-Security-Policy', `default-src 'none'; script-src 'self'${scripts}; style-src 'self'${stylesheets}; img-src 'self'; font-src 'self' data:; connect-src 'self'${googleConnections}; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`)
    .type('text/html; charset=utf-8')
    .send(content);
  const page = (_request: unknown, reply: FastifyReply) => sendPage(reply, pageHtml);
  app.get('/', page);
  app.get('/schedule', page);
  app.get('/android-sign-in', async (_request, reply) => {
    if (!googleSignIn) return reply.code(404).send({ detail: 'Google sign-in is unavailable.' });
    return sendPage(reply, pageHtml.replace('<body data-google-sign-in>', '<body data-google-sign-in data-android-google>'));
  });
  app.get('/desktop-sign-in', async (_request, reply) => {
    if (!googleSignIn) return reply.code(404).send({ detail: 'Google sign-in is unavailable.' });
    return sendPage(reply, pageHtml.replace('<body data-google-sign-in>', '<body data-google-sign-in data-desktop-google>'));
  });
  app.get('/return-to-avocado', async (_request, reply) => reply
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', 'no-referrer')
    .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
    .type('text/html; charset=utf-8').send(returnPage));
  app.get('/return-to-avocado.css', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/css; charset=utf-8').send(returnStyles));
  app.get('/return-to-avocado.js', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(returnScript));
  app.get('/avocado.css', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/css; charset=utf-8').send(styles));
  app.get('/avocado.js', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(script));
  app.get('/logo.svg', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=3600').type('image/svg+xml; charset=utf-8').send(logo));
}
