import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { adminCookie, api, appBody, staffCookie } from './helpers';

const OPEN = ['Arsela Feedback Hub', 'Comentrix', 'Evolusi Learning'];
const ALL = ['Arsela Feedback Hub', 'CoProjecta', 'Coordinatra', 'Maida Vale Weekly Brief', 'Costentra', 'WiraSafe', 'Beacon by Arsela', 'Haqsetara', 'Evolusi Learning', 'Comentrix'];
// Listed for everyone, but no one can open it until its link is added.
const PENDING = ['MMC Daily Brief'];

async function openable(cookie: string | null) {
  const apps = (await api(cookie, 'GET', '/api/apps')).json.apps as any[];
  // Everyone sees every app; only the ones they can open carry a link.
  expect(apps.map((a) => a.name)).toEqual(expect.arrayContaining([...ALL, ...PENDING]));
  for (const a of apps) if (a.access !== 'open') expect(a.url).toBeNull();
  return apps.filter((a) => a.access === 'open').map((a) => a.name).sort();
}

describe('who can open which app', () => {
  it('signed-out visitors see every app but can only open the apps open to everyone', async () => {
    expect(await openable(null)).toEqual(OPEN);
    const apps = (await api(null, 'GET', '/api/apps')).json.apps;
    expect(apps.find((a: any) => a.name === 'CoProjecta').access).toBe('sign_in');
  });

  it('Arsela Resources staff can open every app', async () => {
    expect(await openable((await staffCookie('arselaresources.com.au')).cookie)).toEqual([...ALL].sort());
  });

  it('Maida Vale staff: CoProjecta, Beacon, Costentra, Coordinatra, their Weekly Brief, and Feedback Hub', async () => {
    expect(await openable((await staffCookie('maidavale.com.my')).cookie)).toEqual(
      [...OPEN, 'Beacon by Arsela', 'CoProjecta', 'Coordinatra', 'Costentra', 'Maida Vale Weekly Brief'].sort(),
    );
  });

  it('Meridien One and SFR staff: CoProjecta, Beacon, Costentra, Coordinatra and Feedback Hub', async () => {
    const expected = [...OPEN, 'Beacon by Arsela', 'CoProjecta', 'Coordinatra', 'Costentra'].sort();
    expect(await openable((await staffCookie('meridienone.ai')).cookie)).toEqual(expected);
    expect(await openable((await staffCookie('sfr.com.my')).cookie)).toEqual(expected);
  });

  it('MMC staff: every app except Maida Vale Weekly Brief, WiraSafe and Haqsetara', async () => {
    const others = ALL.filter((a) => !['Maida Vale Weekly Brief', 'WiraSafe', 'Haqsetara'].includes(a)).sort();
    expect(await openable((await staffCookie('mmc.com.my')).cookie)).toEqual(others);
  });

  it('the two named MMC readers can also open Maida Vale Weekly Brief', async () => {
    const others = ALL.filter((a) => !['WiraSafe', 'Haqsetara'].includes(a)).sort();
    expect(await openable((await staffCookie('mmc.com.my', 'azmi.yaakop@mmc.com.my')).cookie)).toEqual(others);
    expect(await openable((await staffCookie('mmc.com.my', 'nur.azah@mmc.com.my')).cookie)).toEqual(others);
  });

  it('other domains can only open the apps open to everyone; locked cards have no link or install options', async () => {
    const { cookie } = await staffCookie('example.test');
    expect(await openable(cookie)).toEqual(OPEN);
    const wira = (await api(cookie, 'GET', '/api/apps')).json.apps.find((a: any) => a.name === 'WiraSafe');
    expect(wira).toMatchObject({ access: 'locked', url: null, install_options: [] });
  });

  it('admins open everything', async () => {
    const { cookie } = await adminCookie();
    expect(await openable(cookie)).toEqual([...ALL].sort());
  });

  it('an admin can grant or block one app for one person, and reset it', async () => {
    const admin = await adminCookie();
    const sfr = await staffCookie('sfr.com.my');
    const wiraId = (await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.name === 'WiraSafe').id;
    const coId = (await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.name === 'CoProjecta').id;

    expect((await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: wiraId, effect: 'grant' })).status).toBe(200);
    expect((await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email.toUpperCase(), app_id: coId, effect: 'block' })).status).toBe(200);
    let apps = await openable(sfr.cookie);
    expect(apps).toContain('WiraSafe');
    expect(apps).not.toContain('CoProjecta');

    const person = (await api(admin.cookie, 'GET', `/api/admin/people?email=${encodeURIComponent(sfr.user.email)}`)).json;
    expect(person.company).toBe('SFR');
    expect(person.account).toMatchObject({ is_admin: false, status: 'active' });
    expect(person.apps.find((a: any) => a.name === 'WiraSafe')).toMatchObject({ allowed: true, reason: 'granted', override: 'grant', default_allowed: false });
    expect(person.apps.find((a: any) => a.name === 'CoProjecta')).toMatchObject({ allowed: false, reason: 'blocked', override: 'block', default_allowed: true });
    expect((await api(admin.cookie, 'GET', '/api/admin/overrides')).json.overrides.filter((o: any) => o.email === sfr.user.email)).toHaveLength(2);

    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: wiraId, effect: 'default' });
    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: coId, effect: 'default' });
    apps = await openable(sfr.cookie);
    expect(apps).not.toContain('WiraSafe');
    expect(apps).toContain('CoProjecta');
  });

  it('a block applies even to apps open to everyone', async () => {
    const admin = await adminCookie();
    const staff = await staffCookie('arselaresources.com.au');
    const fhId = (await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.name === 'Arsela Feedback Hub').id;
    await api(admin.cookie, 'PUT', '/api/admin/people/access', { email: staff.user.email, app_id: fhId, effect: 'block' });
    expect(await openable(staff.cookie)).not.toContain('Arsela Feedback Hub');
  });

  it('admins set which companies can open an app; staff cannot change access', async () => {
    const admin = await adminCookie();
    const id = (await api(admin.cookie, 'POST', '/api/admin/apps', appBody({ name: 'Access Pilot', domains: ['sfr.com.my'] }))).json.app.id;
    const sfr = await staffCookie('sfr.com.my');
    const mv = await staffCookie('maidavale.com.my');
    expect(await openable(sfr.cookie)).toContain('Access Pilot');
    expect(await openable(mv.cookie)).not.toContain('Access Pilot');

    // Saving without "domains" keeps the rules; sending them replaces the rules.
    await api(admin.cookie, 'PUT', `/api/admin/apps/${id}`, appBody({ name: 'Access Pilot' }));
    expect(await openable(sfr.cookie)).toContain('Access Pilot');
    const upd = await api(admin.cookie, 'PUT', `/api/admin/apps/${id}`, appBody({ name: 'Access Pilot', domains: ['maidavale.com.my'], open_to_all: false }));
    expect(upd.json.app.domains).toEqual(['maidavale.com.my']);
    expect(await openable(sfr.cookie)).not.toContain('Access Pilot');
    expect(await openable(mv.cookie)).toContain('Access Pilot');

    expect((await api(admin.cookie, 'PUT', `/api/admin/apps/${id}`, appBody({ name: 'Access Pilot', domains: ['gmail.com'] }))).status).toBe(400);
    expect((await api(sfr.cookie, 'PUT', '/api/admin/people/access', { email: sfr.user.email, app_id: id, effect: 'grant' })).status).toBe(403);
    expect((await api(sfr.cookie, 'GET', '/api/admin/people?email=a@b.co')).status).toBe(403);
  });

  it('MMC Daily Brief: only Arsela Resources and MMC staff can open it once its link is added', async () => {
    const before = (await api(null, 'GET', '/api/apps')).json.apps.find((a: any) => a.name === 'MMC Daily Brief');
    expect(before).toMatchObject({ access: 'pending', url: null, pending_note: 'Link to be confirmed', logo_url: '/icons/mmc.png' });
    const admin = await adminCookie();
    const row = (await api(admin.cookie, 'GET', '/api/admin/apps')).json.apps.find((a: any) => a.name === 'MMC Daily Brief');
    expect([...row.domains].sort()).toEqual(['arselaresources.com.au', 'mmc.com.my']);

    await env.HUB_DB.prepare("UPDATE hub_apps SET launch_url = 'https://mmc-daily-brief.example/' WHERE name = 'MMC Daily Brief'").run();
    expect(await openable((await staffCookie('arselaresources.com.au')).cookie)).toContain('MMC Daily Brief');
    expect(await openable((await staffCookie('mmc.com.my')).cookie)).toContain('MMC Daily Brief');
    for (const d of ['maidavale.com.my', 'meridienone.ai', 'sfr.com.my', 'example.test']) {
      expect(await openable((await staffCookie(d)).cookie)).not.toContain('MMC Daily Brief');
    }
    expect(await openable(null)).not.toContain('MMC Daily Brief');
    await env.HUB_DB.prepare("UPDATE hub_apps SET launch_url = '' WHERE name = 'MMC Daily Brief'").run();
  });
});
