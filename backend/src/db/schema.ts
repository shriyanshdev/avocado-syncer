import type { Database } from './index.js';

/**
 * Portable, idempotent schema. The subset of SQL used here works on both
 * SQLite (development/tests) and PostgreSQL (production), which keeps local
 * setup dependency-free without giving production a different schema.
 */
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS refresh_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    replaced_by TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS google_identities (
    subject TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS android_google_grants (
    code_hash TEXT PRIMARY KEY,
    code_challenge TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_refresh_hash ON refresh_tokens (token_hash)`,
  `CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    checksum TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    encrypted INTEGER NOT NULL,
    device_json TEXT NOT NULL,
    payload TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_user_created ON snapshots (user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS schedule_feeds (
    user_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, source_id)
  )`,
  `CREATE TABLE IF NOT EXISTS schedule_delivery (
    user_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (user_id, source_id),
    UNIQUE (user_id, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    action TEXT NOT NULL,
    ip TEXT,
    metadata_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_user_created ON audit_events (user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`
];

export const SCHEMA_VERSION = 6;

export async function ensureSchema(db: Database): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) {
    await db.exec(statement);
  }
  await db.run(
    `INSERT INTO schema_meta (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    ['schema_version', String(SCHEMA_VERSION)]
  );
}
