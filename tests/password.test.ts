import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, BASE, call, envPatch, KEITH, signInAs, TestNet, uniq } from './helpers';

const net = new TestNet();
const INITIAL = 'Start-Pass-Test-1!';
beforeAll(() => {
  net.install();
  Object.assign(envPatch, { PASSWORD_SIGNIN: 'on', INITIAL_PASSWORD: INITIAL, SIGNUP_DOMAINS: 'sfr.com.my=SFR,maidavale.com.my=Maida Vale' });
});
afterAll(() => {
  for (const k of ['PASSWORD_SIGNIN', 'INITIAL_PASSWORD', 'SIGNUP_DOMAINS']) delete envPatch[k];
});

const H = { 'content-type': 'application/json', 'x-requested-with': 'feedback-hub', origin: BASE };
async function login(email: string, password: string, remember = false) {
  const res = await call('/auth/password', { method: 'POST', headers: H, body: JSON.stringify({ email, password, remember }) });
  const cookie = (res.headers.get('set-cookie') ?? '').match(/(__Host-fh_session=[^;]+)/)?.[1] ?? null;
  return { status: res.status, json: (await res.json()) as any, cookie, setCookie: res.headers.get('set-cookie') ?? '' };
}
async function change(cookie: string, current: string, next: string) {
  const res = await call('/auth/change-password', { method: 'POST', headers: H, cookie, body: JSON.stringify({ current, new_password: next }) });
  return { status: res.status, json: (await res.json()) as any };
}

describe('interim password sign-in', () => {
  it('a company-domain user signs in with the starting password, must choose their own, then only theirs works', async () => {
    const email = `${uniq('pw')}@sfr.com.my`;
    const first = await login(email, INITIAL);
    expect(first.status).toBe(200);
    expect(first.json.must_change_password).toBe(true);
    const me = await api(first.cookie, 'GET', '/me');
    expect(me.json.user.must_change_password).toBe(true);
    expect(me.json.user.is_admin).toBe(false);
    // Nothing else works until the password is changed.
    expect((await api(first.cookie, 'GET', '/issues')).json.code).toBe('password_change_required');

    expect((await change(first.cookie!, INITIAL, 'short')).status).toBe(400);
    expect((await change(first.cookie!, INITIAL, INITIAL)).status).toBe(400);
    expect((await change(first.cookie!, 'wrong', 'A-much-better-pass-9')).status).toBe(400);
    expect((await change(first.cookie!, INITIAL, 'A-much-better-pass-9')).status).toBe(200);
    expect((await api(first.cookie, 'GET', '/issues')).status).toBe(200);

    expect((await login(email, INITIAL)).status).toBe(401);
    const again = await login(email, 'A-much-better-pass-9');
    expect(again.status).toBe(200);
    expect(again.json.must_change_password).toBe(false);
  });

  it('refuses other domains, look-alikes and wrong passwords', async () => {
    expect((await login(`${uniq()}@gmail.com`, INITIAL)).json.code).toBe('not_invited');
    expect((await login(`${uniq()}@evil.sfr.com.my`, INITIAL)).json.code).toBe('not_invited');
    expect((await login(`${uniq()}@sfr.com.my`, 'nope')).json.code).toBe('invalid_credentials');
  });

  it('launch admins keep admin access; an admin can reset someone back to the starting password', async () => {
    const admin = await signInAs(net, KEITH);
    const email = `${uniq('rst')}@maidavale.com.my`;
    const s = await login(email, INITIAL);
    await change(s.cookie!, INITIAL, 'Maida-Vale-Pass-77');
    const users = (await api(admin, 'GET', '/admin/overview')).json.users as { id: number; email: string }[];
    const id = users.find((u) => u.email === email)!.id;
    expect((await api(admin, 'PATCH', `/admin/users/${id}`, { reset_password: true })).status).toBe(200);
    expect((await api(s.cookie, 'GET', '/me')).status).toBe(401); // sessions ended
    expect((await login(email, INITIAL)).json.must_change_password).toBe(true);
  });

  it('keep-me-signed-in lasts 30 days; otherwise the normal session length', async () => {
    const email = `${uniq('rm')}@sfr.com.my`;
    const short = await login(email, INITIAL);
    const long = await login(email, INITIAL, true);
    const exp = (h: string) => Date.parse(/expires=([^;]+)/i.exec(h)![1]);
    expect(exp(long.setCookie) - exp(short.setCookie)).toBeGreaterThan(20 * 86400_000);
  });

  it('rate limits repeated failures for one email', async () => {
    const email = `${uniq('rl')}@sfr.com.my`;
    for (let i = 0; i < 8; i++) await login(email, 'wrong');
    expect((await login(email, INITIAL)).status).toBe(429);
  });

  it('is off unless enabled, and needs the request header', async () => {
    expect((await call('/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(403);
    envPatch.PASSWORD_SIGNIN = 'off';
    expect((await login(`${uniq()}@sfr.com.my`, INITIAL)).status).toBe(404);
    envPatch.PASSWORD_SIGNIN = 'on';
  });
});
