import OpenAI from 'openai';
import { runtimeModels, normalizeResult, requestParameters, type Kind } from './ai';
import { hash, json, login, sameOrigin, sessionOwner } from './auth';
import type { Env, Operation } from './types';
import { validateDailyRequest, validateFutureRequest, validateGoalRequest, validateLifeRequest, validateRoomRequest } from '../server/validation';

const limits = { analysisPerBrowser: 12, imagesPerBrowser: 2, analysisSite: 60, imagesSite: 10 };
const paths = {
  '/api/life/plan': { kind: 'life', validate: validateLifeRequest },
  '/api/daily/evaluate': { kind: 'daily', validate: validateDailyRequest },
  '/api/goals/analyze': { kind: 'goal', validate: validateGoalRequest },
  '/api/rooms/analyze': { kind: 'room', validate: validateRoomRequest },
  '/api/future-homes': { kind: 'future', validate: validateFutureRequest },
} as const;
const clientFor = (env: Env) => new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0, timeout: 30_000 });
const load = (env: Env, id: string) => env.DB.prepare('SELECT * FROM playtest_operations WHERE id = ?').bind(id).first<Operation>();
const publicOperation = (operation: Operation, result?: unknown) => ({ id: operation.id, kind: operation.kind, status: operation.status, ...(result === undefined ? {} : { result }), ...(operation.error ? { error: operation.error } : {}) });
function safeFailure(cause: unknown) {
  const error = cause as { code?: string; status?: number };
  if (error?.code === 'credit_balance_exhausted' || error?.code === 'insufficient_quota') return '试玩 AI 额度不足，请联系邀请你的朋友。';
  if (error?.status === 401 || error?.status === 403) return '试玩 AI 暂时不可用，请联系邀请你的朋友。';
  if (error?.status === 429) return 'AI 服务较忙，请稍后再试。';
  return 'AI 请求未能完成，输入已保留。本次操作不会发放积分。';
}
async function operationResponse(env: Env, operation: Operation) {
  if (operation.status === 'acknowledged') return json({ error: '这次结果已保存到当前浏览器。' }, 404);
  let result: unknown;
  if (operation.status === 'completed') {
    if (operation.blob_key) {
      const object = await env.BUCKET.get(operation.blob_key);
      if (!object) return json({ error: '图片结果暂时无法读取，请稍后查询。' }, 503);
      result = JSON.parse(await object.text());
    } else if (operation.result_json) result = JSON.parse(operation.result_json);
  }
  return json(publicOperation(operation, result), operation.status === 'running' ? 202 : 200);
}

export function createWorker(makeClient: typeof clientFor = clientFor) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const path = new URL(request.url).pathname;
      if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
      if (!sameOrigin(request)) return json({ error: '请从试玩网页内操作。' }, 403);
      try {
        if (path === '/api/playtest/login' && request.method === 'POST') return await login(request, env);
        const owner = await sessionOwner(request, env);
        if (path === '/api/playtest/session' && request.method === 'GET') return json({ authenticated: Boolean(owner), aiConfigured: Boolean(owner && env.OPENAI_API_KEY), limits });
        if (!owner) return json({ error: '请输入访问码后继续试玩。' }, 401);
        if (path === '/api/health' && request.method === 'GET') return json({ ok: true, aiConfigured: Boolean(env.OPENAI_API_KEY), models: runtimeModels(env), limits });
        const operationMatch = path.match(/^\/api\/operations\/([0-9a-f-]{16,64})(\/ack)?$/i);
        if (operationMatch) {
          const operation = await load(env, operationMatch[1]);
          if (!operation || operation.owner !== owner) return json({ error: '找不到这次操作，结果状态无法确认。' }, 404);
          if (operationMatch[2] && request.method === 'POST') {
            if (!['completed', 'acknowledged'].includes(operation.status)) return json({ error: '没有可确认的已完成操作。' }, 404);
            // Preserve the operation's fingerprint and daily usage after the browser saves it.
            await env.DB.prepare("UPDATE playtest_operations SET status = 'acknowledged', result_json = NULL, blob_key = NULL, context_json = '{}' WHERE id = ? AND owner = ?").bind(operation.id, owner).run();
            // Confirm the saved result before removing its temporary image. If
            // cleanup fails, the database cleanup job can remove the orphan.
            if (operation.blob_key) {
              try { await env.BUCKET.delete(operation.blob_key); }
              catch { console.error('playtest_ack_image_cleanup_failed'); }
            }
            return json({ ok: true });
          }
          if (!operationMatch[2] && request.method === 'GET') {
            if (operation.status !== 'running') return await operationResponse(env, operation);
            if (!operation.provider_id) {
              if (Date.now() - operation.created_at > 60_000) {
                await env.DB.prepare("UPDATE playtest_operations SET status = 'failed', error = ? WHERE id = ? AND provider_id IS NULL").bind('提交结果无法确认，请联系邀请你的朋友。本次操作不会自动重试。', operation.id).run();
                return await operationResponse(env, (await load(env, operation.id))!);
              }
              return await operationResponse(env, operation);
            }
            if (!env.OPENAI_API_KEY) return json({ error: '试玩 AI 暂时未配置，输入已保留。' }, 503);
            let response;
            try { response = await makeClient(env).responses.retrieve(operation.provider_id); }
            catch (cause) {
              if ((cause as { status?: number }).status !== 404) return json({ error: '暂时无法查询 AI 结果，请稍后重试。' }, 503);
              await env.DB.prepare("UPDATE playtest_operations SET status = 'failed', error = ?, context_json = '{}' WHERE id = ? AND status = 'running'").bind('AI 结果的查询时间已过，结果状态无法确认。本次操作不会自动重试。', operation.id).run();
              return await operationResponse(env, (await load(env, operation.id))!);
            }
            if (response.status === 'queued' || response.status === 'in_progress') return await operationResponse(env, operation);
            let result: unknown;
            try {
              if (response.status !== 'completed') throw new Error('incomplete');
              result = normalizeResult(operation.kind, JSON.parse(operation.context_json), response);
            } catch {
              await env.DB.prepare("UPDATE playtest_operations SET status = 'failed', error = ?, context_json = '{}' WHERE id = ? AND status = 'running'").bind('AI 未能返回有效结果，输入已保留。本次操作不会发放积分。', operation.id).run();
              return await operationResponse(env, (await load(env, operation.id))!);
            }
            try {
              if (operation.kind === 'future') {
                const blobKey = `operations/${operation.id}.json`;
                await env.BUCKET.put(blobKey, JSON.stringify(result));
                const saved = await env.DB.prepare("UPDATE playtest_operations SET status = 'completed', blob_key = ?, context_json = '{}' WHERE id = ? AND status = 'running'").bind(blobKey, operation.id).run();
                if (!saved.meta.changes && (await load(env, operation.id))?.status === 'acknowledged') await env.BUCKET.delete(blobKey);
              } else {
                await env.DB.prepare("UPDATE playtest_operations SET status = 'completed', result_json = ?, context_json = '{}' WHERE id = ? AND status = 'running'").bind(JSON.stringify(result), operation.id).run();
              }
            } catch {
              return json({ error: '结果暂时无法保存，请稍后查询原请求，不需要重新生成。' }, 503);
            }
            return await operationResponse(env, (await load(env, operation.id))!);
          }
        }
        const route = paths[path as keyof typeof paths];
        if (route && request.method === 'POST') {
          if (!env.OPENAI_API_KEY) return json({ error: '试玩 AI 尚未开放，房间布置和本地存档可以先体验。' }, 503);
          if (Number(request.headers.get('content-length') || 0) > 12_000_000) return json({ error: '图片过大，请缩小后再试。' }, 413);
          const raw = await request.text();
          if (raw.length > 12_000_000) return json({ error: '图片过大，请缩小后再试。' }, 413);
          let input: ReturnType<typeof route.validate>;
          try { input = route.validate(JSON.parse(raw)); } catch (cause) { return json({ error: cause instanceof Error ? cause.message : '请求无效。' }, 400); }
          const id = input.operationId;
          const fingerprint = await hash(JSON.stringify(input));
          const previous = await load(env, id);
          if (previous) {
            if (previous.owner !== owner) return json({ error: '找不到这次操作。' }, 404);
            if (previous.kind !== route.kind || previous.fingerprint !== fingerprint) return json({ error: '同一操作编号的输入已经改变。' }, 409);
            return await operationResponse(env, previous);
          }
          const now = Date.now();
          const day = Math.floor((now + 9 * 3_600_000) / 86_400_000) * 86_400_000 - 9 * 3_600_000;
          const image = route.kind === 'future' ? 1 : 0;
          const context = 'goals' in input && ['daily', 'goal'].includes(route.kind) ? { goals: input.goals } : {};
          // D1 executes this reservation as one SQLite statement, avoiding check/insert races.
          const reservation = await env.DB.prepare(`INSERT INTO playtest_operations (id, owner, kind, fingerprint, status, context_json, created_at)
            SELECT ?, ?, ?, ?, 'running', ?, ?
            WHERE (SELECT COUNT(*) FROM playtest_operations WHERE owner = ? AND created_at >= ? AND (CASE WHEN kind = 'future' THEN 1 ELSE 0 END) = ?) < ?
              AND (SELECT COUNT(*) FROM playtest_operations WHERE created_at >= ? AND (CASE WHEN kind = 'future' THEN 1 ELSE 0 END) = ?) < ?
              AND (SELECT COUNT(*) FROM playtest_operations WHERE owner = ? AND status = 'running' AND created_at >= ?) < 2
              AND (SELECT COUNT(*) FROM playtest_operations WHERE status = 'running' AND created_at >= ?) < 5
            ON CONFLICT(id) DO NOTHING`).bind(id, owner, route.kind, fingerprint, JSON.stringify(context), now,
              owner, day, image, image ? limits.imagesPerBrowser : limits.analysisPerBrowser,
              day, image, image ? limits.imagesSite : limits.analysisSite, owner, now - 600_000, now - 600_000).run();
          if (!reservation.meta.changes) {
            const raced = await load(env, id);
            if (raced && raced.owner === owner && raced.fingerprint === fingerprint && raced.kind === route.kind) return await operationResponse(env, raced);
            return json({ error: '试玩 AI 次数已达今日上限，或仍有请求进行中。请稍后或明天再试。' }, 429);
          }
          let response;
          try {
            response = await makeClient(env).responses.create(requestParameters(route.kind as Kind, input, runtimeModels(env)));
          } catch (cause) {
            // Reserve the ID even for ambiguous failures: never silently create another paid job.
            await env.DB.prepare("UPDATE playtest_operations SET status = 'failed', error = ?, context_json = '{}' WHERE id = ?").bind(safeFailure(cause), id).run();
          }
          if (response) {
            let saved = false;
            for (let attempt = 0; attempt < 3 && !saved; attempt++) {
              try {
                await env.DB.prepare('UPDATE playtest_operations SET provider_id = ? WHERE id = ?').bind(response.id, id).run();
                saved = true;
              } catch { /* Retry only the idempotent database write, never the paid request. */ }
            }
            if (!saved) return json({ error: 'AI 已接受请求，但状态暂时无法保存。请查询原请求，不要重复生成。' }, 503);
          }
          return await operationResponse(env, (await load(env, id))!);
        }
        return json({ error: '接口不存在。' }, 404);
      } catch {
        console.error('playtest_request_failed', request.method, path);
        return json({ error: '试玩服务暂时不可用，输入已保留，请稍后再试。' }, 503);
      }
    },
  };
}
export default createWorker();
