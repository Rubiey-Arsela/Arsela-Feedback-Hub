#!/usr/bin/env node
// Writes public/ (minus source maps) into src/worker/embedded-assets.ts so the Worker can serve it without ASSETS.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };
const out = {};
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (!f.endsWith('.map')) out['/' + relative('public', p).split('\\').join('/')] = { type: TYPES[extname(f)] ?? 'application/octet-stream', b64: readFileSync(p).toString('base64') }; } };
walk('public');
writeFileSync('src/worker/embedded-assets.ts', `export const EMBEDDED_ASSETS: Record<string, { type: string; b64: string }> = ${JSON.stringify(out)};\n`);
console.log(`Embedded ${Object.keys(out).length} files`);
