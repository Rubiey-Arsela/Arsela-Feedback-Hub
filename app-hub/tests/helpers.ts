import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { hashPassword } from '../src/worker/password';
import worker from '../src/worker/index';

export const BASE = 'https://apps.test';

/** Extra bindings merged over the test env (e.g. DIRECTORY_ACCESS for one test). */
export const envPatch: Record<string, unknown> = {};
const testEnv = () => ({ ...env, ...envPatch }) as typeof env;

export async function call(path: string, init: RequestInit & { cookie?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  const req = new Request(`${BASE}${path}`, { ...init, headers, redirect: 'manual' });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req as Request<unknown, IncomingRequestCfProperties>, testEnv(), ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** JSON call with the headers the App Hub page sends. */
export async function api(cookie: string | null, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'x-requested-with': 'app-hub', origin: BASE, ...extraHeaders };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await call(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cookie: cookie ?? undefined });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

let n = 0;
/** Creates a synthetic Feedback Hub account in the test identity database. */
export async function makeUser(opts: { admin?: boolean; status?: string; mustChange?: boolean; password?: string | null; domain?: string; email?: string } = {}) {
  const email = opts.email ?? `user${Date.now().toString(36)}${n++}@${opts.domain ?? 'example.test'}`;
  const password = opts.password === undefined ? 'correct horse battery' : opts.password;
  const hash = password ? await hashPassword(password) : null;
  const row = await env.IDENTITY_DB.prepare(
    `INSERT INTO users (email, display_name, is_admin, status, idp_issuer, idp_subject, password_hash, must_change_password)
     VALUES (?, ?, ?, ?, 'password', ?, ?, ?) RETURNING id`,
  )
    .bind(email, 'Test User', opts.admin ? 1 : 0, opts.status ?? 'active', `password:${email}`, hash, opts.mustChange ? 1 : 0)
    .first<{ id: number }>();
  return { id: row!.id, email, password: password ?? '' };
}

export async function signIn(email: string, password: string) {
  const r = await api(null, 'POST', '/auth/password', { email, password });
  const cookie = r.headers.get('set-cookie')?.match(/(__Host-ah_session=[^;]+)/)?.[1] ?? null;
  return { ...r, cookie };
}

export async function adminCookie() {
  const u = await makeUser({ admin: true });
  const r = await signIn(u.email, u.password);
  if (!r.cookie) throw new Error(`admin sign-in failed: ${JSON.stringify(r.json)}`);
  return { cookie: r.cookie, user: u };
}

export async function staffCookie(domain?: string, email?: string) {
  const u = await makeUser({ domain, email });
  const r = await signIn(u.email, u.password);
  if (!r.cookie) throw new Error(`staff sign-in failed: ${JSON.stringify(r.json)}`);
  return { cookie: r.cookie, user: u };
}

export function appBody(over: Record<string, unknown> = {}) {
  return {
    name: `Test App ${Date.now().toString(36)}${n++}`,
    description: 'A test app',
    category: '',
    link_source: 'custom',
    launch_url: 'https://example.com/app',
    pending_note: '',
    icon: '',
    featured: false,
    visible: true,
    install_options: [],
    ...over,
  };
}
