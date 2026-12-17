import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../app';
import type { Env, UserRow } from '../env';
import { emailList, HttpError, nowIso, randomToken, sha256Hex } from '../util';
import type { VerifiedIdentity } from './oidc';

export const SESSION_COOKIE = 'fh_session';

function isHttps(c: Context): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

function cookieName(c: Context) {
  // __Host- prefix pins the cookie to this exact origin over HTTPS.
  return isHttps(c) ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
}

export async function createSession(c: Context<AppEnv>, userId: number, opts: { remember?: boolean } = {}): Promise<void> {
  const token = randomToken(32);
  // "Keep me signed in": 30 days on this device; otherwise the normal session length.
  const ttlHours = opts.remember ? 30 * 24 : Math.max(1, Number(c.env.SESSION_TTL_HOURS) || 12);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 3600_000);
  await c.env.DB.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now.toISOString(), expires.toISOString(), now.toISOString(), (c.req.header('user-agent') ?? '').slice(0, 200))
    .run();
  setCookie(c, cookieName(c), token, {
    path: '/',
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Lax',
    expires,
  });
}

export async function readSessionUser(c: Context<AppEnv>): Promise<{ user: UserRow; sessionHash: string } | null> {
  const token = getCookie(c, cookieName(c));
  if (!token || token.length > 100) return null;
  const hash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT u.*, s.last_seen_at AS s_last_seen FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ? AND s.expires_at > ? AND u.status = 'active' AND u.idp_subject IS NOT NULL`,
  )
    .bind(hash, nowIso())
    .first<UserRow & { s_last_seen: string }>();
  if (!row) return null;
  if (Date.now() - Date.parse(row.s_last_seen) > 5 * 60_000) {
    await c.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').bind(nowIso(), hash).run();
  }
  const { s_last_seen: _ignored, ...user } = row;
  return { user, sessionHash: hash };
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, cookieName(c));
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, cookieName(c), { path: '/', secure: isHttps(c) });
}

export async function destroyAllSessionsForUser(env: Env, userId: number) {
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
}

/**
 * Map a verified identity to a Feedback Hub account.
 * - Admin rights come only from the database (seeded launch admins or admin-granted) or the
 *   server-side BOOTSTRAP_ADMIN_EMAILS list, matched against the full verified address.
 * - An account is bound to the provider's (issuer, subject) on first verified sign-in; a different
 *   subject presenting the same email is refused, so an email change at another provider cannot take over.
 */
export async function resolveAccount(env: Env, id: VerifiedIdentity): Promise<UserRow> {
  if (!id.email || !id.emailVerified) throw new HttpError(403, 'Your email address has not been verified by the sign-in provider.', 'email_not_verified');
  const db = env.DB;
  const now = nowIso();
  const bootstrap = emailList(env.BOOTSTRAP_ADMIN_EMAILS).includes(id.email);

  const bound = await db.prepare('SELECT * FROM users WHERE idp_issuer = ? AND idp_subject = ?').bind(id.issuer, id.subject).first<UserRow>();
  if (bound) {
    if (bound.status === 'deactivated') throw new HttpError(403, 'This account has been deactivated.', 'deactivated');
    if (bound.email.toLowerCase() !== id.email) {
      // The provider now reports a different address for this subject. Refuse rather than guess.
      throw new HttpError(403, 'The verified email for this account has changed. Ask an admin to update your account.', 'email_changed');
    }
    await db.prepare('UPDATE users SET last_login_at = ?, is_admin = CASE WHEN ? THEN 1 ELSE is_admin END WHERE id = ?').bind(now, bootstrap ? 1 : 0, bound.id).run();
    return (await db.prepare('SELECT * FROM users WHERE id = ?').bind(bound.id).first<UserRow>())!;
  }

  const byEmail = await db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').bind(id.email).first<UserRow>();
  if (byEmail) {
    if (byEmail.status === 'deactivated') throw new HttpError(403, 'This account has been deactivated.', 'deactivated');
    if (byEmail.idp_subject) throw new HttpError(403, 'This email is already linked to a different sign-in identity. Ask an admin to reset it.', 'account_conflict');
    const res = await db
      .prepare(
        `UPDATE users SET idp_issuer = ?, idp_subject = ?, verified_at = ?, last_login_at = ?, status = 'active',
           display_name = CASE WHEN display_name = '' THEN ? ELSE display_name END,
           is_admin = CASE WHEN ? THEN 1 ELSE is_admin END
         WHERE id = ? AND idp_subject IS NULL`,
      )
      .bind(id.issuer, id.subject, now, now, id.name, bootstrap ? 1 : 0, byEmail.id)
      .run();
    if (!res.meta.changes) throw new HttpError(409, 'Account binding conflict, please retry.', 'account_conflict');
    return (await db.prepare('SELECT * FROM users WHERE id = ?').bind(byEmail.id).first<UserRow>())!;
  }

  if (bootstrap) {
    const r = await db
      .prepare(`INSERT INTO users (email, display_name, is_admin, status, idp_issuer, idp_subject, verified_at, last_login_at) VALUES (?, ?, 1, 'active', ?, ?, ?, ?) RETURNING *`)
      .bind(id.email, id.name, id.issuer, id.subject, now, now)
      .first<UserRow>();
    return r!;
  }
  // Self sign-up for approved company domains: staff only (never admin), reporter access for their own company.
  const company = signupCompany(env, id.email);
  if (company) {
    const co = await db.prepare('SELECT id FROM companies WHERE name = ? AND active = 1').bind(company).first<{ id: number }>();
    if (co) {
      const created = await db
        .prepare(`INSERT INTO users (email, display_name, home_company_id, is_admin, status, idp_issuer, idp_subject, verified_at, last_login_at) VALUES (?, ?, ?, 0, 'active', ?, ?, ?, ?) RETURNING *`)
        .bind(id.email, id.name, co.id, id.issuer, id.subject, now, now)
        .first<UserRow>();
      await db
        .prepare(
          `INSERT OR IGNORE INTO access_grants (user_id, company_id, application_id, role)
           SELECT ?, ca.company_id, ca.application_id, 'reporter' FROM company_applications ca JOIN applications a ON a.id = ca.application_id
           WHERE ca.company_id = ? AND ca.active = 1 AND a.active = 1`,
        )
        .bind(created!.id, co.id)
        .run();
      await db.prepare(`INSERT INTO admin_audit (user_id, action, detail) VALUES (?, 'user.self_signup', ?)`).bind(created!.id, JSON.stringify({ email: id.email, company })).run().catch(() => undefined);
      return created!;
    }
  }
  throw new HttpError(403, 'Your account has not been invited to Arsela Feedback Hub. Ask an admin for access.', 'not_invited');
}

/**
 * SIGNUP_DOMAINS maps exact email domains to a company, e.g. "sfr.com.my=SFR,maidavale.com.my=Maida Vale".
 * Exact domain match only (no subdomains), and only for an email the provider has verified.
 */
export function signupCompany(env: Env, email: string): string | null {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) return null;
  for (const pair of (env.SIGNUP_DOMAINS ?? '').split(',')) {
    const [d, name] = pair.split('=').map((x) => x.trim());
    if (d && name && d.toLowerCase() === domain) return name;
  }
  return null;
}
