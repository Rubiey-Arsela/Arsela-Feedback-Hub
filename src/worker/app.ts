import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';
import { Access } from './access';
import { readSessionUser } from './auth/session';
import type { Env, UserRow } from './env';
import { HttpError } from './util';

export type AppEnv = {
  Bindings: Env;
  Variables: { user: UserRow; access: Access };
};

export const newRouter = () => new Hono<AppEnv>();

/** Requires a valid server-side session for a verified, active account. */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const s = await readSessionUser(c);
  if (!s) throw new HttpError(401, 'Sign in required', 'unauthenticated');
  c.set('user', s.user);
  // Someone still on the starting password may only load their profile until they choose their own.
  if (s.user.must_change_password && !(c.req.method === 'GET' && c.req.path === '/api/me')) {
    throw new HttpError(403, 'Choose your own password to continue.', 'password_change_required');
  }
  c.set('access', await Access.load(c.env, s.user));
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.access?.isAdmin) throw new HttpError(403, 'Admin access required', 'forbidden');
  await next();
});

/** Blocks cross-site state-changing requests: same-origin Origin plus a custom header. */
export const csrfGuard = createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const origin = c.req.header('origin');
    const self = new URL(c.req.url).origin;
    if (origin && origin !== self) throw new HttpError(403, 'Cross-origin request refused', 'csrf');
    if (c.req.header('x-requested-with') !== 'feedback-hub') throw new HttpError(403, 'Missing request header', 'csrf');
  }
  await next();
});

export const securityHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    mediaSrc: ["'self'", 'blob:'],
    styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'"],
    connectSrc: ["'self'"],
    frameAncestors: ["'none'"],
    formAction: ["'self'"],
    baseUri: ["'self'"],
  },
  referrerPolicy: 'same-origin',
});
