import express from 'express';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import worker from '../worker/index';
import type { Env } from '../worker/types';

interface Options {
  env: Env;
  publicOrigin: string;
  staticDirectory?: string;
  behindRenderProxy?: boolean;
  handler?: typeof worker;
}

export function createRenderApp(options: Options) {
  const publicUrl = new URL(options.publicOrigin);
  if (!['https:', 'http:'].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) {
    throw new Error('PUBLIC_ORIGIN must contain only the public HTTP(S) origin.');
  }
  const app = express();
  app.disable('x-powered-by');
  // Render appends its observed client address. Trust only the nearest hop,
  // never client-supplied prefixes in the forwarding chain.
  app.set('trust proxy', options.behindRenderProxy ? 1 : false);
  app.use((_request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('Referrer-Policy', 'same-origin');
    response.set('X-Frame-Options', 'DENY');
    response.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  app.get('/healthz', async (_request, response) => {
    try {
      await options.env.DB.prepare('SELECT 1 AS healthy').first();
      response.set('Cache-Control', 'no-store').json({ ok: true });
    } catch {
      response.status(503).json({ ok: false });
    }
  });
  app.use('/api/playtest/login', express.raw({ type: () => true, limit: '1kb' }));
  app.use('/api', express.raw({ type: () => true, limit: 12_000_000 }));
  app.use('/api', async (request, response) => {
    // A canonical origin handles Render's HTTPS termination without trusting
    // forwarded-host/proto headers supplied by an arbitrary visitor.
    if (request.get('host')?.toLowerCase() !== publicUrl.host.toLowerCase()) {
      response.status(403).json({ error: '请从试玩网址进入。' });
      return;
    }
    const headers = new Headers();
    for (const name of ['cookie', 'origin', 'sec-fetch-site', 'content-type']) {
      const value = request.get(name);
      if (value) headers.set(name, value);
    }
    const ip = request.ip ?? request.socket.remoteAddress ?? '';
    headers.set('cf-connecting-ip', isIP(ip) ? ip : 'unknown');
    const hasBody = !['GET', 'HEAD'].includes(request.method);
    const body = hasBody && Buffer.isBuffer(request.body) ? request.body : undefined;
    if (body) headers.set('content-length', String(body.byteLength));
    const result = await (options.handler ?? worker).fetch(new Request(new URL(request.originalUrl, publicUrl), {
      method: request.method, headers, ...(body ? { body: new Uint8Array(body) } : {}),
    }), options.env);
    result.headers.forEach((value, name) => response.set(name, value));
    response.status(result.status).send(Buffer.from(await result.arrayBuffer()));
  });
  const staticDirectory = options.staticDirectory ?? join(process.cwd(), 'dist/client');
  if (existsSync(join(staticDirectory, 'index.html'))) {
    app.use(express.static(staticDirectory, { index: false }));
    app.get('/{*path}', (_request, response) => {
      response.set('Cache-Control', 'no-cache').sendFile(join(staticDirectory, 'index.html'));
    });
  }
  app.use((cause: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const status = (cause as { status?: number })?.status === 413 ? 413 : 503;
    response.status(status).json({ error: status === 413 ? '输入或图片过大，请缩小后再试。' : '试玩服务暂时不可用，请稍后再试。' });
  });
  return app;
}
