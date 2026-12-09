import { Linking } from 'react-native';
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto';
import { AuthSession, SnapshotMeta, SyncAccount } from '../types';
import { clearSyncTokens, loadSyncTokens, saveSyncTokens } from './secure';

export const APP_VERSION = '1.0.0';
export const API_PREFIX = '/api/v1';
export const LOCAL_SYNC_PORT = 8791;
export const AVOCADO_CLOUD_URL = 'https://avocado-syncer.vercel.app';
const refreshRequests = new Map<string, Promise<AuthSession>>();

export class SyncError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'SyncError';
    this.status = status;
  }
}

export function normalizeBaseUrl(input: string): string {
  let value = input.trim();
  if (!value) throw new SyncError('Enter your desktop server URL first.');
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    const parts = value.split('.').map(Number);
    const [first, second = -1] = parts;
    if (parts.every((part) => part <= 255) && (first === 10 ||
        (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168))) {
      return 'http://' + parts.join('.') + ':' + LOCAL_SYNC_PORT;
    }
  }
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  value = value.replace(/\/+$/, '');
  value = value.replace(/\/api\/v1$/i, '');
  if (!/^https?:\/\/[^\s/]+/i.test(value)) {
    throw new SyncError('That does not look like a server URL.');
  }
  return value;
}

function messageFromBody(status: number, body: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const candidate = parsed.detail ?? parsed.message ?? parsed.error;
    if (typeof candidate === 'string') detail = candidate;
    else if (Array.isArray(candidate)) {
      detail = candidate
        .map((part) => (part && typeof part === 'object' && typeof (part as { msg?: unknown }).msg === 'string' ? (part as { msg: string }).msg : ''))
        .filter(Boolean)
        .join(' ');
    }
  } catch {
    detail = body.slice(0, 200);
  }
  if (status === 401 || status === 403) return 'Session expired. Sign in again.';
  if (status === 409) return detail || 'That account already exists.';
  if (status === 422) return detail || 'Check the details and try again.';
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status >= 500) return 'The sync server had a problem. Try again shortly.';
  return detail || `Server request failed (${status}).`;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  token?: string;
  timeoutMs?: number;
}

async function request<T>(baseUrl: string, path: string, options: RequestOptions = {}): Promise<T> {
  const base = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 45000);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const response = await fetch(`${base}${API_PREFIX}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!response.ok) {
      throw new SyncError(messageFromBody(response.status, text), response.status);
    }
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  } catch (error) {
    if (error instanceof SyncError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new SyncError('The sync server took too long to respond.');
    }
    throw new SyncError(`Cannot reach ${base}. Check the URL, Wi-Fi and that the server is running.`);
  } finally {
    clearTimeout(timer);
  }
}

function expiryFromSession(session: AuthSession): number {
  return Date.now() + Math.max(30, session.expires_in) * 1000;
}

async function storeSession(session: AuthSession): Promise<void> {
  await saveSyncTokens({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    token_type: session.token_type,
    expires_at: expiryFromSession(session),
  });
}

export async function register(
  baseUrl: string,
  email: string,
  password: string,
  displayName: string,
): Promise<AuthSession> {
  const session = await request<AuthSession>(baseUrl, '/auth/register', {
    method: 'POST',
    body: { email: email.trim(), password, display_name: displayName.trim() || undefined },
  });
  await storeSession(session);
  return session;
}

export async function login(baseUrl: string, email: string, password: string): Promise<AuthSession> {
  const session = await request<AuthSession>(baseUrl, '/auth/login', {
    method: 'POST',
    body: { email: email.trim(), password },
  });
  await storeSession(session);
  return session;
}

function openGoogleBrowser(challenge: string, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const callback = 'avocado://sync/google';
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (url === `${callback}?cancel=1`) return cancel();
      const code = url.match(/^avocado:\/\/sync\/google\?code=([\w-]{43})$/)?.[1];
      if (code) {
        cleanup();
        resolve(code);
      }
    });
    const timer = setTimeout(() => {
      cleanup();
      reject(new SyncError('Google sign-in timed out. Try again from Sync.'));
    }, 600_000);
    function cleanup() {
      clearTimeout(timer);
      subscription.remove();
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      cleanup();
      resolve(null);
    }
    signal.addEventListener('abort', cancel);
    Linking.openURL(`${AVOCADO_CLOUD_URL}/android-sign-in?challenge=${challenge}`).catch(() => {
      cleanup();
      reject(new SyncError('Could not open the browser for Google sign-in.'));
    });
  });
}

export async function loginWithGoogle(signal: AbortSignal): Promise<AuthSession | null> {
  const verifier = Array.from(await getRandomBytesAsync(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const challenge = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier);
  const code = await openGoogleBrowser(challenge, signal);
  if (!code || signal.aborted) return null;
  const session = await request<AuthSession>(AVOCADO_CLOUD_URL, '/auth/google/android/exchange', {
    method: 'POST', body: { code, verifier },
  });
  if (signal.aborted) return null;
  await storeSession(session);
  return session;
}

export async function refresh(baseUrl: string, refreshToken?: string): Promise<AuthSession> {
  const base = normalizeBaseUrl(baseUrl);
  const stored = await loadSyncTokens();
  const token = stored?.refresh_token ?? refreshToken;
  if (!token) throw new SyncError('Sign in to sync.', 401);
  const previous = refreshRequests.get(base);
  if (previous) return previous;
  const work = request<AuthSession>(base, '/auth/refresh', {
    method: 'POST',
    body: { refresh_token: token },
  }).then(async (session) => {
    const current = await loadSyncTokens();
    if (current?.refresh_token === token) await storeSession(session);
    return session;
  }).finally(() => {
    refreshRequests.delete(base);
  });
  refreshRequests.set(base, work);
  return work;
}

export async function ensureAccessToken(baseUrl: string): Promise<string> {
  const stored = await loadSyncTokens();
  if (!stored) throw new SyncError('Sign in to sync.', 401);
  if (stored.expires_at && stored.expires_at < Date.now() + 30000) {
    const session = await refresh(baseUrl, stored.refresh_token);
    return session.access_token;
  }
  return stored.access_token;
}

/** Authenticated call that retries exactly once after a 401 via refresh. */
export async function authed<T>(baseUrl: string, path: string, options: RequestOptions = {}): Promise<T> {
  let token = await ensureAccessToken(baseUrl);
  try {
    return await request<T>(baseUrl, path, { ...options, token });
  } catch (error) {
    if (!(error instanceof SyncError) || error.status !== 401) throw error;
    const stored = await loadSyncTokens();
    token = stored?.access_token && stored.access_token !== token
      ? stored.access_token
      : (await refresh(baseUrl)).access_token;
    return request<T>(baseUrl, path, { ...options, token });
  }
}

export async function me(baseUrl: string): Promise<SyncAccount> {
  const user = await authed<SyncAccount>(baseUrl, '/auth/me');
  return user;
}

export async function logout(baseUrl: string): Promise<void> {
  const stored = await loadSyncTokens();
  try {
    if (stored) {
      await authed(baseUrl, '/auth/logout', {
        method: 'POST',
        body: { refresh_token: stored.refresh_token },
      });
    }
  } catch {
    // Local sign-out must succeed even when offline.
  } finally {
    await clearSyncTokens();
  }
}

export async function changePassword(
  baseUrl: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await authed(baseUrl, '/auth/change-password', {
    method: 'POST',
    body: { current_password: currentPassword, new_password: newPassword },
  });
  // Every refresh token is revoked by the server after a password change.
  await clearSyncTokens();
}

export interface PushResult extends SnapshotMeta {
  encrypted?: boolean;
}

export interface PushDevice {
  platform: string;
  app_version: string;
  name: string;
}

export async function pushSnapshot(
  baseUrl: string,
  payload: unknown,
  device: PushDevice,
): Promise<PushResult> {
  return authed<PushResult>(baseUrl, '/sync/push', {
    method: 'POST',
    body: { payload, device, client_version: APP_VERSION },
    timeoutMs: 90000,
  });
}

export async function listSnapshots(baseUrl: string): Promise<SnapshotMeta[]> {
  const data = await authed<{ snapshots?: SnapshotMeta[] } | SnapshotMeta[]>(baseUrl, '/sync/snapshots');
  if (Array.isArray(data)) return data;
  return Array.isArray(data.snapshots) ? data.snapshots : [];
}

export interface SnapshotDetail extends SnapshotMeta {
  device?: PushDevice;
  payload?: unknown;
}

export async function latestSnapshot(baseUrl: string): Promise<SnapshotDetail> {
  return authed<SnapshotDetail>(baseUrl, '/sync/latest');
}

export async function getSnapshot(baseUrl: string, id: string): Promise<SnapshotDetail> {
  return authed<SnapshotDetail>(baseUrl, `/sync/snapshots/${encodeURIComponent(id)}`);
}

export async function deleteSnapshot(baseUrl: string, id: string): Promise<void> {
  await authed<void>(baseUrl, `/sync/snapshots/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface SnapshotChange {
  kind: string;
  path: string;
  before: unknown;
  after: unknown;
}

export interface SnapshotDiff {
  from: string;
  to: string;
  changes: SnapshotChange[];
}

export async function diffSnapshots(baseUrl: string, id: string, againstId: string): Promise<SnapshotDiff> {
  return authed<SnapshotDiff>(
    baseUrl,
    `/sync/snapshots/${encodeURIComponent(id)}/diff?against=${encodeURIComponent(againstId)}`,
  );
}

export async function health(baseUrl: string): Promise<{ status?: string }> {
  return request<{ status?: string }>(baseUrl, '/health', { timeoutMs: 10000 });
}

export async function hasStoredSession(): Promise<boolean> {
  const tokens = await loadSyncTokens();
  return Boolean(tokens);
}
