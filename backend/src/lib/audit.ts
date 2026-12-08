import { randomUUID } from 'node:crypto';
import type { Database } from '../db/index.js';

export interface AuditInput {
  userId?: string | null;
  action: string;
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

export async function writeAudit(db: Database, input: AuditInput): Promise<void> {
  try {
    await db.run(
      `INSERT INTO audit_events (id, user_id, action, ip, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        input.userId ?? null,
        input.action,
        input.ip ?? null,
        JSON.stringify(input.metadata ?? {}),
        new Date().toISOString()
      ]
    );
  } catch {
    // Audit failures must never take down a request.
  }
}

export interface AuditRow {
  id: string;
  user_id: string | null;
  action: string;
  ip: string | null;
  metadata_json: string;
  created_at: string;
}

export function auditView(row: AuditRow): Record<string, unknown> {
  let metadata: unknown = {};
  try {
    metadata = JSON.parse(row.metadata_json);
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    action: row.action,
    ip: row.ip,
    metadata,
    created_at: row.created_at
  };
}
