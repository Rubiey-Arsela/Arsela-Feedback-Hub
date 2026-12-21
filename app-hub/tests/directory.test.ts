import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { adminCookie, api, appBody, call, envPatch, staffCookie } from './helpers';

afterEach(() => {
  for (const k of Object.keys(envPatch)) delete envPatch[k];
});

describe('staff directory', () => {
  it('lists the SOW apps in order with the configured Feedback Hub link', async () => {
    const { cookie } = await staffCookie('arselaresources.com.au');
    const r = await api(cookie, 'GET', '/api/apps');
    expect(r.status).toBe(200);
    const names = r.json.apps.map((a: any) => a.name);
    expect(names.slice(0, 11)).toEqual(['Arsela Feedback Hub', 'CoProjecta', 'Coordinatra', 'Maida Vale Weekly Brief', 'MMC Daily Brief', 'Costentra', 'WiraSafe', 'Beacon by Arsela', 'Haqsetara', 'Evolusi Learning', 'Comentrix']);
    const byName = Object.fromEntries(r.json.apps.map((a: any) => [a.name, a]));
    expect(byName['Arsela Feedback Hub'].url).toBe('https://feedback.test/');
    expect(byName['Arsela Feedback Hub'].featured).toBe(true);
    expect(byName['CoProjecta'].url).toBe('https://coprojecta.pages.dev/api/auth/arsela/start');
    expect(byName['Coordinatra'].url).toBe('https://coordinatra.pages.dev/');
    expect(byName['Maida Vale Weekly Brief'].url).toBe('https://maida-vale-weekly-brief.pages.dev/auth/arsela/start');
    expect(byName['Costentra'].url).toBe('https://costentra-site.pages.dev/');
    expect(byName['WiraSafe'].url).toBe('https://whsapp-admin.pages.dev/');
    expect(byName['Beacon by Arsela']).toMatchObject({ url: 'https://beacon-arsela.pages.dev/api/auth/arsela/start', description: 'Budgets, planning and invoicing, with expense approvals, cash flow and financial reports.', category: 'Finance', logo_url: '/icons/beacon.png' });
    expect(byName['Haqsetara']).toMatchObject({ url: 'https://humanrightsos.pages.dev/login', description: 'A migrant workers app.', logo_url: '/icons/haqsetara.png' });
    expect(byName['Evolusi Learning']).toMatchObject({ url: 'https://evolusilearning.com/en/home', category: 'Training', logo_url: '/icons/evolusi.png' });
    expect(byName['Comentrix']).toMatchObject({ url: 'https://comentrix.pages.dev/', category: 'Compliance', logo_url: '/icons/comentrix.png' });
    expect(byName['MMC Daily Brief']).toMatchObject({ url: 'https://mmc-group-brief.arsela.workers.dev/', access: 'open', demo: true, category: 'Insights', logo_url: '/icons/mmc.png' });
    // No install options until an admin adds and verifies one (including CoProjecta).
    for (const a of r.json.apps.slice(0, 11)) expect(a.install_options).toEqual([]);
    for (const a of r.json.apps.slice(0, 11)) expect(a.logo_url).toMatch(/^\/(icons|brand)\//);
  });

  it('exposes the configurable feedback URL and changes with configuration', async () => {
    expect((await api(null, 'GET', '/api/config')).json.feedback_url).toBe('https://feedback.test/');
    envPatch.FEEDBACK_HUB_URL = 'https://feedback.arselaresources.example/';
    expect((await api(null, 'GET', '/api/config')).json.feedback_url).toBe('https://feedback.arselaresources.example/');
    const apps = (await api((await staffCookie('arselaresources.com.au')).cookie, 'GET', '/api/apps')).json.apps;
    expect(apps.find((a: any) => a.name === 'Arsela Feedback Hub').url).toBe('https://feedback.arselaresources.example/');
  });

  it('can require sign-in to see the directory', async () => {
    envPatch.DIRECTORY_ACCESS = 'signed_in';
    expect((await api(null, 'GET', '/api/apps')).status).toBe(401);
    const { cookie } = await staffCookie();
    expect((await api(cookie, 'GET', '/api/apps')).status).toBe(200);
  });

  it('shows only verified install options, and hides hidden apps', async () => {
    const { cookie } = await adminCookie();
    const created = await api(cookie, 'POST', '/api/admin/apps', appBody({
      install_options: [
        { platform: 'android', url: 'https://play.google.com/store/apps/details?id=com.example', instructions: '', verified: true },
        { platform: 'ios', url: 'https://apps.apple.com/app/id123', instructions: '', verified: false },
      ],
    }));
    expect(created.status).toBe(201);
    let pub = (await api(cookie, 'GET', '/api/apps')).json.apps.find((a: any) => a.id === created.json.app.id);
    expect(pub.install_options).toEqual([{ platform: 'android', url: 'https://play.google.com/store/apps/details?id=com.example', instructions: '' }]);

    await api(cookie, 'PATCH', `/api/admin/apps/${created.json.app.id}`, { visible: false });
    pub = (await api(cookie, 'GET', '/api/apps')).json.apps.find((a: any) => a.id === created.json.app.id);
    expect(pub).toBeUndefined();
  });

  it('serves the page shell with security headers', async () => {
    const r = await call('/api/config');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('keeps directory data in the App Hub database, not Feedback Hub', async () => {
    const t = await env.IDENTITY_DB.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'hub_%'`).all();
    expect(t.results).toEqual([]);
  });
});

describe('demo apps', () => {
  it('only the MMC Daily Brief is marked as a demo, and admins can turn the badge on and off', async () => {
    const admin = await adminCookie();
    const apps = (await api(admin.cookie, 'GET', '/api/apps')).json.apps;
    expect(apps.filter((a: any) => a.demo).map((a: any) => a.name)).toEqual(['MMC Daily Brief']);
    const id = (await api(admin.cookie, 'POST', '/api/admin/apps', appBody({ demo: true }))).json.app.id;
    expect((await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.id === id).demo).toBe(true);
    await api(admin.cookie, 'PUT', `/api/admin/apps/${id}`, appBody({ demo: false }));
    expect((await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.id === id).demo).toBe(false);
  });
});
