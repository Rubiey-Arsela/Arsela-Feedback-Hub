import { build } from 'esbuild';
await build({
  entryPoints: ['src/web/main.tsx'],
  bundle: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  outfile: 'public/app.js',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: process.env.NODE_ENV !== 'development',
  sourcemap: true,
  logLevel: 'info',
});
