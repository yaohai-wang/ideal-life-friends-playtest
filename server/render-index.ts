import { config } from 'dotenv';
import { createServer } from 'node:http';
import { createRenderApp } from './render-app';
import { createRenderStorage } from './render-storage';
import type { Env } from '../worker/types';

config({ path: '.env.local', quiet: true });
const required = ['DATABASE_URL', 'PLAYTEST_ACCESS_CODE', 'PLAYTEST_SESSION_SECRET'] as const;
for (const name of required) if (!process.env[name]?.trim()) throw new Error(`Missing required server configuration: ${name}`);
const publicOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
if (!publicOrigin) throw new Error('PUBLIC_ORIGIN or RENDER_EXTERNAL_URL is required.');
if (process.env.RENDER === 'true' && new URL(publicOrigin).protocol !== 'https:') throw new Error('Render requires an HTTPS public origin.');
const port = Number(process.env.PORT || 4273);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
const storage = await createRenderStorage(process.env.DATABASE_URL!);
const env: Env = {
  ...storage,
  ASSETS: { async fetch() { return new Response('Not found', { status: 404 }); } },
  PLAYTEST_ACCESS_CODE: process.env.PLAYTEST_ACCESS_CODE!,
  PLAYTEST_SESSION_SECRET: process.env.PLAYTEST_SESSION_SECRET!,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_GOAL_MODEL: process.env.OPENAI_GOAL_MODEL,
  OPENAI_ROOM_MODEL: process.env.OPENAI_ROOM_MODEL,
  OPENAI_FUTURE_MODEL: process.env.OPENAI_FUTURE_MODEL,
  OPENAI_IMAGE_MODEL: process.env.OPENAI_IMAGE_MODEL,
  OPENAI_IMAGE_QUALITY: process.env.OPENAI_IMAGE_QUALITY,
};
const app = createRenderApp({ env, publicOrigin, behindRenderProxy: process.env.RENDER === 'true' });
const server = createServer(app);
server.once('error', () => {
  console.error('playtest_listen_failed');
  void storage.close().finally(() => process.exit(1));
});
server.listen(port, '0.0.0.0', () => console.log(`Playtest service listening on port ${port}`));
const cleanup = setInterval(() => { void storage.cleanup().catch(() => console.error('playtest_storage_cleanup_failed')); }, 15 * 60_000);
cleanup.unref();
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  clearInterval(cleanup);
  const deadline = setTimeout(() => { server.closeAllConnections(); void storage.close().finally(() => process.exit(0)); }, 25_000);
  deadline.unref();
  server.close(() => { clearTimeout(deadline); void storage.close().finally(() => process.exit(0)); });
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
