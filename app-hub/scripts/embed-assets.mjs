#!/usr/bin/env node
// Writes public/ (minus source maps) into src/worker/embedded-assets.ts so the Worker can serve it without ASSETS.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const out = {};
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (!f.endsWith('.map')) out['/' + relative('public', p).split('\\').join('/')] = { type: TYPES[extname(f)] ?? 'application/octet-stream', b64: readFileSync(p).toString('base64') }; } };
walk('public');
// Version the app's code and styles in the page so browsers load each new release at once instead of a cached copy.
const page = out['/index.html'];
if (page) {
  let html = Buffer.from(page.b64, 'base64').toString('utf8');
  for (const f of ['/app.js', '/styles.css']) {
    if (!out[f]) continue;
    const v = createHash('sha256').update(out[f].b64).digest('hex').slice(0, 12);
    html = html.replace(`"${f}"`, `"${f}?v=${v}"`);
  }
  page.b64 = Buffer.from(html).toString('base64');
}
writeFileSync('src/worker/embedded-assets.ts', `export const EMBEDDED_ASSETS: Record<string, { type: string; b64: string }> = ${JSON.stringify(out)};\n`);
console.log(`Embedded ${Object.keys(out).length} files`);
