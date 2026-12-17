import { newRouter } from '../app';
import type { Env, UserRow } from '../env';
import { b64urlDecode, b64urlEncode, emailList, HttpError, normEmail, nowIso } from '../util';
import { createSession, readSessionUser, signupCompany } from './session';

/**
 * INTERIM PASSWORD SIGN-IN, switched on with PASSWORD_SIGNIN = "on" and the INITIAL_PASSWORD secret.
 * - The initial password works only until the person sets their own (forced at first sign-in).
 * - Passwords are stored as PBKDF2-SHA256 hashes; the initial password itself is never stored in the database.
 * - Failed attempts are rate limited per IP and per email.
 */
const ITERATIONS = 100_000;
export const MIN_PASSWORD = 10;

export function passwordSignInEnabled(env: Env) {
  return env.PASSWORD_SIGNIN === 'on' && Boolean(env.INITIAL_PASSWORD);
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(await derive(password, salt, ITERATIONS))}`;
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export async function verifyPassword(password: string, stored: string) {
  const [alg, it, salt, hash] = stored.split('$');
  if (alg !== 'pbkdf2' || !salt || !hash) return false;
  return sameBytes(await derive(password, b64urlDecode(salt), Number(it)), b64urlDecode(hash));
}

async function sameText(a: string, b: string) {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return sameBytes(await h(a), await h(b));
}

export const passwordRoutes = newRouter();

passwordRoutes.post('/password', async (c) => {
  if (c.req.header('x-requested-with') !== 'feedback-hub') throw new HttpError(403, 'Missing request header', 'csrf');
  const origin = c.req.header('origin');
  if (origin && origin !== new URL(c.req.url).origin) throw new HttpError(403, 'Cross-origin request refused', 'csrf');
  if (!passwordSignInEnabled(c.env)) throw new HttpError(404, 'Password sign-in is not enabled', 'not_found');
  const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; password?: unknown; remember?: unknown };
  const email = normEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const db = c.env.DB;
  const ip = c.req.header('cf-connecting-ip') ?? '';
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const recent = await db
    .prepare(`SELECT SUM(ip = ?) AS by_ip, SUM(email = ?) AS by_email FROM auth_events WHERE outcome <> 'success' AND created_at > ?`)
    .bind(ip, email, since)
    .first<{ by_ip: number | null; by_email: number | null }>();
  if ((recent?.by_ip ?? 0) >= 20 || (recent?.by_email ?? 0) >= 8) throw new HttpError(429, 'Too many unsuccessful attempts. Wait ten minutes and try again.', 'rate_limited');

  const fail = async (code: string, message: string) => {
    await db.prepare('INSERT INTO auth_events (email, outcome, detail, ip) VALUES (?, ?, ?, ?)').bind(email, code, 'password', ip).run();
    throw new HttpError(401, message, code);
  };
  if (!email || !password || password.length > 200) return fail('invalid_credentials', 'Enter your email and password.');

  let user = await db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').bind(email).first<UserRow & { password_hash: string | null }>();
  const initialOk = await sameText(password, c.env.INITIAL_PASSWORD ?? '');
  let mustChange = false;
  if (user) {
    if (user.status === 'deactivated') return fail('deactivated', 'This account has been deactivated. Contact an admin.');
    if (user.password_hash) {
      if (!(await verifyPassword(password, user.password_hash))) return fail('invalid_credentials', 'Email or password is incorrect.');
    } else if (!initialOk) return fail('invalid_credentials', 'Email or password is incorrect.');
    else mustChange = true;
  } else {
    const company = signupCompany(c.env, email);
    if (!company) return fail('not_invited', 'Use your company email address. If it is not accepted, ask Rubiey or Keith for access.');
    if (!initialOk) return fail('invalid_credentials', 'Email or password is incorrect.');
    const co = await db.prepare('SELECT id FROM companies WHERE name = ? AND active = 1').bind(company).first<{ id: number }>();
    if (!co) return fail('not_invited', 'Your company is not active in Feedback Hub. Contact an admin.');
    user = (await db
      .prepare(`INSERT INTO users (email, display_name, home_company_id, is_admin, status) VALUES (?, ?, ?, 0, 'invited') RETURNING *`)
      .bind(email, '', co.id)
      .first<UserRow & { password_hash: string | null }>())!;
    await db
      .prepare(
        `INSERT OR IGNORE INTO access_grants (user_id, company_id, application_id, role)
         SELECT ?, ca.company_id, ca.application_id, 'reporter' FROM company_applications ca JOIN applications a ON a.id = ca.application_id
         WHERE ca.company_id = ? AND ca.active = 1 AND a.active = 1`,
      )
      .bind(user.id, co.id)
      .run();
    mustChange = true;
  }
  const bootstrap = emailList(c.env.BOOTSTRAP_ADMIN_EMAILS).includes(email);
  const now = nowIso();
  await db
    .prepare(
      `UPDATE users SET status = 'active', last_login_at = ?, must_change_password = CASE WHEN ? THEN 1 ELSE must_change_password END,
         idp_issuer = COALESCE(idp_issuer, 'password'), idp_subject = COALESCE(idp_subject, 'password:' || lower(email)),
         is_admin = CASE WHEN ? THEN 1 ELSE is_admin END WHERE id = ?`,
    )
    .bind(now, mustChange ? 1 : 0, bootstrap ? 1 : 0, user.id)
    .run();
  await createSession(c, user.id, { remember: body.remember === true });
  await db.prepare(`INSERT INTO auth_events (email, outcome, detail, ip) VALUES (?, 'success', ?, ?)`).bind(email, mustChange ? 'password:initial' : 'password', ip).run();
  return c.json({ ok: true, must_change_password: mustChange });
});

passwordRoutes.post('/change-password', async (c) => {
  if (c.req.header('x-requested-with') !== 'feedback-hub') throw new HttpError(403, 'Missing request header', 'csrf');
  if (!passwordSignInEnabled(c.env)) throw new HttpError(404, 'Password sign-in is not enabled', 'not_found');
  const s = await readSessionUser(c);
  if (!s) throw new HttpError(401, 'Sign in required', 'unauthenticated');
  const body = (await c.req.json().catch(() => ({}))) as { current?: unknown; new_password?: unknown };
  const current = typeof body.current === 'string' ? body.current : '';
  const next = typeof body.new_password === 'string' ? body.new_password : '';
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(s.user.id).first<{ password_hash: string | null }>();
  const currentOk = row?.password_hash ? await verifyPassword(current, row.password_hash) : await sameText(current, c.env.INITIAL_PASSWORD ?? '');
  if (!currentOk) throw new HttpError(400, 'Your current password is incorrect.', 'validation');
  if (next.length < MIN_PASSWORD || next.length > 200) throw new HttpError(400, `Choose a password of at least ${MIN_PASSWORD} characters.`, 'validation');
  if (await sameText(next, c.env.INITIAL_PASSWORD ?? '')) throw new HttpError(400, 'Choose a password different from the starting password.', 'validation');
  if (next.toLowerCase().includes(s.user.email.split('@')[0].toLowerCase())) throw new HttpError(400, 'Your password must not contain your email name.', 'validation');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').bind(await hashPassword(next), s.user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?').bind(s.user.id, s.sessionHash),
  ]);
  return c.json({ ok: true });
});
