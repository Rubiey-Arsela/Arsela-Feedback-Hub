import { Hono } from 'hono';
import { csrfGuard, loadUser, securityHeaders, type AppEnv } from './app';
import { authRoutes } from './auth';
import { EMBEDDED_ASSETS } from './embedded-assets';
import type { Env } from './env';
import { oidcRoutes, wellKnownRoutes } from './oidc';
import { adminRoutes, logoRoutes, publicRoutes } from './routes';
import { HttpError } from './util';

export const app = new Hono<AppEnv>();

app.use('*', securityHeaders);
app.use('*', async (c, next) => {
  await next();
  if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/') || c.req.path.startsWith('/oauth/')) c.header('cache-control', 'no-store');
});

app.onError((err, c) => {
  if (err instanceof HttpError && c.req.path.startsWith('/oauth/') && err.code === 'not_configured') return c.json({ error: 'temporarily_unavailable', error_description: err.message }, 503);
  if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status as 400);
  console.error('unhandled', err);
  return c.json({ error: 'Something went wrong. Please try again.', code: 'server_error' }, 500);
});

app.route('/auth', authRoutes);
app.route('/logos', logoRoutes);
// "Sign in with Arsela" (OpenID Connect provider for the listed apps).
app.route('/.well-known', wellKnownRoutes);
app.route('/oauth', oidcRoutes);

const api = new Hono<AppEnv>();
api.use('*', csrfGuard, loadUser);
api.route('/admin', adminRoutes);
api.route('/', publicRoutes);
app.route('/api', api);
app.all('/api/*', (c) => c.json({ error: 'Not found', code: 'not_found' }, 404));

// Everything else is the page shell and static files (no data; the API enforces access).
app.get('*', (c) => {
  if (c.env.ASSETS) return c.env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url)));
  // Deploys without Workers Static Assets serve the bundled copy of public/ instead.
  const hit = EMBEDDED_ASSETS[c.req.path] ?? EMBEDDED_ASSETS['/index.html'];
  if (!hit) return c.text('Not found', 404);
  const bytes = Uint8Array.from(atob(hit.b64), (ch) => ch.charCodeAt(0));
  const isShell = hit === EMBEDDED_ASSETS['/index.html'];
  return new Response(bytes, { headers: { 'content-type': hit.type, 'cache-control': isShell ? 'no-cache' : 'public, max-age=300' } });
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
