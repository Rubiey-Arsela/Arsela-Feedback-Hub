// Renders public/icons/app-hub.svg to the 180x180 PNG that phones use on the home screen.
// Run once after changing the SVG: node scripts/make-touch-icon.mjs
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const svg = readFileSync('public/icons/app-hub.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
await page.setContent(`<body style="margin:0;background:#0b2a4a">${svg.replace('<svg ', '<svg width="180" height="180" ')}</body>`);
await page.screenshot({ path: 'public/brand/app-hub-touch-icon.png' });
await browser.close();
