import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { clearOidcCaches } from '../src/worker/auth/oidc';
import { api, BASE, call, envPatch, RUBIEY } from './helpers';

// The staging review sign-in: synthetic accounts only, never in production, never a real Arsela email.
let privateJwk = '';
beforeAll(async () => {
  const kp = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  privateJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey));
  await env.DB.prepare(`INSERT OR IGNORE INTO users (email, display_name, is_admin, status) VALUES ('review.admin.a@example.test', 'Review Admin A', 1, 'invited')`).run();
});

function enableReview(environment = 'staging') {
  Object.assign(envPatch, {
    ENVIRONMENT: environment,
    REVIEW_SIGNIN: 'on',
    REVIEW_IDP_PRIVATE_KEY: privateJwk,
    OIDC_ISSUER: `${BASE}/review-idp`,
    OIDC_CLIENT_ID: 'feedback-hub-review',
    OIDC_CLIENT_SECRET: 'review-test-secret',
  });
  clearOidcCaches();
}

afterEach(() => {
  for (const k of ['ENVIRONMENT', 'REVIEW_SIGNIN', 'REVIEW_IDP_PRIVATE_KEY', 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET']) delete envPatch[k];
  clearOidcCaches();
});

async function reviewSignIn(email: string, unverified = false) {
  const login = await call('/auth/login');
  const authorize = new URL(login.headers.get('location')!);
  expect(authorize.pathname).toBe('/review-idp/authorize');
  const pageRes = await call(`${authorize.pathname}${authorize.search}`);
  expect(pageRes.status).toBe(200);
  expect(await pageRes.text()).toContain('Staging review sign-in');
  const form = new URLSearchParams({ email });
  for (const k of ['redirect_uri', 'state', 'nonce', 'code_challenge']) form.set(k, authorize.searchParams.get(k) ?? '');
  if (unverified) form.set('unverified', '1');
  const posted = await call('/review-idp/authorize', { method: 'POST', body: form, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (posted.status !== 302) return { posted, cookie: null, location: '' };
  const back = new URL(posted.headers.get('location')!);
  const cb = await call(`${back.pathname}${back.search}`);
  const cookie = (cb.headers.get('set-cookie') ?? '').split(';')[0] || null;
  return { posted, cookie, location: cb.headers.get('location') ?? '' };
}

describe('staging review sign-in', () => {
  it('signs a synthetic review admin in through the normal OIDC path, with admin access', async () => {
    enableReview();
    const { cookie } = await reviewSignIn('review.admin.a@example.test');
    expect(cookie).toMatch(/^__Host-fh_session=/);
    const me = await api(cookie, 'GET', '/me');
    expect(me.status).toBe(200);
    expect(me.json.user.is_admin).toBe(true);
    expect((await api(cookie, 'GET', '/admin/overview')).status).toBe(200);
  });

  it('refuses an unverified email', async () => {
    enableReview();
    const { cookie, location } = await reviewSignIn('review.admin.a@example.test', true);
    expect(cookie).toBeNull();
    expect(location).toContain('signin_error=email_not_verified');
  });

  it('will not issue a token for a real Arsela email such as a launch admin', async () => {
    enableReview();
    const { posted } = await reviewSignIn(RUBIEY);
    expect(posted.status).toBe(400);
  });

  it('is switched off in production even if configured', async () => {
    enableReview('production');
    expect((await call('/review-idp/.well-known/openid-configuration')).status).toBe(404);
    expect((await call('/review-idp/jwks')).status).toBe(404);
  });

  it('is off unless REVIEW_SIGNIN is "on"', async () => {
    enableReview();
    envPatch.REVIEW_SIGNIN = 'off';
    expect((await call('/review-idp/.well-known/openid-configuration')).status).toBe(404);
  });
});
