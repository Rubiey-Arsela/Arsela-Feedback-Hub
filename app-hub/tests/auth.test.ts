import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../src/worker/password';
import { api, call, makeUser, signIn } from './helpers';

describe('sign-in with Feedback Hub accounts', () => {
  it('accepts the Feedback Hub password and reports the user', async () => {
    const u = await makeUser();
    const r = await signIn(u.email.toUpperCase(), u.password);
    expect(r.status).toBe(200);
    expect(r.cookie).toBeTruthy();
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const cfg = await api(r.cookie, 'GET', '/api/config');
    expect(cfg.json.user).toMatchObject({ email: u.email, isAdmin: false });
  });

  it('refuses a wrong password and an unknown email with the same message', async () => {
    const u = await makeUser();
    const a = await signIn(u.email, 'wrong password!!');
    const b = await signIn('nobody@example.test', 'wrong password!!');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.json.error).toBe(b.json.error);
    expect(a.cookie).toBeNull();
  });

  it('refuses people still on the starting password (no password chosen yet)', async () => {
    const u = await makeUser({ password: null, mustChange: true });
    const r = await signIn(u.email, 'anything at all');
    expect(r.status).toBe(401);
    expect(r.json.error).toMatch(/Feedback Hub/);
  });

  it('refuses deactivated accounts and ends their sessions', async () => {
    const u = await makeUser();
    const { cookie } = await signIn(u.email, u.password);
    expect((await api(cookie, 'GET', '/api/config')).json.user).not.toBeNull();
    await env.IDENTITY_DB.prepare(`UPDATE users SET status = 'deactivated' WHERE id = ?`).bind(u.id).run();
    expect((await api(cookie, 'GET', '/api/config')).json.user).toBeNull();
    expect((await signIn(u.email, u.password)).status).toBe(403);
  });

  it('ends App Hub sessions when the password is changed in Feedback Hub', async () => {
    const u = await makeUser();
    const { cookie } = await signIn(u.email, u.password);
    await env.IDENTITY_DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword('a brand new password'), u.id).run();
    expect((await api(cookie, 'GET', '/api/config')).json.user).toBeNull();
  });

  it('requires the App Hub header and same origin', async () => {
    const u = await makeUser();
    const noHeader = await call('/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.password }) });
    expect(noHeader.status).toBe(403);
    const cross = await api(null, 'POST', '/auth/password', { email: u.email, password: u.password }, { origin: 'https://evil.test' });
    expect(cross.status).toBe(403);
  });

  it('rate limits repeated failures for one email', async () => {
    const u = await makeUser();
    for (let i = 0; i < 8; i++) await signIn(u.email, `wrong-${i}-password`);
    const r = await signIn(u.email, u.password);
    expect(r.status).toBe(429);
  });

  it('signs out', async () => {
    const u = await makeUser();
    const { cookie } = await signIn(u.email, u.password);
    expect((await api(cookie, 'POST', '/auth/logout')).status).toBe(200);
    expect((await api(cookie, 'GET', '/api/config')).json.user).toBeNull();
  });
});
