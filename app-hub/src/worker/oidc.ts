import type { Context } from 'hono';
import { deleteCookie, getCookie } from 'hono/cookie';
import { accessFor } from './access';
import type { AppEnv } from './app';
import { newRouter } from './app';
import type { AppRow } from './apps';
import { isSafeUrl } from './apps';
import { cookieName, isHttps, readSession, USER_COLUMNS } from './auth';
import type { Env, IdentityUser } from './env';
import { b64urlEncode, HttpError, nowIso, randomToken, sha256Hex } from './util';

/**
 * "Sign in with Arsela": the App Hub as an OpenID Connect provider (authorization code flow, PKCE required).
 *
 * - An app hands sign-in to the App Hub. The person signs in once here (or is already signed in),
 *   and the App Hub only issues a code if that person may open that app (same rules as the directory).
 * - Access and the account (active, not deactivated) are checked again when the code is exchanged
 *   and every time the app calls userinfo, so a block applies at the app's next check.
 * - Browser apps with no server use PKCE without a secret; apps with a server also send a client secret.
 * - email_verified is false: Feedback Hub's interim password sign-in does not prove the person owns the inbox.
 */

export const ID_TOKEN_SECONDS = 600;
export const ACCESS_TOKEN_SECONDS = 3600;
const CODE_SECONDS = 60;

// ----- Signing key -----

interface SigningKey {
  source: string;
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
}
let cachedKey: SigningKey | null = null;

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

export async function signingKey(env: Env): Promise<SigningKey> {
  const source = env.OIDC_PRIVATE_JWK ?? '';
  if (cachedKey && (cachedKey.source === source || (!source && env.ENVIRONMENT !== 'production'))) return cachedKey;
  let jwk: JsonWebKey;
  if (source) {
    jwk = JSON.parse(source) as JsonWebKey;
  } else if (env.ENVIRONMENT !== 'production') {
    // Local development and tests: a throwaway key for this process.
    const pair = (await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])) as CryptoKeyPair;
    jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  } else {
    throw new HttpError(503, 'Sign in with Arsela is not set up on this server yet.', 'not_configured');
  }
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e || !jwk.d) throw new HttpError(503, 'The sign-in key is not a private RSA key.', 'not_configured');
  const privateKey = await crypto.subtle.importKey('jwk', { ...jwk, alg: 'RS256', key_ops: ['sign'], ext: false }, RSA, false, ['sign']);
  const kid = (await sha256Hex(jwk.n)).slice(0, 16);
  cachedKey = { source, kid, privateKey, publicJwk: { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', use: 'sig', kid } };
  return cachedKey;
}

async function signJwt(env: Env, claims: Record<string, unknown>) {
  const key = await signingKey(env);
  const enc = (o: unknown) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
  const input = `${enc({ alg: 'RS256', typ: 'JWT', kid: key.kid })}.${enc(claims)}`;
  const sig = await crypto.subtle.sign(RSA, key.privateKey, new TextEncoder().encode(input));
  return `${input}.${b64urlEncode(sig)}`;
}

// ----- Clients -----

export interface OAuthClient {
  client_id: string;
  app_id: number;
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  secret_hash: string | null;
}

export async function getClient(env: Env, clientId: string): Promise<(OAuthClient & { app: AppRow }) | null> {
  if (!clientId || clientId.length > 100) return null;
  const row = await env.HUB_DB.prepare('SELECT * FROM hub_oauth_clients WHERE client_id = ?').bind(clientId).first<
    Omit<OAuthClient, 'redirect_uris' | 'post_logout_redirect_uris'> & { redirect_uris: string; post_logout_redirect_uris: string }
  >();
  if (!row) return null;
  const app = await env.HUB_DB.prepare('SELECT * FROM hub_apps WHERE id = ?').bind(row.app_id).first<AppRow>();
  if (!app) return null;
  return { ...row, redirect_uris: JSON.parse(row.redirect_uris), post_logout_redirect_uris: JSON.parse(row.post_logout_redirect_uris), app };
}

export function validRedirectUri(u: string) {
  return u.length <= 500 && isSafeUrl(u) && !u.includes('#');
}

const originOf = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return '';
  }
};

/** The account behind a code or token, if it is still allowed to open the client's app. */
async function allowedUser(env: Env, userId: number, app: AppRow): Promise<IdentityUser | null> {
  const u = await env.IDENTITY_DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).bind(userId).first<IdentityUser>();
  if (!u || u.status !== 'active' || u.must_change_password) return null;
  const access = await accessFor(env, { email: u.email, isAdmin: u.is_admin === 1 }, [app]);
  return access.get(app.id)?.allowed ? u : null;
}

function claimsFor(u: IdentityUser) {
  return { sub: String(u.id), email: u.email, email_verified: false, name: u.display_name || u.email.split('@')[0] };
}

const issuerOf = (c: Context<AppEnv>) => new URL(c.req.url).origin;

// ----- Pages for problems that must not be sent back to an unverified address -----

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
function problemPage(c: Context<AppEnv>, title: string, body: string, status = 400) {
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Arsela App Hub</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#eef1f5;color:#2b2f33;margin:0;display:grid;place-items:center;min-height:100vh}main{background:#fff;border-radius:14px;padding:2rem;max-width:30rem;margin:1rem;box-shadow:0 2px 12px rgba(15,27,45,.08)}h1{font-size:1.3rem;margin:0 0 .5rem;color:#0b2a4a}a{color:#2f80ed;font-weight:600}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(body)}</p><p><a href="/">Go to Arsela App Hub</a></p></main></body></html>`,
    status as 400,
  );
}

// ----- Routes -----

export const wellKnownRoutes = newRouter();
wellKnownRoutes.get('/openid-configuration', (c) => {
  const iss = issuerOf(c);
  c.header('access-control-allow-origin', '*');
  c.header('cache-control', 'public, max-age=3600');
  return c.json({
    issuer: iss,
    authorization_endpoint: `${iss}/oauth/authorize`,
    token_endpoint: `${iss}/oauth/token`,
    userinfo_endpoint: `${iss}/oauth/userinfo`,
    jwks_uri: `${iss}/oauth/jwks`,
    end_session_endpoint: `${iss}/oauth/logout`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    scopes_supported: ['openid', 'email', 'profile'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    code_challenge_methods_supported: ['S256'],
    claims_supported: ['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'nonce', 'email', 'email_verified', 'name'],
    authorization_response_iss_parameter_supported: true,
  });
});

export const oidcRoutes = newRouter();

oidcRoutes.get('/jwks', async (c) => {
  const key = await signingKey(c.env);
  c.header('access-control-allow-origin', '*');
  c.header('cache-control', 'public, max-age=3600');
  return c.json({ keys: [key.publicJwk] });
});

oidcRoutes.get('/authorize', async (c) => {
  const q = c.req.query();
  const client = await getClient(c.env, q.client_id ?? '');
  if (!client) return problemPage(c, 'This app is not set up for Sign in with Arsela', 'Ask an App Hub admin to turn on Sign in with Arsela for it.');
  const redirectUri = q.redirect_uri ?? '';
  if (!client.redirect_uris.includes(redirectUri)) {
    return problemPage(c, 'Sign-in address not recognised', `${client.app.name} asked to return to an address that is not registered for it. Ask an App Hub admin to check its settings.`);
  }
  const back = (params: Record<string, string>) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (q.state) u.searchParams.set('state', q.state);
    u.searchParams.set('iss', issuerOf(c));
    return c.redirect(u.toString(), 302);
  };
  if (q.response_type !== 'code') return back({ error: 'unsupported_response_type' });
  if (!(q.scope ?? '').split(' ').includes('openid')) return back({ error: 'invalid_scope', error_description: 'The openid scope is required.' });
  if (q.request || q.request_uri) return back({ error: 'request_not_supported' });
  if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge ?? '')) {
    return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required.' });
  }
  if ((q.nonce ?? '').length > 200 || (q.state ?? '').length > 500) return back({ error: 'invalid_request' });

  const prompt = (q.prompt ?? '').split(' ');
  const user = await readSession(c);
  if (!user) {
    if (prompt.includes('none')) return back({ error: 'login_required' });
    const here = new URL(c.req.url);
    return c.redirect(`/signin?continue=${encodeURIComponent(here.pathname + here.search)}`, 302);
  }
  const access = await accessFor(c.env, { email: user.email, isAdmin: user.isAdmin }, [client.app]);
  if (!access.get(client.app.id)?.allowed) {
    if (prompt.includes('none')) return back({ error: 'access_denied' });
    return c.redirect(`/no-access?app=${encodeURIComponent(client.app.name)}`, 302);
  }

  const code = randomToken(32);
  const now = Date.now();
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('DELETE FROM hub_oauth_codes WHERE expires_at < ?').bind(new Date(now).toISOString()),
    c.env.HUB_DB.prepare(
      'INSERT INTO hub_oauth_codes (code_hash, client_id, user_id, redirect_uri, nonce, code_challenge, auth_time, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(await sha256Hex(code), client.client_id, user.id, redirectUri, q.nonce ?? '', q.code_challenge, Math.floor(now / 1000), new Date(now + CODE_SECONDS * 1000).toISOString()),
  ]);
  return back({ code });
});

/** CORS for browser apps: only the origins of the client's registered sign-in addresses. */
function cors(c: Context<AppEnv>, client: OAuthClient | null) {
  const origin = c.req.header('origin');
  if (origin && client && client.redirect_uris.some((u) => originOf(u) === origin)) {
    c.header('access-control-allow-origin', origin);
    c.header('vary', 'Origin');
  }
}

const preflight = async (c: Context<AppEnv>) => {
  const origin = c.req.header('origin') ?? '';
  // The client is not known before the real request, so allow any origin that some client registered.
  const rows = (await c.env.HUB_DB.prepare('SELECT redirect_uris FROM hub_oauth_clients').all<{ redirect_uris: string }>()).results ?? [];
  const known = rows.some((r) => (JSON.parse(r.redirect_uris) as string[]).some((u) => originOf(u) === origin));
  if (!known) return c.body(null, 204);
  return c.body(null, 204, {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '600',
    vary: 'Origin',
  });
};
oidcRoutes.options('/token', preflight);
oidcRoutes.options('/userinfo', preflight);

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

oidcRoutes.post('/token', async (c) => {
  c.header('cache-control', 'no-store');
  c.header('pragma', 'no-cache');
  const fail = (error: string, description: string, status = 400) => c.json({ error, error_description: description }, status as 400);
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const str = (k: string) => (typeof form[k] === 'string' ? (form[k] as string) : '');

  let clientId = str('client_id');
  let secret = str('client_secret');
  const basic = c.req.header('authorization');
  if (basic?.startsWith('Basic ')) {
    try {
      const [id, s] = atob(basic.slice(6)).split(':');
      clientId = decodeURIComponent(id);
      secret = decodeURIComponent(s ?? '');
    } catch {
      return fail('invalid_client', 'Malformed client credentials.', 401);
    }
  }
  const client = await getClient(c.env, clientId);
  cors(c, client);
  if (!client) return fail('invalid_client', 'Unknown client.', 401);
  if (client.secret_hash && !(secret && sameText(await sha256Hex(secret), client.secret_hash))) return fail('invalid_client', 'Client authentication failed.', 401);
  if (str('grant_type') !== 'authorization_code') return fail('unsupported_grant_type', 'Only authorization_code is supported.');

  const code = str('code');
  const row = code
    ? await c.env.HUB_DB.prepare('DELETE FROM hub_oauth_codes WHERE code_hash = ? RETURNING *').bind(await sha256Hex(code)).first<{
        client_id: string;
        user_id: number;
        redirect_uri: string;
        nonce: string;
        code_challenge: string;
        auth_time: number;
        expires_at: string;
      }>()
    : null;
  if (!row || row.client_id !== client.client_id || row.expires_at < nowIso()) return fail('invalid_grant', 'The code is invalid, used or expired.');
  if (str('redirect_uri') !== row.redirect_uri) return fail('invalid_grant', 'redirect_uri does not match.');
  const verifier = str('code_verifier');
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return fail('invalid_grant', 'code_verifier is required.');
  const challenge = b64urlEncode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  if (!sameText(challenge, row.code_challenge)) return fail('invalid_grant', 'code_verifier does not match.');

  const user = await allowedUser(c.env, row.user_id, client.app);
  if (!user) return fail('invalid_grant', 'This person can no longer open this app.');

  const now = Math.floor(Date.now() / 1000);
  const idToken = await signJwt(c.env, {
    iss: issuerOf(c),
    aud: client.client_id,
    iat: now,
    exp: now + ID_TOKEN_SECONDS,
    auth_time: row.auth_time,
    ...(row.nonce ? { nonce: row.nonce } : {}),
    ...claimsFor(user),
  });
  const accessToken = randomToken(32);
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('DELETE FROM hub_oauth_tokens WHERE expires_at < ?').bind(nowIso()),
    c.env.HUB_DB.prepare('INSERT INTO hub_oauth_tokens (token_hash, client_id, user_id, expires_at) VALUES (?, ?, ?, ?)').bind(
      await sha256Hex(accessToken),
      client.client_id,
      user.id,
      new Date((now + ACCESS_TOKEN_SECONDS) * 1000).toISOString(),
    ),
  ]);
  return c.json({ access_token: accessToken, token_type: 'Bearer', expires_in: ACCESS_TOKEN_SECONDS, id_token: idToken, scope: 'openid email profile' });
});

const userinfo = async (c: Context<AppEnv>) => {
  c.header('cache-control', 'no-store');
  const auth = c.req.header('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const deny = () => {
    c.header('www-authenticate', 'Bearer error="invalid_token"');
    return c.json({ error: 'invalid_token' }, 401);
  };
  if (!token || token.length > 100) return deny();
  const row = await c.env.HUB_DB.prepare('SELECT client_id, user_id FROM hub_oauth_tokens WHERE token_hash = ? AND expires_at > ?')
    .bind(await sha256Hex(token), nowIso())
    .first<{ client_id: string; user_id: number }>();
  const client = row ? await getClient(c.env, row.client_id) : null;
  cors(c, client);
  if (!row || !client) return deny();
  const user = await allowedUser(c.env, row.user_id, client.app);
  if (!user) return deny();
  return c.json(claimsFor(user));
};
oidcRoutes.get('/userinfo', userinfo);
oidcRoutes.post('/userinfo', userinfo);

/** RP-initiated logout: ends the App Hub session, then returns to a registered address. */
oidcRoutes.get('/logout', async (c) => {
  const token = getCookie(c, cookieName(c));
  if (token) await c.env.HUB_DB.prepare('DELETE FROM hub_sessions WHERE id_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, cookieName(c), { path: '/', secure: isHttps(c) });
  const client = await getClient(c.env, c.req.query('client_id') ?? '');
  const to = c.req.query('post_logout_redirect_uri') ?? '';
  if (client && to && client.post_logout_redirect_uris.includes(to)) {
    const u = new URL(to);
    const state = c.req.query('state');
    if (state) u.searchParams.set('state', state.slice(0, 500));
    return c.redirect(u.toString(), 302);
  }
  return c.redirect('/', 302);
});
