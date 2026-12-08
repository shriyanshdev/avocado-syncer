import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { requireUser } from '../lib/auth.js';
import { decryptPayload, encryptPayload, encryptWithoutKey } from '../lib/crypto.js';
import { scheduleHtml, scheduleScript } from '../lib/schedule-page.js';

const dateTime = z.iso.datetime({ offset: true });
const entry = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(['task', 'meeting', 'reminder', 'follow_up']),
  title: z.string().trim().min(1).max(200),
  detail: z.string().max(2000),
  start: dateTime.nullable(),
  end: dateTime.nullable(),
  done: z.boolean()
}).refine((item) => {
  if (item.kind === 'meeting') return item.start && item.end && Date.parse(item.end) > Date.parse(item.start);
  return item.end === null && (item.kind === 'task' || item.start !== null);
});
type Entry = z.infer<typeof entry>;
const phone = z.object({
  account_id: z.string().min(1).max(100),
  timezone: z.string().max(100).refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }),
  items: z.array(entry).max(2000)
});
type Phone = z.infer<typeof phone>;
const call = z.object({ item: entry.refine((item) => z.uuid().safeParse(item.id).success && !item.done) });

export async function registerScheduleRoutes(app: FastifyInstance, { db, config }: { db: Database; config: AppConfig }) {
  function pack(value: unknown) {
    const bytes = Buffer.from(JSON.stringify(value));
    return config.encryptionKey ? encryptPayload(bytes, config.encryptionKey) : encryptWithoutKey(bytes);
  }

  function unpack<T>(value: string): T {
    return JSON.parse(decryptPayload(value, config.encryptionKey).toString('utf8')) as T;
  }

  async function feed(userId: string) {
    const rows = await db.all<{ source_id: string; payload: string }>(
      'SELECT source_id, payload FROM schedule_feeds WHERE user_id = ?', [userId]
    );
    const mobile = rows.find((row) => row.source_id === 'mobile');
    const plan = mobile ? unpack<Phone>(mobile.payload) : { timezone: null, items: [] };
    const items = [
      ...plan.items.map((item) => ({ ...item, source: 'mobile' })),
      ...rows.filter((row) => row.source_id !== 'mobile').map((row) => ({ ...unpack<Entry>(row.payload), source: 'call' }))
    ];
    return { account_id: userId, timezone: plan.timezone, items };
  }

  app.get('/api/v1/schedule', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (user) return feed(user.id);
  });

  app.post('/api/v1/schedule/mobile', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = phone.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ detail: 'The phone schedule contains invalid entries or dates.' });
    if (parsed.data.account_id !== user.id) return reply.code(403).send({ detail: 'The phone is signed in to a different account.' });
    const payload = pack(parsed.data);
    if (Buffer.byteLength(payload) > config.snapshotMaxBytes) {
      return reply.code(413).send({ detail: 'The phone schedule exceeds the server size limit.' });
    }
    await db.run(
      `INSERT INTO schedule_feeds (user_id, source_id, payload) VALUES (?, ?, ?)
       ON CONFLICT (user_id, source_id) DO UPDATE SET payload = excluded.payload`, [user.id, 'mobile', payload]
    );
    return feed(user.id);
  });

  app.post('/api/v1/schedule/call', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = call.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ detail: 'The call entry contains invalid fields or dates.' });
    const item = parsed.data.item;
    await db.run(
      `INSERT INTO schedule_feeds (user_id, source_id, payload) VALUES (?, ?, ?)
       ON CONFLICT (user_id, source_id) DO NOTHING`, [user.id, item.id, pack(item)]
    );
    return reply.code(204).send();
  });

  app.get('/schedule', async (_request, reply) => reply
    .header('Cache-Control', 'no-store')
    .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
    .type('text/html; charset=utf-8').send(scheduleHtml));
  app.get('/schedule.js', async (_request, reply) => reply.type('application/javascript; charset=utf-8').send(scheduleScript));
}
