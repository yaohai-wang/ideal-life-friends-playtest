import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type OpenAI from 'openai';
import { createWorker } from '../worker/index';
import type { Database, Env, Statement } from '../worker/types';

const connections: DatabaseSync[] = [];
afterEach(() => { connections.splice(0).forEach(connection => connection.close()); });
const plan = { summary: '有时间学习与散步。', goals: [{ title: '学习绘画', direction: '学习', importance: 4, reason: '你希望培养创作习惯。' }] };
function fixture() {
  const sqlite = new DatabaseSync(':memory:'); connections.push(sqlite);
  sqlite.exec(readFileSync('drizzle/0000_far_the_fury.sql', 'utf8'));
  const faults = { result: false, providerWrites: 0 };
  const db: Database = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement: Statement = {
        bind(...args) { values = args; return statement; },
        async first<T>() { return (sqlite.prepare(sql).get(...values as never[]) as T | undefined) ?? null; },
        async run() {
          if (faults.result && sql.includes('result_json = ?')) throw new Error('temporary D1 outage');
          if (faults.providerWrites > 0 && sql.includes('SET provider_id = ?')) { faults.providerWrites--; throw new Error('temporary D1 outage'); }
          return { meta: { changes: Number(sqlite.prepare(sql).run(...values as never[]).changes) } };
        },
      };
      return statement;
    },
    async batch(statements) { return Promise.all(statements.map(statement => statement.run())); },
  };
  const objects = new Map<string, string>();
  const create = vi.fn(async (_parameters: unknown) => ({ id: 'resp_test', status: 'queued' }));
  const retrieve = vi.fn(async () => ({ id: 'resp_test', status: 'completed', output: [], output_text: JSON.stringify(plan) }));
  const client = { responses: { create, retrieve } } as unknown as OpenAI;
  const worker = createWorker(() => client);
  const env: Env = {
    DB: db, BUCKET: { async put(key, value) { objects.set(key, value); }, async get(key) { const value = objects.get(key); return value ? { async text() { return value; } } : null; }, async delete(key) { objects.delete(key); } },
    ASSETS: { async fetch() { return new Response('asset'); } },
    PLAYTEST_ACCESS_CODE: 'test-access-code', PLAYTEST_SESSION_SECRET: 'test-session-signing-secret', OPENAI_API_KEY: 'test-server-key',
  };
  let requestNumber = 0;
  const request = (path: string, options: { cookie?: string; body?: unknown; origin?: string } = {}) => worker.fetch(new Request(`https://playtest.example${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: { ...(options.cookie ? { cookie: options.cookie } : {}), ...(options.body === undefined ? {} : { 'content-type': 'application/json' }), origin: options.origin ?? 'https://playtest.example', 'cf-connecting-ip': `192.0.2.${++requestNumber}` },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  }), env);
  async function signIn() {
    const response = await request('/api/playtest/login', { body: { code: env.PLAYTEST_ACCESS_CODE } });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('HttpOnly; Secure; SameSite=Strict');
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const input = (id = crypto.randomUUID()) => ({ operationId: id, goalsText: '学习绘画', idealLife: '有时间学习与散步', horizonYears: 1 });
  async function complete(cookie: string, id: string) {
    const queried = await request(`/api/operations/${id}`, { cookie });
    expect(queried.status).toBe(200);
    const ack = await request(`/api/operations/${id}/ack`, { cookie, body: {} });
    expect(ack.status).toBe(200);
  }
  return { sqlite, faults, env, request, signIn, create, retrieve, objects, input, complete };
}

describe('固定试玩站点的访问、配额与持久结果', () => {
  it('无访问码或跨站请求不能调用 AI，错误码不发放会话', async () => {
    const f = fixture();
    expect((await f.request('/api/life/plan', { body: f.input() })).status).toBe(401);
    expect((await f.request('/api/playtest/login', { body: { code: 'wrong' } })).status).toBe(401);
    expect((await f.request('/api/playtest/login', { body: { code: f.env.PLAYTEST_ACCESS_CODE }, origin: 'https://other.example' })).status).toBe(403);
    const cookie = await f.signIn();
    expect((await f.request('/api/health', { cookie: cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a') })).status).toBe(401);
    expect(f.create).not.toHaveBeenCalled();
  });
  it('不同浏览器不能查询、确认或复用他人的操作，重复提交只生成一次', async () => {
    const f = fixture(), first = await f.signIn(), second = await f.signIn(), input = f.input();
    expect((await f.request('/api/life/plan', { cookie: first, body: input })).status).toBe(202);
    expect((await f.request('/api/life/plan', { cookie: first, body: input })).status).toBe(202);
    expect((await f.request('/api/life/plan', { cookie: first, body: { ...input, idealLife: '改变输入' } })).status).toBe(409);
    expect((await f.request(`/api/operations/${input.operationId}`, { cookie: second })).status).toBe(404);
    expect((await f.request(`/api/operations/${input.operationId}/ack`, { cookie: second, body: {} })).status).toBe(404);
    expect((await f.request('/api/life/plan', { cookie: second, body: input })).status).toBe(404);
    await f.complete(first, input.operationId);
    expect((await f.request('/api/life/plan', { cookie: first, body: input })).status).toBe(404);
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.create.mock.calls[0][0]).toMatchObject({ background: true, store: false });
  });
  it('保存结果后的 ack 不重置浏览器日额度，无效输入不占用额度', async () => {
    const f = fixture(), cookie = await f.signIn();
    expect((await f.request('/api/life/plan', { cookie, body: { ...f.input(), goalsText: '' } })).status).toBe(400);
    for (let index = 0; index < 12; index++) {
      const input = f.input(); expect((await f.request('/api/life/plan', { cookie, body: input })).status).toBe(202);
      await f.complete(cookie, input.operationId);
    }
    expect((await f.request('/api/life/plan', { cookie, body: f.input() })).status).toBe(429);
    expect(f.create).toHaveBeenCalledTimes(12);
  });
  it('新浏览器不能绕过全站日额度', async () => {
    const f = fixture();
    for (let user = 0; user < 5; user++) {
      const cookie = await f.signIn();
      for (let index = 0; index < 12; index++) {
        const input = f.input(); expect((await f.request('/api/life/plan', { cookie, body: input })).status).toBe(202);
        await f.complete(cookie, input.operationId);
      }
    }
    expect((await f.request('/api/life/plan', { cookie: await f.signIn(), body: f.input() })).status).toBe(429);
    expect(f.create).toHaveBeenCalledTimes(60);
  });
  it('临时结果存储故障保留原任务，恢复后仍能保存同一结果', async () => {
    const f = fixture(), cookie = await f.signIn(), input = f.input();
    await f.request('/api/life/plan', { cookie, body: input });
    f.faults.result = true;
    expect((await f.request(`/api/operations/${input.operationId}`, { cookie })).status).toBe(503);
    expect(f.sqlite.prepare('SELECT status, provider_id FROM playtest_operations').get()).toMatchObject({ status: 'running', provider_id: 'resp_test' });
    f.faults.result = false;
    const result = await f.request(`/api/operations/${input.operationId}`, { cookie });
    expect(await result.json()).toMatchObject({ status: 'completed', result: plan });
    expect(f.create).toHaveBeenCalledTimes(1);
  });
  it('图片结果保存到对象存储，ack清理临时图片并保留每日两次的限制', async () => {
    const f = fixture(), cookie = await f.signIn();
    f.retrieve.mockResolvedValue({ id: 'resp_image', status: 'completed', output: [{ type: 'image_generation_call', result: 'aW1hZ2U=' }], output_text: '' } as never);
    for (let index = 0; index < 2; index++) {
      const input = { operationId: crypto.randomUUID(), imageDataUrl: 'data:image/png;base64,aW1hZ2U=', snapshot: {}, goals: [], style: '暖木色', futureDegree: '一年后' };
      expect((await f.request('/api/future-homes', { cookie, body: input })).status).toBe(202);
      const response = await f.request(`/api/operations/${input.operationId}`, { cookie });
      expect(await response.json()).toMatchObject({ status: 'completed', result: { base64: 'aW1hZ2U=', mimeType: 'image/png' } });
      expect(f.objects.size).toBe(1);
      await f.complete(cookie, input.operationId);
      expect(f.objects.size).toBe(0);
    }
    const input = { operationId: crypto.randomUUID(), imageDataUrl: 'data:image/png;base64,aW1hZ2U=', snapshot: {}, goals: [], style: '暖木色', futureDegree: '一年后' };
    expect((await f.request('/api/future-homes', { cookie, body: input })).status).toBe(429);
    expect(f.create).toHaveBeenCalledTimes(2);
  });
  it('保存提供商编号失败时只重试数据库写入', async () => {
    const f = fixture(), cookie = await f.signIn(), input = f.input();
    f.faults.providerWrites = 2;
    expect((await f.request('/api/life/plan', { cookie, body: input })).status).toBe(202);
    await f.complete(cookie, input.operationId);
    expect(f.create).toHaveBeenCalledTimes(1);
  });
  it('并发查询碰到提供商404时不覆盖已完成结果', async () => {
    const f = fixture(), cookie = await f.signIn(), input = f.input();
    await f.request('/api/life/plan', { cookie, body: input });
    f.retrieve.mockImplementationOnce(async () => {
      f.sqlite.prepare("UPDATE playtest_operations SET status = 'completed', result_json = ? WHERE id = ?").run(JSON.stringify(plan), input.operationId);
      throw Object.assign(new Error('expired'), { status: 404 });
    });
    const result = await f.request(`/api/operations/${input.operationId}`, { cookie });
    expect(await result.json()).toMatchObject({ status: 'completed', result: plan });
  });
});
