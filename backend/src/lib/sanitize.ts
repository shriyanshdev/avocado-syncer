const SENSITIVE_KEY =
  /(^|_)(api[_-]?key|secret|token|password|passwd|authorization|credential|private[_-]?key|session|cookie)s?($|_)/i;

export const REDACTED = '[redacted]';

/**
 * Defensively remove credentials from incoming snapshots. The phone already
 * excludes keys, but the server must not trust the client.
 */
export function sanitizeSnapshot(value: unknown, depth = 0): unknown {
  if (depth > 40) return null;
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeSnapshot(entry, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) continue;
      out[key] = sanitizeSnapshot(entry, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 2_000_000) {
    return value.slice(0, 2_000_000);
  }
  return value;
}

/** Keep only known, harmless device metadata fields. */
export function sanitizeDevice(device: unknown): Record<string, string> {
  if (!device || typeof device !== 'object') return {};
  const source = device as Record<string, unknown>;
  const output: Record<string, string> = {};
  for (const key of ['platform', 'app_version', 'name'] as const) {
    const value = source[key];
    if (typeof value === 'string') output[key] = value.slice(0, 120);
  }
  return output;
}
