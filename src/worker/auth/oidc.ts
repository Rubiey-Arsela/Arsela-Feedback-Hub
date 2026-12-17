import type { Env } from '../env';
import { idpFetch } from './review-idp';
import { b64urlDecode, b64urlEncode, HttpError, normEmail, sha256 } from '../util';

/**
 * Minimal OpenID Connect relying party (authorization code + PKCE).
 * Works with any standards-compliant managed provider, e.g. Microsoft Entra ID,
 * Google Workspace, Okta, or Cloudflare Access (as an OIDC SaaS application).
 */

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

interface Jwk extends JsonWebKey {
  kid?: string;
}

const discoveryCache = new Map<string, { at: number; doc: Discovery }>();
const jwksCache = new Map<string, { at: number; keys: Jwk[] }>();
const CACHE_MS = 60 * 60 * 1000;

export function clearOidcCaches() {
  discoveryCache.clear();
  jwksCache.clear();
}

export function oidcConfigured(env: Env): boolean {
  return Boolean(env.OIDC_ISSUER && /^https?:\/\//.test(env.OIDC_ISSUER) && env.OIDC_CLIENT_ID && !env.OIDC_CLIENT_ID.startsWith('REPLACE') && env.OIDC_CLIENT_SECRET);
}

export async function discover(env: Env): Promise<Discovery> {
  const issuer = env.OIDC_ISSUER.replace(/\/$/, '');
  const hit = discoveryCache.get(issuer);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.doc;
  const res = await idpFetch(env, `${issuer}/.well-known/openid-configuration`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new HttpError(502, 'Sign-in provider discovery failed', 'idp_unavailable');
  const doc = (await res.json()) as Discovery;
  // Entra's discovery document for a specific tenant uses the literal issuer; we require an exact match.
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new HttpError(502, 'Invalid discovery document', 'idp_unavailable');
  discoveryCache.set(issuer, { at: Date.now(), doc });
  return doc;
}

async function getKeys(env: Env, jwksUri: string, forceRefresh = false): Promise<Jwk[]> {
  const hit = jwksCache.get(jwksUri);
  if (!forceRefresh && hit && Date.now() - hit.at < CACHE_MS) return hit.keys;
  const res = await idpFetch(env, jwksUri, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new HttpError(502, 'Could not load sign-in provider keys', 'idp_unavailable');
  const { keys } = (await res.json()) as { keys: Jwk[] };
  jwksCache.set(jwksUri, { at: Date.now(), keys });
  return keys;
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return b64urlEncode(await sha256(verifier));
}

export function redirectUri(env: Env): string {
  return `${env.APP_BASE_URL.replace(/\/$/, '')}/auth/callback`;
}

export async function buildAuthorizeUrl(env: Env, state: string, nonce: string, verifier: string): Promise<string> {
  const d = await discover(env);
  const u = new URL(d.authorization_endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', env.OIDC_CLIENT_ID);
  u.searchParams.set('redirect_uri', redirectUri(env));
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  u.searchParams.set('code_challenge', await pkceChallenge(verifier));
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('prompt', 'select_account');
  return u.toString();
}

export async function exchangeCode(env: Env, code: string, verifier: string): Promise<string> {
  const d = await discover(env);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(env),
    client_id: env.OIDC_CLIENT_ID,
    client_secret: env.OIDC_CLIENT_SECRET ?? '',
    code_verifier: verifier,
  });
  const res = await idpFetch(env, d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  });
  if (!res.ok) throw new HttpError(401, 'Sign-in provider rejected the authorisation code', 'token_exchange_failed');
  const json = (await res.json()) as { id_token?: string };
  if (!json.id_token) throw new HttpError(401, 'No ID token returned', 'token_exchange_failed');
  return json.id_token;
}

export type Claims = Record<string, unknown> & { iss: string; sub: string; aud: string | string[]; exp: number; iat?: number; nonce?: string };

export async function verifyIdToken(env: Env, token: string, expectedNonce: string): Promise<Claims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Malformed ID token', 'invalid_token');
  const dec = new TextDecoder();
  const header = JSON.parse(dec.decode(b64urlDecode(parts[0]))) as { alg?: string; kid?: string };
  const claims = JSON.parse(dec.decode(b64urlDecode(parts[1]))) as Claims;
  if (header.alg !== 'RS256') throw new HttpError(401, 'Unsupported token algorithm', 'invalid_token');

  const d = await discover(env);
  let keys = await getKeys(env, d.jwks_uri);
  let jwk = keys.find((k) => k.kid === header.kid && (k.kty === 'RSA'));
  if (!jwk) {
    keys = await getKeys(env, d.jwks_uri, true); // key rotation
    jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  }
  if (!jwk) throw new HttpError(401, 'Unknown signing key', 'invalid_token');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new HttpError(401, 'Invalid token signature', 'invalid_token');

  const expectedIssuer = d.issuer.replace(/\/$/, '');
  if (typeof claims.iss !== 'string' || claims.iss.replace(/\/$/, '') !== expectedIssuer) throw new HttpError(401, 'Unexpected token issuer', 'invalid_token');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.OIDC_CLIENT_ID)) throw new HttpError(401, 'Token audience mismatch', 'invalid_token');
  if (aud.length > 1 && claims.azp !== env.OIDC_CLIENT_ID) throw new HttpError(401, 'Token azp mismatch', 'invalid_token');
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new HttpError(401, 'Token expired', 'invalid_token');
  if (typeof claims.iat === 'number' && claims.iat > now + 300) throw new HttpError(401, 'Token issued in the future', 'invalid_token');
  if (claims.nonce !== expectedNonce) throw new HttpError(401, 'Token nonce mismatch', 'invalid_token');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new HttpError(401, 'Token has no subject', 'invalid_token');
  return claims;
}

export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

const truthy = (v: unknown) => v === true || v === 'true' || v === 1;

/**
 * Extract the identity from validated claims. The email only counts as verified when the
 * provider explicitly says so: `email_verified: true` (OIDC standard), or Microsoft Entra's
 * `xms_edov: true` (email domain owner verified). Nothing the browser sends is consulted.
 */
export function identityFromClaims(env: Env, claims: Claims): VerifiedIdentity {
  if (env.OIDC_ALLOWED_TENANT_ID && claims.tid !== env.OIDC_ALLOWED_TENANT_ID) {
    throw new HttpError(403, 'Account belongs to a different organisation', 'wrong_tenant');
  }
  const email = normEmail(claims.email);
  // OIDC_EMAILS_ALWAYS_VERIFIED is server configuration for providers that only issue a token after proving
  // the person controls the inbox (Cloudflare Access one-time PIN). It is never influenced by the browser.
  const emailVerified = Boolean(email) && (truthy(claims.email_verified) || truthy(claims.xms_edov) || env.OIDC_EMAILS_ALWAYS_VERIFIED === 'true');
  const name = typeof claims.name === 'string' ? claims.name : '';
  return { issuer: claims.iss.replace(/\/$/, ''), subject: claims.sub, email, emailVerified, name };
}

export async function endSessionUrl(env: Env): Promise<string | null> {
  try {
    const d = await discover(env);
    if (!d.end_session_endpoint) return null;
    const u = new URL(d.end_session_endpoint);
    u.searchParams.set('client_id', env.OIDC_CLIENT_ID);
    u.searchParams.set('post_logout_redirect_uri', `${env.APP_BASE_URL.replace(/\/$/, '')}/?signed_out=1`);
    return u.toString();
  } catch {
    return null;
  }
}
