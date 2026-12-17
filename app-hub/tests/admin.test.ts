import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { adminCookie, api, appBody, call, staffCookie } from './helpers';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('admin permissions (server-enforced)', () => {
  it('refuses signed-out visitors and non-admin staff', async () => {
    const { cookie } = await staffCookie();
    expect((await api(null, 'GET', '/api/admin/apps')).status).toBe(401);
    expect((await api(cookie, 'GET', '/api/admin/apps')).status).toBe(403);
    expect((await api(cookie, 'POST', '/api/admin/apps', appBody())).status).toBe(403);
    expect((await api(cookie, 'PUT', '/api/admin/apps/2', appBody({ name: 'CoProjecta' }))).status).toBe(403);
    expect((await api(cookie, 'PATCH', '/api/admin/apps/2', { visible: false })).status).toBe(403);
    expect((await api(cookie, 'POST', '/api/admin/reorder', { ids: [] })).status).toBe(403);
    const pub = (await api(null, 'GET', '/api/apps')).json.apps.find((a: any) => a.id === 2);
    expect(pub.name).toBe('CoProjecta');
  });

  it('loses admin access as soon as Feedback Hub removes it', async () => {
    const { cookie, user } = await adminCookie();
    expect((await api(cookie, 'GET', '/api/admin/apps')).status).toBe(200);
    await env.IDENTITY_DB.prepare('UPDATE users SET is_admin = 0 WHERE id = ?').bind(user.id).run();
    expect((await api(cookie, 'GET', '/api/admin/apps')).status).toBe(403);
  });

  it('refuses admin changes without the App Hub header', async () => {
    const { cookie } = await adminCookie();
    const r = await call('/api/admin/apps', { method: 'POST', cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(appBody()) });
    expect(r.status).toBe(403);
  });
});

describe('admin directory maintenance', () => {
  it('adds an app, updates its link, hides it and persists the changes', async () => {
    const { cookie } = await adminCookie();
    const c = await api(cookie, 'POST', '/api/admin/apps', appBody({ name: 'Pilot App', category: 'Operations' }));
    expect(c.status).toBe(201);
    const id = c.json.app.id;
    let pub = (await api(cookie, 'GET', '/api/apps')).json.apps;
    expect(pub.at(-1)).toMatchObject({ id, name: 'Pilot App', url: 'https://example.com/app', category: 'Operations' });

    const u = await api(cookie, 'PUT', `/api/admin/apps/${id}`, appBody({ name: 'Pilot App', launch_url: 'https://example.com/v2' }));
    expect(u.status).toBe(200);
    expect((await api(cookie, 'GET', '/api/apps')).json.apps.find((a: any) => a.id === id).url).toBe('https://example.com/v2');

    expect((await api(cookie, 'PATCH', `/api/admin/apps/${id}`, { visible: false })).status).toBe(200);
    expect((await api(cookie, 'GET', '/api/apps')).json.apps.find((a: any) => a.id === id)).toBeUndefined();
    const adminList = (await api(cookie, 'GET', '/api/admin/apps')).json.apps;
    expect(adminList.find((a: any) => a.id === id)).toMatchObject({ visible: false, launch_url: 'https://example.com/v2' });

    const audit = await env.HUB_DB.prepare(`SELECT action FROM hub_audit WHERE detail LIKE ? ORDER BY id`).bind(`%"id":${id}%`).all<{ action: string }>();
    expect(audit.results.map((r) => r.action)).toEqual(['app.create', 'app.update', 'app.hide']);
  });

  it('reorders the directory', async () => {
    const { cookie } = await adminCookie();
    const ids = (await api(cookie, 'GET', '/api/admin/apps')).json.apps.map((a: any) => a.id);
    const swapped = [ids[1], ids[0], ...ids.slice(2)];
    expect((await api(cookie, 'POST', '/api/admin/reorder', { ids: swapped })).status).toBe(200);
    expect((await api(cookie, 'GET', '/api/admin/apps')).json.apps.map((a: any) => a.id)).toEqual(swapped);
    expect((await api(cookie, 'POST', '/api/admin/reorder', { ids: swapped.slice(1) })).status).toBe(400);
    await api(cookie, 'POST', '/api/admin/reorder', { ids });
  });

  it('validates links and install options', async () => {
    const { cookie } = await adminCookie();
    const bad = async (over: Record<string, unknown>) => (await api(cookie, 'POST', '/api/admin/apps', appBody(over))).status;
    expect(await bad({ launch_url: 'javascript:alert(1)' })).toBe(400);
    expect(await bad({ launch_url: 'http://example.com' })).toBe(400);
    expect(await bad({ launch_url: 'https://user:pw@example.com' })).toBe(400);
    expect(await bad({ name: '' })).toBe(400);
    expect(await bad({ icon: '../../etc' })).toBe(400);
    expect(await bad({ install_options: [{ platform: 'ios', url: 'https://example.com/app.ipa', instructions: '', verified: true }] })).toBe(400);
    expect(await bad({ install_options: [{ platform: 'android', url: 'https://example.com/app.apk', instructions: '', verified: true }] })).toBe(400);
    expect(await bad({ install_options: [{ platform: 'web', url: '', instructions: '', verified: true }] })).toBe(400);
    expect(await bad({ install_options: [{ platform: 'windows', url: '', instructions: '', verified: true }] })).toBe(400);
    expect(
      await bad({
        install_options: [
          { platform: 'web', url: '', instructions: 'Share > Add to Home Screen', verified: true },
          { platform: 'web', url: '', instructions: 'Again', verified: true },
        ],
      }),
    ).toBe(400);
    expect(await bad({ name: 'coprojecta' })).toBe(409);
    expect(
      await bad({
        install_options: [
          { platform: 'ios', url: 'https://apps.apple.com/au/app/id1', instructions: '', verified: true },
          { platform: 'windows', url: 'https://downloads.example.com/setup.msi', instructions: '', verified: true },
          { platform: 'macos', url: 'https://downloads.example.com/app.dmg', instructions: '', verified: false },
          { platform: 'web', url: '', instructions: 'In Chrome or Edge, choose Install app from the address bar.', verified: true },
        ],
      }),
    ).toBe(201);
  });

  it('uses the configured Feedback Hub URL for apps set to it', async () => {
    const { cookie } = await adminCookie();
    const c = await api(cookie, 'POST', '/api/admin/apps', appBody({ link_source: 'feedback_hub', launch_url: '' }));
    expect(c.json.app.resolved_url).toBe('https://feedback.test/');
  });

  it('uploads, serves and removes a logo, refusing non-images', async () => {
    const { cookie } = await adminCookie();
    const id = (await api(cookie, 'POST', '/api/admin/apps', appBody())).json.app.id;
    const up = (body: BodyInit) => call(`/api/admin/apps/${id}/logo`, { method: 'PUT', cookie, body, headers: { 'x-requested-with': 'app-hub', 'content-type': 'image/png' } });
    expect((await up('<svg onload=alert(1)>')).status).toBe(415);
    expect((await up(new Uint8Array(300 * 1024))).status).toBe(413);
    const ok = await up(PNG);
    expect(ok.status).toBe(200);
    const logoUrl = ((await ok.json()) as any).app.logo_url;
    expect(logoUrl).toMatch(new RegExp(`^/logos/${id}\\?v=`));
    const img = await call(logoUrl);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);
    const del = await api(cookie, 'DELETE', `/api/admin/apps/${id}/logo`);
    expect(del.json.app.logo_url).toBeNull();
    expect((await call(`/logos/${id}`)).status).toBe(404);
  });

  it('only deletes hidden apps', async () => {
    const { cookie } = await adminCookie();
    const id = (await api(cookie, 'POST', '/api/admin/apps', appBody())).json.app.id;
    expect((await api(cookie, 'DELETE', `/api/admin/apps/${id}`)).status).toBe(409);
    await api(cookie, 'PATCH', `/api/admin/apps/${id}`, { visible: false });
    expect((await api(cookie, 'DELETE', `/api/admin/apps/${id}`)).status).toBe(200);
  });
});
