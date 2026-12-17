#!/usr/bin/env node
// Writes a copy of wrangler.jsonc without the "assets" block (for deploys that embed the web files instead).
import { readFileSync, writeFileSync } from 'node:fs';
const src = readFileSync('wrangler.jsonc', 'utf8');
let out = '', inStr = false;
for (let i = 0; i < src.length; i++) {
  const ch = src[i];
  if (inStr) { out += ch; if (ch === '\\') out += src[++i]; else if (ch === '"') inStr = false; continue; }
  if (ch === '"') { inStr = true; out += ch; continue; }
  if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
  if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
  out += ch;
}
const cfg = JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
delete cfg.assets;
cfg.main = 'src/worker/index.ts';
writeFileSync('wrangler.noassets.json', JSON.stringify(cfg, null, 2));
