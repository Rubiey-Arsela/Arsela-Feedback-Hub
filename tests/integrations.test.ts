import { createScheduledController, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import { dispatchPending } from '../src/worker/notify';
import { b64urlDecode } from '../src/worker/util';
import { api, envPatch, ids, inviteUser, jobs, KEITH, RUBIEY, signInAs, TestNet, testEnv, uniq } from './helpers';

const net = new TestNet();
let rubiey: string;
let keith: string;
let co: Record<string, number>;
let ap: Record<string, number>;

beforeAll(async () => {
  await net.install();
  rubiey = await signInAs(net, RUBIEY);
  keith = await signInAs(net, KEITH);
  ({ co, ap } = await ids());
});

const issueJobs = async (ref: string) => jobs('issue_id = (SELECT id FROM issues WHERE ref = ?)', ref);

describe('AC5 email notifications (Resend outbox)', () => {
  it('a staff submission emails each admin once; a launch-admin primary gets a single email', async () => {
    const email = `rep-${uniq()}@example.test`;
    await inviteUser(email, [[co['Maida Vale'], ap['CoProjecta'], 'reporter']]);
    const rep = await signInAs(net, email);
    // CoProjecta's primary owner is Rubiey (a launch admin).
    const r = await api(rep, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['CoProjecta'], type: 'bug', title: 'Notify me', description: 'x' });
    const created = (await issueJobs(r.json.ref)).filter((j) => j.event === 'created');
    expect(created.map((j) => j.recipient_email).sort()).toEqual([KEITH, RUBIEY]);
    expect(created.every((j) => j.status === 'sent' && j.delivered_to.startsWith('log:'))).toBe(true);
    expect(created[0].subject).toContain(r.json.ref);
    expect(created[0].body_text).toContain(`https://hub.test/issues/${r.json.ref}`);
    expect(created[0].body_text).not.toContain('x\n'); // ticket details stay in the tracker
    // Routed to the primary owner.
    expect((await api(rubiey, 'GET', `/issues/${r.json.ref}`)).json.issue.triage_owner_name).toBe('Rubiey Suhaimi');
  });

  it('routes to a non-admin primary owner, who is emailed in addition to the admins; hand-off emails the secondary', async () => {
    const tag = uniq();
    const primary = `own-${tag}@example.test`;
    const secondary = `sec-${tag}@example.test`;
    const pid = await inviteUser(primary, [[co['SFR'], ap['Weekly Brief'], 'developer']]);
    const sid = await inviteUser(secondary, [[co['SFR'], ap['Weekly Brief'], 'developer']]);
    await signInAs(net, primary);
    await signInAs(net, secondary);
    expect((await api(rubiey, 'PATCH', `/admin/applications/${ap['Weekly Brief']}`, { primary_owner_id: pid, secondary_owner_id: sid })).status).toBe(200);
    expect((await api(rubiey, 'PATCH', `/admin/applications/${ap['Weekly Brief']}`, { secondary_owner_id: pid })).status).toBe(400); // must be distinct
    const r = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Weekly Brief'], type: 'feature', title: 'Routing', description: 'x' });
    expect((await issueJobs(r.json.ref)).map((j) => j.recipient_email).sort()).toEqual([KEITH, primary, RUBIEY].sort());
    const h = await api(rubiey, 'POST', `/issues/${r.json.ref}/handoff`);
    expect(h.status).toBe(200);
    expect((await api(rubiey, 'GET', `/issues/${r.json.ref}`)).json.issue.triage_owner_name).toBe(`sec-${tag}`);
    const ho = (await issueJobs(r.json.ref)).filter((j) => j.event === 'handoff');
    expect(ho.map((j) => j.recipient_email)).toEqual([secondary]);
    // Primary unavailable (deactivated) → secondary receives new tickets directly.
    await api(rubiey, 'PATCH', `/admin/users/${pid}`, { deactivated: true });
    const r2 = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Weekly Brief'], type: 'bug', title: 'Fallback to secondary', description: 'x' });
    expect((await api(rubiey, 'GET', `/issues/${r2.json.ref}`)).json.issue.triage_owner_name).toBe(`sec-${tag}`);
    // Neither available → admins' unassigned queue.
    await api(rubiey, 'PATCH', `/admin/users/${sid}`, { deactivated: true });
    const r3 = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Weekly Brief'], type: 'bug', title: 'Admin fallback', description: 'x' });
    expect((await api(rubiey, 'GET', `/issues/${r3.json.ref}`)).json.issue.triage_owner_name).toBeNull();
    expect((await api(rubiey, 'GET', '/issues?view=unrouted&limit=200')).json.items.map((i: any) => i.ref)).toContain(r3.json.ref);
    expect((await issueJobs(r3.json.ref)).map((j) => j.recipient_email).sort()).toEqual([KEITH, RUBIEY]);
  });

  it('a staff-visible update and a later closure each send one email to the reporter; retries never duplicate', async () => {
    const email = `rep-${uniq()}@example.test`;
    await inviteUser(email, [[co['Meridien One'], ap['Coordinatra'], 'reporter']]);
    const rep = await signInAs(net, email);
    const r = await api(rep, 'POST', '/issues', { company_id: co['Meridien One'], application_id: ap['Coordinatra'], type: 'bug', title: 'Leave bug', description: 'x' });
    await api(keith, 'POST', `/issues/${r.json.ref}/comments`, { body: 'Looking into it' });
    let mine = (await issueJobs(r.json.ref)).filter((j) => j.recipient_email === email);
    expect(mine.map((j) => j.event)).toEqual(['comment']);
    // Reporter's own comment does not email themselves.
    await api(rep, 'POST', `/issues/${r.json.ref}/comments`, { body: 'Thanks' });
    expect((await issueJobs(r.json.ref)).filter((j) => j.recipient_email === email)).toHaveLength(1);
    // Closure with a note: exactly one closure email.
    await api(keith, 'POST', `/issues/${r.json.ref}/transition`, { action: 'close', reason: 'declined', note: 'Working as designed' });
    mine = (await issueJobs(r.json.ref)).filter((j) => j.recipient_email === email);
    expect(mine.map((j) => j.event)).toEqual(['comment', 'closed']);
    expect(mine[1].body_text).toContain('Working as designed');
    // Re-running the dispatcher and the cron sends nothing new.
    await dispatchPending(testEnv());
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController(), testEnv(), ctx);
    await waitOnExecutionContext(ctx);
    expect((await issueJobs(r.json.ref)).filter((j) => j.recipient_email === email)).toHaveLength(2);
  });

  it('notifies the original reporter (not the submitter) when they have a verified account with access', async () => {
    const tag = uniq();
    const original = `orig-${tag}@example.test`;
    const support = `sup-${tag}@example.test`;
    await inviteUser(original, [[co['SFR'], ap['Costentra'], 'reporter']]);
    await inviteUser(support, [[co['SFR'], ap['Costentra'], 'reporter']]);
    await signInAs(net, original);
    const sup = await signInAs(net, support);
    const r = await api(sup, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Costentra'], type: 'bug', title: 'On behalf', description: 'x', raised_by_email: original, intake_channel: 'teams' });
    await api(keith, 'POST', `/issues/${r.json.ref}/transition`, { action: 'start' });
    const status = (await issueJobs(r.json.ref)).filter((j) => j.event === 'status');
    expect(status.map((j) => j.recipient_email)).toEqual([original]);
    // Unknown raiser → falls back to the submitter.
    const r2 = await api(sup, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Costentra'], type: 'bug', title: 'On behalf 2', description: 'x', raised_by_email: 'nobody@sfr.example.test' });
    await api(keith, 'POST', `/issues/${r2.json.ref}/transition`, { action: 'start' });
    expect((await issueJobs(r2.json.ref)).filter((j) => j.event === 'status').map((j) => j.recipient_email)).toEqual([support]);
  });

  it('staging redirect mode sends via Resend to test recipients only, with idempotency keys, and retries failures once', async () => {
    Object.assign(envPatch, { EMAIL_MODE: 'redirect', EMAIL_TEST_RECIPIENTS: 'qa-inbox@example.test', RESEND_API_KEY: 're_test_dummy', ENVIRONMENT: 'staging' });
    try {
      net.resendStatus = 500;
      net.resendCalls = [];
      const r = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['RoboCapture'], type: 'bug', title: 'Resend path', description: 'x' });
      let js = await issueJobs(r.json.ref);
      expect(js).toHaveLength(2);
      expect(js.every((j) => j.status === 'failed' && j.attempts === 1)).toBe(true);
      expect(net.resendCalls).toHaveLength(2);
      expect(net.resendCalls.every((c) => JSON.stringify(c.body.to) === '["qa-inbox@example.test"]')).toBe(true);
      expect(net.resendCalls[0].headers['idempotency-key']).toBe(js[0].dedupe_key);
      expect(net.resendCalls[0].headers.authorization).toBe('Bearer re_test_dummy');
      expect(String(net.resendCalls[0].body.subject)).toContain('[STAGING for');
      // Retry after backoff succeeds; each email is delivered once with the same idempotency key.
      net.resendStatus = 200;
      await env.DB.prepare(`UPDATE notification_jobs SET next_attempt_at = '2000-01-01' WHERE issue_id = (SELECT id FROM issues WHERE ref = ?)`).bind(r.json.ref).run();
      await dispatchPending(testEnv());
      await dispatchPending(testEnv());
      js = await issueJobs(r.json.ref);
      expect(js.every((j) => j.status === 'sent' && j.attempts === 2 && j.delivered_to === 'qa-inbox@example.test')).toBe(true);
      expect(net.resendCalls).toHaveLength(4);
      expect(net.resendCalls[2].headers['idempotency-key']).toBe(net.resendCalls[0].headers['idempotency-key']);
    } finally {
      for (const k of Object.keys(envPatch)) delete envPatch[k];
    }
  });

  it('never sends live email outside production', async () => {
    Object.assign(envPatch, { EMAIL_MODE: 'live', RESEND_API_KEY: 're_test_dummy', ENVIRONMENT: 'staging' });
    try {
      net.resendCalls = [];
      const r = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['RoboCapture'], type: 'bug', title: 'Live guard', description: 'x' });
      expect(net.resendCalls).toHaveLength(0);
      expect((await issueJobs(r.json.ref)).every((j) => j.status === 'failed' && /only permitted in production/.test(j.last_error))).toBe(true);
    } finally {
      for (const k of Object.keys(envPatch)) delete envPatch[k];
    }
  });

  it('a failing statement rolls back the whole batch (used for concurrency guards)', async () => {
    const before = (await jobs()).length;
    await expect(
      env.DB.batch([
        env.DB.prepare(`INSERT INTO notification_jobs (dedupe_key, event, recipient_email, subject, body_text, next_attempt_at, created_at) VALUES ('rollback-test', 'x', 'a@b', 's', 'b', 'n', 'n')`),
        env.DB.prepare(`SELECT CASE WHEN 1 THEN json('fh_conflict') END`),
      ]),
    ).rejects.toThrow();
    expect((await jobs()).length).toBe(before);
  });
});

describe('AC6 GitHub integration', () => {
  let pem: string;
  const ghIssues = new Map<number, { number: number; title: string; body: string; state: string; html_url: string }>();
  let next = 1;
  let failNextCreate = false;

  beforeAll(async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer);
    pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----`;
    net.github = async (req) => {
      const u = new URL(req.url);
      const auth = req.headers.get('authorization') ?? '';
      if (u.pathname === '/repos/arsela/coprojecta/installation') {
        // App JWT signed with the configured key, iss = app id.
        const [h, p, s] = auth.replace('Bearer ', '').split('.');
        const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', kp.publicKey, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
        const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
        if (!ok || claims.iss !== '12345') return new Response('{"message":"Bad credentials"}', { status: 401 });
        return Response.json({ id: 77 });
      }
      // Like real GitHub: a repository the app is not installed on (or that does not exist) is 404.
      if (/^\/repos\/[^/]+\/[^/]+\/installation$/.test(u.pathname)) return new Response('{"message":"Not Found"}', { status: 404 });
      if (u.pathname === '/app/installations/77/access_tokens') return Response.json({ token: 'ghs_install_token', expires_at: new Date(Date.now() + 3600_000).toISOString() });
      if (auth !== 'Bearer ghs_install_token') return new Response('{"message":"Bad credentials"}', { status: 401 });
      if (u.pathname === '/repos/arsela/coprojecta' && req.method === 'GET') return Response.json({ full_name: 'arsela/coprojecta', has_issues: true });
      if (u.pathname === '/repos/arsela/coprojecta/issues' && req.method === 'POST') {
        const b = (await req.json()) as { title: string; body: string };
        const n = next++;
        ghIssues.set(n, { number: n, ...b, state: 'open', html_url: `https://github.com/arsela/coprojecta/issues/${n}` });
        if (failNextCreate) {
          failNextCreate = false;
          return new Response('{"message":"Server Error"}', { status: 502 }); // created, but the response was lost
        }
        return Response.json(ghIssues.get(n), { status: 201 });
      }
      const m = u.pathname.match(/^\/repos\/arsela\/coprojecta\/issues\/(\d+)$/);
      if (m) return ghIssues.has(Number(m[1])) ? Response.json(ghIssues.get(Number(m[1]))) : new Response('{"message":"Not Found"}', { status: 404 });
      if (u.pathname === '/search/issues') {
        const q = u.searchParams.get('q') ?? '';
        const ref = q.match(/"\[(FH-\d+)\]"/)?.[1];
        return Response.json({ items: [...ghIssues.values()].filter((i) => ref && i.title.includes(`[${ref}]`)) });
      }
      return undefined;
    };
  });

  it('admin connects a repo; coordinator creates once, sees GitHub state separately, internal closure stays here', async () => {
    Object.assign(envPatch, { GITHUB_APP_PRIVATE_KEY: pem });
    try {
      const unknown = await api(rubiey, 'PUT', `/admin/applications/${ap['CoProjecta']}/github`, { repo: 'arsela/unknown' });
      expect(unknown.status).toBe(400);
      expect(unknown.json.error).toContain('not installed on arsela/unknown');
      const conn = await api(rubiey, 'PUT', `/admin/applications/${ap['CoProjecta']}/github`, { repo: 'arsela/coprojecta' });
      expect(conn.status).toBe(200);
      expect((await api(rubiey, 'POST', `/admin/applications/${ap['CoProjecta']}/github/test`)).json.ok).toBe(true);

      const tag = uniq();
      const coordEmail = `crd-${tag}@example.test`;
      const repEmail = `rep-${tag}@example.test`;
      await inviteUser(coordEmail, [[co['Maida Vale'], ap['CoProjecta'], 'coordinator']]);
      await inviteUser(repEmail, [[co['Maida Vale'], ap['CoProjecta'], 'reporter']]);
      const coord = await signInAs(net, coordEmail);
      const rep = await signInAs(net, repEmail);
      const r = await api(rep, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: ap['CoProjecta'], type: 'bug', title: 'Task board freezes', description: 'Board freezes with 200 tasks', raised_by_email: 'private.person@example.test', raised_by_name: 'Private Person' });
      await api(rep, 'POST', `/issues/${r.json.ref}/comments`, { body: 'internal comment' });

      expect((await api(rep, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'x', body: 'y' })).status).toBe(403);
      const before = net.githubCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues')).length;
      const [a, b] = await Promise.all([
        api(coord, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'Task board freezes', body: 'Board freezes with 200 tasks' }),
        api(coord, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'Task board freezes', body: 'Board freezes with 200 tasks' }),
      ]);
      expect([a.status, b.status].sort()).toContain(201);
      const again = await api(coord, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'Task board freezes', body: 'dup?' });
      expect(again.json.existing).toBe(true);
      const creates = net.githubCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues'));
      expect(creates.length - before).toBe(1);
      const sent = JSON.stringify(creates.at(-1)!.body);
      expect(sent).toContain(r.json.ref);
      expect(sent).not.toContain('private.person');
      expect(sent).not.toContain('internal comment');

      let st = await api(coord, 'GET', `/issues/${r.json.ref}/github/state`);
      expect(st.json).toMatchObject({ linked: true, state: 'open', repo: 'arsela/coprojecta' });
      ghIssues.get(st.json.number)!.state = 'closed';
      st = await api(coord, 'GET', `/issues/${r.json.ref}/github/state`);
      expect(st.json.state).toBe('closed');
      const d = await api(coord, 'GET', `/issues/${r.json.ref}`);
      expect(d.json.issue.status).toBe('open'); // internal testing and closure remain with the coordinator
      expect(d.json.issue.github_issue_number).toBe(st.json.number);
    } finally {
      delete envPatch.GITHUB_APP_PRIVATE_KEY;
    }
  });

  it('recovers from an uncertain create without duplicating, links existing issues, and keeps links after disconnect', async () => {
    Object.assign(envPatch, { GITHUB_APP_PRIVATE_KEY: pem });
    try {
      const r = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['CoProjecta'], type: 'bug', title: 'Lost response', description: 'x' });
      failNextCreate = true;
      const first = await api(keith, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'Lost response', body: 'x' });
      expect(first.status).toBe(502);
      const count = ghIssues.size;
      const retry = await api(keith, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'Lost response', body: 'x' });
      expect(retry.status).toBe(200);
      expect(retry.json.existing).toBe(true);
      expect(ghIssues.size).toBe(count); // found by reference, not re-created

      const r2 = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['CoProjecta'], type: 'feature', title: 'Link me', description: 'x' });
      expect((await api(keith, 'POST', `/issues/${r2.json.ref}/github/link`, { number: 999 })).status).toBe(502);
      expect((await api(keith, 'POST', `/issues/${r2.json.ref}/github/link`, { number: 1 })).status).toBe(200);

      await api(rubiey, 'DELETE', `/admin/applications/${ap['CoProjecta']}/github`);
      const d = await api(keith, 'GET', `/issues/${r2.json.ref}`);
      expect(d.json.issue.github_issue_number).toBe(1);
      expect(d.json.permissions.github).toBe(false);
      expect(d.json.github_links).toHaveLength(1);
      expect((await api(keith, 'GET', `/issues/${r2.json.ref}/github/state`)).json.message).toMatch(/disabled/);
    } finally {
      delete envPatch.GITHUB_APP_PRIVATE_KEY;
    }
  });

  it('tickets for unconnected apps work normally', async () => {
    const r = await api(keith, 'POST', '/issues', { company_id: co['SFR'], application_id: ap['Haqsetara'], type: 'bug', title: 'No GitHub', description: 'x' });
    const d = await api(keith, 'GET', `/issues/${r.json.ref}`);
    expect(d.json.issue.github_connected).toBe(false);
    const gh = await api(keith, 'POST', `/issues/${r.json.ref}/github/create`, { title: 'x', body: 'y' });
    expect(gh.status).toBe(400);
    expect(gh.json.code).toBe('github_not_connected');
    expect((await api(keith, 'POST', `/issues/${r.json.ref}/transition`, { action: 'start' })).status).toBe(200);
  });
});

describe('saving repositories before the GitHub App is set up', () => {
  it('saves the repository untested, and tickets offer no GitHub actions until credentials exist', async () => {
    const app = ap['Coordinatra'];
    const r = await api(rubiey, 'PUT', `/admin/applications/${app}/github`, { repo: 'Rubiey-Arsela/WeeklyBrief' });
    expect(r.status).toBe(200);
    expect(r.json.pending).toBe(true);
    const o = await api(rubiey, 'GET', '/admin/overview');
    expect(o.json.github_app_configured).toBe(false);
    expect(o.json.github.find((g: { application_id: number }) => g.application_id === app)).toMatchObject({ repo_owner: 'Rubiey-Arsela', repo_name: 'WeeklyBrief', enabled: 1, last_test_ok: 0 });
    const t = await api(rubiey, 'POST', '/issues', { company_id: co['Maida Vale'], application_id: app, type: 'bug', title: 'Pending GitHub', description: 'x' });
    const d = await api(rubiey, 'GET', `/issues/${t.json.ref}`);
    expect(d.json.permissions.github).toBe(false);
    expect(d.json.issue.github_connected).toBe(false);
    await api(rubiey, 'DELETE', `/admin/applications/${app}/github`);
  });
});
