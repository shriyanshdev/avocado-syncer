import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/application.js';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/index.js';

const dir = mkdtempSync(join(tmpdir(), 'avocado-smoke-'));
const config = loadConfig({
  ENVIRONMENT: 'test',
  VERSION: '1.0.0',
  DATABASE_URL: `sqlite://${join(dir, 'smoke.db')}`,
  DB_AUTO_CREATE: 'true',
  SECRET_KEY: 'smoke-secret-key-0123456789-0123456789',
  ENCRYPTION_KEY: 'smoke-encryption-key-0123456789-0123',
  RATE_LIMIT_PER_MINUTE: '1000',
  KEEP_SYNC_SNAPSHOTS: '20',
  SNAPSHOT_MAX_BYTES: '8388608'
});

const db = await createDatabase(config.databaseUrl);
const app = await buildApp({ config, database: db, logger: false });

try {
  const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
  assert.equal(health.statusCode, 200);

  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: `smoke-${Date.now()}@example.com`, password: 'smoke-password-123' }
  });
  assert.equal(registered.statusCode, 201);
  const session = registered.json() as { access_token: string };
  const headers = { authorization: `Bearer ${session.access_token}` };

  const payload = {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    user: { name: 'Smoke', timezone: 'UTC' },
    settings: { stt_provider: 'elevenlabs', llm_provider: 'openai' },
    conversations: [{ id: 'c1', title: 'Smoke call', transcript: [] }],
    tasks: [],
    meetings: [],
    reminders: [],
    followups: [],
    contacts: []
  };

  const pushed = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers,
    payload: { payload, device: { platform: 'smoke' } }
  });
  assert.equal(pushed.statusCode, 201);
  const id = pushed.json().id as string;

  const latest = await app.inject({ method: 'GET', url: '/api/v1/sync/latest', headers });
  assert.equal(latest.statusCode, 200);
  assert.equal(latest.json().id, id);

  const diff = await app.inject({ method: 'GET', url: `/api/v1/sync/snapshots/${id}/diff`, headers });
  assert.equal(diff.statusCode, 200);

  console.log('Backend smoke passed: health, auth, encrypted snapshot, latest, diff.');
} finally {
  await app.close();
  await db.close();
  rmSync(dir, { recursive: true, force: true });
}
