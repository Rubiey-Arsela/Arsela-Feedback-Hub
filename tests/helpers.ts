import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { clearOidcCaches } from '../src/worker/auth/oidc';
import { clearGitHubCaches } from '../src/worker/github';
import worker from '../src/worker/index';
import { b64urlEncode } from '../src/worker/util';

export const BASE = 'https://hub.test';
export const ISSUER = 'https://idp.test';
export const RUBIEY = 'rubieysuhaimi@arselaresources.com.au';
export const KEITH = 'keithsymondson@arselaresources.com.au';

type Handler = (req: Request) => Response | undefined | Promise<Response | undefined>;

/** A fake OIDC provider + outbound HTTP recorder, installed by spying on the global fetch. */
export class TestNet {
  keyPair!: CryptoKeyPair;
  jwk!: JsonWebKey;
  kid = `k${Math.random().toString(36).slice(2, 8)}`;
  pendingClaims: Record<string, unknown> | null = null;
  signWith: CryptoKey | null = null; // override to simulate a forged token
  resendCalls: { body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  resendStatus = 200;
  github: Handler | null = null;
  githubCalls: { method: string; url: string; body: unknown }[] = [];

  async install() {
    clearOidcCaches();
    clearGitHubCaches();
    this.keyPair = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    this.jwk = (await crypto.subtle.exportKey('jwk', this.keyPair.publicKey)) as JsonWebKey;
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input as RequestInfo, init);
      const url = new URL(req.url);
      if (url.origin === ISSUER) return this.idp(req, url);
      if (url.origin === 'https://api.resend.com') {
        const body = (await req.json()) as Record<string, unknown>;
        this.resendCalls.push({ body, headers: Object.fromEntries(req.headers) });
        return Response.json({ id: `re_${this.resendCalls.length}` }, { status: this.resendStatus });
      }
      if (url.origin === 'https://github-api.test') {
        const text = await req.clone().text();
        this.githubCalls.push({ method: req.method, url: url.pathname + url.search, body: text ? JSON.parse(text) : null });
        const r = this.github ? await this.github(req) : undefined;
        return r ?? new Response('{"message":"Not Found"}', { status: 404 });
      }
      return realFetch(input as RequestInfo, init);
    });
  }

  private async idp(req: Request, url: URL): Promise<Response> {
    if (url.pathname === '/.well-known/openid-configuration') {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        end_session_endpoint: `${ISSUER}/logout`,
      });
    }
    if (url.pathname === '/jwks') return Response.json({ keys: [{ ...this.jwk, kid: this.kid, alg: 'RS256', use: 'sig' }] });
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await req.text());
      if (form.get('client_secret') !== 'test-only-secret' || !form.get('code_verifier')) return Response.json({ error: 'invalid_client' }, { status: 401 });
      if (!this.pendingClaims) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const claims = this.pendingClaims;
      this.pendingClaims = null;
      return Response.json({ id_token: await this.sign(claims), token_type: 'Bearer' });
    }
    return new Response('not found', { status: 404 });
  }

  async sign(claims: Record<string, unknown>): Promise<string> {
    const enc = (o: unknown) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT', kid: this.kid })}.${enc(claims)}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', this.signWith ?? this.keyPair.privateKey, new TextEncoder().encode(unsigned));
    return `${unsigned}.${b64urlEncode(sig)}`;
  }
}

/** Extra bindings merged over the test env for every request (e.g. secrets that tests supply). */
export const envPatch: Record<string, unknown> = {};
export const testEnv = () => ({ ...env, ...envPatch }) as typeof env;

export async function call(path: string, init: RequestInit & { cookie?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  const req = new Request(`${BASE}${path}`, { ...init, headers, redirect: 'manual' });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req as Request<unknown, IncomingRequestCfProperties>, testEnv(), ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** JSON API call as a signed-in user, with the headers the real client sends. */
export async function api(cookie: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { 'x-requested-with': 'feedback-hub', origin: BASE };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await call(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cookie: cookie ?? undefined });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

export interface SignInResult {
  status: number;
  location: string;
  cookie: string | null;
}

/** Run the full browser sign-in redirect flow against the fake provider. */
export async function signIn(net: TestNet, claims: Record<string, unknown>, opts: { returnTo?: string; tamperNonce?: boolean } = {}): Promise<SignInResult> {
  const start = await call(`/auth/login${opts.returnTo ? `?return_to=${encodeURIComponent(opts.returnTo)}` : ''}`);
  const authUrl = new URL(start.headers.get('location')!);
  const nonce = authUrl.searchParams.get('nonce')!;
  const state = authUrl.searchParams.get('state')!;
  const now = Math.floor(Date.now() / 1000);
  net.pendingClaims = {
    iss: ISSUER,
    aud: 'feedback-hub-test',
    sub: `sub-${claims.email ?? 'none'}`,
    iat: now,
    exp: now + 600,
    nonce: opts.tamperNonce ? 'wrong' : nonce,
    ...claims,
  };
  const cb = await call(`/auth/callback?code=abc&state=${encodeURIComponent(state)}`);
  const setCookie = cb.headers.get('set-cookie');
  const m = setCookie?.match(/(__Host-fh_session=[^;]+)/);
  return { status: cb.status, location: cb.headers.get('location') ?? '', cookie: m ? m[1] : null };
}

export async function signInAs(net: TestNet, email: string, extra: Record<string, unknown> = {}) {
  const r = await signIn(net, { email, email_verified: true, name: email.split('@')[0], ...extra });
  if (!r.cookie) throw new Error(`sign-in failed for ${email}: ${r.location}`);
  return r.cookie;
}

// ----- Direct data setup (synthetic test records only) -----

export async function ids() {
  const companies = (await env.DB.prepare('SELECT id, name FROM companies').all<{ id: number; name: string }>()).results;
  const apps = (await env.DB.prepare('SELECT id, name FROM applications').all<{ id: number; name: string }>()).results;
  const co = Object.fromEntries(companies.map((c) => [c.name, c.id]));
  const ap = Object.fromEntries(apps.map((a) => [a.name, a.id]));
  return { co, ap };
}

export async function inviteUser(email: string, grants: [company: number, app: number, role: string][], opts: { name?: string; home?: number } = {}) {
  const u = await env.DB.prepare(`INSERT INTO users (email, display_name, home_company_id, status) VALUES (?, ?, ?, 'invited') RETURNING id`)
    .bind(email, opts.name ?? email.split('@')[0], opts.home ?? null)
    .first<{ id: number }>();
  for (const [c, a, r] of grants) await env.DB.prepare('INSERT INTO access_grants (user_id, company_id, application_id, role) VALUES (?, ?, ?, ?)').bind(u!.id, c, a, r).run();
  return u!.id;
}

let counter = 0;
export const uniq = (p = 'u') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function jobs(where = '1=1', ...binds: unknown[]) {
  return (await env.DB.prepare(`SELECT * FROM notification_jobs WHERE ${where} ORDER BY id`).bind(...binds).all<Record<string, any>>()).results;
}
