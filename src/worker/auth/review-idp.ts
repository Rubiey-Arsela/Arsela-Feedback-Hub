import { Hono } from 'hono';
import type { Env } from '../env';
import { b64urlDecode, b64urlEncode, sha256 } from '../util';

/**
 * STAGING REVIEW SIGN-IN. A small built-in OpenID Connect provider used only so the staging
 * site can be reviewed with SYNTHETIC test accounts before the organisation's real provider
 * (e.g. Microsoft Entra ID) is registered. The app still signs in through the normal OIDC
 * code path (PKCE, RS256 ID token, issuer/audience/nonce checks).
 *
 * Safety:
 *  - Refused whenever ENVIRONMENT is production, and off unless REVIEW_SIGNIN = "on".
 *  - Offers only fixed @example.test accounts. It never issues a token for any other email,
 *    so it can never sign anyone in as a real Arsela account (including the launch admins).
 *  - Signing key and client secret are Worker secrets, never in source control.
 */

export const REVIEW_CLIENT_ID = 'feedback-hub-review';

const ACCOUNTS: [string, string][] = [
  ['review.admin.a@example.test', 'Review Admin A (full admin access)'],
  ['review.admin.b@example.test', 'Review Admin B (full admin access)'],
  ['mv.reporter@example.test', 'Mia Reporter (Maida Vale reporter)'],
  ['sfr.reporter@example.test', 'Sam Reporter (SFR reporter)'],
  ['dev.one@example.test', 'Dev One (developer)'],
  ['tester.one@example.test', 'Tess Tester (tester)'],
  ['coord.one@example.test', 'Cora Coordinator (coordinator)'],
  ['support.shared@example.test', 'Shared Support (Maida Vale + SFR)'],
  ['viewer.one@example.test', 'Vic Viewer (read only)'],
];
const ALLOWED = new Set(ACCOUNTS.map(([e]) => e));

export function reviewIssuer(env: Env): string {
  return `${env.APP_BASE_URL.replace(/\/$/, '')}/review-idp`;
}

export function reviewSignInEnabled(env: Env): boolean {
  return (
    env.ENVIRONMENT !== 'production' &&
    env.REVIEW_SIGNIN === 'on' &&
    Boolean(env.REVIEW_IDP_PRIVATE_KEY) &&
    Boolean(env.OIDC_CLIENT_SECRET) &&
    env.OIDC_CLIENT_ID === REVIEW_CLIENT_ID &&
    env.OIDC_ISSUER.replace(/\/$/, '') === reviewIssuer(env)
  );
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function privateJwk(env: Env): JsonWebKey {
  return JSON.parse(env.REVIEW_IDP_PRIVATE_KEY ?? '{}') as JsonWebKey;
}

async function kid(env: Env) {
  return b64urlEncode(await sha256(privateJwk(env).n ?? '')).slice(0, 16);
}

async function hmacKey(env: Env) {
  return crypto.subtle.importKey('raw', enc.encode(`review-code:${env.OIDC_CLIENT_SECRET}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

interface CodePayload {
  email: string;
  verified: boolean;
  nonce: string;
  challenge: string;
  redirect: string;
  exp: number;
}

async function makeCode(env: Env, p: CodePayload) {
  const body = b64urlEncode(enc.encode(JSON.stringify(p)));
  const sig = b64urlEncode(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body)));
  return `${body}.${sig}`;
}

async function readCode(env: Env, code: string): Promise<CodePayload | null> {
  const [body, sig] = code.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), b64urlDecode(sig), enc.encode(body));
  if (!ok) return null;
  const p = JSON.parse(dec.decode(b64urlDecode(body))) as CodePayload;
  return p.exp >= Date.now() / 1000 ? p : null;
}

async function signJwt(env: Env, claims: Record<string, unknown>) {
  const key = await crypto.subtle.importKey('jwk', privateJwk(env), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const unsigned = `${b64urlEncode(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: await kid(env) })))}.${b64urlEncode(enc.encode(JSON.stringify(claims)))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
  return `${unsigned}.${b64urlEncode(sig)}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(q: URLSearchParams) {
  const hidden = ['redirect_uri', 'state', 'nonce', 'code_challenge']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`)
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Review sign-in | Arsela Feedback Hub</title>
<link rel="icon" href="/brand/favicon.png">
<style>body{font-family:Aptos,Inter,system-ui,sans-serif;max-width:480px;margin:1.5rem auto;padding:0 1rem;color:#2b2f33}h1{color:#0b2a4a;font-size:1.3rem}
.warn{background:#fffaeb;color:#7a3d06;padding:.7rem;border-radius:8px;font-size:.95rem}button{display:block;width:100%;margin:.45rem 0;padding:.75rem;border:1px solid #d0d5dd;border-radius:10px;background:#fff;text-align:left;font-size:1rem;cursor:pointer;color:inherit}
button:hover{border-color:#2f80ed}small{color:#667085}img{height:36px}</style>
<img src="/brand/arsela-logo-navy.png" alt="Arsela"><h1>Staging review sign-in</h1>
<p class="warn">Staging only, with made-up test accounts and synthetic data. Real Arsela accounts sign in with Microsoft 365 once it is set up. This page is switched off in production.</p>
<form method="post" action="/review-idp/authorize">${hidden}
${ACCOUNTS.map(([e, n]) => `<button name="email" value="${e}">${esc(n)}<br><small>${e}</small></button>`).join('')}
<label style="display:block;margin:.8rem 0"><input type="checkbox" name="unverified" value="1"> Test: report the email as <b>unverified</b> (sign-in should be refused)</label>
</form></html>`;
}

export const reviewIdp = new Hono<{ Bindings: Env }>().basePath('/review-idp');

reviewIdp.use('*', async (c, next) => {
  if (!reviewSignInEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
  await next();
});

reviewIdp.get('/.well-known/openid-configuration', (c) => {
  const iss = reviewIssuer(c.env);
  return c.json({
    issuer: iss,
    authorization_endpoint: `${iss}/authorize`,
    token_endpoint: `${iss}/token`,
    jwks_uri: `${iss}/jwks`,
    end_session_endpoint: `${iss}/logout`,
    id_token_signing_alg_values_supported: ['RS256'],
  });
});

reviewIdp.get('/jwks', async (c) => {
  const { n, e } = privateJwk(c.env);
  return c.json({ keys: [{ kty: 'RSA', n, e, alg: 'RS256', use: 'sig', kid: await kid(c.env) }] });
});

reviewIdp.get('/authorize', (c) => {
  const q = new URL(c.req.url).searchParams;
  if (q.get('client_id') !== REVIEW_CLIENT_ID || q.get('redirect_uri') !== `${c.env.APP_BASE_URL.replace(/\/$/, '')}/auth/callback`) {
    return c.text('Unknown client or redirect', 400);
  }
  c.header('content-security-policy', "default-src 'self'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'");
  return c.html(page(q));
});

reviewIdp.post('/authorize', async (c) => {
  const f = await c.req.formData();
  const email = String(f.get('email') ?? '');
  const redirect = String(f.get('redirect_uri') ?? '');
  if (!ALLOWED.has(email)) return c.text('Only the listed test accounts can be used here.', 400);
  if (redirect !== `${c.env.APP_BASE_URL.replace(/\/$/, '')}/auth/callback`) return c.text('Bad redirect', 400);
  const code = await makeCode(c.env, {
    email,
    verified: f.get('unverified') !== '1',
    nonce: String(f.get('nonce') ?? ''),
    challenge: String(f.get('code_challenge') ?? ''),
    redirect,
    exp: Math.floor(Date.now() / 1000) + 120,
  });
  const back = new URL(redirect);
  back.searchParams.set('code', code);
  back.searchParams.set('state', String(f.get('state') ?? ''));
  return c.redirect(back.toString(), 302);
});

reviewIdp.post('/token', async (c) => {
  const f = new URLSearchParams(await c.req.text());
  if (f.get('client_id') !== REVIEW_CLIENT_ID || f.get('client_secret') !== c.env.OIDC_CLIENT_SECRET) return c.json({ error: 'invalid_client' }, 401);
  const p = await readCode(c.env, f.get('code') ?? '');
  if (!p || p.redirect !== f.get('redirect_uri') || !ALLOWED.has(p.email)) return c.json({ error: 'invalid_grant' }, 400);
  if (b64urlEncode(await sha256(f.get('code_verifier') ?? '')) !== p.challenge) return c.json({ error: 'invalid_grant' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const id_token = await signJwt(c.env, {
    iss: reviewIssuer(c.env),
    aud: REVIEW_CLIENT_ID,
    sub: `review|${p.email}`,
    email: p.email,
    email_verified: p.verified,
    name: ACCOUNTS.find(([e]) => e === p.email)?.[1].replace(/ \(.*$/, '') ?? p.email,
    iat: now,
    exp: now + 300,
    nonce: p.nonce,
  });
  return c.json({ id_token, token_type: 'Bearer', expires_in: 300 });
});

reviewIdp.get('/logout', (c) => c.redirect('/?signed_out=1', 302));

/** Route the app's own server-side calls to the built-in review provider without a network hop. */
export async function idpFetch(env: Env, url: string, init?: RequestInit): Promise<Response> {
  if (reviewSignInEnabled(env) && url.startsWith(`${reviewIssuer(env)}/`)) {
    return reviewIdp.fetch(new Request(url, init), env);
  }
  return fetch(url, init);
}
