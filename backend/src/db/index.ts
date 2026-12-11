import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

export type DbValue = string | number | null;
export type DbRow = Record<string, unknown>;
type Rotation = { status: 'invalid' } | { status: 'expired' } | { status: 'replay' | 'ok'; userId: string; tokenId: string };

export interface Database {
  readonly kind: 'sqlite' | 'postgres';
  /** Run a statement and return all rows. Placeholders are always `?`. */
  all<T = DbRow>(sql: string, params?: DbValue[]): Promise<T[]>;
  /** Run a statement and return the first row (or null). */
  get<T = DbRow>(sql: string, params?: DbValue[]): Promise<T | null>;
  /** Run a statement that returns no rows. */
  run(sql: string, params?: DbValue[]): Promise<void>;
  /** Execute one or more statements with no parameters. */
  exec(sql: string): Promise<void>;
  indexScheduleCalls(userId: string): Promise<void>;
  rotateToken(hash: string, id: string, newHash: string, now: string, expires: string): Promise<Rotation>;
  createSessionToken(userId: string, expectedHash: string, id: string, tokenHash: string, expires: string, now: string): Promise<boolean>;
  changePassword(userId: string, expectedHash: string, passwordHash: string, now: string): Promise<boolean>;
  close(): Promise<void>;
}

// Number only committed calls, under a per-account lock in PostgreSQL.
// This also picks up records created before the incremental API existed.
const indexScheduleCallsSql = `
  INSERT INTO schedule_delivery (user_id, source_id, revision)
  SELECT feed.user_id, feed.source_id,
    (SELECT COALESCE(MAX(revision), 0) FROM schedule_delivery WHERE user_id = ?)
      + ROW_NUMBER() OVER (ORDER BY feed.source_id)
  FROM schedule_feeds AS feed
  WHERE feed.user_id = ? AND feed.source_id <> 'mobile'
    AND NOT EXISTS (
      SELECT 1 FROM schedule_delivery AS indexed
      WHERE indexed.user_id = feed.user_id AND indexed.source_id = feed.source_id
    )
`;

function sqlitePath(databaseUrl: string): string {
  if (databaseUrl === 'sqlite://:memory:') return ':memory:';
  let target = databaseUrl.startsWith('sqlite://') ? databaseUrl.slice('sqlite://'.length) : databaseUrl;
  if (target.startsWith('sqlite:')) target = target.slice('sqlite:'.length);
  if (target === '' || target === ':memory:') return ':memory:';
  if (target.startsWith('//')) target = target.slice(2);
  return isAbsolute(target) ? target : resolve(process.cwd(), target);
}

function toPostgresPlaceholders(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

class SqliteDatabase implements Database {
  readonly kind = 'sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(databaseUrl: string, DatabaseCtor: typeof DatabaseSync) {
    const file = sqlitePath(databaseUrl);
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseCtor(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  async all<T = DbRow>(sql: string, params: DbValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async get<T = DbRow>(sql: string, params: DbValue[] = []): Promise<T | null> {
    const row = this.db.prepare(sql).get(...params);
    return (row as T | undefined) ?? null;
  }

  async run(sql: string, params: DbValue[] = []): Promise<void> {
    this.db.prepare(sql).run(...params);
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async indexScheduleCalls(userId: string): Promise<void> {
    this.db.prepare(indexScheduleCallsSql).run(userId, userId);
  }

  async rotateToken(hash: string, id: string, newHash: string, now: string, expires: string): Promise<Rotation> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const token = this.db.prepare('SELECT id, user_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = ?').get(hash) as { id: string; user_id: string; revoked_at: string | null; expires_at: string } | undefined;
      let result: Rotation;
      if (!token) result = { status: 'invalid' };
      else if (token.revoked_at) {
        this.db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, token.user_id);
        result = { status: 'replay', userId: token.user_id, tokenId: token.id };
      } else if (token.expires_at <= now) {
        this.db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(now, token.id);
        result = { status: 'expired' };
      } else {
        this.db.prepare('UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? WHERE id = ?').run(now, id, token.id);
        this.db.prepare('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?)').run(id, token.user_id, newHash, expires, now);
        result = { status: 'ok', userId: token.user_id, tokenId: token.id };
      }
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async createSessionToken(userId: string, expectedHash: string, id: string, tokenHash: string, expires: string, now: string): Promise<boolean> {
    const result = this.db.prepare('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at) SELECT ?, id, ?, ?, NULL, NULL, ? FROM users WHERE id = ? AND password_hash = ?').run(id, tokenHash, expires, now, userId, expectedHash);
    return Number(result.changes) === 1;
  }

  async changePassword(userId: string, expectedHash: string, passwordHash: string, now: string): Promise<boolean> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const changed = this.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND password_hash = ?').run(passwordHash, now, userId, expectedHash);
      if (!Number(changed.changes)) { this.db.exec('COMMIT'); return false; }
      this.db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, userId);
      this.db.exec('COMMIT');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PostgresDatabase implements Database {
  readonly kind = 'postgres' as const;
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({
      connectionString: databaseUrl,
      max: Number(process.env.PG_POOL_MAX ?? (process.env.VERCEL === '1' ? 2 : 10)),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: true
    });
  }

  async all<T = DbRow>(sql: string, params: DbValue[] = []): Promise<T[]> {
    const result = await this.pool.query(toPostgresPlaceholders(sql), params);
    return result.rows as T[];
  }

  async get<T = DbRow>(sql: string, params: DbValue[] = []): Promise<T | null> {
    const result = await this.pool.query(toPostgresPlaceholders(sql), params);
    return (result.rows[0] as T | undefined) ?? null;
  }

  async run(sql: string, params: DbValue[] = []): Promise<void> {
    await this.pool.query(toPostgresPlaceholders(sql), params);
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async indexScheduleCalls(userId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      await client.query(toPostgresPlaceholders(indexScheduleCallsSql), [userId, userId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async rotateToken(hash: string, id: string, newHash: string, now: string, expires: string): Promise<Rotation> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const owner = await client.query('SELECT user_id FROM refresh_tokens WHERE token_hash = $1', [hash]);
      if (owner.rows[0]) await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [owner.rows[0].user_id]);
      const { rows } = await client.query('SELECT id, user_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE', [hash]);
      const token = rows[0] as { id: string; user_id: string; revoked_at: string | null; expires_at: string } | undefined;
      let result: Rotation;
      if (!token) result = { status: 'invalid' };
      else if (token.revoked_at) {
        await client.query('UPDATE refresh_tokens SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL', [now, token.user_id]);
        result = { status: 'replay', userId: token.user_id, tokenId: token.id };
      } else if (token.expires_at <= now) {
        await client.query('UPDATE refresh_tokens SET revoked_at = $1 WHERE id = $2', [now, token.id]);
        result = { status: 'expired' };
      } else {
        await client.query('UPDATE refresh_tokens SET revoked_at = $1, replaced_by = $2 WHERE id = $3', [now, id, token.id]);
        await client.query('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at) VALUES ($1, $2, $3, $4, NULL, NULL, $5)', [id, token.user_id, newHash, expires, now]);
        result = { status: 'ok', userId: token.user_id, tokenId: token.id };
      }
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createSessionToken(userId: string, expectedHash: string, id: string, tokenHash: string, expires: string, now: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query('SELECT id FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE', [userId, expectedHash]);
      if (user.rowCount) await client.query('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at) VALUES ($1, $2, $3, $4, NULL, NULL, $5)', [id, userId, tokenHash, expires, now]);
      await client.query('COMMIT');
      return Boolean(user.rowCount);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async changePassword(userId: string, expectedHash: string, passwordHash: string, now: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const changed = await client.query('UPDATE users SET password_hash = $1, updated_at = $2 WHERE id = $3 AND password_hash = $4', [passwordHash, now, userId, expectedHash]);
      if (changed.rowCount) await client.query('UPDATE refresh_tokens SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL', [now, userId]);
      await client.query('COMMIT');
      return Boolean(changed.rowCount);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function isPostgresUrl(databaseUrl: string): boolean {
  return databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://');
}

export async function createDatabase(databaseUrl: string): Promise<Database> {
  if (isPostgresUrl(databaseUrl)) return new PostgresDatabase(databaseUrl);
  // Load the built-in SQLite driver only for local development. Production
  // (PostgreSQL) never touches the experimental module.
  const { DatabaseSync: SqliteCtor } = await import('node:sqlite');
  return new SqliteDatabase(databaseUrl, SqliteCtor);
}
