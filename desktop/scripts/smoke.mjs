// Playwright smoke test for Avocado Desktop.
// Launches the packaged executable when AVOCADO_DESKTOP_EXE is set,
// otherwise runs the local Electron app. Never hangs; always closes the app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const exeEnv = process.env.AVOCADO_DESKTOP_EXE;
const serverUrl = (process.env.AVOCADO_SERVER_URL || '').trim();
const email = (process.env.AVOCADO_SMOKE_EMAIL || '').trim();
const password = process.env.AVOCADO_SMOKE_PASSWORD || '';

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avocado-desktop-smoke-'));
let app = null;
let hardTimeout = null;

function log(message) {
  console.log(`[smoke] ${message}`);
}

function fail(message) {
  console.error(`[smoke] FAIL: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function watchPage(page) {
  page.on('pageerror', (error) => {
    console.error(`[smoke] renderer error: ${error.message}`);
    process.exitCode = 1;
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      if (!/Autofill|DevTools/i.test(text)) console.warn(`[smoke] console: ${text}`);
    }
  });
}

async function waitForTitle(page, title) {
  await page.waitForFunction(
    (expected) => document.querySelector('#page-title')?.textContent?.trim() === expected,
    title,
    { timeout: 15000 }
  );
}

async function main() {
  hardTimeout = setTimeout(() => {
    console.error('[smoke] FAIL: hard timeout reached (120s).');
    process.exit(1);
  }, 120000);

  const launchOptions = {
    args: exeEnv ? [] : ['.'],
    cwd: desktopDir,
    env: { ...process.env, AVOCADO_USER_DATA_DIR: userDataDir },
    timeout: 60000
  };
  if (exeEnv) {
    launchOptions.executablePath = path.resolve(exeEnv);
    if (!fs.existsSync(launchOptions.executablePath)) {
      fail(`AVOCADO_DESKTOP_EXE does not exist: ${launchOptions.executablePath}`);
    }
  }

  log(exeEnv ? `launching packaged app ${launchOptions.executablePath}` : 'launching local Electron app');
  app = await electron.launch(launchOptions);
  const page = await app.firstWindow({ timeout: 30000 });
  watchPage(page);
  await page.waitForLoadState('domcontentloaded');

  await page.waitForSelector('#auth-screen:not(.hidden)', { timeout: 30000 });
  if (!(await page.isVisible('#auth-screen'))) fail('login screen is not visible');
  if (!(await page.isVisible('#auth-email'))) fail('email field is not visible');
  if (!(await page.isVisible('#auth-password'))) fail('password field is not visible');
  if (!(await page.isVisible('#auth-server-url'))) fail('server URL field is not visible');
  log('login screen rendered');

  const bridge = await page.evaluate(() => {
    const api = window.avocado;
    return {
      hasBridge: Boolean(api),
      methods: api ? Object.keys(api).sort() : [],
      hasRequire: typeof window.require,
      hasProcess: typeof window.process
    };
  });
  if (!bridge.hasBridge) fail('window.avocado preload bridge is missing');
  const required = [
    'changePassword', 'deleteSnapshot', 'exportSnapshot', 'getConfig', 'getDiff',
    'getLatest', 'getMe', 'getSnapshot', 'getVersion', 'listSnapshots', 'login',
    'logout', 'register', 'setServerUrl'
  ];
  const missing = required.filter((name) => !bridge.methods.includes(name));
  if (missing.length) fail(`preload bridge is missing: ${missing.join(', ')}`);
  if (bridge.hasRequire !== 'undefined') fail('window.require is exposed in the renderer');
  if (bridge.hasProcess !== 'undefined') fail('window.process is exposed in the renderer');
  log('preload bridge and renderer isolation verified');

  await page.click('#tab-register');
  if (!(await page.isVisible('#display-name-field'))) fail('register mode did not reveal the display name field');
  await page.click('#tab-login');
  log('login / register tabs switch correctly');

  if (serverUrl) {
    await page.fill('#auth-server-url', serverUrl);
    await page.click('#auth-save-server');
    await page.waitForFunction(
      () => /saved/i.test(document.querySelector('#server-hint')?.textContent || ''),
      null,
      { timeout: 15000 }
    );
    log(`server URL saved as ${serverUrl}`);
  }

  if (!email || !password) {
    log('no AVOCADO_SMOKE_EMAIL / AVOCADO_SMOKE_PASSWORD provided — authenticated views skipped.');
    log('PASS: unauthenticated UI smoke test completed.');
    return;
  }

  log(`signing in as ${email}`);
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', password);
  await page.click('#auth-submit');

  try {
    await page.waitForSelector('#app-shell:not(.hidden)', { timeout: 45000 });
  } catch {
    const authError = await page.textContent('#auth-error').catch(() => '');
    fail(`sign in did not reach the app shell. ${authError ? `Server said: ${authError.trim()}` : 'Check the backend and credentials.'}`);
  }
  log('signed in; app shell rendered');

  const views = [
    ['overview', 'Overview'],
    ['tasks', 'Tasks'],
    ['meetings', 'Meetings'],
    ['reminders', 'Reminders'],
    ['followups', 'Follow-ups'],
    ['people', 'People'],
    ['recordings', 'Call recordings'],
    ['snapshots', 'Snapshot history'],
    ['changes', 'Changes']
  ];

  for (const [view, title] of views) {
    await page.click(`#main-nav [data-view="${view}"]`);
    await waitForTitle(page, title);
    if (!(await page.isVisible('#view-root .view'))) fail(`${view} view did not render`);
    log(`view rendered: ${title}`);
  }

  await page.click('.side-settings');
  await waitForTitle(page, 'Settings');
  if (!(await page.isVisible('#settings-server-url'))) fail('settings server field is missing');
  if (!(await page.isVisible('#current-password'))) fail('settings password form is missing');
  if (!(await page.isVisible('#settings-notifications'))) fail('settings notification toggle is missing');
  log('settings view rendered');

  const readOnlyBadges = await page.locator('.chip', { hasText: 'Read-only' }).count();
  if (readOnlyBadges < 1) fail('read-only badge is missing');
  log('read-only guardrail badge present');

  log('PASS: authenticated smoke test completed.');
}

try {
  await main();
} catch (error) {
  if (!process.exitCode) process.exitCode = 1;
  console.error(`[smoke] ${error && error.stack ? error.stack : error}`);
} finally {
  if (hardTimeout) clearTimeout(hardTimeout);
  if (app) {
    await app.close().catch(() => {});
  }
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    // Best effort cleanup of the temporary profile.
  }
}
