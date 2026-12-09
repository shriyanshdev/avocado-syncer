import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const DEV_SECRET = 'dev-only-secret-change-me-000000000000000000000000';
const DEV_ENCRYPTION = 'dev-only-encryption-key-change-me-0000000000000000';
const HOSTED_PAYLOAD_LIMIT = 4_000_000;

const envSchema = z.object({
  ENVIRONMENT: z.enum(['development', 'test', 'production']).default('development'),
  VERSION: z.string().default('1.0.0'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8000),
  DATABASE_URL: z.string().default('sqlite://./avocado.db'),
  DB_AUTO_CREATE: z
    .string()
    .optional()
    .transform((value) => value === undefined || value === 'true' || value === '1'),
  SECRET_KEY: z.string().default(DEV_SECRET),
  ENCRYPTION_KEY: z.string().default(''),
  GOOGLE_OAUTH_CLIENT_ID: z.string().regex(/^[\w-]+\.apps\.googleusercontent\.com$/).optional(),
  ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  KEEP_SYNC_SNAPSHOTS: z.coerce.number().int().min(1).max(500).default(20),
  SNAPSHOT_MAX_BYTES: z.coerce.number().int().min(1024).default(8 * 1024 * 1024),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  TRUSTED_PROXIES: z.string().default(''),
  CORS_ORIGINS: z.string().default('http://localhost:8081,http://127.0.0.1:8081')
});

export interface AppConfig {
  environment: 'development' | 'test' | 'production';
  version: string;
  host: string;
  port: number;
  databaseUrl: string;
  dbAutoCreate: boolean;
  secretKey: string;
  encryptionKey: string;
  googleClientId?: string;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  keepSnapshots: number;
  snapshotMaxBytes: number;
  apiResponseMaxBytes: number | null;
  rateLimitPerMinute: number;
  trustedProxies: string[];
  corsOrigins: string[];
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const hosted = env.VERCEL === '1';
  const parsed = envSchema.safeParse(hosted ? {
    ...env, ENVIRONMENT: 'production', DB_AUTO_CREATE: 'false', CORS_ORIGINS: env.CORS_ORIGINS ?? ''
  } : env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new ConfigError(`Invalid environment configuration: ${detail}`);
  }
  const value = parsed.data;
  const isProduction = value.ENVIRONMENT === 'production';

  if (hosted && !/^postgres(?:ql)?:\/\//.test(value.DATABASE_URL)) {
    throw new ConfigError('Set DATABASE_URL to persistent PostgreSQL for this Vercel deployment.');
  }
  if (isProduction) {
    if (value.SECRET_KEY === DEV_SECRET || value.SECRET_KEY.length < 32) {
      throw new ConfigError('SECRET_KEY must be set to a strong, independent value in production.');
    }
    if (!value.ENCRYPTION_KEY || value.ENCRYPTION_KEY.length < 32) {
      throw new ConfigError('ENCRYPTION_KEY is required in production and must be at least 32 characters.');
    }
  }

  return {
    environment: value.ENVIRONMENT,
    version: value.VERSION,
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    dbAutoCreate: value.DB_AUTO_CREATE,
    secretKey: value.SECRET_KEY,
    encryptionKey: value.ENCRYPTION_KEY,
    googleClientId: value.GOOGLE_OAUTH_CLIENT_ID,
    accessTokenMinutes: value.ACCESS_TOKEN_MINUTES,
    refreshTokenDays: value.REFRESH_TOKEN_DAYS,
    keepSnapshots: value.KEEP_SYNC_SNAPSHOTS,
    snapshotMaxBytes: hosted ? Math.min(value.SNAPSHOT_MAX_BYTES, HOSTED_PAYLOAD_LIMIT) : value.SNAPSHOT_MAX_BYTES,
    apiResponseMaxBytes: hosted ? HOSTED_PAYLOAD_LIMIT + 100_000 : null,
    rateLimitPerMinute: value.RATE_LIMIT_PER_MINUTE,
    trustedProxies: value.TRUSTED_PROXIES.split(',').map((value) => value.trim()).filter(Boolean),
    corsOrigins: value.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  };
}

/**
 * Load `backend/.env` (or the nearest .env up from the working directory)
 * without crashing when it does not exist. Existing variables win.
 */
export function loadEnvFile(startDir: string = process.cwd()): void {
  const candidates = [resolve(startDir, '.env'), resolve(startDir, '..', '.env'), resolve(startDir, 'backend', '.env')];
  for (const candidate of candidates) {
    try {
      const text = readFileSync(candidate, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const separator = trimmed.indexOf('=');
        if (separator < 1) continue;
        const key = trimmed.slice(0, separator).trim();
        let val = trimmed.slice(separator + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) process.env[key] = val;
      }
      return;
    } catch {
      // try the next candidate
    }
  }
}
