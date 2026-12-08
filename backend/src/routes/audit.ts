import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { requireUser } from '../lib/auth.js';
import { auditView, type AuditRow } from '../lib/audit.js';

export async function registerAuditRoutes(app: FastifyInstance, deps: { db: Database; config: AppConfig }) {
  const { db, config } = deps;

  app.get<{ Querystring: { limit?: string } }>('/api/v1/audit', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const requested = Number(request.query.limit ?? 50);
    const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, Math.trunc(requested))) : 50;
    const rows = await db.all<AuditRow>(
      'SELECT * FROM audit_events WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
      [user.id, limit]
    );
    return { events: rows.map(auditView) };
  });
}
