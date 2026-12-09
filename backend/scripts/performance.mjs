// Synthetic local benchmark. No network providers or personal data are used.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { buildApp } from '../dist/application.js';
import { loadConfig } from '../dist/config.js';

const config = loadConfig({ ENVIRONMENT: 'test', DATABASE_URL: 'sqlite://:memory:', RATE_LIMIT_PER_MINUTE: '100000' });
const app = await buildApp({ config, logger: false });
async function timed(label, fn) {
  const start = performance.now();
  const result = await fn();
  console.log(`${label}: ${(performance.now() - start).toFixed(1)} ms`);
  return result;
}
try {
  const account = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: 'performance@example.test', password: 'performance-test-password' } });
  assert.equal(account.statusCode, 201);
  const { user, access_token: token } = account.json();
  const headers = { authorization: `Bearer ${token}` };
  const task = (id) => ({ id, kind: 'task', title: 'Follow up on the project', detail: 'Synthetic content '.repeat(20), start: null, end: null, done: false });
  await timed('Publish 1,000 phone tasks', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/schedule/mobile?paged=1', headers,
      payload: { account_id: user.id, timezone: 'UTC', items: Array.from({ length: 1000 }, (_, i) => task(`task-${i}`)) } });
    assert.equal(response.statusCode, 200);
  });
  await timed('Save 500 call entries', async () => {
    for (let i = 0; i < 500; i++) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/schedule/call', headers, payload: { item: task(randomUUID()) } });
      assert.equal(response.statusCode, 204);
    }
  });
  await timed('Read all 1,500 schedule entries', async () => {
    let cursor = '';
    let count = 0;
    do {
      const response = await app.inject({ url: '/api/v1/schedule?paged=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), headers });
      assert.equal(response.statusCode, 200);
      const page = response.json();
      count += page.items.length;
      cursor = page.next_cursor || '';
    } while (cursor);
    assert.equal(count, 1500);
  });
  const transcript = Array.from({ length: 5000 }, (_, i) => ({ speaker: 'Speaker', text: `Synthetic transcript line ${i}: ` + 'discussion '.repeat(15) }));
  await timed('Upload a 5,000-line transcript snapshot', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers, payload: { payload: { conversations: [{ id: 'synthetic', transcript }] } } });
    assert.equal(response.statusCode, 201, response.body);
  });
  await timed('Read transcript snapshot', async () => {
    const response = await app.inject({ url: '/api/v1/sync/latest', headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().payload.conversations[0].transcript.length, transcript.length);
  });
  console.log(`Process RSS: ${(process.memoryUsage().rss / 1048576).toFixed(1)} MiB`);
} finally {
  await app.close();
}
