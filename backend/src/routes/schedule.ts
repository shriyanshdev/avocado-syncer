import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { requireUser } from '../lib/auth.js';
import { decryptPayload, encryptPayload, encryptWithoutKey } from '../lib/crypto.js';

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

  async function feed(userId: string, cursor = '') {
    const mobile = await db.get<{ payload: string }>(
      'SELECT payload FROM schedule_feeds WHERE user_id = ? AND source_id = ?', [userId, 'mobile']
    );
    const plan = mobile ? unpack<Phone>(mobile.payload) : { timezone: null, items: [] };
    const offset = cursor.startsWith('m:') ? Number(cursor.slice(2)) : cursor ? plan.items.length : 0;
    const items = plan.items.slice(offset, offset + 100).map((item) => ({ ...item, source: 'mobile' as const }));
    if (offset + items.length < plan.items.length) {
      return { account_id: userId, timezone: plan.timezone, items, next_cursor: `m:${offset + items.length}` };
    }
    const after = cursor.startsWith('c:') ? cursor.slice(2) : '';
    const remaining = 100 - items.length;
    const rows = await db.all<{ source_id: string; payload: string }>(
      'SELECT source_id, payload FROM schedule_feeds WHERE user_id = ? AND source_id <> ? AND source_id > ? ORDER BY source_id LIMIT ?',
      [userId, 'mobile', after, remaining + 1]
    );
    const calls = rows.slice(0, remaining).map((row) => ({ ...unpack<Entry>(row.payload), source: 'call' as const }));
    const next = rows.length > remaining ? `c:${calls.length ? rows[remaining - 1]!.source_id : after}` : null;
    return { account_id: userId, timezone: plan.timezone, items: [...items, ...calls], ...(next !== null ? { next_cursor: next } : {}) };
  }

  const query = z.object({ paged: z.literal('1').optional(), cursor: z.string().regex(/^(?:m:(?:0|[1-9]\d{0,3})|c:(?:[0-9a-f-]{36})?)$/i).optional() });
  app.get<{ Querystring: { paged?: string; cursor?: string } }>('/api/v1/schedule', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = query.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ detail: 'Invalid schedule cursor.' });
    const page = await feed(user.id, parsed.data.cursor);
    if (!parsed.data.paged && page.next_cursor !== undefined) return reply.code(413).send({ detail: 'Schedule is too large. Update your app to load it in pages.' });
    return page;
  });

  const changesQuery = z.object({
    cursor: z.string().regex(/^[1-9]\d{0,9}:[0-9a-f-]{36}$/i).optional()
  });
  app.get('/api/v1/schedule/calls', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = changesQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ detail: 'Invalid call schedule cursor.' });
    await db.indexScheduleCalls(user.id);
    const cursor = parsed.data.cursor;
    const [revisionText, sourceId] = cursor?.split(':') ?? [];
    const revision = Number(revisionText ?? 0);
    const anchor = sourceId && revision <= 2147483647 ? await db.get(
      'SELECT 1 FROM schedule_delivery WHERE user_id = ? AND revision = ? AND source_id = ?',
      [user.id, revision, sourceId]
    ) : null;
    const reset = !anchor;
    const rows = await db.all<{ revision: number; source_id: string; payload: string }>(
      `SELECT delivery.revision, delivery.source_id, feed.payload
       FROM schedule_delivery AS delivery
       JOIN schedule_feeds AS feed ON feed.user_id = delivery.user_id AND feed.source_id = delivery.source_id
       WHERE delivery.user_id = ? AND delivery.revision > ?
       ORDER BY delivery.revision LIMIT 101`,
      [user.id, reset ? 0 : revision]
    );
    const page = rows.slice(0, 100);
    const last = page.at(-1);
    reply.header('Cache-Control', 'no-store');
    return {
      account_id: user.id,
      reset,
      items: page.map((row) => ({ ...unpack<Entry>(row.payload), source: 'call' })),
      cursor: last ? `${last.revision}:${last.source_id}` : reset ? null : cursor,
      has_more: rows.length > page.length
    };
  });

  app.post('/api/v1/schedule/mobile', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsedQuery = query.extend({ ack: z.literal('1').optional() }).safeParse(request.query);
    if (!parsedQuery.success) return reply.code(400).send({ detail: 'Invalid schedule query.' });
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
    if (parsedQuery.data.ack) return reply.code(204).send();
    const page = await feed(user.id);
    if (!parsedQuery.data.paged && page.next_cursor !== undefined) return reply.code(413).send({ detail: 'Schedule saved. Update your app to load it in pages.' });
    return page;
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

}
