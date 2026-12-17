import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono';
import type { AppEnv } from './app';
import { CLIENT_HEADER } from './app';
import type { IdentityUser, SessionUser } from './env';
import { verifyPassword } from './password';
import { HttpError, normEmail, nowIso, randomToken, sha256Hex } from './util';

/**
 * Sign-in reuses Arsela Feedback Hub accounts: the same email, password and admin flag.
 * - Accounts are read (never written) from the Feedback Hub users table in IDENTITY_DB.
 * - First-time staff set their password in Feedback Hub; the App Hub accepts only a password they chose.
 * - Each request re-reads the account, so a deactivation or admin change in Feedback Hub applies at once,
 *   and a password change there ends App Hub sessions.
 */
const COOKIE = 'ah_session';
export const isHttps = (c: Context) => new URL(c.req.url).protocol === 'https:';
export const cookieName = (c: Context) => (isHttps(c) ? `__Host-${COOKIE}` : COOKIE);

const credTag = async (hash: string | null) => (hash ? (await sha256Hex(hash)).slice(0, 24) : '');

export const USER_COLUMNS = 'id, email, display_name, is_admin, status, password_hash, must_change_password';

export async function readSession(c: Context<AppEnv>): Promise<SessionUser | null> {
  const token = getCookie(c, cookieName(c));
  if (!token || token.length > 100) return null;
  const hash = await sha256Hex(token);
  const s = await c.env.HUB_DB.prepare('SELECT user_id, cred_tag, last_seen_at FROM hub_sessions WHERE id_hash = ? AND expires_at > ?')
    .bind(hash, nowIso())
    .first<{ user_id: number; cred_tag: string; last_seen_at: string }>();
  if (!s) return null;
  const u = await c.env.IDENTITY_DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).bind(s.user_id).first<IdentityUser>();
  if (!u || u.status !== 'active' || u.must_change_password || (await credTag(u.password_hash)) !== s.cred_tag) {
    await c.env.HUB_DB.prepare('DELETE FROM hub_sessions WHERE id_hash = ?').bind(hash).run();
    return null;
  }
  if (Date.now() - Date.parse(s.last_seen_at) > 5 * 60_000) {
    await c.env.HUB_DB.prepare('UPDATE hub_sessions SET last_seen_at = ? WHERE id_hash = ?').bind(nowIso(), hash).run();
  }
  return { id: u.id, email: u.email, name: u.display_name || u.email.split('@')[0], isAdmin: u.is_admin === 1 };
}

async function createSession(c: Context<AppEnv>, user: IdentityUser, remember: boolean) {
  const token = randomToken(32);
  const ttlHours = remember ? 30 * 24 : Math.max(1, Number(c.env.SESSION_TTL_HOURS) || 12);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 3600_000);
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('DELETE FROM hub_sessions WHERE expires_at < ?').bind(now.toISOString()),
    c.env.HUB_DB.prepare('INSERT INTO hub_sessions (id_hash, user_id, created_at, expires_at, last_seen_at, cred_tag) VALUES (?, ?, ?, ?, ?, ?)').bind(
      await sha256Hex(token),
      user.id,
      now.toISOString(),
      expires.toISOString(),
      now.toISOString(),
      await credTag(user.password_hash),
    ),
  ]);
  setCookie(c, cookieName(c), token, { path: '/', httpOnly: true, secure: isHttps(c), sameSite: 'Lax', expires });
}

function checkClient(c: Context<AppEnv>) {
  if (c.req.header('x-requested-with') !== CLIENT_HEADER) throw new HttpError(403, 'Missing request header', 'csrf');
  const origin = c.req.header('origin');
  if (origin && origin !== new URL(c.req.url).origin) throw new HttpError(403, 'Cross-origin request refused', 'csrf');
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/password', async (c) => {
  checkClient(c);
  const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; password?: unknown; remember?: unknown };
  const email = normEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const ip = c.req.header('cf-connecting-ip') ?? '';
  const db = c.env.HUB_DB;
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const recent = await db
    .prepare(`SELECT SUM(ip = ?) AS by_ip, SUM(email = ?) AS by_email FROM hub_auth_events WHERE outcome <> 'success' AND created_at > ?`)
    .bind(ip, email, since)
    .first<{ by_ip: number | null; by_email: number | null }>();
  if ((recent?.by_ip ?? 0) >= 20 || (recent?.by_email ?? 0) >= 8) {
    throw new HttpError(429, 'Too many unsuccessful attempts. Wait ten minutes and try again.', 'rate_limited');
  }
  const fail = async (status: number, code: string, message: string): Promise<never> => {
    await db.prepare('INSERT INTO hub_auth_events (email, outcome, ip) VALUES (?, ?, ?)').bind(email, code, ip).run();
    throw new HttpError(status, message, code);
  };
  if (!email || !password || password.length > 200) return fail(400, 'invalid_credentials', 'Enter your email and password.');

  const user = await c.env.IDENTITY_DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ? COLLATE NOCASE`).bind(email).first<IdentityUser>();
  const ok = await verifyPassword(password, user?.password_hash ?? null);
  if (!user || !ok) {
    return fail(
      401,
      'invalid_credentials',
      'Email or password is incorrect. Use your Arsela Feedback Hub email and password. First time? Sign in to Feedback Hub once to choose your password.',
    );
  }
  if (user.status !== 'active') return fail(403, 'deactivated', 'This account is not active. Contact an admin.');
  if (user.must_change_password) return fail(403, 'password_change_required', 'Choose your own password in Arsela Feedback Hub first, then sign in here.');

  await createSession(c, user, body.remember === true);
  await db.batch([
    db.prepare(`INSERT INTO hub_auth_events (email, outcome, ip) VALUES (?, 'success', ?)`).bind(email, ip),
    db.prepare('DELETE FROM hub_auth_events WHERE created_at < ?').bind(new Date(Date.now() - 90 * 86400_000).toISOString()),
  ]);
  return c.json({ ok: true });
});

authRoutes.post('/logout', async (c) => {
  checkClient(c);
  const token = getCookie(c, cookieName(c));
  if (token) await c.env.HUB_DB.prepare('DELETE FROM hub_sessions WHERE id_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, cookieName(c), { path: '/', secure: isHttps(c) });
  return c.json({ ok: true });
});

