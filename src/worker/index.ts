import { Hono } from 'hono';
import { csrfGuard, requireUser, securityHeaders, type AppEnv } from './app';
import type { Env } from './env';
import { dispatchPending } from './notify';
import { adminRoutes } from './routes/admin';
import { attachmentRoutes } from './routes/attachments';
import { reviewIdp } from './auth/review-idp';
import { passwordRoutes } from './auth/password';
import { authRoutes } from './routes/auth';
import { githubIssueRoutes } from './routes/github';
import { issueRoutes } from './routes/issues';
import { meRoutes } from './routes/me';
import { EMBEDDED_ASSETS } from './embedded-assets';
import { HttpError } from './util';

export const app = new Hono<AppEnv>();

app.use('*', securityHeaders);
app.use('*', async (c, next) => {
  await next();
  if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/')) c.header('cache-control', 'no-store');
});

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status as 400);
  console.error('unhandled', err);
  return c.json({ error: 'Something went wrong. Please try again.', code: 'server_error' }, 500);
});

app.route('/auth', authRoutes);
app.route('/auth', passwordRoutes);
app.all('/review-idp/*', (c) => reviewIdp.fetch(c.req.raw, c.env));

const api = new Hono<AppEnv>();
api.use('*', csrfGuard, requireUser);
api.route('/me', meRoutes);
api.route('/admin', adminRoutes);
api.route('/issues', issueRoutes);
api.route('/issues', githubIssueRoutes);
api.route('/', attachmentRoutes);
app.route('/api', api);
app.all('/api/*', (c) => c.json({ error: 'Not found', code: 'not_found' }, 404));

// Everything else is the single-page app shell (no data; the API enforces access).
app.get('*', (c) => {
  if (c.env.ASSETS) return c.env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url)));
  // Deploys without Workers Static Assets serve the bundled copy of public/ instead.
  const hit = EMBEDDED_ASSETS[c.req.path] ?? EMBEDDED_ASSETS['/index.html'];
  if (!hit) return c.text('Not found', 404);
  const bytes = Uint8Array.from(atob(hit.b64), (ch) => ch.charCodeAt(0));
  const isShell = hit === EMBEDDED_ASSETS['/index.html'];
  return new Response(bytes, { headers: { 'content-type': hit.type, 'cache-control': isShell ? 'no-cache' : 'public, max-age=300' } });
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await dispatchPending(env, 50);
        const now = new Date();
        await env.DB.batch([
          env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now.toISOString()),
          env.DB.prepare('DELETE FROM auth_requests WHERE created_at < ?').bind(new Date(now.getTime() - 15 * 60_000).toISOString()),
          env.DB.prepare('DELETE FROM auth_events WHERE created_at < ?').bind(new Date(now.getTime() - 90 * 86400_000).toISOString()),
        ]);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
