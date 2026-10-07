import { build } from 'esbuild';
await build({ entryPoints: ['server/render-index.ts'], outfile: 'dist/server/index.mjs', bundle: true, format: 'esm', platform: 'node', target: 'node24', packages: 'external' });
