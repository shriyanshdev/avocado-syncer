'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  safeStorage,
  shell,
  dialog,
  Menu,
  Notification
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { createCalling, normalizeCallingNumbers } = require('./calling');
const { BRIDGE_URL, createLocalBridge } = require('./local-bridge');

const DEFAULT_SERVER_URL = BRIDGE_URL;
const API_PREFIX = '/api/v1';
const REQUEST_TIMEOUT_MS = 20000;
const NOTIFICATION_POLL_MS = 60 * 1000;
const NOTIFICATION_LOOKAHEAD_MS = 10 * 60 * 1000;
const NOTIFICATION_OVERDUE_MS = 30 * 60 * 1000;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

const projectEnv = path.join(__dirname, '..', '.env');
if (!app.isPackaged && fs.existsSync(projectEnv)) process.loadEnvFile(projectEnv);

// Test isolation: lets the smoke test use a throwaway profile.
if (process.env.AVOCADO_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.AVOCADO_USER_DATA_DIR));
}

let mainWindow = null;
let config = { serverUrl: DEFAULT_SERVER_URL, notificationsEnabled: true, callingNumbers: null };
let accessToken = null;
let refreshToken = null;
let refreshInFlight = null;
let notificationTimer = null;
let voiceUser = null;
let sessionGeneration = 0;
let googleSignInPending = false;
const localBridge = createLocalBridge({
  backend: app.isPackaged ? path.join(process.resourcesPath, 'backend') : path.join(__dirname, '..', '..', 'backend'),
  directory: path.join(app.getPath('userData'), 'local-sync')
});
const calling = createCalling({
  getNumbers: () => config.callingNumbers,
  script: app.isPackaged
    ? path.join(process.resourcesPath, 'syncer', 'syncer.py')
    : path.join(__dirname, '..', '..', 'syncer', 'syncer.py'),
  get database() { return path.join(app.getPath('userData'), 'schedule.db'); },
  credentials: async () => {
    const current = sessionGeneration;
    const base = config.serverUrl;
    const user = voiceUser || await apiFetch('/auth/me');
    if (current !== sessionGeneration || config.serverUrl !== base || !accessToken) {
      throw new Error('Sign in to use the calling panel.');
    }
    voiceUser = user;
    return { base, id: user.id, token: accessToken };
  },
  refresh: () => refreshSession()
});
const notifiedKeys = new Set();

const configPath = () => path.join(app.getPath('userData'), 'config.json');
const authPath = () => path.join(app.getPath('userData'), 'auth.bin');
const callingSecretsPath = () => path.join(app.getPath('userData'), 'calling-secrets.bin');
const callingFields = ['AVOCADO_VOICE_URL', 'TWILIO_AUTH_TOKEN', 'GEMINI_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID'];
const rendererDir = path.join(__dirname, 'renderer');
const rendererDirUrl = `${pathToFileURL(rendererDir).href}/`;

/* ------------------------------------------------------------------ */
/* Small filesystem helpers                                            */
/* ------------------------------------------------------------------ */

async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data, { mode: 0o600 });
  try {
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.rm(file, { force: true });
    await fsp.rename(tmp, file);
  }
}

function readJsonSync(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

function normalizeServerUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('Enter the server URL used by your Avocado account.');
  }
  let raw = input.trim();
  if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That server URL is not valid. Example: http://127.0.0.1:8000');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The server URL must start with http:// or https://.');
  }
  if (url.username || url.password) {
    throw new Error('Do not include credentials in the server URL.');
  }
  if (url.search || url.hash) {
    throw new Error('The server URL cannot contain a query string or fragment.');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${pathname}`;
}

function loadConfig() {
  const saved = readJsonSync(configPath());
  if (saved && typeof saved.serverUrl === 'string') {
    try {
      config.serverUrl = normalizeServerUrl(saved.serverUrl);
    } catch {
      config.serverUrl = DEFAULT_SERVER_URL;
    }
  }
  if (saved && typeof saved.notificationsEnabled === 'boolean') {
    config.notificationsEnabled = saved.notificationsEnabled;
  }
  if (saved?.callingNumbers) {
    try {
      config.callingNumbers = normalizeCallingNumbers(saved.callingNumbers.twilio, saved.callingNumbers.callers);
    } catch {
      config.callingNumbers = null;
    }
  }
}

async function saveConfig(next = config) {
  const payload = {
    version: 1,
    serverUrl: next.serverUrl,
    notificationsEnabled: next.notificationsEnabled,
    callingNumbers: next.callingNumbers
  };
  await writeFileAtomic(configPath(), JSON.stringify(payload, null, 2));
}

function publicConfig() {
  return {
    serverUrl: config.serverUrl,
    localSync: localBridge.status(),
    notificationsEnabled: config.notificationsEnabled,
    version: app.getVersion(),
    hasSession: Boolean(refreshToken || accessToken),
    encryptionAvailable: safeStorage.isEncryptionAvailable()
  };
}

/* ------------------------------------------------------------------ */
/* Token storage — encrypted with the OS keystore, never plaintext      */
/* ------------------------------------------------------------------ */

async function loadStoredRefreshToken() {
  let raw;
  try {
    raw = await fsp.readFile(authPath(), 'utf8');
  } catch {
    return;
  }
  try {
    const stored = JSON.parse(raw);
    if (!stored || stored.v !== 1 || typeof stored.refreshToken !== 'string') {
      throw new Error('Unrecognized token record.');
    }
    if (!safeStorage.isEncryptionAvailable()) {
      // The OS keystore is unavailable, so the encrypted blob cannot be read.
      await fsp.rm(authPath(), { force: true }).catch(() => {});
      return;
    }
    refreshToken = safeStorage.decryptString(Buffer.from(stored.refreshToken, 'base64'));
  } catch {
    refreshToken = null;
    await fsp.rm(authPath(), { force: true }).catch(() => {});
  }
}

async function persistRefreshToken() {
  if (!refreshToken) {
    await clearStoredRefreshToken();
    return;
  }
  if (!safeStorage.isEncryptionAvailable()) {
    // Deliberately no plaintext fallback: keep the refresh token in memory only.
    await clearStoredRefreshToken();
    return;
  }
  try {
    const encrypted = safeStorage.encryptString(refreshToken).toString('base64');
    await writeFileAtomic(authPath(), JSON.stringify({ v: 1, refreshToken: encrypted }));
  } catch {
    // A failed write must not leave an old token behind.
    await clearStoredRefreshToken();
  }
}

async function clearStoredRefreshToken() {
  await fsp.rm(authPath(), { force: true }).catch(() => {});
}

async function clearSession() {
  sessionGeneration++;
  refreshInFlight = null;
  calling.reset();
  voiceUser = null;
  accessToken = null;
  refreshToken = null;
  notifiedKeys.clear();
  stopNotificationPolling();
  await clearStoredRefreshToken();
}

async function applySession(data) {
  if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw new ApiError('The server response did not include session tokens.', 502);
  }
  sessionGeneration++;
  refreshInFlight = null;
  calling.reset();
  voiceUser = data.user || null;
  accessToken = data.access_token;
  refreshToken = data.refresh_token;
  await persistRefreshToken();
  startNotificationPolling();
}

/* ------------------------------------------------------------------ */
/* HTTP client (main process only)                                     */
/* ------------------------------------------------------------------ */

class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function friendlyDetail(detail) {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry.msg === 'string') {
          const where = Array.isArray(entry.loc) ? entry.loc.slice(1).join('.') : '';
          return where ? `${where}: ${entry.msg}` : entry.msg;
        }
        try {
          return JSON.stringify(entry);
        } catch {
          return 'Invalid value.';
        }
      })
      .filter(Boolean);
    if (parts.length) return parts.join('; ');
  }
  if (detail && typeof detail === 'object') {
    try {
      return JSON.stringify(detail);
    } catch {
      return 'Request failed.';
    }
  }
  return 'Request failed.';
}

async function sendJson(pathname, { method = 'GET', body, token, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const serverUrl = config.serverUrl;
  if (serverUrl === BRIDGE_URL) {
    try {
      await localBridge.start();
    } catch (error) {
      throw new ApiError(error.message);
    }
    if (config.serverUrl !== serverUrl) throw new ApiError('The sync server changed. Try again.');
  }
  const url = `${serverUrl}${API_PREFIX}${pathname}`;
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    });
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new ApiError(
      timedOut
        ? 'The Avocado server did not respond in time.'
        : 'Could not reach the Avocado server. Check the server URL and your connection.',
      0
    );
  }

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const data = await response.json();
      if (data && data.detail !== undefined) message = friendlyDetail(data.detail);
    } catch {
      // Keep the status-based default when the body is not JSON.
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('The server returned an unexpected response.', 502);
  }
}

function refreshSession() {
  if (refreshInFlight) return refreshInFlight;
  const current = sessionGeneration;
  const pending = (async () => {
    if (!refreshToken) throw new ApiError('Please sign in.', 401);
    const data = await sendJson('/auth/refresh', {
      method: 'POST',
      body: { refresh_token: refreshToken }
    });
    if (current !== sessionGeneration) throw new ApiError('The signed-in account changed.', 401);
    if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
      throw new ApiError('The server did not return refreshed tokens.', 502);
    }
    accessToken = data.access_token;
    refreshToken = data.refresh_token;
    await persistRefreshToken();
    return data;
  })().finally(() => {
    if (refreshInFlight === pending) refreshInFlight = null;
  });
  refreshInFlight = pending;
  return pending;
}

async function ensureAccessToken() {
  if (accessToken) return;
  if (!refreshToken) return;
  const current = sessionGeneration;
  try {
    await refreshSession();
  } catch {
    if (current === sessionGeneration) await clearSession();
  }
}

async function apiFetch(pathname, { method = 'GET', body, auth = true, retry = true } = {}) {
  const current = sessionGeneration;
  if (auth) {
    await ensureAccessToken();
    if (current !== sessionGeneration) throw new ApiError('The signed-in account changed.', 401);
    if (!accessToken) throw new ApiError('Session expired. Sign in again.', 401);
  }

  try {
    return await sendJson(pathname, { method, body, token: auth ? accessToken : undefined });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && auth) {
      if (current !== sessionGeneration) throw err;
      if (retry) {
        try {
          await refreshSession();
        } catch {
          if (current === sessionGeneration) await clearSession();
          throw new ApiError('Session expired. Sign in again.', 401);
        }
        return apiFetch(pathname, { method, body, auth: true, retry: false });
      }
      await clearSession();
      throw new ApiError('Session expired. Sign in again.', 401);
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Desktop reminder notifications                                      */
/* ------------------------------------------------------------------ */

function stopNotificationPolling() {
  if (notificationTimer) {
    clearInterval(notificationTimer);
    notificationTimer = null;
  }
}

function notificationText(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return (text || fallback).slice(0, 180);
}

function itemIsDone(item) {
  if (!item || typeof item !== 'object') return true;
  return (
    item.done === true ||
    item.status === 'done' ||
    item.status === 'completed' ||
    item.status === 'cancelled' ||
    item.status === 'canceled'
  );
}

function dueNotificationItems(payload, now) {
  const items = [];
  const windowStart = now - NOTIFICATION_OVERDUE_MS;
  const windowEnd = now + NOTIFICATION_LOOKAHEAD_MS;

  const add = (kind, item, dateField, titleField) => {
    if (!item || itemIsDone(item)) return;
    const when = Date.parse(String(item[dateField] || ''));
    if (Number.isNaN(when) || when < windowStart || when > windowEnd) return;
    items.push({
      key: `${kind}:${String(item.id || item[dateField])}:${when}`,
      kind,
      title: notificationText(item[titleField], `Untitled ${kind.toLowerCase()}`),
      detail: notificationText(item.detail, ''),
      when
    });
  };

  if (Array.isArray(payload.reminders)) {
    for (const reminder of payload.reminders) add('Reminder', reminder, 'due_at', 'title');
  }
  if (Array.isArray(payload.followups)) {
    for (const followUp of payload.followups) add('Follow-up', followUp, 'due_at', 'title');
  }
  if (Array.isArray(payload.meetings)) {
    for (const meeting of payload.meetings) add('Meeting', meeting, 'starts_at', 'title');
  }
  return items;
}

async function checkDesktopNotifications() {
  if (!config.notificationsEnabled || (!accessToken && !refreshToken)) return;
  if (!Notification.isSupported()) return;

  let snapshot;
  try {
    snapshot = await apiFetch('/sync/latest');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) stopNotificationPolling();
    return;
  }
  const payload = snapshot && typeof snapshot.payload === 'object' ? snapshot.payload : null;
  if (!payload) return;

  const now = Date.now();
  for (const item of dueNotificationItems(payload, now)) {
    if (notifiedKeys.has(item.key)) continue;
    notifiedKeys.add(item.key);
    const time = new Date(item.when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const body = item.detail ? `${item.title} · ${time}\n${item.detail}` : `${item.title} · ${time}`;
    try {
      const notification = new Notification({
        title: `Avocado ${item.kind.toLowerCase()}`,
        body: body.slice(0, 320),
        silent: false
      });
      notification.on('click', () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      });
      notification.show();
    } catch {
      // Notifications can be blocked by the OS; the desktop view still works.
    }
  }
}

function startNotificationPolling() {
  stopNotificationPolling();
  if (!config.notificationsEnabled || (!accessToken && !refreshToken)) return;
  void checkDesktopNotifications();
  notificationTimer = setInterval(() => {
    void checkDesktopNotifications();
  }, NOTIFICATION_POLL_MS);
}

/* ------------------------------------------------------------------ */
/* Validation helpers                                                  */
/* ------------------------------------------------------------------ */

function requireString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function snapshotId(value) {
  const id = String(value ?? '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new Error('That snapshot id is not valid.');
  }
  return encodeURIComponent(id);
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function isTrustedSender(event) {
  let url = '';
  try {
    url = (event.senderFrame && event.senderFrame.url) || event.sender.getURL();
  } catch {
    return false;
  }
  return typeof url === 'string' && url.startsWith(rendererDirUrl);
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.');
    return fn(payload && typeof payload === 'object' ? payload : {});
  });
}

function registerIpc() {
  handle('config:get', async () => publicConfig());
  handle('calling:configure', async (input) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable.');
    if (calling.status().running) throw new Error('Stop listening before changing call settings.');
    const saved = {};
    try { Object.assign(saved, JSON.parse(safeStorage.decryptString(await fsp.readFile(callingSecretsPath())))); } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Saved call settings could not be opened.');
    }
    for (const key of callingFields) {
      const value = input[key];
      if (typeof value === 'string' && value.trim()) {
        if (value.length > 2048 || /[\r\n]/.test(value)) throw new Error('Check the call settings and try again.');
        saved[key] = value.trim();
      }
    }
    if (saved.AVOCADO_VOICE_URL) {
      let url;
      try { url = new URL(saved.AVOCADO_VOICE_URL); } catch { throw new Error('Enter a valid public HTTPS tunnel URL.'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Enter only the public HTTPS tunnel origin.');
      saved.AVOCADO_VOICE_URL = url.origin;
    }
    await writeFileAtomic(callingSecretsPath(), safeStorage.encryptString(JSON.stringify(saved)));
    for (const key of callingFields) if (saved[key]) process.env[key] = saved[key];
    return { ok: true };
  });
  handle('calling:status', async () => ({
    ...calling.status(),
    numbers: config.callingNumbers || {
      twilio: process.env.AVOCADO_TWILIO_NUMBER || '',
      callers: (process.env.AVOCADO_CALLER_NUMBER || '').split(',').filter(Boolean)
    },
    pinRequired: Boolean(process.env.AVOCADO_CALL_PIN?.trim())
  }));
  handle('calling:set-numbers', async ({ twilio, callers }) => {
    const numbers = normalizeCallingNumbers(twilio, callers);
    await saveConfig({ ...config, callingNumbers: numbers });
    config.callingNumbers = numbers;
    return numbers;
  });
  handle('calling:start', async () => calling.start());
  handle('calling:stop', async () => calling.stop());
  handle('calling:sync', async () => calling.sync());
  handle('calling:preview', async ({ question }) => calling.preview(requireString(question, 'Question').trim().slice(0, 1200)));
  handle('calling:website', async () => shell.openExternal(config.serverUrl + '/schedule'));

  handle('config:set-server-url', async ({ url }) => {
    const next = normalizeServerUrl(url);
    if (next === BRIDGE_URL) await localBridge.start();
    if (next !== config.serverUrl) {
      await clearSession();
      config.serverUrl = next;
      await saveConfig();
      if (next !== BRIDGE_URL) await localBridge.stop();
    }
    return publicConfig();
  });

  handle('config:set-notifications', async ({ enabled }) => {
    config.notificationsEnabled = enabled === true;
    await saveConfig();
    if (config.notificationsEnabled) startNotificationPolling();
    else stopNotificationPolling();
    return publicConfig();
  });

  handle('app:version', async () => app.getVersion());

  handle('auth:register', async ({ email, password, display_name }) => {
    const body = {
      email: requireString(email, 'Email').trim(),
      password: requireString(password, 'Password')
    };
    if (typeof display_name === 'string' && display_name.trim()) {
      body.display_name = display_name.trim();
    }
    const data = await sendJson('/auth/register', { method: 'POST', body });
    await applySession(data);
    return { user: data.user || (await apiFetch('/auth/me')) };
  });

  handle('auth:login', async ({ email, password }) => {
    const data = await sendJson('/auth/login', {
      method: 'POST',
      body: {
        email: requireString(email, 'Email').trim(),
        password: requireString(password, 'Password')
      }
    });
    await applySession(data);
    return { user: data.user || (await apiFetch('/auth/me')) };
  });

  handle('auth:google', async () => {
    if (googleSignInPending) throw new Error('Google sign-in is already in progress.');
    const base = config.serverUrl;
    if (new URL(base).protocol !== 'https:') throw new Error('Google sign-in requires an HTTPS sync server.');
    googleSignInPending = true;
    const verifier = randomBytes(32).toString('hex');
    const challenge = createHash('sha256').update(verifier).digest('hex');
    const generation = sessionGeneration;
    let server;
    try {
      const code = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { server.close(); reject(new Error('Google sign-in timed out. Try again.')); }, 300000);
        server = http.createServer((request, response) => {
          const url = new URL(request.url, 'http://127.0.0.1');
          const code = url.searchParams.get('code');
          if (request.method !== 'GET' || url.pathname !== '/callback' || !/^[\w-]{43}$/.test(code || '')) {
            response.writeHead(400).end('Invalid sign-in response.');
            return;
          }
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end('Return to Avocado Desktop to finish signing in.');
          clearTimeout(timer);
          server.close();
          resolve(code);
        });
        server.once('error', (error) => { clearTimeout(timer); reject(error); });
        server.listen(0, '127.0.0.1', () => {
          const url = new URL('/desktop-sign-in', base);
          url.searchParams.set('challenge', challenge);
          url.searchParams.set('port', String(server.address().port));
          shell.openExternal(url.href).catch((error) => { clearTimeout(timer); server.close(); reject(error); });
        });
      });
      if (config.serverUrl !== base || sessionGeneration !== generation) throw new Error('The sync server or session changed. Try again.');
      const data = await sendJson('/auth/google/android/exchange', { method: 'POST', body: { code, verifier } });
      if (config.serverUrl !== base || sessionGeneration !== generation) throw new Error('The sync server or session changed. Try again.');
      await applySession(data);
      return { user: data.user || await apiFetch('/auth/me') };
    } finally {
      if (server?.listening) server.close();
      googleSignInPending = false;
    }
  });

  handle('auth:logout', async () => {
    try {
      if (refreshToken && !accessToken) {
        await refreshSession().catch(() => {});
      }
      if (accessToken || refreshToken) {
        const body = refreshToken ? { refresh_token: refreshToken } : {};
        await sendJson('/auth/logout', {
          method: 'POST',
          token: accessToken || undefined,
          body
        }).catch(() => {});
      }
    } finally {
      await clearSession();
    }
    return { ok: true };
  });

  handle('auth:me', async () => {
    if (!accessToken && !refreshToken) return null;
    try {
      await ensureAccessToken();
      if (!accessToken) return null;
      return await apiFetch('/auth/me');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  });

  handle('auth:change-password', async ({ current_password, new_password }) => {
    await apiFetch('/auth/change-password', {
      method: 'POST',
      body: {
        current_password: requireString(current_password, 'Current password'),
        new_password: requireString(new_password, 'New password')
      }
    });
    // The backend revokes every refresh token, so this session is over too.
    await clearSession();
    return { ok: true };
  });

  handle('sync:latest', async () => {
    try {
      return await apiFetch('/sync/latest');
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  });

  handle('sync:list', async () => {
    const data = await apiFetch('/sync/snapshots');
    return Array.isArray(data && data.snapshots) ? data.snapshots : [];
  });

  handle('sync:get', async ({ id }) => {
    return apiFetch(`/sync/snapshots/${snapshotId(id)}`);
  });

  handle('sync:diff', async ({ id, against }) => {
    return apiFetch(
      `/sync/snapshots/${snapshotId(id)}/diff?against=${snapshotId(against)}`
    );
  });

  handle('sync:delete', async ({ id }) => {
    await apiFetch(`/sync/snapshots/${snapshotId(id)}`, { method: 'DELETE' });
    return { ok: true };
  });

  handle('sync:export', async ({ id }) => {
    let snapshot;
    if (id === null || id === undefined) {
      snapshot = await apiFetch('/sync/latest');
      if (!snapshot) throw new Error('There is no snapshot to export yet. Sync from your phone first.');
    } else {
      snapshot = await apiFetch(`/sync/snapshots/${snapshotId(id)}`);
    }

    const stamp = String(snapshot.created_at || new Date().toISOString()).slice(0, 10);
    const options = {
      title: 'Export snapshot',
      defaultPath: path.join(app.getPath('documents'), `avocado-snapshot-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { canceled: true };

    await fsp.writeFile(result.filePath, JSON.stringify(snapshot, null, 2), 'utf8');
    return { canceled: false, filePath: result.filePath };
  });
}

/* ------------------------------------------------------------------ */
/* Window and security                                                 */
/* ------------------------------------------------------------------ */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    show: false,
    title: 'Avocado',
    backgroundColor: '#F7F4EA',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(rendererDir, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function applySecurity() {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  // Belt-and-braces CSP on top of the meta tag in index.html.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = details.responseHeaders || {};
    headers['Content-Security-Policy'] = [CSP];
    callback({ responseHeaders: headers });
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });

    contents.on('will-navigate', (event) => {
      event.preventDefault();
    });

    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });
}

/* ------------------------------------------------------------------ */
/* App lifecycle                                                       */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.avocado.desktop');
    Menu.setApplicationMenu(null);
    loadConfig();
    if (safeStorage.isEncryptionAvailable()) {
      try {
        const saved = JSON.parse(safeStorage.decryptString(await fsp.readFile(callingSecretsPath())));
        for (const key of callingFields) if (typeof saved[key] === 'string') process.env[key] = saved[key];
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('Could not load saved call settings.');
      }
    }
    if (config.serverUrl === BRIDGE_URL) await localBridge.start().catch(() => {});
    await loadStoredRefreshToken();
    applySecurity();
    registerIpc();
    createWindow();
    startNotificationPolling();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => {
    void localBridge.stop().catch(() => {});
    calling.reset();
    stopNotificationPolling();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
