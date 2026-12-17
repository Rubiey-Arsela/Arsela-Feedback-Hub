import { newRouter } from '../app';
import { buildAuthorizeUrl, endSessionUrl, exchangeCode, identityFromClaims, oidcConfigured, verifyIdToken } from '../auth/oidc';
import { passwordSignInEnabled } from '../auth/password';
import { createSession, destroySession, resolveAccount } from '../auth/session';
import { HttpError, nowIso, randomToken, safeReturnTo } from '../util';

export const authRoutes = newRouter();

const MAX_FAILURES_PER_IP = 20; // per 10 minutes

function clientIp(req: Request) {
  return req.headers.get('cf-connecting-ip') ?? '';
}

authRoutes.get('/config', (c) =>
  c.json({
    configured: oidcConfigured(c.env),
    providerLabel: c.env.OIDC_PROVIDER_LABEL || 'single sign-on',
    environment: c.env.ENVIRONMENT,
    passwordSignIn: passwordSignInEnabled(c.env),
  }),
);

authRoutes.get('/login', async (c) => {
  if (!oidcConfigured(c.env)) return c.redirect('/?signin_error=not_configured');
  const state = randomToken(24);
  const nonce = randomToken(24);
  const verifier = randomToken(48);
  const returnTo = safeReturnTo(c.req.query('return_to'));
  const cutoff = new Date(Date.now() - 15 * 60_000).toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM auth_requests WHERE created_at < ?').bind(cutoff),
    c.env.DB.prepare('INSERT INTO auth_requests (state, nonce, code_verifier, return_to, created_at) VALUES (?, ?, ?, ?, ?)').bind(state, nonce, verifier, returnTo, nowIso()),
  ]);
  return c.redirect(await buildAuthorizeUrl(c.env, state, nonce, verifier));
});

authRoutes.get('/callback', async (c) => {
  const ip = clientIp(c.req.raw);
  const db = c.env.DB;
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const recent = await db.prepare(`SELECT COUNT(*) AS n FROM auth_events WHERE ip = ? AND outcome <> 'success' AND created_at > ?`).bind(ip, since).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_FAILURES_PER_IP) return c.redirect('/?signin_error=rate_limited');

  const fail = async (code: string, detail: string, email = '') => {
    await db.prepare('INSERT INTO auth_events (email, outcome, detail, ip) VALUES (?, ?, ?, ?)').bind(email, code, detail.slice(0, 300), ip).run();
    return c.redirect(`/?signin_error=${encodeURIComponent(code)}`);
  };

  if (c.req.query('error')) return fail('provider_error', c.req.query('error') ?? '');
  const state = c.req.query('state') ?? '';
  const code = c.req.query('code') ?? '';
  if (!state || !code) return fail('invalid_request', 'missing state or code');

  // One-time use: delete and read in the same statement.
  const req = await db.prepare('DELETE FROM auth_requests WHERE state = ? RETURNING nonce, code_verifier, return_to, created_at').bind(state).first<{
    nonce: string;
    code_verifier: string;
    return_to: string;
    created_at: string;
  }>();
  if (!req || Date.now() - Date.parse(req.created_at) > 10 * 60_000) return fail('expired_request', 'unknown or expired state');

  let email = '';
  try {
    const idToken = await exchangeCode(c.env, code, req.code_verifier);
    const claims = await verifyIdToken(c.env, idToken, req.nonce);
    const identity = identityFromClaims(c.env, claims);
    email = identity.email;
    const user = await resolveAccount(c.env, identity);
    await createSession(c, user.id);
    await db.prepare(`INSERT INTO auth_events (email, outcome, detail, ip) VALUES (?, 'success', ?, ?)`).bind(user.email, user.is_admin ? 'admin' : 'staff', ip).run();
    return c.redirect(safeReturnTo(req.return_to));
  } catch (e) {
    if (e instanceof HttpError) return fail(e.code, e.message, email);
    console.error('sign-in failed', e);
    return fail('signin_failed', String(e), email);
  }
});

authRoutes.post('/logout', async (c) => {
  if (c.req.header('x-requested-with') !== 'feedback-hub') throw new HttpError(403, 'Missing request header', 'csrf');
  await destroySession(c);
  const providerLogout = oidcConfigured(c.env) ? await endSessionUrl(c.env) : null;
  return c.json({ ok: true, redirect: providerLogout ?? '/?signed_out=1' });
});
