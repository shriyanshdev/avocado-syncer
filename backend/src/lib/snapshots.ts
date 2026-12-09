import { randomUUID } from 'node:crypto';
import type { Database } from '../db/index.js';
import type { AppConfig } from '../config.js';
import {
  decryptPayload,
  encryptPayload,
  encryptWithoutKey,
  isEncrypted,
  sha256,
  stableJson
} from './crypto.js';
import { sanitizeDevice, sanitizeSnapshot } from './sanitize.js';
import { diffSnapshots, type SnapshotChange } from './diff.js';

export interface SnapshotRow {
  id: string;
  user_id: string;
  created_at: string;
  size_bytes: number;
  checksum: string;
  schema_version: number;
  encrypted: number;
  device_json: string;
  payload: string;
}

export interface SnapshotMetadata {
  id: string;
  created_at: string;
  size_bytes: number;
  checksum: string;
  schema_version: number;
  encrypted: boolean;
  device: Record<string, string>;
}

export interface SnapshotDetail extends SnapshotMetadata {
  payload: unknown;
}

export class SnapshotTooLargeError extends Error {}

export function metadata(row: Omit<SnapshotRow, 'payload'>): SnapshotMetadata {
  let device: Record<string, string> = {};
  try {
    const parsed: unknown = JSON.parse(row.device_json);
    if (parsed && typeof parsed === 'object') device = parsed as Record<string, string>;
  } catch {
    device = {};
  }
  return {
    id: row.id,
    created_at: row.created_at,
    size_bytes: Number(row.size_bytes),
    checksum: row.checksum,
    schema_version: Number(row.schema_version),
    encrypted: Boolean(row.encrypted),
    device
  };
}

export function detail(row: SnapshotRow, config: AppConfig): SnapshotDetail {
  const plaintext = decryptPayload(row.payload, config.encryptionKey || null);
  return { ...metadata(row), payload: JSON.parse(plaintext.toString('utf8')) as unknown };
}

export async function pushSnapshot(
  db: Database,
  config: AppConfig,
  input: {
    userId: string;
    payload: unknown;
    device?: unknown;
    clientVersion?: string | null;
  }
): Promise<SnapshotMetadata> {
  const sanitized = sanitizeSnapshot(input.payload);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    throw new Error('Snapshot payload must be a JSON object.');
  }
  const json = stableJson(sanitized);
  const bytes = Buffer.from(json, 'utf8');
  if (bytes.byteLength > config.snapshotMaxBytes) {
    throw new SnapshotTooLargeError(
      `Snapshot is ${bytes.byteLength} bytes; the limit is ${config.snapshotMaxBytes} bytes.`
    );
  }

  const schemaVersionRaw = (sanitized as Record<string, unknown>).schema_version;
  const schemaVersion =
    typeof schemaVersionRaw === 'number' && Number.isFinite(schemaVersionRaw)
      ? Math.max(1, Math.trunc(schemaVersionRaw))
      : 1;
  const device = sanitizeDevice(input.device);
  if (input.clientVersion) device.client_version = String(input.clientVersion).slice(0, 60);

  const checksum = sha256(bytes);
  const encrypted = Boolean(config.encryptionKey);
  const stored = encrypted ? encryptPayload(bytes, config.encryptionKey) : encryptWithoutKey(bytes);
  const row: SnapshotRow = {
    id: randomUUID(),
    user_id: input.userId,
    created_at: new Date().toISOString(),
    size_bytes: bytes.byteLength,
    checksum,
    schema_version: schemaVersion,
    encrypted: encrypted ? 1 : 0,
    device_json: JSON.stringify(device),
    payload: stored
  };

  await db.run(
    `INSERT INTO snapshots
      (id, user_id, created_at, size_bytes, checksum, schema_version, encrypted, device_json, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.user_id,
      row.created_at,
      row.size_bytes,
      row.checksum,
      row.schema_version,
      row.encrypted,
      row.device_json,
      row.payload
    ]
  );

  await trimSnapshots(db, input.userId, config.keepSnapshots);
  return metadata(row);
}

export async function trimSnapshots(db: Database, userId: string, keep: number): Promise<void> {
  await db.run(
    `DELETE FROM snapshots
     WHERE user_id = ?
       AND id NOT IN (
         SELECT id FROM snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
       )`,
    [userId, userId, keep]
  );
}

export async function listSnapshots(db: Database, userId: string): Promise<SnapshotMetadata[]> {
  const rows = await db.all<Omit<SnapshotRow, 'payload'>>(
    `SELECT id, user_id, created_at, size_bytes, checksum, schema_version, encrypted, device_json
     FROM snapshots WHERE user_id = ? ORDER BY created_at DESC`,
    [userId]
  );
  return rows.map(metadata);
}

export async function latestSnapshot(
  db: Database,
  config: AppConfig,
  userId: string
): Promise<SnapshotDetail | null> {
  const row = await db.get<SnapshotRow>(
    'SELECT * FROM snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    [userId]
  );
  return row ? detail(row, config) : null;
}

export async function getSnapshot(
  db: Database,
  config: AppConfig,
  userId: string,
  id: string
): Promise<SnapshotDetail | null> {
  const row = await db.get<SnapshotRow>('SELECT * FROM snapshots WHERE id = ? AND user_id = ?', [id, userId]);
  return row ? detail(row, config) : null;
}

export async function previousSnapshot(
  db: Database,
  config: AppConfig,
  userId: string,
  id: string,
  against?: string
): Promise<SnapshotDetail | null> {
  if (against) {
    return getSnapshot(db, config, userId, against);
  }
  const target = await db.get<SnapshotRow>('SELECT * FROM snapshots WHERE id = ? AND user_id = ?', [id, userId]);
  if (!target) return null;
  const row = await db.get<SnapshotRow>(
    `SELECT * FROM snapshots
     WHERE user_id = ? AND id <> ? AND created_at <= ?
     ORDER BY created_at DESC LIMIT 1`,
    [userId, id, target.created_at]
  );
  return row ? detail(row, config) : null;
}

export async function snapshotDiff(
  db: Database,
  config: AppConfig,
  userId: string,
  id: string,
  against?: string
): Promise<
  | {
      from: SnapshotMetadata | null;
      to: SnapshotMetadata;
      changes: SnapshotChange[];
    }
  | null
> {
  const target = await getSnapshot(db, config, userId, id);
  if (!target) return null;
  const previous = await previousSnapshot(db, config, userId, id, against);
  if (against && !previous) return null;
  const changes = diffSnapshots(previous?.payload ?? {}, target.payload);
  return {
    from: previous ? stripPayload(previous) : null,
    to: stripPayload(target),
    changes
  };
}

function stripPayload(detailValue: SnapshotDetail): SnapshotMetadata {
  const { payload: _payload, ...rest } = detailValue;
  return rest;
}

export async function deleteSnapshot(db: Database, userId: string, id: string): Promise<boolean> {
  const row = await db.get<{ id: string }>('SELECT id FROM snapshots WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) return false;
  await db.run('DELETE FROM snapshots WHERE id = ? AND user_id = ?', [id, userId]);
  return true;
}

export { isEncrypted };
