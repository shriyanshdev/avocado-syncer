import assert from 'node:assert/strict';
import { chromium } from '../../desktop/node_modules/playwright/index.mjs';
import { buildApp } from '../dist/application.js';
import { loadConfig } from '../dist/config.js';

const config = loadConfig({ ENVIRONMENT: 'test', DATABASE_URL: 'sqlite://:memory:' });
const app = await buildApp({ config, logger: false });
let browser;
const credential = { email: 'dashboard@example.test', password: 'local-smoke-password' };

async function post(path, payload, token, status) {
  const response = await app.inject({
    method: 'POST', url: '/api/v1/' + path, payload,
    headers: token ? { authorization: 'Bearer ' + token } : {}
  });
  assert.equal(response.statusCode, status);
  return response.json();
}

try {
  const site = await app.listen({ host: '127.0.0.1', port: 0 });
  const session = await post('auth/register', credential, null, 201);
  await post('schedule/mobile', {
    account_id: session.user.id, timezone: 'UTC',
    items: [{ id: 'dashboard-task', kind: 'task', title: 'Send signed-in task', detail: '', start: null, end: null, done: false }]
  }, session.access_token, 200);
  await post('sync/push', {
    payload: { conversations: [{
      id: 'record',
      source: 'recording',
      title: 'Recorded planning call',
      transcript: [{ speaker: 'Caller', text: '<img src=x onerror=alert(1)>' }]
    }] }
  }, session.access_token, 201);

  browser = await chromium.launch(process.env.AVOCADO_BROWSER_PATH
    ? { executablePath: process.env.AVOCADO_BROWSER_PATH } : { channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1340, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) calls.push(request.url()); });
  await page.goto(site, { waitUntil: 'networkidle' });
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').textContent(), 'Skip to content');
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  await page.getByText('Sample data for previewing the dashboard.').waitFor();
  assert.equal(calls.length, 0);
  if (process.env.AVOCADO_DASHBOARD_SCREENSHOT) {
    await page.screenshot({ path: process.env.AVOCADO_DASHBOARD_SCREENSHOT, fullPage: true });
  }
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await page.getByLabel('Entry type').selectOption('meeting');
  const schedule = page.locator('#schedule-results');
  await schedule.getByText('Review the launch plan', { exact: true }).waitFor();
  assert.equal(await schedule.getByText('Send the launch notes', { exact: true }).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Exit demo' }).click();

  await page.getByLabel('Email', { exact: true }).fill(credential.email);
  await page.getByLabel('Password', { exact: true }).fill(credential.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText(/^Latest phone snapshot/).waitFor();
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await page.getByText('Send signed-in task', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Call recordings', exact: true }).click();
  await page.getByText('Recorded planning call', { exact: true }).click();
  await page.getByText('<img src=x onerror=alert(1)>', { exact: true }).waitFor();
  assert.equal(await page.locator('#recordings-results img').count(), 0);
  const snapshotCalls = calls.filter((url) => /\/sync\/snapshots\/[^/]+$/.test(url)).length;
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/v1/sync/snapshots') && response.ok()),
    page.getByRole('button', { name: 'Refresh', exact: true }).click()
  ]);
  await page.waitForFunction(() => !document.getElementById('refresh').disabled);
  assert.equal(calls.filter((url) => /\/sync\/snapshots\/[^/]+$/.test(url)).length, snapshotCalls);
  assert(await page.locator('#recordings-results details').evaluate((details) => details.open));
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByText('Signed out.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Recorded planning call', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Dashboard smoke passed on desktop and mobile layouts, including keyboard navigation, filtering, authenticated transcripts, refresh and logout.');
} finally {
  await browser?.close();
  await app.close();
}
