import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';

const html = readFileSync(new URL('../../web/avocado.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../web/avocado.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../web/avocado.js', import.meta.url), 'utf8');
const logo = readFileSync(new URL('../../web/logo.svg', import.meta.url), 'utf8');
const fontFiles = new Map(
  [
    new URL('../../web/assets/fonts/barlow-400-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-400-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-500-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-500-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-600-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-600-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-700-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-700-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-condensed-500-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-condensed-500-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-condensed-600-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-condensed-600-latin.woff2', import.meta.url),
    new URL('../../web/assets/fonts/barlow-condensed-700-latin-ext.woff2', import.meta.url), new URL('../../web/assets/fonts/barlow-condensed-700-latin.woff2', import.meta.url)
  ].map((url) => [url.pathname.split('/').pop()!, readFileSync(url)])
);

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
    .header('Content-Security-Policy', `default-src 'none'; script-src 'self'${scripts}; style-src 'self'${stylesheets}; font-src 'self'; connect-src 'self'${googleConnections}; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`)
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
  app.get('/avocado.css', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/css; charset=utf-8').send(styles));
  app.get('/avocado.js', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(script));
  app.get('/logo.svg', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=3600').type('image/svg+xml; charset=utf-8').send(logo));
  app.get<{ Params: { file: string } }>('/assets/fonts/:file', async (request, reply) => {
    const font = fontFiles.get(request.params.file);
    if (!font) return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
    return reply.header('Cache-Control', 'public, max-age=31536000, immutable').type('font/woff2').send(font);
  });
}
