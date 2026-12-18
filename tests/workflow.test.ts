import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, call, ids, inviteUser, jobs, KEITH, RUBIEY, signInAs, TestNet, uniq } from './helpers';

const net = new TestNet();
let admin: string;
let co: Record<string, number>;
let ap: Record<string, number>;

// Minimal valid images (synthetic)
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

async function upload(cookie: string, ref: string, bytes: Uint8Array<ArrayBuffer>, name = 'shot.png', type = 'image/png') {
  const fd = new FormData();
  fd.append('file', new File([bytes], name, { type }));
  const res = await call(`/api/issues/${ref}/attachments`, { method: 'POST', body: fd, cookie, headers: { 'x-requested-with': 'feedback-hub', origin: 'https://hub.test' } });
  return { status: res.status, json: (await res.json()) as any };
}

beforeAll(async () => {
  await net.install();
  admin = await signInAs(net, RUBIEY);
  await signInAs(net, KEITH);
  ({ co, ap } = await ids());
});

async function team(app: string, companies: string[]) {
  const tag = uniq();
  const g = (role: string) => companies.map((c) => [co[c], ap[app], role] as [number, number, string]);
  const reporterEmail = `rep-${tag}@example.test`;
  const devEmail = `dev-${tag}@example.test`;
  const testerEmail = `tst-${tag}@example.test`;
  const coordEmail = `crd-${tag}@example.test`;
  const viewerEmail = `vw-${tag}@example.test`;
  const ids_ = {
    reporter: await inviteUser(reporterEmail, g('reporter'), { home: co[companies[0]] }),
    dev: await inviteUser(devEmail, g('developer')),
    tester: await inviteUser(testerEmail, g('tester')),
    coord: await inviteUser(coordEmail, g('coordinator')),
    viewer: await inviteUser(viewerEmail, g('viewer')),
  };
  return {
    ids: ids_,
    emails: { reporterEmail, devEmail, testerEmail, coordEmail, viewerEmail },
    reporter: await signInAs(net, reporterEmail),
    dev: await signInAs(net, devEmail),
    tester: await signInAs(net, testerEmail),
    coord: await signInAs(net, coordEmail),
    viewer: await signInAs(net, viewerEmail),
  };
}

describe('AC1 quick-log', () => {
  it('a reporter submits both issue types with required fields and gets a reference', async () => {
    const t = await team('Coordinatra', ['Maida Vale']);
    const missing = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Coordinatra'], type: 'bug', title: '', description: '' });
    expect(missing.status).toBe(400);
    for (const type of ['bug', 'feature']) {
      const r = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Coordinatra'], type, title: `Quick ${type}`, description: 'Short description', area: 'Leave calendar' });
      expect(r.status).toBe(201);
      expect(r.json.ref).toMatch(/^FH-\d{5}$/);
      const d = await api(t.reporter, 'GET', `/issues/${r.json.ref}`);
      expect(d.json.issue).toMatchObject({ type, company_name: 'Maida Vale', app_name: 'Coordinatra', submitted_by_email: t.emails.reporterEmail, status: 'open' });
      expect(Date.parse(d.json.issue.created_at)).toBeGreaterThan(Date.now() - 60_000);
    }
  });

  it('shared support staff can file on behalf of another company, recorded separately from the submitter', async () => {
    const email = `support-${uniq()}@example.test`;
    await inviteUser(
      email,
      [
        [co['Maida Vale'], ap['Costentra'], 'reporter'],
        [co['SFR'], ap['Costentra'], 'reporter'],
        [co['Maida Vale'], ap['Costentra'], 'coordinator'],
        [co['SFR'], ap['Costentra'], 'coordinator'],
      ],
      { home: co['Maida Vale'] },
    );
    const s = await signInAs(net, email);
    const r = await api(s, 'POST', '/issues', {
      company_id: co['SFR'],
      application_id: ap['Costentra'],
      type: 'bug',
      title: 'Phoned in by SFR finance',
      description: 'Claim total wrong',
      raised_by_name: 'Pat from SFR',
      raised_by_email: 'pat@sfr.example.test',
      intake_channel: 'phone',
    });
    expect(r.status).toBe(201);
    const d = await api(admin, 'GET', `/issues/${r.json.ref}`);
    expect(d.json.issue).toMatchObject({ company_name: 'SFR', submitted_by_email: email, raised_by_name: 'Pat from SFR', raised_by_email: 'pat@sfr.example.test', intake_channel: 'phone' });
    // Support user can filter and triage across both companies.
    const list = await api(s, 'GET', `/issues?company=${co['SFR']}&app=${ap['Costentra']}`);
    expect(list.json.items.map((x: any) => x.ref)).toContain(r.json.ref);
    expect((await api(s, 'PATCH', `/issues/${r.json.ref}`, { priority: 'high' })).status).toBe(200);
    expect((await api(s, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Costentra'], type: 'feature', title: 'MV request', description: 'x' })).status).toBe(201);
    const both = await api(s, 'GET', '/issues?limit=200');
    expect(new Set(both.json.items.map((x: any) => x.company_name))).toEqual(new Set(['SFR', 'Maida Vale']));
  });
});

describe('AC2 triage, testing and closure workflow', () => {
  it('runs open → in progress → testing (fail) → retest (pass) → closed → reopened, keeping history', async () => {
    const t = await team('Beacon by Arsela', ['Meridien One']);
    const { json } = await api(t.reporter, 'POST', '/issues', { company_id: co['Meridien One'], application_id: ap['Beacon by Arsela'], type: 'bug', title: 'Budget totals off by one', description: 'x' });
    const ref = json.ref;
    // Viewer is read-only; reporter cannot triage; unassigned dev cannot start.
    expect((await api(t.viewer, 'GET', `/issues/${ref}`)).status).toBe(200);
    expect((await api(t.viewer, 'PATCH', `/issues/${ref}`, { priority: 'low' })).status).toBe(403);
    expect((await api(t.viewer, 'POST', `/issues/${ref}/comments`, { body: 'hi' })).status).toBe(403);
    expect((await api(t.reporter, 'PATCH', `/issues/${ref}`, { priority: 'low' })).status).toBe(403);
    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'start' })).status).toBe(403);

    // Coordinator triages.
    const tri = await api(t.coord, 'PATCH', `/issues/${ref}`, { priority: 'critical', assignee_id: t.ids.dev, tester_id: t.ids.tester, target_date: '2027-01-15' });
    expect(tri.status).toBe(200);
    expect(tri.json.changed).toBe(4);
    // Cannot assign someone without a developer role.
    expect((await api(t.coord, 'PATCH', `/issues/${ref}`, { assignee_id: t.ids.viewer })).status).toBe(400);

    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'start' })).json.status).toBe('in_progress');
    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'submit_testing', what_changed: '', where_to_test: '' })).status).toBe(400);
    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'submit_testing', what_changed: 'Fixed rounding', where_to_test: 'staging /reports' })).json.status).toBe('needs_testing');
    // Only the assigned tester records results.
    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'test_result', result: 'pass', notes: 'self-test' })).status).toBe(403);
    const fail = await api(t.tester, 'POST', `/issues/${ref}/transition`, { action: 'test_result', result: 'fail', notes: 'Still off for March' });
    expect(fail.json.status).toBe('in_progress');
    await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'submit_testing', what_changed: 'Fixed March', where_to_test: 'staging' });
    // Closing as verified before testing completes is refused.
    expect((await api(t.coord, 'POST', `/issues/${ref}/transition`, { action: 'close', reason: 'verified' })).status).toBe(400);
    expect((await api(t.tester, 'POST', `/issues/${ref}/transition`, { action: 'test_result', result: 'pass', notes: 'All months correct' })).json.status).toBe('testing_complete');
    // Developer cannot close; coordinator can.
    expect((await api(t.dev, 'POST', `/issues/${ref}/transition`, { action: 'close', reason: 'verified' })).status).toBe(403);
    expect((await api(t.coord, 'POST', `/issues/${ref}/transition`, { action: 'close', reason: 'verified', note: 'Released in 2.3' })).json.status).toBe('closed');
    expect((await api(t.coord, 'POST', `/issues/${ref}/transition`, { action: 'reopen', reason: '' })).status).toBe(400);
    expect((await api(t.coord, 'POST', `/issues/${ref}/transition`, { action: 'reopen', reason: 'Regressed in 2.4' })).json.status).toBe('open');

    const d = await api(t.coord, 'GET', `/issues/${ref}`);
    expect(d.json.issue.status).toBe('open');
    expect(d.json.tests.map((x: any) => x.result)).toEqual(['fail', 'pass']);
    expect(d.json.submissions).toHaveLength(2);
    expect(d.json.closures).toHaveLength(1);
    expect(d.json.closures[0]).toMatchObject({ reason: 'verified', note: 'Released in 2.3', reopen_reason: 'Regressed in 2.4' });
    const fields = d.json.history.map((h: any) => h.field);
    for (const f of ['created', 'priority', 'assignee', 'tester', 'target_date', 'status']) expect(fields).toContain(f);
    expect(d.json.history.every((h: any) => h.user_email && h.created_at)).toBe(true);
  });

  it('closes duplicates with a link only visible to users who can access both records', async () => {
    const t = await team('WiraSafe', ['Maida Vale']);
    const original = await api(admin, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['WiraSafe'], type: 'bug', title: 'SFR original', description: 'x' });
    const dup = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['WiraSafe'], type: 'bug', title: 'MV duplicate', description: 'x' });
    expect((await api(admin, 'POST', `/issues/${dup.json.ref}/transition`, { action: 'close', reason: 'duplicate', duplicate_of_ref: original.json.ref })).status).toBe(200);
    expect((await api(admin, 'GET', `/issues/${dup.json.ref}`)).json.issue.duplicate_of.ref).toBe(original.json.ref);
    const mv = await api(t.coord, 'GET', `/issues/${dup.json.ref}`);
    expect(mv.json.issue.duplicate_of).toBeNull();
    expect(mv.json.closures[0].duplicate_of).toBeNull();
    expect(JSON.stringify(mv.json)).not.toContain(original.json.ref);
  });

  it('rejects a stale concurrent transition', async () => {
    const r = await api(admin, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Haqsetara'], type: 'bug', title: 'Race', description: 'x' });
    const [a, b] = await Promise.all([
      api(admin, 'POST', `/issues/${r.json.ref}/transition`, { action: 'start' }),
      api(admin, 'POST', `/issues/${r.json.ref}/transition`, { action: 'start' }),
    ]);
    // Exactly one succeeds; the other is refused (409 if it raced the write, 403 if it saw the new status).
    expect([a.status, b.status].filter((x) => x === 200)).toHaveLength(1);
    expect([a.status, b.status].find((x) => x !== 200)).toBeOneOf([403, 409]);
    const h = await env.DB.prepare(`SELECT COUNT(*) AS n FROM issue_history h JOIN issues i ON i.id = h.issue_id WHERE i.ref = ? AND h.field = 'status'`).bind(r.json.ref).first<{ n: number }>();
    expect(h!.n).toBe(1);
  });
});

describe('AC3 queue, search, filters and dashboard at 10 apps / 120 active tickets', () => {
  it('admin adds a company and apps without a code change, and counts match filtered lists', async () => {
    const newCo = await api(admin, 'POST', '/admin/companies', { name: `Pilot Co ${uniq()}` });
    expect(newCo.status).toBe(201);
    const apps: number[] = [];
    for (const n of [1, 2]) {
      const r = await api(admin, 'POST', '/admin/applications', { name: `Scale App ${n} ${uniq()}`, description: 'synthetic' });
      expect(r.status).toBe(201);
      apps.push(r.json.id);
      await api(admin, 'PUT', '/admin/company-applications', { company_id: newCo.json.id, application_id: r.json.id, active: true });
    }
    const allApps = (await api(admin, 'GET', '/me')).json.applications.map((a: any) => a.id);
    expect(allApps.length).toBeGreaterThanOrEqual(10);
    const targetApps = [...Object.values(ap).slice(0, 8), ...apps];
    const companyId = newCo.json.id;
    for (const a of targetApps.slice(0, 8)) await api(admin, 'PUT', '/admin/company-applications', { company_id: companyId, application_id: a, active: true });

    const before = (await api(admin, 'GET', `/issues/dashboard?company=${companyId}`)).json.counts.total;
    expect(before).toBe(0);
    for (let n = 0; n < 120; n++) {
      const r = await api(admin, 'POST', '/issues', { company_id: companyId, application_id: targetApps[n % 10], type: n % 3 ? 'bug' : 'feature', title: `Scale ticket ${n} ${n % 7 === 0 ? 'needle' : ''}`, description: `Body ${n}` });
      expect(r.status).toBe(201);
      if (n % 5 === 0) await api(admin, 'PATCH', `/issues/${r.json.ref}`, { priority: n % 10 === 0 ? 'critical' : 'high', target_date: '2026-01-01' });
    }
    const dash = await api(admin, 'GET', `/issues/dashboard?company=${companyId}`);
    expect(dash.json.counts).toMatchObject({ total: 120, bugs: 80, features: 40, open: 120, critical: 12, overdue: 24 });
    const check = async (qs: string, expected: number) => {
      const r = await api(admin, 'GET', `/issues?company=${companyId}&${qs}&limit=200`);
      expect(r.json.total, qs).toBe(expected);
      return r;
    };
    await check('type=bug', 80);
    await check('type=feature', 40);
    await check('view=critical', 12);
    await check('view=overdue', 24);
    await check(`app=${targetApps[3]}`, 12);
    await check(`app=${targetApps[3]}&type=bug`, (await api(admin, 'GET', `/issues/dashboard?company=${companyId}&app=${targetApps[3]}`)).json.counts.bugs);
    // Tickets are auto-assigned to each app's owner; only the two new apps without an owner stay unassigned.
    await check('assignee=unassigned', 24);
    await check('q=needle', 18);
    const byRef = await api(admin, 'GET', `/issues?q=${encodeURIComponent((await check('q=Scale ticket 42', 1)).json.items[0].ref)}`);
    expect(byRef.json.total).toBe(1);
    const sorted = await check('sort=target', 120);
    expect(sorted.json.items[0].target_date).toBe('2026-01-01');

    // Overdue excludes closed and archived issues.
    const od = (await check('view=overdue', 24)).json.items;
    await api(admin, 'POST', `/issues/${od[0].ref}/transition`, { action: 'close', reason: 'deferred' });
    await api(admin, 'POST', `/issues/${od[1].ref}/archive`, { reason: 'Entered in error' });
    await check('view=overdue', 22);
    expect((await api(admin, 'GET', `/issues/dashboard?company=${companyId}`)).json.counts).toMatchObject({ overdue: 22, total: 119, closed: 1 });

    // Deactivating preserves history and blocks new reports.
    await api(admin, 'PATCH', `/admin/applications/${apps[0]}`, { active: false });
    expect((await api(admin, 'POST', '/issues', { company_id: companyId, application_id: apps[0], type: 'bug', title: 'After deactivation', description: 'x' })).status).toBe(403);
    await check(`app=${apps[0]}`, 12);
  });
});

describe('AC4 screenshots and isolation', () => {
  it('uploads multiple screenshots up to the limit, rejecting bad files individually', async () => {
    const t = await team('RoboCapture', ['Maida Vale']);
    const r = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['RoboCapture'], type: 'bug', title: 'Camera crash', description: 'x' });
    const ref = r.json.ref;
    for (let n = 0; n < 9; n++) expect((await upload(t.reporter, ref, PNG, `s${n}.png`)).status).toBe(201);
    expect((await upload(t.reporter, ref, JPEG, 'photo.jpg', 'image/jpeg')).status).toBe(201);
    const excess = await upload(t.reporter, ref, PNG, 'eleven.png');
    expect(excess.status).toBe(409);
    expect(excess.json.error).toMatch(/maximum of 10/);

    const r2 = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['RoboCapture'], type: 'bug', title: 'Second', description: 'x' });
    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    big.set(PNG.slice(0, 8));
    expect((await upload(t.reporter, r2.json.ref, big, 'big.png')).status).toBe(413);
    expect((await upload(t.reporter, r2.json.ref, new TextEncoder().encode('GIF89a....'), 'fake.png')).status).toBe(415);
    expect((await upload(t.reporter, r2.json.ref, new TextEncoder().encode('<svg/>'), 'x.svg', 'image/svg+xml')).status).toBe(415);
    // A rejected file does not affect the ticket or later uploads.
    expect((await upload(t.reporter, r2.json.ref, PNG, 'good.png')).status).toBe(201);

    const d = await api(t.reporter, 'GET', `/issues/${ref}`);
    expect(d.json.attachments).toHaveLength(10);
    const img = await call(`/api/attachments/${d.json.attachments[0].id}`, { cookie: t.reporter });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);

    // Viewer can see but not add; another company's user cannot fetch the file.
    expect((await call(`/api/attachments/${d.json.attachments[0].id}`, { cookie: t.viewer })).status).toBe(200);
    expect((await upload(t.viewer, ref, PNG)).status).toBe(403);
    const outsider = `out-${uniq()}@example.test`;
    await inviteUser(outsider, [[co['SFR'], ap['RoboCapture'], 'coordinator']]);
    const o = await signInAs(net, outsider);
    expect((await call(`/api/attachments/${d.json.attachments[0].id}`, { cookie: o })).status).toBe(404);
    expect((await upload(o, ref, PNG)).status).toBe(404);
  });

  it('accepts short videos (MP4/MOV/WebM by their bytes), serves byte ranges, and lists who submitted', async () => {
    const t = await team('WiraSafe', ['SFR']);
    const r = await api(t.reporter, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['WiraSafe'], type: 'bug', title: 'Video evidence', description: 'x' });
    const ref = r.json.ref;
    const mp4 = new Uint8Array(4096);
    mp4.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ....ftypisom
    for (let n = 12; n < mp4.length; n++) mp4[n] = n % 251;
    const mov = mp4.slice();
    mov.set([0x71, 0x74, 0x20, 0x20], 8); // ftyp 'qt  '
    const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
    expect((await upload(t.reporter, ref, mp4, 'clip.mp4', 'video/mp4')).status).toBe(201);
    expect((await upload(t.reporter, ref, mov, 'clip.mov', 'video/quicktime')).status).toBe(201);
    expect((await upload(t.reporter, ref, webm, 'clip.webm', 'video/webm')).status).toBe(201);
    // A file that merely claims to be a video is refused.
    expect((await upload(t.reporter, ref, new TextEncoder().encode('not really a video'), 'x.mp4', 'video/mp4')).status).toBe(415);

    const d = await api(t.reporter, 'GET', `/issues/${ref}`);
    expect(d.json.attachments.map((a: { content_type: string }) => a.content_type)).toEqual(['video/mp4', 'video/quicktime', 'video/webm']);
    const id = d.json.attachments[0].id;
    const part = await call(`/api/attachments/${id}`, { cookie: t.reporter, headers: { range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/4096');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(mp4.slice(100, 200));

    // The queue shows who submitted each ticket.
    const list = await api(t.reporter, 'GET', `/issues?q=${ref}`);
    expect(list.json.items[0].submitted_by_email).toBe(t.emails.reporterEmail);
  });

  it('respects an admin-configured screenshot limit', async () => {
    await api(admin, 'PUT', '/admin/settings', { max_screenshots: 2 });
    const r = await api(admin, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['CoProjecta'], type: 'bug', title: 'Limit', description: 'x' });
    expect((await upload(admin, r.json.ref, PNG)).status).toBe(201);
    expect((await upload(admin, r.json.ref, PNG)).status).toBe(201);
    expect((await upload(admin, r.json.ref, PNG)).status).toBe(409);
    await api(admin, 'PUT', '/admin/settings', { max_screenshots: 10 });
  });
});

describe('new-ticket notifications (FH-00121 regression)', () => {
  it('each configured admin gets exactly one new-ticket event, even before their first sign-in; the owner is not duplicated', async () => {
    // Put both launch admins back to "invited, never signed in", as on a fresh staging site.
    await env.DB.prepare(`UPDATE users SET status = 'invited', idp_issuer = NULL, idp_subject = NULL WHERE email IN (?, ?)`).bind(RUBIEY, KEITH).run();
    const t = await team('Costentra', ['Maida Vale']); // Costentra's primary owner is Keith
    const r = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Costentra'], type: 'bug', title: 'Staging QA', description: 'x' });
    expect(r.status).toBe(201);
    const created = await jobs(`event = 'created' AND issue_id = (SELECT id FROM issues WHERE ref = ?)`, r.json.ref);
    const emails = created.map((j) => j.recipient_email.toLowerCase());
    expect(emails.filter((e) => e === RUBIEY)).toHaveLength(1);
    expect(emails.filter((e) => e === KEITH)).toHaveLength(1);
    expect(new Set(emails).size).toBe(emails.length);
    expect(emails).not.toContain(t.emails.reporterEmail);
  });
});

describe('submitters edit and delete their own tickets', () => {
  it('the submitter edits and deletes (archives) their own ticket; others cannot; an admin can restore it', async () => {
    const t = await team('Coordinatra', ['Maida Vale']);
    const r = await api(t.reporter, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['Coordinatra'], type: 'bug', title: 'Typo ttle', description: 'First draft', steps: '1. open' });
    const ref = r.json.ref;
    const d0 = await api(t.reporter, 'GET', `/issues/${ref}`);
    expect(d0.json.is_own).toBe(true);
    expect(d0.json.permissions).toMatchObject({ edit: true, archive: true, restore: false });

    // Someone else in scope who did not submit it cannot edit or delete it.
    const other = await api(t.viewer, 'GET', `/issues/${ref}`);
    expect(other.json.permissions).toMatchObject({ edit: false, archive: false });
    expect((await api(t.viewer, 'PATCH', `/issues/${ref}/content`, { title: 'Hijacked' })).status).toBe(403);
    expect((await api(t.dev, 'POST', `/issues/${ref}/archive`, {})).status).toBe(403);

    // Edit: switching to a feature clears the bug-only fields; each change is in history.
    expect((await api(t.reporter, 'PATCH', `/issues/${ref}/content`, { title: 'Typo title', description: 'Better description', type: 'feature', benefit: 'Saves time' })).status).toBe(200);
    expect((await api(t.reporter, 'PATCH', `/issues/${ref}/content`, { title: 'x' })).status).toBe(400);
    const d1 = await api(t.reporter, 'GET', `/issues/${ref}`);
    expect(d1.json.issue).toMatchObject({ title: 'Typo title', description: 'Better description', type: 'feature', benefit: 'Saves time', steps: '' });
    const fields = d1.json.history.map((h: { field: string }) => h.field);
    expect(fields).toEqual(expect.arrayContaining(['edit:title', 'edit:description', 'edit:type', 'edit:steps', 'edit:benefit']));

    // Delete: no reason needed for your own ticket; it leaves the queue for non-admins.
    expect((await api(t.reporter, 'POST', `/issues/${ref}/archive`, {})).status).toBe(200);
    expect((await api(t.reporter, 'GET', `/issues/${ref}`)).status).toBe(404);
    const list = await api(t.reporter, 'GET', '/issues?q=Typo%20title');
    expect(list.json.items.map((x: { ref: string }) => x.ref)).not.toContain(ref);

    // An admin still sees it and can restore it.
    const admin = await signInAs(net, RUBIEY);
    const da = await api(admin, 'GET', `/issues/${ref}`);
    expect(da.json.issue.archive_reason).toBe('Deleted by the person who submitted it');
    expect(da.json.permissions).toMatchObject({ restore: true, edit: false });
    expect((await api(admin, 'POST', `/issues/${ref}/restore`)).status).toBe(200);
    expect((await api(t.reporter, 'GET', `/issues/${ref}`)).status).toBe(200);

    // Closed tickets are locked for the submitter.
    await env.DB.prepare("UPDATE issues SET status = 'closed' WHERE ref = ?").bind(ref).run();
    expect((await api(t.reporter, 'PATCH', `/issues/${ref}/content`, { title: 'Late change' })).status).toBe(403);
    expect((await api(t.reporter, 'POST', `/issues/${ref}/archive`, {})).status).toBe(403);
  });
});

describe('automatic developer assignment and submitter priority', () => {
  it('assigns the app developer on submit (else the owner), emails them, keeps the chosen priority, and can be changed', async () => {
    const t = await team('Costentra', ['SFR']);
    const app = ap['Costentra'];
    // No default developer: the routed owner is assigned.
    const r1 = await api(t.reporter, 'POST', '/issues', { company_id: co['SFR'], application_id: app, type: 'bug', title: 'Auto owner', description: 'x', priority: 'high' });
    const d1 = (await api(admin, 'GET', `/issues/${r1.json.ref}`)).json;
    expect(d1.issue.priority).toBe('high');
    expect(d1.issue.assignee_id).toBe(d1.issue.triage_owner_id);
    expect(d1.history.find((h: { field: string }) => h.field === 'assignee')?.note).toBe('Assigned automatically');
    // The submitter is the tester by default, and can record the result of their own ticket.
    expect(d1.issue.tester_id).toBe(t.ids.reporter);
    const people = (await api(admin, 'GET', `/issues/${r1.json.ref}/people`)).json;
    expect(people.testers.map((u: { id: number }) => u.id)).toContain(t.ids.reporter);
    expect((await api(admin, 'POST', `/issues/${r1.json.ref}/transition`, { action: 'start' })).status).toBe(200);
    expect((await api(admin, 'POST', `/issues/${r1.json.ref}/transition`, { action: 'submit_testing', what_changed: 'Fixed', where_to_test: 'Staging' })).status).toBe(200);
    expect((await api(t.reporter, 'GET', `/issues/${r1.json.ref}`)).json.permissions.recordTest).toBe(true);
    expect((await api(t.viewer, 'GET', `/issues/${r1.json.ref}`)).json.permissions.recordTest).toBe(false);
    expect((await api(t.reporter, 'POST', `/issues/${r1.json.ref}/transition`, { action: 'test_result', result: 'pass', notes: 'Works for me' })).status).toBe(200);

    // With a default developer set, they are assigned and get the new-ticket email.
    expect((await api(admin, 'PATCH', `/admin/applications/${app}`, { default_developer_id: t.ids.dev })).status).toBe(200);
    const r2 = await api(t.reporter, 'POST', '/issues', { company_id: co['SFR'], application_id: app, type: 'feature', title: 'Auto dev', description: 'x' });
    const d2 = (await api(admin, 'GET', `/issues/${r2.json.ref}`)).json;
    expect(d2.issue.assignee_id).toBe(t.ids.dev);
    expect(d2.issue.priority).toBeNull();
    const devJobs = await jobs('issue_id = ? AND recipient_email = ?', d2.issue.id, t.emails.devEmail);
    expect(devJobs.length).toBe(1);
    expect(devJobs[0].body_text).toContain('Assigned developer:');

    // A submitter cannot pick an invalid priority.
    expect((await api(t.reporter, 'POST', '/issues', { company_id: co['SFR'], application_id: app, type: 'bug', title: 'Bad', description: 'x', priority: 'urgent' })).status).toBe(400);

    // On leave: an admin reassigns; the reporter cannot.
    expect((await api(t.reporter, 'PATCH', `/issues/${r2.json.ref}`, { assignee_id: null })).status).toBe(403);
    expect((await api(admin, 'PATCH', `/issues/${r2.json.ref}`, { assignee_id: d1.issue.triage_owner_id })).status).toBe(200);
    expect((await api(admin, 'GET', `/issues/${r2.json.ref}`)).json.issue.assignee_id).toBe(d1.issue.triage_owner_id);

    // A default developer who cannot work on this company/app is skipped in favour of the owner.
    const outsider = await inviteUser(`out-${uniq()}@example.test`, []);
    await api(admin, 'PATCH', `/admin/applications/${app}`, { default_developer_id: outsider });
    const r3 = await api(t.reporter, 'POST', '/issues', { company_id: co['SFR'], application_id: app, type: 'bug', title: 'Fallback', description: 'x' });
    expect((await api(admin, 'GET', `/issues/${r3.json.ref}`)).json.issue.assignee_id).toBe(d1.issue.triage_owner_id);
    await api(admin, 'PATCH', `/admin/applications/${app}`, { default_developer_id: null });
  });
});
