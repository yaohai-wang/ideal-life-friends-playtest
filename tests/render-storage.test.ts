import { PGlite } from '@electric-sql/pglite';
import type OpenAI from 'openai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStorageFromPool, postgresParameters, type StoragePool } from '../server/render-storage';
import { createWorker } from '../worker/index';
import type { Env } from '../worker/types';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const plan = { summary: '有时间学习与散步。', goals: [{ title: '学习绘画', direction: '学习', importance: 4, reason: '你希望培养创作习惯。' }] };

async function fixture() {
  const database = new PGlite();
  // PGlite has one backend. This pool preserves a connection's transaction
  // while exercising real PostgreSQL parsing, locking and statement semantics.
  let tail = Promise.resolve();
  async function acquire() {
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return release;
  }
  const statements: string[] = [];
  async function query(sql: string, values?: unknown[]) {
    statements.push(sql);
    if (sql.includes('CREATE TABLE IF NOT EXISTS')) {
      await database.exec(sql); return { rows: [], rowCount: 0 };
    }
    const result = await database.query<Record<string, unknown>>(sql, values);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  }
  const pool: StoragePool = {
    async query(sql, values) { const release = await acquire(); try { return await query(sql, values); } finally { release(); } },
    async connect() { const release = await acquire(); return { query, release }; },
    async end() { const release = await acquire(); try { await database.close(); } finally { release(); } },
  };
  const storage = await createStorageFromPool(pool);
  cleanups.push(storage.close);
  const create = vi.fn(async () => ({ id: 'resp_test', status: 'queued' }));
  const retrieve = vi.fn(async () => ({ id: 'resp_test', status: 'completed', output: [], output_text: JSON.stringify(plan) }));
  const worker = createWorker(() => ({ responses: { create, retrieve } }) as unknown as OpenAI);
  const env: Env = { ...storage, ASSETS: { async fetch() { return new Response('asset'); } },
    PLAYTEST_ACCESS_CODE: 'test-access-code', PLAYTEST_SESSION_SECRET: 'test-session-secret', OPENAI_API_KEY: 'test-key' };
  let sequence = 0;
  const request = (path: string, options: { cookie?: string; body?: unknown; ip?: string } = {}) => worker.fetch(new Request(`https://playtest.example${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: { origin: 'https://playtest.example', 'content-type': 'application/json',
      'cf-connecting-ip': options.ip ?? `192.0.2.${++sequence}`, ...(options.cookie ? { cookie: options.cookie } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  }), env);
  async function signIn() {
    const response = await request('/api/playtest/login', { body: { code: env.PLAYTEST_ACCESS_CODE } });
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')!.split(';')[0];
    const owner = cookie.split('=')[1].split('.')[0];
    return { cookie, owner };
  }
  const input = () => ({ operationId: crypto.randomUUID(), goalsText: '学习绘画', idealLife: '有时间学习与散步', horizonYears: 1 });
  const imageInput = () => ({ operationId: crypto.randomUUID(), imageDataUrl: 'data:image/png;base64,aW1hZ2U=', snapshot: {}, goals: [], style: '暖木色', futureDegree: '一年后' });
  async function seed(count: number, owner: string, kind = 'life', status = 'acknowledged', now = Date.now()) {
    await storage.DB.batch(Array.from({ length: count }, () => storage.DB.prepare(`INSERT INTO playtest_operations
      (id, owner, kind, fingerprint, status, context_json, created_at) VALUES (?, ?, ?, 'seed', ?, '{}', ?)`)
    .bind(crypto.randomUUID(), owner, kind, status, now)));
  }
  return { pool, database, storage, request, signIn, input, imageInput, seed, create, retrieve, statements };
}

describe('Render PostgreSQL adapter', () => {
  it('only replaces parameter markers outside SQL strings, identifiers and comments', () => {
    const source = `SELECT '?', "?", E'it\\'s ?', $$?$$, $body$?$body$, ? -- ?\n /* ? /* ? */ ? */ , ?`;
    const result = postgresParameters(source);
    expect(result.count).toBe(2);
    expect(result.sql).toBe(`SELECT '?', "?", E'it\\'s ?', $$?$$, $body$?$body$, $1 -- ?\n /* ? /* ? */ ? */ , $2`);
  });

  it('runs the login UPSERT on PostgreSQL and enforces the same ten-attempt limit', async () => {
    const f = await fixture();
    for (let index = 0; index < 10; index++) {
      expect((await f.request('/api/playtest/login', { ip: '192.0.2.90', body: { code: 'wrong' } })).status).toBe(401);
    }
    expect((await f.request('/api/playtest/login', { ip: '192.0.2.90', body: { code: 'test-access-code' } })).status).toBe(429);
    expect(await f.storage.DB.prepare('SELECT attempts FROM playtest_login_attempts').first()).toEqual({ attempts: 10 });
  });

  it('serializes concurrent reservations so the final global daily slot is used once', async () => {
    const f = await fixture();
    await f.seed(59, 'previous-browser');
    const visitors = await Promise.all(Array.from({ length: 20 }, () => f.signIn()));
    const responses = await Promise.all(visitors.map(visitor => f.request('/api/life/plan', { cookie: visitor.cookie, body: f.input() })));
    expect(responses.filter(response => response.status === 202)).toHaveLength(1);
    expect(responses.filter(response => response.status === 429)).toHaveLength(19);
    expect(f.create).toHaveBeenCalledTimes(1);
    expect((await f.pool.query('SELECT COUNT(*) AS count FROM playtest_operations')).rows[0].count).toBe(60);
    for (let index = 0; index < f.statements.length; index++) {
      if (f.statements[index].startsWith('BEGIN')) expect(f.statements[index + 1]).toMatch(/pg_advisory_xact_lock/);
    }
  }, 20_000);

  it('preserves browser daily usage and idempotency after acknowledgement', async () => {
    const f = await fixture(), visitor = await f.signIn(), other = await f.signIn();
    await f.seed(11, visitor.owner);
    const input = f.input();
    expect((await f.request('/api/life/plan', { cookie: visitor.cookie, body: input })).status).toBe(202);
    expect((await f.request('/api/life/plan', { cookie: visitor.cookie, body: input })).status).toBe(202);
    expect((await f.request(`/api/operations/${input.operationId}`, { cookie: other.cookie })).status).toBe(404);
    expect((await f.request(`/api/operations/${input.operationId}`, { cookie: visitor.cookie })).status).toBe(200);
    expect((await f.request(`/api/operations/${input.operationId}/ack`, { cookie: visitor.cookie, body: {} })).status).toBe(200);
    expect(await f.storage.DB.prepare('SELECT status, result_json, context_json FROM playtest_operations WHERE id = ?').bind(input.operationId).first())
      .toMatchObject({ status: 'acknowledged', result_json: null, context_json: '{}' });
    expect((await f.request('/api/life/plan', { cookie: visitor.cookie, body: f.input() })).status).toBe(429);
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it('distinguishes image and analysis quotas and stores images until ack', async () => {
    const f = await fixture(), visitor = await f.signIn();
    await f.seed(12, visitor.owner);
    f.retrieve.mockResolvedValue({ id: 'resp_image', status: 'completed', output: [{ type: 'image_generation_call', result: 'aW1hZ2U=' }], output_text: '' } as never);
    for (let index = 0; index < 2; index++) {
      const input = f.imageInput();
      expect((await f.request('/api/future-homes', { cookie: visitor.cookie, body: input })).status).toBe(202);
      expect(await (await f.request(`/api/operations/${input.operationId}`, { cookie: visitor.cookie })).json()).toMatchObject({ status: 'completed', result: { base64: 'aW1hZ2U=' } });
      expect(await f.storage.BUCKET.get(`operations/${input.operationId}.json`)).not.toBeNull();
      await f.request(`/api/operations/${input.operationId}/ack`, { cookie: visitor.cookie, body: {} });
      expect(await f.storage.BUCKET.get(`operations/${input.operationId}.json`)).toBeNull();
    }
    expect((await f.request('/api/future-homes', { cookie: visitor.cookie, body: f.imageInput() })).status).toBe(429);
  });

  it('rolls back a failed batch without leaving a partial row', async () => {
    const f = await fixture();
    await expect(f.storage.DB.batch([
      f.storage.DB.prepare('INSERT INTO playtest_login_attempts VALUES (?, ?, ?)').bind('same', 1, Date.now()),
      f.storage.DB.prepare('INSERT INTO playtest_login_attempts VALUES (?, ?, ?)').bind('same', 2, Date.now()),
    ])).rejects.toThrow();
    expect(await f.storage.DB.prepare('SELECT * FROM playtest_login_attempts WHERE bucket = ?').bind('same').first()).toBeNull();
  });

  it('cleans expired payloads and login buckets without deleting fresh completion or daily counts', async () => {
    const f = await fixture(), now = Date.now();
    const old = crypto.randomUUID(), fresh = crypto.randomUUID(), active = crypto.randomUUID(), ancient = crypto.randomUUID();
    for (const [id, status, created] of [[old, 'completed', now - 7_200_000], [fresh, 'running', now - 7_200_000], [active, 'running', now - 7_200_000], [ancient, 'completed', now - 8 * 86_400_000]] as const) {
      await f.storage.DB.prepare(`INSERT INTO playtest_operations
        (id, owner, kind, fingerprint, status, context_json, result_json, blob_key, created_at, updated_at)
        VALUES (?, 'owner', 'future', 'seed', ?, '{}', ?, ?, ?, ?)`)
      .bind(id, status, '{}', `operations/${id}.json`, created, created).run();
      await f.storage.BUCKET.put(`operations/${id}.json`, 'image');
    }
    // Completing an old task must refresh its cleanup clock in the database.
    await f.storage.DB.prepare("UPDATE playtest_operations SET status = 'completed' WHERE id = ?").bind(fresh).run();
    await f.storage.DB.prepare('INSERT INTO playtest_login_attempts VALUES (?, ?, ?)').bind('expired', 10, now - 1).run();
    await f.storage.cleanup(now);
    expect(await f.storage.BUCKET.get(`operations/${old}.json`)).toBeNull();
    expect(await f.storage.DB.prepare('SELECT status, result_json, blob_key FROM playtest_operations WHERE id = ?').bind(old).first())
      .toMatchObject({ status: 'failed', result_json: null, blob_key: null });
    expect(await f.storage.BUCKET.get(`operations/${fresh}.json`)).not.toBeNull();
    expect(await f.storage.BUCKET.get(`operations/${active}.json`)).not.toBeNull();
    expect(await f.storage.DB.prepare('SELECT * FROM playtest_operations WHERE id = ?').bind(ancient).first()).toBeNull();
    expect((await f.pool.query('SELECT COUNT(*) AS count FROM playtest_operations')).rows[0].count).toBe(3);
    expect(await f.storage.DB.prepare('SELECT * FROM playtest_login_attempts WHERE bucket = ?').bind('expired').first()).toBeNull();
  });

  it('fails closed after shutdown', async () => {
    const f = await fixture();
    await f.storage.close();
    expect(() => f.storage.DB.prepare('SELECT 1')).toThrow(/closed/);
    await expect(f.storage.BUCKET.get('any')).rejects.toThrow(/closed/);
  });
});
