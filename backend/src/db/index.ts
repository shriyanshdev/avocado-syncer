import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

export type DbValue = string | number | null;
export type DbRow = Record<string, unknown>;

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
  close(): Promise<void>;
}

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
