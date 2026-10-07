import { DatabaseSync } from 'node:sqlite';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createRenderApp } from '../server/render-app';
import worker from '../worker/index';
import type { Database, Env, Statement } from '../worker/types';

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of disposals.splice(0)) await dispose(); });
const publicOrigin = 'https://playtest.example';

async function fixture(options: { behindRenderProxy?: boolean; captureOnly?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE playtest_operations (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, fingerprint TEXT NOT NULL,
    status TEXT NOT NULL, provider_id TEXT, context_json TEXT NOT NULL,
    result_json TEXT, blob_key TEXT, error TEXT, created_at INTEGER NOT NULL
  ); CREATE TABLE playtest_login_attempts (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  const faults = { database: false };
  const DB: Database = {
    prepare(sql) {
      let values: unknown[] = [];
      const statement: Statement = {
        bind(...arguments_) { values = arguments_; return statement; },
        async first<T>() {
          if (faults.database) throw new Error('Test database unavailable');
          return (sqlite.prepare(sql).get(...values as never[]) as T | undefined) ?? null;
        },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...values as never[]).changes) } }; },
      };
      return statement;
    },
    async batch(statements) { return await Promise.all(statements.map(statement => statement.run())); },
  };
  const env: Env = {
    DB, BUCKET: { async put() {}, async get() { return null; }, async delete() {} },
    ASSETS: { async fetch() { return new Response('missing', { status: 404 }); } },
    PLAYTEST_ACCESS_CODE: 'test-access-code', PLAYTEST_SESSION_SECRET: 'test-session-secret',
  };
  const staticDirectory = mkdtempSync(join(tmpdir(), 'render-playtest-http-'));
  writeFileSync(join(staticDirectory, 'index.html'), '<!doctype html><title>理想生活</title><div id="root">试玩</div>');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lVkAAAAASUVORK5CYII=', 'base64');
  writeFileSync(join(staticDirectory, 'cottage.png'), png);
  const captured: { url: string; method: string; ip: string | null; bodyLength: number }[] = [];
  const app = createRenderApp({ env, publicOrigin, staticDirectory, behindRenderProxy: options.behindRenderProxy,
    handler: { async fetch(request, environment) {
      const bodyLength = ['GET', 'HEAD'].includes(request.method) ? 0 : (await request.clone().arrayBuffer()).byteLength;
      captured.push({ url: request.url, method: request.method, ip: request.headers.get('cf-connecting-ip'), bodyLength });
      if (options.captureOnly) return new Response(JSON.stringify({ bodyLength }), { headers: { 'content-type': 'application/json' } });
      return await worker.fetch(request, environment);
    } },
  });
  const server = createServer(app);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    sqlite.close(); rmSync(staticDirectory, { recursive: true, force: true });
    throw error;
  }
  disposals.push(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    sqlite.close(); rmSync(staticDirectory, { recursive: true, force: true });
  });
  const port = (server.address() as AddressInfo).port;
  function request(path: string, options: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {}) {
    return new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: Buffer; json(): unknown }>((resolve, reject) => {
      const incoming = httpRequest({ hostname: '127.0.0.1', port, path, method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
        headers: { host: 'playtest.example', origin: publicOrigin, ...(options.body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(options.body)) }), ...options.headers } }, response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(Buffer.from(chunk)));
        response.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({ status: response.statusCode!, headers: response.headers, body, json() { return JSON.parse(body.toString()); } });
        });
        response.on('error', reject);
      });
      incoming.on('error', reject);
      incoming.end(options.body);
    });
  }
  return { request, captured, faults, sqlite, png };
}

describe('Render HTTP bridge', () => {
  it('serves anonymous health checks while anonymous sessions stay unauthenticated', async () => {
    const f = await fixture();
    const health = await f.request('/healthz');
    expect(health.status).toBe(200);
    expect(health.json()).toEqual({ ok: true });
    expect(health.headers['cache-control']).toBe('no-store');
    const session = await f.request('/api/playtest/session');
    expect(session.status).toBe(200);
    expect(session.json()).toMatchObject({ authenticated: false, aiConfigured: false });
    expect((await f.request('/api/health')).status).toBe(401);
    f.faults.database = true;
    expect((await f.request('/healthz')).status).toBe(503);
  });

  it('runs actual Worker authentication and returns a secure signed HTTP-only cookie', async () => {
    const f = await fixture();
    expect((await f.request('/api/playtest/login', { body: JSON.stringify({ code: 'wrong' }) })).status).toBe(401);
    const login = await f.request('/api/playtest/login', { body: JSON.stringify({ code: 'test-access-code' }) });
    expect(login.status).toBe(200);
    const cookie = login.headers['set-cookie']![0];
    expect(cookie).toMatch(/life_playtest=[0-9a-f-]{36}\.\d{10}\.[0-9a-f]{64}; HttpOnly; Secure; SameSite=Strict; Path=\//);
    const session = await f.request('/api/playtest/session', { headers: { cookie: cookie.split(';')[0] } });
    expect(session.json()).toMatchObject({ authenticated: true, aiConfigured: false });
    const changed = cookie.split(';')[0].slice(0, -1) + (cookie.split(';')[0].endsWith('a') ? 'b' : 'a');
    expect((await f.request('/api/playtest/session', { headers: { cookie: changed } })).json()).toMatchObject({ authenticated: false });
  });

  it('keeps the fixed HTTPS origin behind Render and rejects hostile origin or host headers', async () => {
    const f = await fixture({ behindRenderProxy: true });
    const forwarded = await f.request('/api/playtest/session', { headers: { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'attacker.example' } });
    expect(forwarded.status).toBe(200);
    expect(f.captured.at(-1)?.url).toBe(`${publicOrigin}/api/playtest/session`);
    expect((await f.request('/api/playtest/login', { headers: { origin: 'https://attacker.example' }, body: JSON.stringify({ code: 'test-access-code' }) })).status).toBe(403);
    const before = f.captured.length;
    expect((await f.request('/api/playtest/session', { headers: { host: 'attacker.example' } })).status).toBe(403);
    expect(f.captured).toHaveLength(before);
    expect((await f.request('/api/playtest/session', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
  });

  it('overwrites visitor CF IP headers and ignores forwarded addresses when running locally', async () => {
    const f = await fixture({ captureOnly: true });
    await f.request('/api/capture', { headers: { 'cf-connecting-ip': '198.51.100.90', 'x-forwarded-for': '203.0.113.20, 203.0.113.30' } });
    expect(f.captured.at(-1)?.ip).toBe('127.0.0.1');
  });

  it('trusts only the last Render forwarding hop so changing a visitor prefix cannot change its limit bucket', async () => {
    const f = await fixture({ behindRenderProxy: true });
    for (let index = 0; index < 10; index++) {
      const response = await f.request('/api/playtest/login', {
        headers: { 'cf-connecting-ip': `192.0.2.${index}`, 'x-forwarded-for': `192.0.2.${index}, 203.0.113.55` },
        body: JSON.stringify({ code: 'wrong' }),
      });
      expect(response.status).toBe(401);
      expect(f.captured.at(-1)?.ip).toBe('203.0.113.55');
    }
    expect((await f.request('/api/playtest/login', { headers: { 'x-forwarded-for': '192.0.2.250, 203.0.113.55' }, body: JSON.stringify({ code: 'test-access-code' }) })).status).toBe(429);
    expect(f.sqlite.prepare('SELECT COUNT(*) AS total FROM playtest_login_attempts').get()).toMatchObject({ total: 1 });
  });

  it('enforces the twelve-million-byte API limit before bridging requests', async () => {
    const f = await fixture({ captureOnly: true });
    const accepted = await f.request('/api/capture', { body: Buffer.alloc(12_000_000, 0x61) });
    expect(accepted.status).toBe(200);
    expect(accepted.json()).toEqual({ bodyLength: 12_000_000 });
    expect((await f.request('/api/capture', { body: Buffer.alloc(12_000_001, 0x61) })).status).toBe(413);
    expect(f.captured).toHaveLength(1);
    expect((await f.request('/api/playtest/login', { body: Buffer.alloc(1025, 0x61) })).status).toBe(413);
  }, 20_000);

  it('serves HTML routes and image assets with the expected security headers', async () => {
    const f = await fixture();
    const html = await f.request('/space');
    expect(html.status).toBe(200);
    expect(html.body.toString()).toContain('<title>理想生活</title>');
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.headers['x-frame-options']).toBe('DENY');
    expect(html.headers['x-content-type-options']).toBe('nosniff');
    expect(html.headers['x-robots-tag']).toBe('noindex, nofollow');
    const image = await f.request('/cottage.png');
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.body).toEqual(f.png);
    expect(f.captured).toHaveLength(0);
  });
});
