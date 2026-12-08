import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodError } from 'zod';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { requireUser } from '../lib/auth.js';
import { writeAudit } from '../lib/audit.js';
import {
  SnapshotTooLargeError,
  deleteSnapshot,
  getSnapshot,
  latestSnapshot,
  listSnapshots,
  pushSnapshot,
  snapshotDiff
} from '../lib/snapshots.js';

const pushSchema = z.object({
  payload: z.record(z.string(), z.unknown()),
  device: z
    .object({
      platform: z.string().max(60).optional(),
      app_version: z.string().max(60).optional(),
      name: z.string().max(120).optional()
    })
    .optional(),
  client_version: z.string().max(60).optional()
});

function invalid(reply: FastifyReply, error: ZodError): FastifyReply {
  const detail = error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
  return reply.code(400).send({ detail });
}

export async function registerSyncRoutes(app: FastifyInstance, deps: { db: Database; config: AppConfig }) {
  const { db, config } = deps;

  app.post('/api/v1/sync/push', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = pushSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);

    try {
      const snapshot = await pushSnapshot(db, config, {
        userId: user.id,
        payload: parsed.data.payload,
        device: parsed.data.device,
        clientVersion: parsed.data.client_version
      });
      await writeAudit(db, {
        userId: user.id,
        action: 'sync.push',
        ip: request.ip,
        metadata: {
          snapshot_id: snapshot.id,
          size_bytes: snapshot.size_bytes,
          checksum: snapshot.checksum,
          schema_version: snapshot.schema_version
        }
      });
      return reply.code(201).send(snapshot);
    } catch (error) {
      if (error instanceof SnapshotTooLargeError) {
        return reply.code(413).send({ detail: error.message });
      }
      if (error instanceof Error && error.message.includes('must be a JSON object')) {
        return reply.code(400).send({ detail: error.message });
      }
      throw error;
    }
  });

  app.get('/api/v1/sync/snapshots', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const snapshots = await listSnapshots(db, user.id);
    return { snapshots };
  });

  app.get('/api/v1/sync/latest', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const snapshot = await latestSnapshot(db, config, user.id);
    if (!snapshot) return reply.code(404).send({ detail: 'No snapshots have been synced yet.' });
    return snapshot;
  });

  app.get<{ Params: { id: string } }>('/api/v1/sync/snapshots/:id', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const snapshot = await getSnapshot(db, config, user.id, request.params.id);
    if (!snapshot) return reply.code(404).send({ detail: 'Snapshot not found.' });
    return snapshot;
  });

  app.get<{ Params: { id: string }; Querystring: { against?: string } }>(
    '/api/v1/sync/snapshots/:id/diff',
    async (request, reply) => {
      const user = await requireUser(request, reply, db, config);
      if (!user) return;
      const against = request.query.against;
      const diff = await snapshotDiff(db, config, user.id, request.params.id, against);
      if (!diff) return reply.code(404).send({ detail: 'Snapshot not found.' });
      return diff;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/v1/sync/snapshots/:id', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const removed = await deleteSnapshot(db, user.id, request.params.id);
    if (!removed) return reply.code(404).send({ detail: 'Snapshot not found.' });
    await writeAudit(db, {
      userId: user.id,
      action: 'sync.delete',
      ip: request.ip,
      metadata: { snapshot_id: request.params.id }
    });
    return reply.code(204).send();
  });
}
