import type { Env } from './types';
const encoder = new TextEncoder();
const cookieName = 'life_playtest';
const SESSION_SECONDS = 14 * 24 * 60 * 60;
export const json = (value: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});
export async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
const key = (secret: string) => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
export async function sessionOwner(request: Request, env: Env): Promise<string | null> {
  if (!env.PLAYTEST_SESSION_SECRET) return null;
  const value = request.headers.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!value) return null;
  const [id, expiry, signature] = value.split('.');
  if (!/^[0-9a-f-]{36}$/i.test(id ?? '') || !/^\d{10}$/.test(expiry ?? '') || !/^[0-9a-f]{64}$/.test(signature ?? '') || Number(expiry) <= Date.now() / 1000) return null;
  const bytes = Uint8Array.from(signature.match(/.{2}/g)!, pair => parseInt(pair, 16));
  return await crypto.subtle.verify('HMAC', await key(env.PLAYTEST_SESSION_SECRET), bytes, encoder.encode(`${id}.${expiry}`)) ? id : null;
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  return (!origin || origin === new URL(request.url).origin) && request.headers.get('sec-fetch-site') !== 'cross-site';
}
export async function login(request: Request, env: Env) {
  if (!env.PLAYTEST_ACCESS_CODE || !env.PLAYTEST_SESSION_SECRET) return json({ error: '试玩入口尚未配置，请联系邀请你的朋友。' }, 503);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const window = Math.floor(Date.now() / 900_000);
  const bucket = `${await hash(ip)}:${window}`;
  const allowed = await env.DB.prepare(`INSERT INTO playtest_login_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(bucket) DO UPDATE SET attempts = playtest_login_attempts.attempts + 1 WHERE playtest_login_attempts.attempts < 10 RETURNING attempts`).bind(bucket, (window + 1) * 900_000).first();
  if (!allowed) return json({ error: '尝试次数较多，请在 15 分钟后再试。' }, 429);
  if (Number(request.headers.get('content-length') || 0) > 1024) return json({ error: '访问码格式不正确。' }, 400);
  const raw = await request.text();
  if (raw.length > 1024) return json({ error: '访问码格式不正确。' }, 400);
  let code: unknown;
  try { code = (JSON.parse(raw) as { code?: unknown }).code; } catch { return json({ error: '请输入朋友发给你的访问码。' }, 400); }
  const supplied = typeof code === 'string' ? code.trim() : '';
  const expected = await hash(env.PLAYTEST_ACCESS_CODE);
  const actual = await hash(supplied);
  // Compare fixed-size digests without stopping at the first differing character.
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  if (difference) return json({ error: '访问码不正确，请检查后再试。' }, 401);
  const owner = await sessionOwner(request, env) || crypto.randomUUID();
  const expiry = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `${owner}.${expiry}`;
  const signature = hex(await crypto.subtle.sign('HMAC', await key(env.PLAYTEST_SESSION_SECRET), encoder.encode(payload)));
  return json({ ok: true, aiConfigured: Boolean(env.OPENAI_API_KEY) }, 200, { 'set-cookie': `${cookieName}=${payload}.${signature}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}` });
}
