import { z } from 'zod';
import type { Context } from 'hono';
import { newRouter, type AppEnv } from '../app';
import type { IssueRow, UserRow } from '../env';
import { canBeTester, defaultDeveloper, eligiblePeople, getUser, historyStmt, loadIssue, requirePerm, routeTicket, userHasRole } from '../issues-lib';
import { githubConfigured } from '../github';
import { dispatchPending, handoffJobs, jobStatements, newIssueJobs, reporterUpdateJobs, STATUS_LABEL, type Job } from '../notify';
import { HttpError, normEmail, nowIso, randomToken, todayIso } from '../util';

export const issueRoutes = newRouter();

const text = (max: number) => z.string().trim().max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new HttpError(400, `${first.path.join('.') || 'input'}: ${first.message}`, 'validation');
  }
  return r.data;
}

async function body(c: { req: { json: () => Promise<unknown> } }) {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, 'Expected a JSON body', 'validation');
  }
}

/**
 * Optimistic concurrency inside a D1 batch (which is a single transaction): this statement raises an
 * error, rolling back the whole batch, if the issue's status or update time changed since we read it.
 */
function statusGuard(env: import('../env').Env, issue: IssueRow) {
  return env.DB.prepare(`SELECT CASE WHEN (SELECT status || '|' || updated_at FROM issues WHERE id = ?) <> ? THEN json('fh_conflict') END`).bind(issue.id, `${issue.status}|${issue.updated_at}`);
}
const isGuardFailure = (e: unknown) => /malformed JSON|fh_conflict/i.test(String(e));

/** Commit statements + notification jobs atomically, then send after the commit. */
async function commit(c: Context<AppEnv>, stmts: D1PreparedStatement[], jobs: Job[] = []) {
  await c.env.DB.batch([...stmts, ...jobStatements(c.env, jobs)]);
  if (jobs.length) c.executionCtx.waitUntil(dispatchPending(c.env).catch((e) => console.error('dispatch', e)));
}

const LIST_SELECT = `SELECT i.id, i.ref, i.type, i.title, i.area, i.status, i.priority, i.target_date, i.created_at, i.updated_at, i.archived_at,
  i.company_id, i.application_id, i.assignee_id, i.tester_id, i.triage_owner_id,
  c.name AS company_name, a.name AS app_name, ua.display_name AS assignee_name, ua.email AS assignee_email,
  ut.display_name AS tester_name, uo.display_name AS triage_owner_name,
  us.display_name AS submitted_by_name, us.email AS submitted_by_email, i.raised_by_name, i.raised_by_email
  FROM issues i JOIN companies c ON c.id = i.company_id JOIN applications a ON a.id = i.application_id
  JOIN users us ON us.id = i.submitted_by_id
  LEFT JOIN users ua ON ua.id = i.assignee_id LEFT JOIN users ut ON ut.id = i.tester_id LEFT JOIN users uo ON uo.id = i.triage_owner_id`;

const intOrNull = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);

// ---------- Queue ----------
issueRoutes.get('/', async (c) => {
  const access = c.var.access;
  const q = c.req.query();
  const where: string[] = [access.scopeSql('i')];
  const binds: unknown[] = [...access.scopeBinds()];
  if (!(access.isAdmin && q.include_archived === '1')) where.push('i.archived_at IS NULL');
  const company = intOrNull(q.company);
  const app = intOrNull(q.app);
  if (company) (where.push('i.company_id = ?'), binds.push(company));
  if (app) (where.push('i.application_id = ?'), binds.push(app));
  if (q.type === 'bug' || q.type === 'feature') (where.push('i.type = ?'), binds.push(q.type));
  if (q.status === 'active') where.push(`i.status <> 'closed'`);
  else if (q.status && STATUS_LABEL[q.status]) (where.push('i.status = ?'), binds.push(q.status));
  if (q.priority === 'none') where.push('i.priority IS NULL');
  else if (['low', 'medium', 'high', 'critical'].includes(q.priority ?? '')) (where.push('i.priority = ?'), binds.push(q.priority));
  if (q.assignee === 'unassigned') where.push('i.assignee_id IS NULL');
  else if (q.assignee === 'me') (where.push('i.assignee_id = ?'), binds.push(access.user.id));
  else if (intOrNull(q.assignee)) (where.push('i.assignee_id = ?'), binds.push(Number(q.assignee)));
  const today = todayIso();
  switch (q.view) {
    case 'mine':
      where.push(`i.assignee_id = ? AND i.status <> 'closed'`);
      binds.push(access.user.id);
      break;
    case 'tests':
      where.push(`i.tester_id = ? AND i.status = 'needs_testing'`);
      binds.push(access.user.id);
      break;
    case 'overdue':
      where.push(`i.target_date IS NOT NULL AND i.target_date < ? AND i.status <> 'closed' AND i.archived_at IS NULL`);
      binds.push(today);
      break;
    case 'triage':
      where.push(`i.triage_owner_id = ? AND i.status = 'open'`);
      binds.push(access.user.id);
      break;
    case 'unrouted':
      where.push(`i.triage_owner_id IS NULL AND i.status <> 'closed'`);
      break;
    case 'critical':
      where.push(`i.priority = 'critical' AND i.status <> 'closed'`);
      break;
  }
  if (q.q && q.q.trim()) {
    const term = q.q.trim().slice(0, 100);
    const like = `%${term.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    where.push(`(i.ref = ? OR i.ref LIKE ? ESCAPE '\\' OR i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\')`);
    binds.push(term.toUpperCase(), like, like, like);
  }
  const order =
    q.sort === 'target'
      ? 'i.target_date IS NULL, i.target_date ASC, i.updated_at DESC'
      : q.sort === 'created'
        ? 'i.created_at DESC'
        : q.sort === 'priority'
          ? `CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, i.updated_at DESC`
          : 'i.updated_at DESC';
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
  const offset = Math.max(0, Number(q.offset) || 0);
  const whereSql = where.join(' AND ');
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${LIST_SELECT} WHERE ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${whereSql}`).bind(...binds),
  ]);
  const items = (rows.results as (IssueRow & Record<string, unknown>)[]).map((r) => ({
    ...r,
    overdue: !!r.target_date && r.target_date < today && r.status !== 'closed' && !r.archived_at,
  }));
  return c.json({ items, total: (total.results[0] as { n: number }).n, limit, offset });
});

// ---------- Dashboard ----------
issueRoutes.get('/dashboard', async (c) => {
  const access = c.var.access;
  const where = [access.scopeSql('i'), 'i.archived_at IS NULL'];
  const binds: unknown[] = [...access.scopeBinds()];
  const company = intOrNull(c.req.query('company'));
  const app = intOrNull(c.req.query('app'));
  if (company) (where.push('i.company_id = ?'), binds.push(company));
  if (app) (where.push('i.application_id = ?'), binds.push(app));
  const r = await c.env.DB.prepare(
    `SELECT
       SUM(i.type = 'bug') AS bugs,
       SUM(i.type = 'feature') AS features,
       SUM(i.status = 'open') AS open,
       SUM(i.status = 'in_progress') AS in_progress,
       SUM(i.status = 'needs_testing') AS needs_testing,
       SUM(i.status = 'testing_complete') AS testing_complete,
       SUM(i.status = 'closed') AS closed,
       SUM(i.priority = 'critical' AND i.status <> 'closed') AS critical,
       SUM(i.target_date IS NOT NULL AND i.target_date < ? AND i.status <> 'closed') AS overdue,
       SUM(i.triage_owner_id IS NULL AND i.status <> 'closed') AS unrouted,
       COUNT(*) AS total
     FROM issues i WHERE ${where.join(' AND ')}`,
  )
    .bind(todayIso(), ...binds)
    .first<Record<string, number | null>>();
  const counts = Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, v ?? 0]));
  return c.json({ counts });
});

// ---------- Create (quick-log) ----------
const createSchema = z.object({
  company_id: z.number().int().positive(),
  application_id: z.number().int().positive(),
  type: z.enum(['bug', 'feature']),
  priority: z.enum(['low', 'medium', 'high', 'critical']).nullable().optional(),
  title: text(200).min(3, 'Title is required'),
  description: text(5000).min(1, 'Description is required'),
  area: text(200).optional().default(''),
  steps: text(5000).optional().default(''),
  expected: text(2000).optional().default(''),
  actual: text(2000).optional().default(''),
  environment: text(500).optional().default(''),
  benefit: text(2000).optional().default(''),
  raised_by_name: text(200).optional().default(''),
  raised_by_email: z.union([z.literal(''), z.email().max(254)]).optional().default(''),
  intake_channel: z.enum(['direct', 'email', 'whatsapp', 'teams', 'phone', 'in_person', 'other']).optional().default('direct'),
});

issueRoutes.post('/', async (c) => {
  const access = c.var.access;
  const input = parse(createSchema, await body(c));
  const combo = await c.env.DB.prepare(
    `SELECT c.name AS company_name, a.name AS app_name FROM company_applications ca
     JOIN companies c ON c.id = ca.company_id JOIN applications a ON a.id = ca.application_id
     WHERE ca.company_id = ? AND ca.application_id = ? AND ca.active = 1 AND c.active = 1 AND a.active = 1`,
  )
    .bind(input.company_id, input.application_id)
    .first<{ company_name: string; app_name: string }>();
  if (!combo || !access.canReport(input.company_id, input.application_id)) {
    throw new HttpError(403, 'You cannot log feedback for that company and application.', 'forbidden');
  }
  const raisedEmail = normEmail(input.raised_by_email);
  const raisedUser = raisedEmail ? await c.env.DB.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').bind(raisedEmail).first<{ id: number }>() : null;
  const owner = await routeTicket(c.env, input.company_id, input.application_id);
  const developer = await defaultDeveloper(c.env, input.company_id, input.application_id, owner);

  for (let attempt = 0; attempt < 5; attempt++) {
    const seq = await c.env.DB.prepare(`SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'issues'), 0) + 1 AS next`).first<{ next: number }>();
    const id = seq!.next + attempt;
    const ref = `FH-${String(id).padStart(5, '0')}`;
    const now = nowIso();
    const stmts = [
      c.env.DB.prepare(
        `INSERT INTO issues (id, ref, company_id, application_id, type, title, description, area, steps, expected, actual, environment, benefit,
           status, priority, triage_owner_id, assignee_id, tester_id, submitted_by_id, raised_by_name, raised_by_email, raised_by_user_id, intake_channel, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        ref,
        input.company_id,
        input.application_id,
        input.type,
        input.title,
        input.description,
        input.area,
        input.type === 'bug' ? input.steps : '',
        input.type === 'bug' ? input.expected : '',
        input.type === 'bug' ? input.actual : '',
        input.environment,
        input.type === 'feature' ? input.benefit : '',
        input.priority ?? null,
        owner?.id ?? null,
        developer?.id ?? null,
        access.user.id, // the submitter tests the fix by default
        access.user.id,
        input.raised_by_name,
        raisedEmail,
        raisedUser?.id ?? null,
        input.intake_channel,
        now,
        now,
      ),
      historyStmt(c.env, id, access.user.id, 'created', null, 'open', owner ? `Routed to ${owner.display_name || owner.email}` : 'No eligible owner: in admins’ unassigned queue', now),
      ...(developer ? [historyStmt(c.env, id, access.user.id, 'assignee', null, developer.display_name || developer.email, 'Assigned automatically', now)] : []),
      historyStmt(c.env, id, access.user.id, 'tester', null, access.user.display_name || access.user.email, 'Assigned automatically (submitter)', now),
    ];
    const jobs = await newIssueJobs(c.env, { id, ref, title: input.title, type: input.type, appName: combo.app_name, companyName: combo.company_name }, owner, developer);
    try {
      await commit(c, stmts, jobs);
      return c.json({ ref, id }, 201);
    } catch (e) {
      if (String(e).includes('UNIQUE') && attempt < 4) continue;
      throw e;
    }
  }
  throw new HttpError(503, 'Could not allocate a reference, please retry', 'busy');
});

// ---------- Detail ----------
issueRoutes.get('/:ref', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  const db = c.env.DB;
  const id = issue.id;
  const [meta, comments, history, attachments, submissions, tests, closures, ghLinks] = await db.batch([
    db.prepare(
      `SELECT c.name AS company_name, a.name AS app_name, a.secondary_owner_id, a.primary_owner_id,
        us.display_name AS submitted_by_name, us.email AS submitted_by_email,
        ua.display_name AS assignee_name, ut.display_name AS tester_name, uo.display_name AS triage_owner_name,
        (SELECT 1 FROM app_github g WHERE g.application_id = a.id AND g.enabled = 1) AS github_connected
       FROM issues i JOIN companies c ON c.id = i.company_id JOIN applications a ON a.id = i.application_id
       JOIN users us ON us.id = i.submitted_by_id LEFT JOIN users ua ON ua.id = i.assignee_id
       LEFT JOIN users ut ON ut.id = i.tester_id LEFT JOIN users uo ON uo.id = i.triage_owner_id WHERE i.id = ?`,
    ).bind(id),
    db.prepare(`SELECT ic.id, ic.body, ic.created_at, u.display_name AS author_name, u.email AS author_email FROM issue_comments ic JOIN users u ON u.id = ic.user_id WHERE ic.issue_id = ? ORDER BY ic.id`).bind(id),
    db.prepare(`SELECT h.id, h.field, h.old_value, h.new_value, h.note, h.created_at, u.display_name AS user_name, u.email AS user_email FROM issue_history h JOIN users u ON u.id = h.user_id WHERE h.issue_id = ? ORDER BY h.id`).bind(id),
    db.prepare(`SELECT a.id, a.filename, a.content_type, a.size_bytes, a.created_at, u.display_name AS uploaded_by_name FROM attachments a JOIN users u ON u.id = a.uploaded_by_id WHERE a.issue_id = ? AND a.deleted_at IS NULL ORDER BY a.id`).bind(id),
    db.prepare(`SELECT s.id, s.what_changed, s.where_to_test, s.created_at, u.display_name AS user_name FROM test_submissions s JOIN users u ON u.id = s.user_id WHERE s.issue_id = ? ORDER BY s.id`).bind(id),
    db.prepare(`SELECT t.id, t.result, t.notes, t.tested_at, t.created_at, ut.display_name AS tester_name, ur.display_name AS recorded_by_name FROM test_results t JOIN users ut ON ut.id = t.tester_id JOIN users ur ON ur.id = t.recorded_by_id WHERE t.issue_id = ? ORDER BY t.id`).bind(id),
    db.prepare(`SELECT r.id, r.reason, r.note, r.duplicate_of_id, r.closed_at, r.reopen_reason, r.reopened_at, uc.display_name AS closed_by_name, ur.display_name AS reopened_by_name FROM closure_records r JOIN users uc ON uc.id = r.closed_by_id LEFT JOIN users ur ON ur.id = r.reopened_by_id WHERE r.issue_id = ? ORDER BY r.id`).bind(id),
    db.prepare(`SELECT l.repo, l.issue_number, l.url, l.action, l.created_at, u.display_name AS user_name FROM issue_github_links l JOIN users u ON u.id = l.user_id WHERE l.issue_id = ? ORDER BY l.id`).bind(id),
  ]);
  const m = meta.results[0] as Record<string, unknown>;

  // Duplicate links are only shown when the user can access both records.
  const visibleRef = async (otherId: number | null) => {
    if (!otherId) return null;
    const r = await db.prepare(`SELECT i.ref, i.title FROM issues i WHERE i.id = ? AND (i.archived_at IS NULL OR ?) AND ${access.scopeSql('i')}`)
      .bind(otherId, access.isAdmin ? 1 : 0, ...access.scopeBinds())
      .first<{ ref: string; title: string }>();
    return r ?? null;
  };
  const duplicateOf = await visibleRef(issue.duplicate_of_id);
  const dupsRows = (
    await db.prepare(`SELECT i.ref, i.title FROM issues i WHERE i.duplicate_of_id = ? AND i.archived_at IS NULL AND ${access.scopeSql('i')}`).bind(id, ...access.scopeBinds()).all<{ ref: string; title: string }>()
  ).results;
  const closureRows = await Promise.all(
    (closures.results as { duplicate_of_id: number | null }[]).map(async ({ duplicate_of_id, ...r }) => ({ ...r, duplicate_of: await visibleRef(duplicate_of_id) })),
  );
  const perms = access.issuePermissions(issue);
  const { github_create_state: _s, github_create_started_at: _t, raised_by_user_id: _r, duplicate_of_id: _d, ...pub } = issue;
  return c.json({
    issue: {
      ...pub,
      company_name: m.company_name,
      app_name: m.app_name,
      submitted_by_name: m.submitted_by_name,
      submitted_by_email: m.submitted_by_email,
      assignee_name: m.assignee_name,
      tester_name: m.tester_name,
      triage_owner_name: m.triage_owner_name,
      has_secondary_owner: !!m.secondary_owner_id,
      github_connected: !!m.github_connected && githubConfigured(c.env),
      duplicate_of: duplicateOf,
      duplicates: dupsRows,
      overdue: !!issue.target_date && issue.target_date < todayIso() && issue.status !== 'closed' && !issue.archived_at,
    },
    comments: comments.results,
    history: history.results,
    attachments: attachments.results,
    submissions: submissions.results,
    tests: tests.results,
    closures: closureRows,
    github_links: ghLinks.results,
    permissions: { ...perms, github: perms.github && !!m.github_connected && githubConfigured(c.env) },
    is_own: access.isOwnReport(issue),
  });
});

issueRoutes.get('/:ref/people', async (c) => {
  const issue = await loadIssue(c, c.req.param('ref'));
  const p = c.var.access.issuePermissions(issue);
  requirePerm(p.triage || p.nominateTester, 'assign people to this issue');
  const people = await eligiblePeople(c.env, issue.company_id, issue.application_id);
  // The submitter can always test their own ticket.
  if (!people.testers.some((u) => u.id === issue.submitted_by_id)) {
    const s = await getUser(c.env, issue.submitted_by_id);
    if (s && s.status !== 'deactivated') people.testers.unshift({ id: s.id, display_name: s.display_name, email: s.email });
  }
  return c.json(people);
});

// ---------- Triage ----------
const triageSchema = z.object({
  priority: z.enum(['low', 'medium', 'high', 'critical']).nullable().optional(),
  assignee_id: z.number().int().positive().nullable().optional(),
  tester_id: z.number().int().positive().nullable().optional(),
  target_date: dateStr.nullable().optional(),
});

issueRoutes.patch('/:ref', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  const input = parse(triageSchema, await body(c));
  const perms = access.issuePermissions(issue);
  const changes: [string, unknown, unknown][] = [];
  const sets: string[] = [];
  const binds: unknown[] = [];
  const nameOf = async (id: number | null | undefined) => {
    const u = await getUser(c.env, id ?? null);
    return u ? u.display_name || u.email : null;
  };
  if (input.priority !== undefined && input.priority !== issue.priority) {
    requirePerm(perms.triage, 'set priority');
    changes.push(['priority', issue.priority, input.priority]);
    sets.push('priority = ?');
    binds.push(input.priority);
  }
  if (input.target_date !== undefined && input.target_date !== issue.target_date) {
    requirePerm(perms.triage, 'set the target date');
    changes.push(['target_date', issue.target_date, input.target_date]);
    sets.push('target_date = ?');
    binds.push(input.target_date);
  }
  if (input.assignee_id !== undefined && input.assignee_id !== issue.assignee_id) {
    requirePerm(perms.triage, 'assign a developer');
    if (input.assignee_id && !(await userHasRole(c.env, input.assignee_id, issue.company_id, issue.application_id, ['developer', 'coordinator']))) {
      throw new HttpError(400, 'That person is not a developer for this company and application.', 'validation');
    }
    changes.push(['assignee', await nameOf(issue.assignee_id), await nameOf(input.assignee_id)]);
    sets.push('assignee_id = ?');
    binds.push(input.assignee_id);
  }
  if (input.tester_id !== undefined && input.tester_id !== issue.tester_id) {
    requirePerm(perms.nominateTester, 'nominate a tester');
    if (input.tester_id && !(await canBeTester(c.env, input.tester_id, issue))) {
      throw new HttpError(400, 'That person is not a tester for this company and application.', 'validation');
    }
    changes.push(['tester', await nameOf(issue.tester_id), await nameOf(input.tester_id)]);
    sets.push('tester_id = ?');
    binds.push(input.tester_id);
  }
  if (!sets.length) return c.json({ ok: true, changed: 0 });
  const now = nowIso();
  await commit(c, [
    c.env.DB.prepare(`UPDATE issues SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...binds, now, issue.id),
    ...changes.map(([f, o, n]) => historyStmt(c.env, issue.id, access.user.id, f, o, n, '', now)),
  ]);
  return c.json({ ok: true, changed: changes.length });
});

// ---------- Workflow transitions ----------
const transitionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({
    action: z.literal('submit_testing'),
    what_changed: text(4000).min(1, 'Describe what changed'),
    where_to_test: text(2000).min(1, 'Say where to test it'),
    tester_id: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal('test_result'),
    result: z.enum(['pass', 'fail']),
    notes: text(4000).min(1, 'Record what was tested and the outcome'),
    tested_at: dateStr.optional(),
  }),
  z.object({
    action: z.literal('close'),
    reason: z.enum(['verified', 'duplicate', 'deferred', 'declined', 'cannot_reproduce']),
    note: text(4000).optional().default(''),
    duplicate_of_ref: text(20).optional(),
  }),
  z.object({ action: z.literal('reopen'), reason: text(2000).min(1, 'A reason is required to reopen') }),
]);

const CLOSE_LABEL: Record<string, string> = {
  verified: 'Verified',
  duplicate: 'Duplicate',
  deferred: 'Deferred',
  declined: 'Declined',
  cannot_reproduce: 'Cannot reproduce',
};

issueRoutes.post('/:ref/transition', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  const input = parse(transitionSchema, await body(c));
  const p = access.issuePermissions(issue);
  const db = c.env.DB;
  const now = nowIso();
  const uid = access.user.id;
  const eventId = randomToken(9);
  const stmts: D1PreparedStatement[] = [];
  const guard = (to: string, extra = '', extraBinds: unknown[] = []) =>
    db.prepare(`UPDATE issues SET status = ?, updated_at = ?${extra} WHERE id = ?`).bind(to, now, ...extraBinds, issue.id);
  let newStatus = issue.status as string;
  let note = '';
  let kind: 'status' | 'closed' = 'status';

  switch (input.action) {
    case 'start':
      requirePerm(p.start, 'start work on this issue');
      newStatus = 'in_progress';
      stmts.push(guard(newStatus));
      break;
    case 'submit_testing': {
      requirePerm(p.submitForTesting, 'submit this issue for testing');
      newStatus = 'needs_testing';
      note = `What changed: ${input.what_changed}\nWhere to test: ${input.where_to_test}`;
      if (input.tester_id && input.tester_id !== issue.tester_id) {
        requirePerm(p.nominateTester, 'nominate a tester');
        if (!(await canBeTester(c.env, input.tester_id, issue))) throw new HttpError(400, 'That person is not a tester for this company and application.', 'validation');
        const t = await getUser(c.env, input.tester_id);
        stmts.push(guard(newStatus, ', tester_id = ?', [input.tester_id]));
        stmts.push(historyStmt(c.env, issue.id, uid, 'tester', null, t?.display_name || t?.email, '', now));
      } else stmts.push(guard(newStatus));
      stmts.push(db.prepare('INSERT INTO test_submissions (issue_id, user_id, what_changed, where_to_test, created_at) VALUES (?, ?, ?, ?, ?)').bind(issue.id, uid, input.what_changed, input.where_to_test, now));
      break;
    }
    case 'test_result': {
      requirePerm(p.recordTest, 'record a test result for this issue');
      const testerId = issue.tester_id ?? uid;
      newStatus = input.result === 'pass' ? 'testing_complete' : 'in_progress';
      note = input.result === 'pass' ? `Test passed: ${input.notes}` : `Test failed: ${input.notes}`;
      stmts.push(guard(newStatus));
      stmts.push(
        db.prepare('INSERT INTO test_results (issue_id, tester_id, recorded_by_id, result, notes, tested_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
          issue.id,
          testerId,
          uid,
          input.result,
          input.notes,
          input.tested_at ?? now.slice(0, 10),
          now,
        ),
      );
      break;
    }
    case 'close': {
      requirePerm(p.close, 'close this issue');
      if (input.reason === 'verified' && issue.status !== 'testing_complete') throw new HttpError(400, 'Only issues with Testing Complete can be closed as verified. Use another reason, or complete testing first.', 'validation');
      let dupId: number | null = null;
      if (input.reason === 'duplicate') {
        if (!input.duplicate_of_ref) throw new HttpError(400, 'Give the reference of the original issue.', 'validation');
        const orig = await db.prepare(`SELECT i.id FROM issues i WHERE i.ref = ? AND i.archived_at IS NULL AND ${access.scopeSql('i')}`).bind(input.duplicate_of_ref.toUpperCase(), ...access.scopeBinds()).first<{ id: number }>();
        if (!orig || orig.id === issue.id) throw new HttpError(400, 'Original issue not found.', 'validation');
        dupId = orig.id;
      }
      newStatus = 'closed';
      kind = 'closed';
      note = `Closed (${CLOSE_LABEL[input.reason]})${input.note ? `: ${input.note}` : ''}`;
      stmts.push(guard('closed', ', close_reason = ?, close_note = ?, duplicate_of_id = ?, closed_at = ?', [input.reason, input.note, dupId, now]));
      stmts.push(db.prepare('INSERT INTO closure_records (issue_id, closed_by_id, reason, note, duplicate_of_id, closed_at) VALUES (?, ?, ?, ?, ?, ?)').bind(issue.id, uid, input.reason, input.note, dupId, now));
      break;
    }
    case 'reopen':
      requirePerm(p.reopen, 'reopen this issue');
      newStatus = 'open';
      note = `Reopened: ${input.reason}`;
      stmts.push(guard('open', ', close_reason = NULL, close_note = \'\', duplicate_of_id = NULL, closed_at = NULL'));
      stmts.push(
        db.prepare(`UPDATE closure_records SET reopened_by_id = ?, reopen_reason = ?, reopened_at = ? WHERE id = (SELECT MAX(id) FROM closure_records WHERE issue_id = ?)`).bind(uid, input.reason, now, issue.id),
      );
      break;
  }
  stmts.push(historyStmt(c.env, issue.id, uid, 'status', issue.status, newStatus, note, now));
  const detail = kind === 'closed' ? `${issue.ref} has been closed.\n\n${note}` : `${issue.ref} moved from ${STATUS_LABEL[issue.status]} to ${STATUS_LABEL[newStatus]}.${note ? `\n\n${note}` : ''}`;
  const jobs = await reporterUpdateJobs(c.env, issue, uid, eventId, kind, detail);
  try {
    await commit(c, [statusGuard(c.env, issue), ...stmts], jobs);
  } catch (e) {
    if (isGuardFailure(e)) throw new HttpError(409, 'This issue was changed by someone else. Refresh and try again.', 'conflict');
    throw e;
  }
  return c.json({ ok: true, status: newStatus });
});

// ---------- Handoff to secondary ----------
issueRoutes.post('/:ref/handoff', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).handoff, 'hand off this issue');
  const app = await c.env.DB.prepare('SELECT secondary_owner_id FROM applications WHERE id = ?').bind(issue.application_id).first<{ secondary_owner_id: number | null }>();
  const secondary = await getUser(c.env, app?.secondary_owner_id);
  if (!secondary || secondary.status === 'deactivated' || !(await userHasRole(c.env, secondary.id, issue.company_id, issue.application_id, ['reporter', 'developer', 'tester', 'coordinator', 'viewer']))) {
    throw new HttpError(400, 'This application has no secondary owner who can receive the ticket.', 'validation');
  }
  if (issue.triage_owner_id === secondary.id) throw new HttpError(400, 'The ticket is already with the secondary owner.', 'validation');
  const prev = await getUser(c.env, issue.triage_owner_id);
  const now = nowIso();
  const eventId = randomToken(9);
  await commit(
    c,
    [
      c.env.DB.prepare('UPDATE issues SET triage_owner_id = ?, updated_at = ? WHERE id = ?').bind(secondary.id, now, issue.id),
      historyStmt(c.env, issue.id, access.user.id, 'triage_owner', prev ? prev.display_name || prev.email : null, secondary.display_name || secondary.email, 'Handed off to secondary owner', now),
    ],
    await handoffJobs(c.env, issue, secondary, eventId),
  );
  return c.json({ ok: true });
});

// ---------- Comments ----------
issueRoutes.post('/:ref/comments', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).comment, 'comment on this issue');
  const { body: text_ } = parse(z.object({ body: text(5000).min(1, 'Comment cannot be empty') }), await body(c));
  const now = nowIso();
  const eventId = randomToken(9);
  const who = access.user.display_name || access.user.email;
  await commit(
    c,
    [
      c.env.DB.prepare('INSERT INTO issue_comments (issue_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').bind(issue.id, access.user.id, text_, now),
      c.env.DB.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').bind(now, issue.id),
    ],
    await reporterUpdateJobs(c.env, issue, access.user.id, eventId, 'comment', `${who} posted an update on ${issue.ref}:\n\n${text_}`),
  );
  return c.json({ ok: true }, 201);
});

// ---------- Edit own ticket ----------
const EDITABLE = ['type', 'title', 'description', 'area', 'steps', 'expected', 'actual', 'environment', 'benefit'] as const;
const editSchema = z.object({
  type: z.enum(['bug', 'feature']).optional(),
  title: text(200).min(3, 'Title is required').optional(),
  description: text(5000).min(1, 'Description is required').optional(),
  area: text(200).optional(),
  steps: text(5000).optional(),
  expected: text(2000).optional(),
  actual: text(2000).optional(),
  environment: text(500).optional(),
  benefit: text(2000).optional(),
});

issueRoutes.patch('/:ref/content', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).edit, 'edit this ticket');
  const input = parse(editSchema, await body(c));
  const type = input.type ?? issue.type;
  // Bug-only and feature-only fields are cleared when the type changes, as on create.
  const next: Record<string, string> = {};
  for (const f of EDITABLE) next[f] = (input[f] ?? (issue as any)[f] ?? '') as string;
  next.type = type;
  if (type === 'feature') next.steps = next.expected = next.actual = '';
  if (type === 'bug') next.benefit = '';
  const changed = EDITABLE.filter((f) => next[f] !== ((issue as any)[f] ?? ''));
  if (!changed.length) return c.json({ ok: true, changed: 0 });
  const now = nowIso();
  const short = (v: string) => (v.length > 300 ? v.slice(0, 300) + '…' : v);
  await commit(c, [
    c.env.DB.prepare(`UPDATE issues SET ${changed.map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...changed.map((f) => next[f]), now, issue.id),
    ...changed.map((f) => historyStmt(c.env, issue.id, access.user.id, `edit:${f}`, short((issue as any)[f] ?? ''), short(next[f]), '', now)),
  ]);
  return c.json({ ok: true, changed: changed.length });
});

// ---------- Archive ("delete") and restore ----------
issueRoutes.post('/:ref/archive', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).archive, 'delete this ticket');
  const { reason } = parse(z.object({ reason: text(1000).optional().default('') }), await body(c));
  if (access.isAdmin && !access.isOwnReport(issue) && !reason.trim()) throw new HttpError(400, 'A reason is required', 'validation');
  const why = reason.trim() || 'Deleted by the person who submitted it';
  const now = nowIso();
  await commit(c, [
    c.env.DB.prepare('UPDATE issues SET archived_at = ?, archived_by_id = ?, archive_reason = ?, updated_at = ? WHERE id = ?').bind(now, access.user.id, why, now, issue.id),
    historyStmt(c.env, issue.id, access.user.id, 'archived', null, 'archived', why, now),
  ]);
  return c.json({ ok: true });
});

issueRoutes.post('/:ref/restore', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).restore, 'restore this ticket');
  const now = nowIso();
  await commit(c, [
    c.env.DB.prepare("UPDATE issues SET archived_at = NULL, archived_by_id = NULL, archive_reason = '', updated_at = ? WHERE id = ?").bind(now, issue.id),
    historyStmt(c.env, issue.id, access.user.id, 'restored', 'archived', null, '', now),
  ]);
  return c.json({ ok: true });
});

export type { UserRow };
