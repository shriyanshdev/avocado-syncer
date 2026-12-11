import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp } from '../src/application.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { createDatabase, type Database } from '../src/db/index.js';

const workDir = mkdtempSync(join(tmpdir(), 'avocado-api-'));
let app: FastifyInstance;
let db: Database;
let config: AppConfig;
let counter = 0;

test('Google sign-in creates new accounts and requires an explicit link for existing accounts', async (context) => {
  const googleClientId = 'test.apps.googleusercontent.com';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const key = { ...(await exportJWK(publicKey)), kid: 'test-google-key', alg: 'RS256' };
  context.mock.method(globalThis, 'fetch', async (url: unknown) => {
    assert.equal(String(url), 'https://www.googleapis.com/oauth2/v3/certs');
    return Response.json({ keys: [key] });
  });
  const googleApp = await buildApp({ config: { ...testConfig(), databaseUrl: 'sqlite://:memory:', googleClientId }, logger: false });
  context.after(() => googleApp.close());

  const email = 'google-link@example.test';
  const registered = await googleApp.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'password-for-test-only' } });
  assert.equal(registered.statusCode, 201);
  const session = registered.json();
  const url = '/api/v1/auth/google';
  const challenge = await googleApp.inject({ url });
  const { nonce } = challenge.json();
  const cookie = String(challenge.headers['set-cookie']);
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  const issue = (tokenNonce: string, audience = googleClientId, accountEmail = email, subject = 'stable-google-account-id') =>
    new SignJWT({ nonce: tokenNonce, email: accountEmail, email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: key.kid }).setIssuer('https://accounts.google.com')
    .setSubject(subject).setAudience(audience).setIssuedAt().setExpirationTime('10m').sign(privateKey);
  const submit = (credential: string, authorization?: string, androidChallenge?: string) => googleApp.inject({
    method: 'POST', url, payload: { credential, android_challenge: androidChallenge },
    headers: { cookie: cookie.split(';')[0], ...(authorization ? { authorization } : {}) }
  });

  const credential = await issue(nonce);
  assert.equal((await submit(await issue('different-nonce'))).statusCode, 400);
  assert.equal((await submit(await issue(nonce, 'another.apps.googleusercontent.com'))).statusCode, 400);
  assert.equal((await submit(credential)).statusCode, 409);
  assert.equal((await submit(credential, `Bearer ${session.access_token}`)).statusCode, 204);
  const signedIn = await submit(credential);
  assert.equal(signedIn.statusCode, 200);
  assert.equal(signedIn.json().user.id, session.user.id);

  const newEmail = 'google-first@example.test';
  const newCredential = await issue(nonce, googleClientId, newEmail, 'new-google-account-id');
  const [first, retry] = await Promise.all([submit(newCredential), submit(newCredential)]);
  assert.equal(first.statusCode, 200);
  assert.equal(retry.statusCode, 200);
  const newSession = first.json();
  assert.equal(newSession.user.email, newEmail);
  assert.equal(newSession.needs_password, true);
  assert.equal(retry.json().user.id, newSession.user.id);
  const newPassword = 'new-device-password';
  const setPassword = () => googleApp.inject({ method: 'POST', url: '/api/v1/auth/set-password',
    headers: { authorization: `Bearer ${newSession.access_token}` }, payload: { new_password: newPassword } });
  assert.equal((await setPassword()).statusCode, 204);
  assert.equal((await setPassword()).statusCode, 401);
  const passwordLogin = await googleApp.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: newEmail, password: newPassword } });
  assert.equal(passwordLogin.statusCode, 200);
  assert.equal(passwordLogin.json().user.id, newSession.user.id);
  assert.equal((await submit(newCredential)).json().needs_password, undefined);

  const verifier = 'a'.repeat(64);
  const androidChallenge = createHash('sha256').update(verifier).digest('hex');
  const grant = await submit(newCredential, undefined, androidChallenge);
  assert.equal(grant.statusCode, 200);
  assert.deepEqual(Object.keys(grant.json()), ['code']);
  const exchange = (input: string) => googleApp.inject({
    method: 'POST', url: '/api/v1/auth/google/android/exchange', payload: { code: grant.json().code, verifier: input }
  });
  assert.equal((await exchange('b'.repeat(64))).statusCode, 400);
  const androidSession = await exchange(verifier);
  assert.equal(androidSession.statusCode, 200);
  assert.equal(androidSession.json().user.id, newSession.user.id);
  assert.equal((await exchange(verifier)).statusCode, 400);
});

function testConfig(): AppConfig {
  return loadConfig({
    ENVIRONMENT: 'test',
    VERSION: '1.0.0',
    HOST: '127.0.0.1',
    PORT: '8000',
    DATABASE_URL: process.env.AVOCADO_TEST_DATABASE_URL || `sqlite://${join(workDir, 'test.db')}`,
    DB_AUTO_CREATE: 'true',
    SECRET_KEY: 'test-secret-key-0123456789-0123456789-abcdef',
    ENCRYPTION_KEY: 'test-encryption-key-0123456789-abcdef',
    ACCESS_TOKEN_MINUTES: '15',
    REFRESH_TOKEN_DAYS: '30',
    KEEP_SYNC_SNAPSHOTS: '3',
    SNAPSHOT_MAX_BYTES: String(200_000),
    RATE_LIMIT_PER_MINUTE: '100000',
    CORS_ORIGINS: 'http://localhost:8081'
  });
}

before(async () => {
  config = testConfig();
  db = await createDatabase(config.databaseUrl);
  app = await buildApp({ config, database: db, logger: false });
  await app.ready();
});

after(async () => {
  if (app) await app.close();
  if (db) await db.close();
  rmSync(workDir, { recursive: true, force: true });
});

interface Session {
  access_token: string;
  refresh_token: string;
  user: { id: string; email: string; display_name: string | null };
}

async function createAccount(password = 'correct-horse-battery'): Promise<Session> {
  const email = `user${++counter}-${Date.now()}@example.com`;
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password, display_name: 'Avocado Tester' }
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as Session;
}

function auth(session: Session): Record<string, string> {
  return { authorization: `Bearer ${session.access_token}` };
}

test('the schedule feed keeps phone edits and confirmed call entries scoped to the signed-in account', async () => {
  const owner = await createAccount();
  const other = await createAccount();
  const base = '/api/v1/schedule';
  const get = (session: Session) => app.inject({ url: base, headers: auth(session) });
  const post = (path: string, session: Session, payload: object) =>
    app.inject({ method: 'POST', url: base + path, headers: auth(session), payload });
  const mobile = { id: 'task-1', kind: 'task', title: 'Send invoice', detail: '', start: null, end: null, done: false };
  const call = { ...mobile, id: randomUUID(), kind: 'meeting', title: 'Budget review',
    start: '2026-12-08T14:00:00Z', end: '2026-12-08T15:00:00Z' };
  const phone = { account_id: owner.user.id, timezone: 'Asia/Kolkata', items: [mobile] };

  assert.equal((await app.inject({ url: base })).statusCode, 401);
  assert.equal((await post('/mobile', other, phone)).statusCode, 403);
  assert.equal((await post('/mobile', owner, phone)).statusCode, 200);
  assert.equal((await post('/call', owner, { item: { ...call, end: call.start } })).statusCode, 400);
  assert.equal((await post('/call', owner, { item: call })).statusCode, 204);
  assert.equal((await post('/call', owner, { item: { ...call, title: 'Duplicate retry' } })).statusCode, 204);
  assert.deepEqual((await get(owner)).json(), {
    account_id: owner.user.id,
    timezone: 'Asia/Kolkata',
    items: [{ ...mobile, source: 'mobile' }, { ...call, source: 'call' }]
  });
  assert.deepEqual((await get(other)).json().items, []);
  assert.equal((await post('/mobile', owner, { ...phone, items: [] })).statusCode, 200);
  assert.deepEqual((await get(owner)).json().items, [{ ...call, source: 'call' }]);
  assert.match((await app.inject({ url: '/schedule' })).body, /Avocado Sync/);
});

test('large schedules are paged without losing call entries', async () => {
  const session = await createAccount();
  const item = { kind: 'task', title: 'Follow up', detail: '', start: null, end: null, done: false };
  const ids = Array.from({ length: 205 }, () => randomUUID());
  for (const id of ids) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/schedule/call', headers: auth(session), payload: { item: { ...item, id } } });
    assert.equal(response.statusCode, 204);
  }
  const mobileIds = Array.from({ length: 101 }, (_, index) => `mobile-${index}`);
  const push = await app.inject({ method: 'POST', url: '/api/v1/schedule/mobile?paged=1', headers: auth(session),
    payload: { account_id: session.user.id, timezone: 'UTC', items: mobileIds.map((id) => ({ ...item, id })) } });
  assert.equal(push.statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/schedule', headers: auth(session) })).statusCode, 413);
  const found: string[] = [];
  let cursor = '';
  do {
    const response = await app.inject({ url: '/api/v1/schedule?paged=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), headers: auth(session) });
    assert.equal(response.statusCode, 200);
    const page = response.json();
    assert.ok(page.items.length <= 100);
    found.push(...page.items.map((entry: { id: string }) => entry.id));
    cursor = page.next_cursor || '';
  } while (cursor);
  assert.deepEqual(found.sort(), [...ids, ...mobileIds].sort());
  const delivered: string[] = [];
  let checkpoint: string | null = null;
  for (let index = 0; index < 3; index++) {
    const suffix = checkpoint ? '?cursor=' + encodeURIComponent(checkpoint) : '';
    const response = await app.inject({ url: '/api/v1/schedule/calls' + suffix, headers: auth(session) });
    assert.equal(response.statusCode, 200);
    const page = response.json();
    assert.equal(page.has_more, index < 2);
    assert.ok(page.items.length <= 100);
    delivered.push(...page.items.map((entry: { id: string }) => entry.id));
    checkpoint = page.cursor;
  }
  assert.deepEqual(delivered.sort(), ids.sort());
});

test('call changes resume after a cursor and survive retries and concurrent readers', async () => {
  const owner = await createAccount();
  const other = await createAccount();
  const base = '/api/v1/schedule';
  const item = { kind: 'task', title: 'Call follow-up', detail: '', start: null, end: null, done: false };
  const highId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const lowId = '00000000-0000-4000-8000-000000000001';
  const post = (id: string) => app.inject({ method: 'POST', url: base + '/call', headers: auth(owner), payload: { item: { ...item, id } } });
  const get = async (session: Session, cursor?: string) => {
    const url = base + '/calls' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
    const response = await app.inject({ url, headers: auth(session) });
    assert.equal(response.statusCode, 200);
    return response.json();
  };
  assert.equal((await app.inject({ url: base + '/calls' })).statusCode, 401);
  assert.equal((await post(highId)).statusCode, 204);
  const initial = await get(owner);
  assert.equal(initial.reset, true);
  assert.equal(initial.items[0].id, highId);
  assert.equal((await post(lowId)).statusCode, 204);
  assert.equal((await post(lowId)).statusCode, 204);
  const [left, right] = await Promise.all([get(owner, initial.cursor), get(owner, initial.cursor)]);
  assert.deepEqual(left, right);
  assert.equal(left.reset, false);
  assert.deepEqual(left.items, [{ ...item, id: lowId, source: 'call' }]);
  assert.deepEqual((await get(owner, left.cursor)).items, []);
  assert.equal((await get(owner, '99:' + highId)).reset, true);
  const foreign = await get(other, left.cursor);
  assert.equal(foreign.reset, true);
  assert.deepEqual(foreign.items, []);

  const plan = { account_id: owner.user.id, timezone: 'UTC', items: [{ ...item, id: 'phone-task' }] };
  const push = (query: string, payload: typeof plan) => app.inject({ method: 'POST', url: base + '/mobile?' + query, headers: auth(owner), payload });
  assert.equal((await push('ack=1', plan)).statusCode, 204);
  assert.equal((await push('ack=invalid', { ...plan, items: [] })).statusCode, 400);
  const legacy = await app.inject({ url: base, headers: auth(owner) });
  assert.ok(legacy.json().items.some((entry: { id: string }) => entry.id === 'phone-task'));
});

test('the dashboard shell is public while sync data requires an account', async () => {
  const root = await app.inject({ url: '/' });
  assert.equal(root.statusCode, 200);
  assert.match(root.body, /Explore the demo/);
  assert.match(root.headers['content-security-policy'] as string, /script-src 'self'/);
  assert.equal(root.headers['cache-control'], 'no-store');
  assert.equal((await app.inject({ url: '/avocado.js' })).statusCode, 200);
  assert.equal((await app.inject({ url: '/avocado.html' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/v1/sync/snapshots' })).statusCode, 401);
});

test('Vercel requires Postgres and secrets and keeps API responses under the hosted budget', async () => {
  assert.throws(() => loadConfig({ VERCEL: '1' }), /PostgreSQL/);
  const environment = { VERCEL: '1', DATABASE_URL: 'postgresql://placeholder/avocado' };
  assert.throws(() => loadConfig(environment), /SECRET_KEY/);
  const hostedConfig = loadConfig({
    ...environment, SECRET_KEY: config.secretKey, ENCRYPTION_KEY: config.encryptionKey
  });
  assert.equal(hostedConfig.environment, 'production');
  assert.equal(hostedConfig.dbAutoCreate, false);
  assert.equal(hostedConfig.snapshotMaxBytes, 4_000_000);
  assert.equal(hostedConfig.apiResponseMaxBytes, 4_100_000);

  const hosted = await buildApp({ config: { ...hostedConfig, apiResponseMaxBytes: 100 }, database: db, logger: false });
  hosted.get('/api/v1/test-large-result', async () => ({ transcript: 'x'.repeat(120) }));
  try {
    const oversized = await hosted.inject('/api/v1/test-large-result');
    assert.equal(oversized.statusCode, 413);
    assert.match(oversized.json().detail, /too large/);
  } finally {
    await hosted.close();
  }
});

function snapshotPayload(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    user: { name: 'Avocado Tester', timezone: 'Europe/London' },
    settings: { stt_provider: 'elevenlabs', llm_provider: 'openai', llm_model: 'gpt-4.1-mini' },
    conversations: [
      {
        id: 'c1',
        title: 'Lunch with Maya',
        source: 'call',
        started_at: '2026-01-02T10:00:00Z',
        transcript: [{ id: 'm1', speaker: 'Maya', text: 'I will send the deck on Friday.', at: '2026-01-02T10:01:00Z' }]
      }
    ],
    suggestions: [],
    tasks: [{ id: 't1', title: 'Send deck', due_at: '2026-01-05T17:00:00Z', status: 'open' }],
    meetings: [],
    reminders: [],
    followups: [],
    contacts: [],
    assistant_messages: [],
    ...overrides
  };
}

async function push(session: Session, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: auth(session),
    payload: { payload, device: { platform: 'android', app_version: '1.0.0', name: 'Pixel' }, client_version: '1.0.0' }
  });
}

test('health and readiness report version and database status', async () => {
  const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'ok', environment: 'test', version: '1.0.0' });

  const ready = await app.inject({ method: 'GET', url: '/api/v1/ready' });
  assert.equal(ready.statusCode, 200);
  assert.equal(ready.json().status, 'ok');

  const docs = await app.inject({ method: 'GET', url: '/api/docs' });
  assert.equal(docs.statusCode, 200);
  assert.match(docs.headers['content-type'] as string, /text\/html/);
  assert.match(docs.body, /Avocado Sync API/);

  const openapi = await app.inject({ method: 'GET', url: '/api/docs/json' });
  assert.equal(openapi.statusCode, 200);
  assert.equal(openapi.json().openapi.startsWith('3.'), true);
});

test('responses carry request id and security headers', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/health',
    headers: { 'x-request-id': 'trace-123' }
  });
  assert.equal(response.headers['x-request-id'], 'trace-123');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'DENY');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
});

test('register, login and me use local accounts', async () => {
  const session = await createAccount();
  const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(session) });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().email, session.user.email);

  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: session.user.email, password: 'correct-horse-battery' }
  });
  assert.equal(login.statusCode, 200);
  assert.ok((login.json() as Session).access_token);

  const duplicate = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: session.user.email, password: 'another-password' }
  });
  assert.equal(duplicate.statusCode, 409);
});

test('auth validation rejects bad input and bad credentials', async () => {
  const badEmail = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'not-an-email', password: 'long-enough-password' }
  });
  assert.equal(badEmail.statusCode, 400);
  assert.match(badEmail.json().detail, /email/i);

  const badLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'nobody@example.com', password: 'whatever' }
  });
  assert.equal(badLogin.statusCode, 401);

  const anonymous = await app.inject({ method: 'GET', url: '/api/v1/sync/snapshots' });
  assert.equal(anonymous.statusCode, 401);
});

test('refresh tokens rotate and replay revokes the whole family', async () => {
  const session = await createAccount();
  const first = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    payload: { refresh_token: session.refresh_token }
  });
  assert.equal(first.statusCode, 200);
  const rotated = first.json() as Session;
  assert.notEqual(rotated.refresh_token, session.refresh_token);

  const replay = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    payload: { refresh_token: session.refresh_token }
  });
  assert.equal(replay.statusCode, 401);

  const afterReplay = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    payload: { refresh_token: rotated.refresh_token }
  });
  assert.equal(afterReplay.statusCode, 401);
});

test('concurrent use of a refresh token allows one rotation and revokes the replacement', async () => {
  const session = await createAccount();
  const refresh = () => app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refresh_token: session.refresh_token } });
  const responses = await Promise.all([refresh(), refresh()]);
  assert.deepEqual(responses.map((response) => response.statusCode).sort(), [200, 401]);
  const replacement = responses.find((response) => response.statusCode === 200)!.json().refresh_token;
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refresh_token: replacement } })).statusCode, 401);
});

test('a stale password cannot create a session or overwrite a newer password', async () => {
  const session = await createAccount('old-password-123');
  const old = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [session.user.id]);
  assert.ok(old);
  const now = new Date().toISOString();
  assert.equal(await db.changePassword(session.user.id, old.password_hash, 'new-test-hash', now), true);
  assert.equal(await db.createSessionToken(session.user.id, old.password_hash, randomUUID(), randomUUID(), now, now), false);
  assert.equal(await db.changePassword(session.user.id, old.password_hash, 'overwritten-hash', now), false);
  assert.equal((await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [session.user.id]))?.password_hash, 'new-test-hash');
});

test('concurrent password changes and session creation cannot preserve a stale session', async () => {
  const session = await createAccount();
  const user = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [session.user.id]);
  assert.ok(user);
  const now = new Date().toISOString();
  const tokenId = randomUUID();
  const [first, second, created] = await Promise.all([
    db.changePassword(session.user.id, user.password_hash, 'replacement-hash-a', now),
    db.changePassword(session.user.id, user.password_hash, 'replacement-hash-b', now),
    db.createSessionToken(session.user.id, user.password_hash, tokenId, randomUUID(), '2099-01-01T00:00:00.000Z', now),
  ]);
  assert.equal(Number(first) + Number(second), 1);
  const token = await db.get<{ revoked_at: string | null }>('SELECT revoked_at FROM refresh_tokens WHERE id = ?', [tokenId]);
  if (created) assert.ok(token?.revoked_at);
  else assert.equal(token, null);
});

test('changing the password revokes every refresh token', async () => {
  const session = await createAccount('old-password-123');
  const changed = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/change-password',
    headers: auth(session),
    payload: { current_password: 'old-password-123', new_password: 'new-password-456' }
  });
  assert.equal(changed.statusCode, 204);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(session) })).statusCode, 401);

  const refresh = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    payload: { refresh_token: session.refresh_token }
  });
  assert.equal(refresh.statusCode, 401);

  const oldLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: session.user.email, password: 'old-password-123' }
  });
  assert.equal(oldLogin.statusCode, 401);

  const newLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: session.user.email, password: 'new-password-456' }
  });
  assert.equal(newLogin.statusCode, 200);
});

test('snapshot push, latest, list and delete', async () => {
  const session = await createAccount();
  const recording = {
    id: 'recording-1',
    title: 'Lunch with Maya',
    source: 'recording',
    started_at: '2026-01-02T10:00:00Z',
    duration_sec: 125,
    caller_name: 'Maya',
    caller_phone: '+12025550100',
    participants: ['Maya', 'Me'],
    summary: 'Maya will send the deck.',
    transcript: [{ id: 'm1', speaker: 'Maya', text: 'I will send the deck.', at: '2026-01-02T10:01:00Z' }]
  };
  const pushed = await push(session, snapshotPayload({ conversations: [recording] }));
  assert.equal(pushed.statusCode, 201, pushed.body);
  const meta = pushed.json();
  assert.ok(meta.id);
  assert.equal(meta.encrypted, true);

  const latest = await app.inject({ method: 'GET', url: '/api/v1/sync/latest', headers: auth(session) });
  assert.equal(latest.statusCode, 200);
  const detail = latest.json();
  assert.equal(detail.id, meta.id);
  assert.deepEqual(detail.payload.conversations, [recording]);
  assert.deepEqual(detail.device, {
    platform: 'android',
    app_version: '1.0.0',
    name: 'Pixel',
    client_version: '1.0.0'
  });

  const list = await app.inject({ method: 'GET', url: '/api/v1/sync/snapshots', headers: auth(session) });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().snapshots.length, 1);

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/v1/sync/snapshots/${meta.id}`,
    headers: auth(session)
  });
  assert.equal(removed.statusCode, 204);

  const empty = await app.inject({ method: 'GET', url: '/api/v1/sync/latest', headers: auth(session) });
  assert.equal(empty.statusCode, 404);
});

test('snapshots are encrypted at rest and credentials are stripped', async () => {
  const session = await createAccount();
  const payload = snapshotPayload({
    settings: {
      stt_provider: 'elevenlabs',
      llm_provider: 'openai',
      openai_api_key: 'sk-live-should-never-be-stored',
      password: 'hunter2'
    },
    nested: { refresh_token: 'secret-token', note: 'keep me' }
  });
  const pushed = await push(session, payload);
  assert.equal(pushed.statusCode, 201);
  const id = pushed.json().id as string;

  const raw = await db.get<{ payload: string }>('SELECT payload FROM snapshots WHERE id = ?', [id]);
  assert.ok(raw);
  assert.ok(raw.payload.startsWith('enc:v1:'));
  assert.equal(raw.payload.includes('sk-live-should-never-be-stored'), false);
  assert.equal(raw.payload.includes('Lunch with Maya'), false);

  const latest = await app.inject({ method: 'GET', url: '/api/v1/sync/latest', headers: auth(session) });
  const stored = latest.json().payload;
  assert.equal(stored.settings.openai_api_key, undefined);
  assert.equal(stored.settings.password, undefined);
  assert.equal(stored.settings.stt_provider, 'elevenlabs');
  assert.equal(stored.nested.refresh_token, undefined);
  assert.equal(stored.nested.note, 'keep me');
});

test('snapshots are isolated per account', async () => {
  const owner = await createAccount();
  const other = await createAccount();
  const pushed = await push(owner, snapshotPayload());
  const id = pushed.json().id as string;

  const get = await app.inject({
    method: 'GET',
    url: `/api/v1/sync/snapshots/${id}`,
    headers: auth(other)
  });
  assert.equal(get.statusCode, 404);

  const del = await app.inject({
    method: 'DELETE',
    url: `/api/v1/sync/snapshots/${id}`,
    headers: auth(other)
  });
  assert.equal(del.statusCode, 404);
});

test('diff reports added, removed and changed paths', async () => {
  const session = await createAccount();
  const first = await push(session, snapshotPayload());
  const firstId = first.json().id as string;
  const secondPayload = snapshotPayload({
    tasks: [
      { id: 't1', title: 'Send the deck today', due_at: '2026-01-05T17:00:00Z', status: 'open' },
      { id: 't2', title: 'Book lunch', due_at: '2026-01-06T12:00:00Z', status: 'open' }
    ],
    reminders: [{ id: 'r1', title: 'Ping Maya', due_at: '2026-01-04T09:00:00Z' }]
  });
  const second = await push(session, secondPayload);
  const secondId = second.json().id as string;

  const diff = await app.inject({
    method: 'GET',
    url: `/api/v1/sync/snapshots/${secondId}/diff`,
    headers: auth(session)
  });
  assert.equal(diff.statusCode, 200);
  const body = diff.json();
  assert.equal(body.from.id, firstId);
  assert.equal(body.to.id, secondId);
  assert.ok(body.changes.some((change: any) => change.path === 'tasks[0].title' && change.kind === 'changed'));
  assert.ok(body.changes.some((change: any) => change.path === 'tasks[1]' && change.kind === 'added'));
  assert.ok(body.changes.some((change: any) => change.path === 'reminders[0]' && change.kind === 'added'));

  const explicit = await app.inject({
    method: 'GET',
    url: `/api/v1/sync/snapshots/${secondId}/diff?against=${firstId}`,
    headers: auth(session)
  });
  assert.equal(explicit.statusCode, 200);
  assert.equal(explicit.json().from.id, firstId);
});

test('snapshot history is trimmed to the newest N', async () => {
  const session = await createAccount();
  for (let index = 0; index < 5; index += 1) {
    const response = await push(session, snapshotPayload({ counter: index }));
    assert.equal(response.statusCode, 201);
  }
  const list = await app.inject({ method: 'GET', url: '/api/v1/sync/snapshots', headers: auth(session) });
  assert.equal(list.json().snapshots.length, 3);
  const counters = list.json().snapshots.map((snapshot: any) => snapshot.id);
  assert.equal(new Set(counters).size, 3);
});

test('oversized snapshots are rejected', async () => {
  const session = await createAccount();
  const response = await push(session, snapshotPayload({ note: 'x'.repeat(250_000) }));
  assert.equal(response.statusCode, 413);
});

test('sync payload validation rejects malformed bodies', async () => {
  const session = await createAccount();
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: auth(session),
    payload: { payload: 'not-an-object' }
  });
  assert.equal(response.statusCode, 400);
});

test('audit log records auth and sync events without content', async () => {
  const session = await createAccount();
  await push(session, snapshotPayload());
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/audit?limit=20',
    headers: auth(session)
  });
  assert.equal(response.statusCode, 200);
  const actions = response.json().events.map((event: any) => event.action);
  assert.ok(actions.includes('auth.register'));
  assert.ok(actions.includes('sync.push'));
  const serialized = response.body;
  assert.equal(serialized.includes('Lunch with Maya'), false);
});
