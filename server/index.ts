import { config as loadEnvironment } from 'dotenv';
import express from 'express';
import OpenAI from 'openai';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createAIService, modelRouting } from './ai';
import { createApp } from './app';

loadEnvironment({ path: '.env.local', quiet: true });

const models = modelRouting();
const key = process.env.OPENAI_API_KEY?.trim();
const service = key ? createAIService(new OpenAI({ apiKey: key, maxRetries: 0, timeout: 120_000 }), models) : undefined;
const app = createApp({ service, models });

const staticMode = process.env.RUN_STATIC === '1';
if (staticMode) {
  const outputDirectory = join(process.cwd(), 'dist');
  if (!existsSync(join(outputDirectory, 'index.html'))) throw new Error('请先运行 pnpm run build');
  app.use(express.static(outputDirectory));
  app.get('/{*path}', (_request, response) => response.sendFile(join(outputDirectory, 'index.html')));
}

app.listen(staticMode ? 4173 : 4174, '127.0.0.1', () => {
  console.log(`理想生活本地服务已启动：127.0.0.1:${staticMode ? 4173 : 4174}`);
});
