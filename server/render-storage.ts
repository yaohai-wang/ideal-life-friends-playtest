import pg from 'pg';
import type { Bucket, Database, Statement } from '../worker/types';

export interface QueryResultLike {
  rows: Record<string, unknown>[];
  rowCount?: number | null;
}
export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<QueryResultLike>;
}
export interface StoragePool extends Queryable {
  connect(): Promise<Queryable & { release(): void }>;
  end(): Promise<void>;
}

// All reservations and other writes share this transaction lock. READ COMMITTED
// gives the reservation a fresh snapshot after it acquires the lock.
const WRITE_LOCK = 946382157;
const HOUR = 3_600_000;
const WEEK = 7 * 86_400_000;
const timestampColumns = new Set(['created_at', 'expires_at', 'updated_at']);

export function postgresParameters(sql: string) {
  let output = '', count = 0, index = 0;
  while (index < sql.length) {
    const character = sql[index];
    if (character === "'" || character === '"') {
      const quote = character;
      const escaped = quote === "'" && index > 0 && /[eE]/.test(sql[index - 1]) && (index < 2 || !/[\w$]/.test(sql[index - 2]));
      output += sql[index++];
      while (index < sql.length) {
        const next = sql[index++]; output += next;
        if (escaped && next === '\\' && index < sql.length) output += sql[index++];
        else if (next === quote) {
          if (sql[index] === quote) output += sql[index++];
          else break;
        }
      }
    } else if (sql.startsWith('--', index)) {
      const end = sql.indexOf('\n', index);
      const next = end < 0 ? sql.length : end + 1;
      output += sql.slice(index, next); index = next;
    } else if (sql.startsWith('/*', index)) {
      let depth = 1; output += '/*'; index += 2;
      while (index < sql.length && depth) {
        if (sql.startsWith('/*', index)) { depth++; output += '/*'; index += 2; }
        else if (sql.startsWith('*/', index)) { depth--; output += '*/'; index += 2; }
        else output += sql[index++];
      }
    } else if (character === '$' && /^\$(?:[A-Za-z_]\w*)?\$/.test(sql.slice(index))) {
      const delimiter = sql.slice(index).match(/^\$(?:[A-Za-z_]\w*)?\$/)![0];
      const end = sql.indexOf(delimiter, index + delimiter.length);
      const next = end < 0 ? sql.length : end + delimiter.length;
      output += sql.slice(index, next); index = next;
    } else if (character === '?') { output += `$${++count}`; index++; }
    else { output += character; index++; }
  }
  return { sql: output, count };
}

function normalizeRow<T>(row: Record<string, unknown>): T {
  const normalized = { ...row };
  for (const column of timestampColumns) {
    if (typeof normalized[column] === 'string') {
      const value = Number(normalized[column]);
      if (!Number.isSafeInteger(value)) throw new Error('Invalid database timestamp');
      normalized[column] = value;
    }
  }
  return normalized as T;
}

const migration = `
  CREATE TABLE IF NOT EXISTS playtest_operations (
    id text PRIMARY KEY,
    owner text NOT NULL,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    status text NOT NULL,
    provider_id text,
    context_json text NOT NULL,
    result_json text,
    blob_key text,
    error text,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL DEFAULT (floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint)
  );
  ALTER TABLE playtest_operations ADD COLUMN IF NOT EXISTS updated_at bigint NOT NULL
    DEFAULT (floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint);
  CREATE INDEX IF NOT EXISTS playtest_operations_owner_created ON playtest_operations (owner, created_at);
  CREATE INDEX IF NOT EXISTS playtest_operations_created ON playtest_operations (created_at);
  CREATE INDEX IF NOT EXISTS playtest_operations_updated ON playtest_operations (status, updated_at);
  CREATE TABLE IF NOT EXISTS playtest_login_attempts (
    bucket text PRIMARY KEY,
    attempts integer NOT NULL,
    expires_at bigint NOT NULL
  );
  CREATE INDEX IF NOT EXISTS playtest_login_expiry ON playtest_login_attempts (expires_at);
  CREATE TABLE IF NOT EXISTS playtest_blobs (
    key text PRIMARY KEY,
    value text NOT NULL,
    updated_at bigint NOT NULL DEFAULT (floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint)
  );
  CREATE OR REPLACE FUNCTION playtest_touch_operation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.updated_at := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
      RETURN NEW;
    END;
  $$;
  DROP TRIGGER IF EXISTS playtest_operation_updated ON playtest_operations;
  CREATE TRIGGER playtest_operation_updated BEFORE UPDATE ON playtest_operations
    FOR EACH ROW EXECUTE FUNCTION playtest_touch_operation();
`;

export async function createStorageFromPool(pool: StoragePool) {
  let closed = false;
  function ensureOpen() { if (closed) throw new Error('Playtest storage is closed'); }
  async function transaction<T>(action: (client: Queryable) => Promise<T>): Promise<T> {
    ensureOpen();
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await client.query(`SELECT pg_advisory_xact_lock(${WRITE_LOCK})`);
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* The original error remains the cause. */ }
      throw error;
    } finally { client.release(); }
  }
  // Startup refuses to serve requests until all required tables exist.
  await transaction(async client => { await client.query(migration); });

  class PgStatement implements Statement {
    private values: unknown[] = [];
    private readonly converted;
    constructor(sql: string) { this.converted = postgresParameters(sql); }
    bind(...values: unknown[]) {
      const statement = new PgStatement(this.converted.sql);
      // Preserve the placeholder count because the new SQL already contains $n.
      statement.converted.count = this.converted.count;
      statement.values = values;
      return statement;
    }
    async execute(client: Queryable) {
      if (this.values.length !== this.converted.count) throw new Error('Incorrect database parameter count');
      return await client.query(this.converted.sql, this.values);
    }
    async first<T = Record<string, unknown>>() {
      ensureOpen();
      const mutation = !/^\s*SELECT\b/i.test(this.converted.sql);
      const result = mutation ? await transaction(client => this.execute(client)) : await this.execute(pool);
      return result.rows[0] ? normalizeRow<T>(result.rows[0]) : null;
    }
    async run() {
      const result = await transaction(client => this.execute(client));
      return { meta: { changes: result.rowCount ?? 0 } };
    }
  }
  const DB: Database = {
    prepare(sql) { ensureOpen(); return new PgStatement(sql); },
    async batch(statements) {
      if (!statements.every(statement => statement instanceof PgStatement)) throw new Error('Statement belongs to another database');
      return await transaction(async client => {
        const results: unknown[] = [];
        for (const statement of statements as PgStatement[]) {
          const result = await statement.execute(client);
          results.push({ meta: { changes: result.rowCount ?? 0 } });
        }
        return results;
      });
    },
  };
  const BUCKET: Bucket = {
    async put(key, value) {
      await transaction(async client => { await client.query(`INSERT INTO playtest_blobs (key, value) VALUES ($1, $2)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
          updated_at = floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint`, [key, value]); });
    },
    async get(key) {
      ensureOpen();
      const result = await pool.query('SELECT value FROM playtest_blobs WHERE key = $1', [key]);
      return result.rows[0] ? { async text() { return String(result.rows[0].value); } } : null;
    },
    async delete(key) { await transaction(async client => { await client.query('DELETE FROM playtest_blobs WHERE key = $1', [key]); }); },
  };
  async function cleanup(now = Date.now()) {
    if (!Number.isSafeInteger(now)) throw new Error('Invalid cleanup timestamp');
    await transaction(async client => {
      await client.query('DELETE FROM playtest_login_attempts WHERE expires_at <= $1', [now]);
      await client.query(`DELETE FROM playtest_blobs WHERE key IN (
        SELECT blob_key FROM playtest_operations
        WHERE created_at < $1 OR (status <> 'running' AND updated_at < $2)
      )`, [now - WEEK, now - HOUR]);
      await client.query('DELETE FROM playtest_operations WHERE created_at < $1', [now - WEEK]);
      await client.query(`UPDATE playtest_operations SET context_json = '{}', result_json = NULL, blob_key = NULL,
        status = CASE WHEN status = 'completed' THEN 'failed' ELSE status END,
        error = CASE WHEN status = 'completed' THEN $2 ELSE error END
        WHERE status <> 'running' AND updated_at < $1
          AND (context_json <> '{}' OR result_json IS NOT NULL OR blob_key IS NOT NULL OR status = 'completed')`,
      [now - HOUR, '试玩结果已过保存时间，请保留浏览器中的本地记录。']);
      await client.query(`DELETE FROM playtest_blobs WHERE updated_at < $1
        AND NOT EXISTS (SELECT 1 FROM playtest_operations WHERE blob_key = playtest_blobs.key)
        AND NOT EXISTS (SELECT 1 FROM playtest_operations
          WHERE status = 'running' AND playtest_blobs.key = 'operations/' || id || '.json')`, [now - HOUR]);
    });
  }
  async function close() { if (!closed) { closed = true; await pool.end(); } }
  return { DB, BUCKET, cleanup, close };
}

export async function createRenderStorage(databaseUrl: string) {
  const parsed = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error('DATABASE_URL must be a PostgreSQL connection');
  const pool = new pg.Pool({
    connectionString: databaseUrl, max: 5, connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000, statement_timeout: 10_000, query_timeout: 12_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  pool.on('error', () => { console.error('playtest_database_unavailable'); });
  try { return await createStorageFromPool(pool); }
  catch (error) { await pool.end(); throw error; }
}
