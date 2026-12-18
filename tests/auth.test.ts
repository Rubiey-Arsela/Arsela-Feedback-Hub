import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityFromClaims } from '../src/worker/auth/oidc';
import type { Env } from '../src/worker/env';
import { api, call, envPatch, ids, inviteUser, KEITH, RUBIEY, signIn, signInAs, TestNet, uniq } from './helpers';

const net = new TestNet();
beforeAll(() => net.install());

describe('launch admin sign-in', () => {
  it('both launch admins get full access across every company and app after verified sign-in', async () => {
    const { co, ap } = await ids();
    for (const email of [RUBIEY, KEITH]) {
      const cookie = await signInAs(net, email);
      const me = await api(cookie, 'GET', '/me');
      expect(me.status).toBe(200);
      expect(me.json.user.email).toBe(email);
      expect(me.json.user.is_admin).toBe(true);
      expect(me.json.companies.map((c: { name: string }) => c.name).sort()).toEqual(['Arsela Resources', 'Maida Vale', 'Meridien One', 'SFR']);
      expect(me.json.applications).toHaveLength(10);
      expect(me.json.applications.map((a: { name: string }) => a.name)).toEqual(expect.arrayContaining(['Evolusi', 'Comentrix']));
      // Every company x app combination is reportable by an admin.
      expect(me.json.combos.filter((x: { can_report: boolean }) => x.can_report)).toHaveLength(40);
      const admin = await api(cookie, 'GET', '/admin/overview');
      expect(admin.status).toBe(200);
      // Admin can log a ticket for any company/app combination.
      const created = await api(cookie, 'POST', '/issues', {
        company_id: co['SFR'],
        application_id: ap['RoboCapture'],
        type: 'bug',
        title: `Admin access check ${email}`,
        description: 'Synthetic test record',
      });
      expect(created.status).toBe(201);
    }
    const rows = await env.DB.prepare(`SELECT email, is_admin, status, idp_subject IS NOT NULL AS bound FROM users WHERE email IN (?, ?)`).bind(RUBIEY, KEITH).all();
    expect(rows.results).toEqual(
      expect.arrayContaining([
        { email: RUBIEY, is_admin: 1, status: 'active', bound: 1 },
        { email: KEITH, is_admin: 1, status: 'active', bound: 1 },
      ]),
    );
  });

  it('refuses an admin address whose email the provider has not verified', async () => {
    const r = await signIn(net, { email: RUBIEY, email_verified: false, sub: 'attacker-1' });
    expect(r.cookie).toBeNull();
    expect(r.location).toContain('signin_error=email_not_verified');
    const r2 = await signIn(net, { email: KEITH, sub: 'attacker-2' }); // claim missing entirely
    expect(r2.cookie).toBeNull();
    expect(r2.location).toContain('signin_error=email_not_verified');
  });

  it('accepts Microsoft Entra xms_edov as verification', () => {
    const e = { OIDC_ALLOWED_TENANT_ID: 'tenant-a' } as Env;
    const id = identityFromClaims(e, { iss: 'x', sub: 's', aud: 'a', exp: 0, email: 'A@B.com', xms_edov: true, tid: 'tenant-a' });
    expect(id).toMatchObject({ email: 'a@b.com', emailVerified: true });
    expect(() => identityFromClaims(e, { iss: 'x', sub: 's', aud: 'a', exp: 0, email: 'a@b.com', xms_edov: true, tid: 'tenant-b' })).toThrow(/different organisation/);
  });

  it('never grants ADMIN access for a matching domain; look-alike addresses get nothing', async () => {
    // Approved company domains may sign up as staff (see the self sign-up tests) but never become admins.
    for (const email of ['rubiey@arselaresources.com.au', 'admin@arselaresources.com.au']) {
      const r = await signIn(net, { email, email_verified: true, sub: `s-${email}` });
      if (r.cookie) expect((await api(r.cookie, 'GET', '/me')).json.user.is_admin, email).toBe(false);
    }
    for (const email of [`${RUBIEY}.evil.example`, `x${KEITH}`.replace('@arselaresources.com.au', '@arselaresources.com.au.evil.test')]) {
      const r = await signIn(net, { email, email_verified: true, sub: `s-${email}` });
      expect(r.cookie, email).toBeNull();
      expect(r.location).toContain('signin_error=not_invited');
    }
  });

  it('refuses a second identity presenting an already-bound admin email', async () => {
    await signInAs(net, RUBIEY); // binds sub-<email>
    const r = await signIn(net, { email: RUBIEY, email_verified: true, sub: 'someone-else' });
    expect(r.cookie).toBeNull();
    expect(r.location).toContain('signin_error=account_conflict');
  });

  it('rejects forged signatures, wrong audience, expired tokens and nonce replay', async () => {
    const other = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    net.signWith = other.privateKey;
    expect((await signIn(net, { email: KEITH, email_verified: true })).location).toContain('signin_error=invalid_token');
    net.signWith = null;
    expect((await signIn(net, { email: KEITH, email_verified: true, aud: 'another-app' })).location).toContain('signin_error=invalid_token');
    expect((await signIn(net, { email: KEITH, email_verified: true, exp: 1000 })).location).toContain('signin_error=invalid_token');
    expect((await signIn(net, { email: KEITH, email_verified: true }, { tamperNonce: true })).location).toContain('signin_error=invalid_token');
    expect((await signIn(net, { email: KEITH, email_verified: true, iss: 'https://evil.test' })).location).toContain('signin_error=invalid_token');
  });

  it('rejects a reused or unknown state', async () => {
    const res = await call('/auth/callback?code=abc&state=never-issued');
    expect(res.headers.get('location')).toContain('signin_error=expired_request');
  });

  it('never redirects off-site after sign-in', async () => {
    const r = await signIn(net, { email: KEITH, email_verified: true }, { returnTo: '//evil.example/x' });
    expect(r.cookie).not.toBeNull();
    expect(r.location).toBe('/');
    const r2 = await signIn(net, { email: KEITH, email_verified: true }, { returnTo: '/issues/FH-00001' });
    expect(r2.location).toBe('/issues/FH-00001');
  });

  it('ignores roles or identity supplied by the browser', async () => {
    const { co, ap } = await ids();
    const email = `${uniq('staff')}@example.test`;
    await inviteUser(email, [[co['Maida Vale'], ap['CoProjecta'], 'reporter']]);
    const cookie = await signInAs(net, email, { roles: ['admin'], is_admin: true, groups: ['Admins'] });
    const res = await call('/api/admin/overview', { cookie, headers: { 'x-role': 'admin', 'x-user-email': RUBIEY, 'x-requested-with': 'feedback-hub' } });
    expect(res.status).toBe(403);
    const me = await api(cookie, 'GET', '/me');
    expect(me.json.user.is_admin).toBe(false);
    const forged = await api('__Host-fh_session=forged-token-value', 'GET', '/me');
    expect(forged.status).toBe(401);
  });
});

describe('server-side access control', () => {
  it('staff cannot open admin APIs and only see their own company/app combinations', async () => {
    const { co, ap } = await ids();
    const admin = await signInAs(net, KEITH);
    const staffEmail = `${uniq('mv')}@example.test`;
    await inviteUser(staffEmail, [[co['Maida Vale'], ap['Costentra'], 'reporter']], { home: co['Maida Vale'] });
    const staff = await signInAs(net, staffEmail);

    for (const [m, p, b] of [
      ['GET', '/admin/overview'],
      ['POST', '/admin/companies', { name: 'Hacked Co' }],
      ['PATCH', '/admin/users/1', { is_admin: true }],
      ['POST', '/admin/grants', { user_id: 1, company_ids: [1], application_ids: [1], roles: ['coordinator'] }],
      ['GET', '/admin/notifications'],
    ] as [string, string, unknown?][]) {
      expect((await api(staff, m, p, b)).status, `${m} ${p}`).toBe(403);
    }

    // Company B (SFR) ticket in the same app the staff member can use for Company A.
    const other = await api(admin, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Costentra'], type: 'bug', title: 'SFR confidential bug', description: 'secret-sfr-detail' });
    expect(other.status).toBe(201);
    const mine = await api(staff, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Costentra'], type: 'bug', title: 'Maida Vale bug', description: 'visible' });
    expect(mine.status).toBe(201);

    const list = await api(staff, 'GET', '/issues?limit=200');
    const refs = list.json.items.map((i: { ref: string }) => i.ref);
    expect(refs).toContain(mine.json.ref);
    expect(refs).not.toContain(other.json.ref);
    expect(list.json.items.every((i: { company_name: string; app_name: string }) => i.company_name === 'Maida Vale' && i.app_name === 'Costentra')).toBe(true);

    expect((await api(staff, 'GET', `/issues?q=${encodeURIComponent(other.json.ref)}`)).json.total).toBe(0);
    expect((await api(staff, 'GET', '/issues?q=secret-sfr-detail')).json.total).toBe(0);
    expect((await api(staff, 'GET', `/issues/${other.json.ref}`)).status).toBe(404);
    expect((await api(staff, 'POST', `/issues/${other.json.ref}/comments`, { body: 'x' })).status).toBe(404);
    expect((await api(staff, 'GET', `/issues?company=${co['SFR']}`)).json.total).toBe(0);
    const dash = await api(staff, 'GET', `/issues/dashboard?company=${co['SFR']}`);
    expect(dash.json.counts.total).toBe(0);

    // Cannot log for a company/app they have no reporter grant for.
    const denied = await api(staff, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Costentra'], type: 'bug', title: 'Sneaky', description: 'x' });
    expect(denied.status).toBe(403);
  });

  it('requires sign-in and blocks cross-site writes', async () => {
    expect((await api(null, 'GET', '/issues')).status).toBe(401);
    expect((await api(null, 'GET', '/attachments/1')).status).toBe(401);
    const cookie = await signInAs(net, KEITH);
    const noHeader = await call('/api/issues', { method: 'POST', cookie, headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(noHeader.status).toBe(403);
    const foreign = await call('/api/issues', { method: 'POST', cookie, headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'x-requested-with': 'feedback-hub' }, body: '{}' });
    expect(foreign.status).toBe(403);
  });
});

describe('sign-out and deactivation', () => {
  it('signing out ends the server session', async () => {
    const cookie = await signInAs(net, RUBIEY);
    expect((await api(cookie, 'GET', '/me')).status).toBe(200);
    const out = await call('/auth/logout', { method: 'POST', cookie, headers: { 'x-requested-with': 'feedback-hub' } });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toMatch(/__Host-fh_session=;/);
    expect((await out.json<{ redirect: string }>()).redirect).toContain('https://idp.test/logout');
    // The old cookie no longer works even if the browser kept it.
    expect((await api(cookie, 'GET', '/me')).status).toBe(401);
  });

  it('deactivating a user ends their sessions and blocks sign-in, preserving history', async () => {
    const { co, ap } = await ids();
    const admin = await signInAs(net, RUBIEY);
    const email = `${uniq('leaver')}@example.test`;
    const uid = await inviteUser(email, [[co['SFR'], ap['WiraSafe'], 'reporter']]);
    const staff = await signInAs(net, email);
    const created = await api(staff, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['WiraSafe'], type: 'feature', title: 'Leaver feature', description: 'x' });
    expect((await api(admin, 'PATCH', `/admin/users/${uid}`, { deactivated: true })).status).toBe(200);
    expect((await api(staff, 'GET', '/me')).status).toBe(401);
    expect((await signIn(net, { email, email_verified: true })).location).toContain('signin_error=deactivated');
    expect((await api(admin, 'GET', `/issues/${created.json.ref}`)).json.issue.submitted_by_email).toBe(email);
  });

  it('admins cannot remove their own admin access', async () => {
    const admin = await signInAs(net, KEITH);
    const me = await api(admin, 'GET', '/me');
    expect((await api(admin, 'PATCH', `/admin/users/${me.json.user.id}`, { is_admin: false })).status).toBe(400);
  });
});

describe('company-domain self sign-up', () => {
  const domains = 'arselaresources.com.au=Arsela Resources,maidavale.com.my=Maida Vale,meridienone.ai=Meridien One,sfr.com.my=SFR';
  beforeAll(() => {
    envPatch.SIGNUP_DOMAINS = domains;
  });
  afterAll(() => {
    delete envPatch.SIGNUP_DOMAINS;
    delete envPatch.OIDC_EMAILS_ALWAYS_VERIFIED;
  });

  it('lets a verified user from an approved domain in as a reporter for their own company only, never admin', async () => {
    const email = `${uniq('staff')}@sfr.com.my`;
    const cookie = await signInAs(net, email);
    const me = await api(cookie, 'GET', '/me');
    expect(me.status).toBe(200);
    expect(me.json.user.is_admin).toBe(false);
    expect(me.json.companies.map((c: { name: string }) => c.name)).toEqual(['SFR']);
    expect(me.json.capabilities.report).toBe(true);
    expect((await api(cookie, 'GET', '/admin/overview')).status).toBe(403);
  });

  it('works for every approved domain, mapping each to its company', async () => {
    for (const [domain, company] of [['arselaresources.com.au', 'Arsela Resources'], ['maidavale.com.my', 'Maida Vale'], ['meridienone.ai', 'Meridien One']]) {
      const cookie = await signInAs(net, `${uniq('p')}@${domain}`);
      expect((await api(cookie, 'GET', '/me')).json.companies.map((c: { name: string }) => c.name)).toEqual([company]);
    }
  });

  it('refuses unverified emails, other domains, and look-alike subdomains', async () => {
    expect((await signIn(net, { email: `${uniq()}@sfr.com.my`, email_verified: false })).location).toContain('email_not_verified');
    expect((await signIn(net, { email: `${uniq()}@gmail.com`, email_verified: true })).location).toContain('not_invited');
    expect((await signIn(net, { email: `${uniq()}@evil.sfr.com.my`, email_verified: true })).location).toContain('not_invited');
    expect((await signIn(net, { email: `${uniq()}@sfr.com.my.evil.test`, email_verified: true })).location).toContain('not_invited');
  });

  it('treats emails as verified only when the server is configured for an always-verifying provider', async () => {
    const email = `${uniq('otp')}@maidavale.com.my`;
    expect((await signIn(net, { email })).location).toContain('email_not_verified');
    envPatch.OIDC_EMAILS_ALWAYS_VERIFIED = 'true';
    const r = await signIn(net, { email });
    expect(r.cookie).toBeTruthy();
    delete envPatch.OIDC_EMAILS_ALWAYS_VERIFIED;
  });
});
