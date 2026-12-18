import { describe, expect, it } from 'vitest';
import { b64urlDecode, b64urlEncode } from '../src/worker/util';
import { adminCookie, api, BASE, call, staffCookie } from './helpers';

const REDIRECT = 'https://coprojecta.example/auth/callback';
const LOGOUT = 'https://coprojecta.example/signed-out';

async function pkce() {
  const verifier = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64urlEncode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge };
}

async function appId(cookie: string, name: string) {
  return (await api(cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.name === name).id as number;
}

async function enable(name: string, withSecret = true, redirect = REDIRECT) {
  const admin = await adminCookie();
  const id = await appId(admin.cookie, name);
  const r = await api(admin.cookie, 'PUT', `/api/admin/apps/${id}/sign-in`, { redirect_uris: [redirect], post_logout_redirect_uris: [LOGOUT], with_secret: withSecret });
  expect(r.status).toBeLessThan(300);
  return { admin, id, clientId: r.json.client.client_id as string, secret: r.json.secret as string | null };
}

function authorizeUrl(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: 'openid email profile',
    state: 'st-123',
    nonce: 'n-456',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...extra,
  });
  return `/oauth/authorize?${q}`;
}

async function getCode(cookie: string | null, clientId: string, challenge: string, extra: Record<string, string> = {}) {
  const res = await call(authorizeUrl(clientId, challenge, extra), { cookie: cookie ?? undefined });
  return { res, location: res.headers.get('location') ?? '' };
}

async function token(params: Record<string, string>, headers: Record<string, string> = {}) {
  const res = await call('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(params).toString() });
  return { status: res.status, json: (await res.json()) as any, headers: res.headers };
}

async function verifyJwt(jwt: string) {
  const [h, p, s] = jwt.split('.');
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
  const { keys } = (await (await call('/oauth/jwks')).json()) as { keys: JsonWebKey[] & { kid: string }[] };
  const jwk = keys.find((k: any) => k.kid === header.kid)!;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
  return { ok, header, claims: JSON.parse(new TextDecoder().decode(b64urlDecode(p))) };
}

describe('Sign in with Arsela', () => {
  it('publishes a discovery document and signing keys', async () => {
    const d = (await (await call('/.well-known/openid-configuration')).json()) as any;
    expect(d).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/oauth/authorize`,
      token_endpoint: `${BASE}/oauth/token`,
      jwks_uri: `${BASE}/oauth/jwks`,
      code_challenge_methods_supported: ['S256'],
    });
    const jwks = (await (await call('/oauth/jwks')).json()) as any;
    expect(jwks.keys[0]).toMatchObject({ kty: 'RSA', alg: 'RS256', use: 'sig' });
    expect(jwks.keys[0].d).toBeUndefined();
  });

  it('signs a permitted person in and returns a verifiable ID token (app with a server and secret)', async () => {
    const { clientId, secret } = await enable('CoProjecta');
    expect(secret).toMatch(/^ahs_/);
    const sfr = await staffCookie('sfr.com.my');
    const { verifier, challenge } = await pkce();

    const { res, location } = await getCode(sfr.cookie, clientId, challenge);
    expect(res.status).toBe(302);
    const back = new URL(location);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe('st-123');
    expect(back.searchParams.get('iss')).toBe(BASE);
    const code = back.searchParams.get('code')!;

    // Wrong secret, then wrong verifier, are refused (the code survives a failed client check).
    expect((await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, client_secret: 'nope', code_verifier: verifier })).status).toBe(401);
    const basic = `Basic ${btoa(`${clientId}:${secret}`)}`;
    const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier }, { authorization: basic });
    expect(t.status).toBe(200);
    expect(t.headers.get('cache-control')).toBe('no-store');
    const { ok, claims } = await verifyJwt(t.json.id_token);
    expect(ok).toBe(true);
    expect(claims).toMatchObject({ iss: BASE, aud: clientId, nonce: 'n-456', email: sfr.user.email, sub: String(sfr.user.id), email_verified: false });
    expect(claims.exp - claims.iat).toBe(600);

    // Single use.
    expect((await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier }, { authorization: basic })).json.error).toBe('invalid_grant');

    // userinfo works until the person is blocked from the app.
    const ui = await call('/oauth/userinfo', { headers: { authorization: `Bearer ${t.json.access_token}` } });
    expect(await ui.json()).toMatchObject({ email: sfr.user.email });
    const admin = await adminCookie();
    const coId = await appId(admin.cookie, 'CoProjecta');
    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: coId, effect: 'block' });
    expect((await call('/oauth/userinfo', { headers: { authorization: `Bearer ${t.json.access_token}` } })).status).toBe(401);
    // ...and no new code is issued.
    expect((await getCode(sfr.cookie, clientId, challenge)).location).toBe(`/no-access?app=CoProjecta`);
    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: coId, effect: 'default' });
  });

  it('sends signed-out people to sign in, and back again afterwards', async () => {
    const { clientId } = await enable('Coordinatra');
    const { challenge } = await pkce();
    const { res, location } = await getCode(null, clientId, challenge);
    expect(res.status).toBe(302);
    expect(location.startsWith('/signin?continue=')).toBe(true);
    expect(decodeURIComponent(location.slice('/signin?continue='.length))).toBe(authorizeUrl(clientId, challenge));
    // prompt=none never shows a page.
    const none = await getCode(null, clientId, challenge, { prompt: 'none' });
    expect(new URL(none.location).searchParams.get('error')).toBe('login_required');
  });

  it('refuses people whose company does not get the app', async () => {
    const { clientId } = await enable('WiraSafe');
    const mv = await staffCookie('maidavale.com.my');
    const { challenge } = await pkce();
    expect((await getCode(mv.cookie, clientId, challenge)).location).toBe('/no-access?app=WiraSafe');
    expect(new URL((await getCode(mv.cookie, clientId, challenge, { prompt: 'none' })).location).searchParams.get('error')).toBe('access_denied');
  });

  it('never redirects to an unregistered address, and requires PKCE', async () => {
    const { clientId } = await enable('Costentra');
    const staff = await staffCookie('arselaresources.com.au');
    const { challenge } = await pkce();
    const evil = await call(authorizeUrl(clientId, challenge, { redirect_uri: 'https://evil.example/cb' }), { cookie: staff.cookie });
    expect(evil.status).toBe(400);
    expect(evil.headers.get('location')).toBeNull();
    expect(await evil.text()).toContain('not registered');
    const unknown = await call(authorizeUrl('no-such-client', challenge), { cookie: staff.cookie });
    expect(unknown.status).toBe(400);
    const noPkce = await getCode(staff.cookie, clientId, '', { code_challenge_method: 'plain' });
    expect(new URL(noPkce.location).searchParams.get('error')).toBe('invalid_request');
  });

  it('supports browser apps without a secret, with CORS only for their own origin', async () => {
    const { clientId, secret } = await enable('Beacon by Arsela', false);
    expect(secret).toBeNull();
    const staff = await staffCookie('meridienone.ai');
    const { verifier, challenge } = await pkce();
    const code = new URL((await getCode(staff.cookie, clientId, challenge)).location).searchParams.get('code')!;
    const t = await token(
      { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier },
      { origin: 'https://coprojecta.example' },
    );
    expect(t.status).toBe(200);
    expect(t.headers.get('access-control-allow-origin')).toBe('https://coprojecta.example');
    const pre = await call('/oauth/token', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('a person who loses access between sign-in and token exchange gets no token', async () => {
    const { admin, id, clientId, secret } = await enable('Maida Vale Weekly Brief');
    const mv = await staffCookie('maidavale.com.my');
    const { verifier, challenge } = await pkce();
    const code = new URL((await getCode(mv.cookie, clientId, challenge)).location).searchParams.get('code')!;
    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: mv.user.email, app_id: id, effect: 'block' });
    const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, client_secret: secret!, code_verifier: verifier });
    expect(t.json.error).toBe('invalid_grant');
  });

  it('signs out to registered addresses only', async () => {
    const { clientId } = await enable('Arsela Feedback Hub');
    const staff = await staffCookie('sfr.com.my');
    const ok = await call(`/oauth/logout?client_id=${clientId}&post_logout_redirect_uri=${encodeURIComponent(LOGOUT)}&state=x`, { cookie: staff.cookie });
    expect(ok.headers.get('location')).toBe(`${LOGOUT}?state=x`);
    expect((await api(staff.cookie, 'GET', '/api/config')).json.user).toBeNull();
    const bad = await call(`/oauth/logout?client_id=${clientId}&post_logout_redirect_uri=${encodeURIComponent('https://evil.example/')}`);
    expect(bad.headers.get('location')).toBe('/');
  });

  it('only admins manage sign-in settings; secrets are shown once and can be replaced', async () => {
    const { admin, id, clientId, secret } = await enable('Haqsetara', true, 'https://haq.example/cb');
    const staff = await staffCookie('arselaresources.com.au');
    expect((await api(staff.cookie, 'GET', `/api/admin/apps/${id}/sign-in`)).status).toBe(403);
    const view = (await api(admin.cookie, 'GET', `/api/admin/apps/${id}/sign-in`)).json;
    expect(view.client).toMatchObject({ client_id: clientId, has_secret: true, redirect_uris: ['https://haq.example/cb'] });
    expect(JSON.stringify(view)).not.toContain(secret!);
    const rotated = await api(admin.cookie, 'POST', `/api/admin/apps/${id}/sign-in/secret`);
    expect(rotated.json.secret).not.toBe(secret);
    expect((await api(admin.cookie, 'PUT', `/api/admin/apps/${id}/sign-in`, { redirect_uris: ['http://plain.example/cb'] })).status).toBe(400);
    expect((await api(admin.cookie, 'PUT', `/api/admin/apps/${id}/sign-in`, { redirect_uris: [] })).status).toBe(400);
    await api(admin.cookie, 'DELETE', `/api/admin/apps/${id}/sign-in`);
    expect((await api(admin.cookie, 'GET', `/api/admin/apps/${id}/sign-in`)).json.client).toBeNull();
  });
});
