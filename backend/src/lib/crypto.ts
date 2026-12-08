import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ENCRYPTION_PREFIX = 'enc:v1:';
const PLAIN_PREFIX = 'raw:v1:';

export class PayloadCryptoError extends Error {}

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

/** AES-256-GCM with a random 96-bit IV and authentication tag. */
export function encryptPayload(plaintext: Buffer, secret: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENCRYPTION_PREFIX + Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

export function encryptWithoutKey(plaintext: Buffer): string {
  return PLAIN_PREFIX + plaintext.toString('base64');
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(ENCRYPTION_PREFIX);
}

export function decryptPayload(value: string, secret: string | null): Buffer {
  if (value.startsWith(PLAIN_PREFIX)) {
    return Buffer.from(value.slice(PLAIN_PREFIX.length), 'base64');
  }
  if (!value.startsWith(ENCRYPTION_PREFIX)) {
    throw new PayloadCryptoError('Unrecognised snapshot payload encoding.');
  }
  if (!secret) {
    throw new PayloadCryptoError('Snapshot is encrypted but no ENCRYPTION_KEY is configured.');
  }
  const raw = Buffer.from(value.slice(ENCRYPTION_PREFIX.length), 'base64');
  if (raw.length < 28) throw new PayloadCryptoError('Corrupt encrypted snapshot payload.');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new PayloadCryptoError('Snapshot could not be decrypted. Check ENCRYPTION_KEY.');
  }
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Stable JSON so checksums do not change when object key order changes. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const entry = source[key];
      if (entry !== undefined) output[key] = sortValue(entry);
    }
    return output;
  }
  return value;
}
