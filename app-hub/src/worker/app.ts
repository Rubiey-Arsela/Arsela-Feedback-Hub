import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';
import { readSession } from './auth';
import type { Env, SessionUser } from './env';
import { HttpError } from './util';

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser | null } };
export const newRouter = () => new Hono<AppEnv>();

/** Header every state-changing request from the App Hub page sends; other sites cannot add it without CORS. */
export const CLIENT_HEADER = 'app-hub';

/** Loads the signed-in user (or null) from the server-side session. Nothing is trusted from the browser. */
export const loadUser = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', await readSession(c));
  await next();
});

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) throw new HttpError(401, 'Sign in required', 'unauthenticated');
  await next();
});

/** Admin rights come from the Feedback Hub account (users.is_admin), checked on every request. */
export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) throw new HttpError(401, 'Sign in required', 'unauthenticated');
  if (!c.var.user.isAdmin) throw new HttpError(403, 'Admin access required', 'forbidden');
  await next();
});

/** Blocks cross-site state-changing requests: same-origin Origin plus the custom header. */
export const csrfGuard = createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.req.url).origin) throw new HttpError(403, 'Cross-origin request refused', 'csrf');
    if (c.req.header('x-requested-with') !== CLIENT_HEADER) throw new HttpError(403, 'Missing request header', 'csrf');
  }
  await next();
});

export const securityHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'"],
    connectSrc: ["'self'"],
    frameAncestors: ["'none'"],
    formAction: ["'self'"],
    baseUri: ["'self'"],
    objectSrc: ["'none'"],
  },
  referrerPolicy: 'strict-origin-when-cross-origin',
});
