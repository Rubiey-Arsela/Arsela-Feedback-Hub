import type { Context } from 'hono';
import type { Access } from './access';
import type { AppEnv } from './app';
import type { Env, IssueRow, UserRow } from './env';
import { HttpError, nowIso } from './util';

export async function getSettings(env: Env): Promise<Record<string, string>> {
  const rows = (await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()).results;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/**
 * Load an issue the current user may see. Anything outside their scope is reported as
 * "not found" so references to other companies' tickets reveal nothing.
 */
export async function loadIssue(c: Context<AppEnv>, ref: string): Promise<IssueRow> {
  const access = c.var.access;
  const issue = await c.env.DB.prepare(`SELECT * FROM issues i WHERE i.ref = ? AND ${access.scopeSql('i')}`)
    .bind(ref.toUpperCase(), ...access.scopeBinds())
    .first<IssueRow>();
  if (!issue || (issue.archived_at && !access.isAdmin)) throw new HttpError(404, 'Issue not found', 'not_found');
  return issue;
}

export function historyStmt(env: Env, issueId: number, userId: number, field: string, oldV: unknown, newV: unknown, note = '', at = nowIso()) {
  return env.DB.prepare('INSERT INTO issue_history (issue_id, user_id, field, old_value, new_value, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
    issueId,
    userId,
    field,
    oldV === null || oldV === undefined ? null : String(oldV),
    newV === null || newV === undefined ? null : String(newV),
    note,
    at,
  );
}

/** Does this user (not the requester) have any access to the company/app combination? */
export async function userHasScope(env: Env, userId: number, companyId: number, appId: number): Promise<boolean> {
  const r = await env.DB.prepare(
    `SELECT 1 AS ok FROM users u WHERE u.id = ? AND u.status <> 'deactivated'
     AND (u.is_admin = 1 OR EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id = u.id AND g.company_id = ? AND g.application_id = ?))`,
  )
    .bind(userId, companyId, appId)
    .first();
  return !!r;
}

export async function userHasRole(env: Env, userId: number, companyId: number, appId: number, roles: string[]): Promise<boolean> {
  const r = await env.DB.prepare(
    `SELECT 1 AS ok FROM users u WHERE u.id = ? AND u.status <> 'deactivated'
     AND (u.is_admin = 1 OR EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id = u.id AND g.company_id = ? AND g.application_id = ? AND g.role IN (${roles.map(() => '?').join(',')})))`,
  )
    .bind(userId, companyId, appId, ...roles)
    .first();
  return !!r;
}

export async function getUser(env: Env, id: number | null | undefined): Promise<UserRow | null> {
  if (!id) return null;
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
}

/**
 * Route a new ticket: primary owner if they can receive it, otherwise the secondary,
 * otherwise nobody (it appears in the admins' unassigned triage queue).
 */
export async function routeTicket(env: Env, companyId: number, appId: number): Promise<UserRow | null> {
  const app = await env.DB.prepare('SELECT primary_owner_id, secondary_owner_id FROM applications WHERE id = ?').bind(appId).first<{
    primary_owner_id: number | null;
    secondary_owner_id: number | null;
  }>();
  for (const id of [app?.primary_owner_id, app?.secondary_owner_id]) {
    if (id && (await userHasScope(env, id, companyId, appId))) return getUser(env, id);
  }
  return null;
}

/**
 * The developer a new ticket is assigned to: the application's default developer if they can
 * work on this company and application, otherwise the routed triage owner if they can.
 */
export async function defaultDeveloper(env: Env, companyId: number, appId: number, owner: UserRow | null): Promise<UserRow | null> {
  const app = await env.DB.prepare('SELECT default_developer_id FROM applications WHERE id = ?').bind(appId).first<{ default_developer_id: number | null }>();
  for (const id of [app?.default_developer_id, owner?.id]) {
    if (id && (await userHasRole(env, id, companyId, appId, ['developer', 'coordinator']))) return getUser(env, id);
  }
  return null;
}

/** Who may be the tester: a tester for this company and application, or the person who submitted the ticket. */
export async function canBeTester(env: Env, userId: number, issue: Pick<IssueRow, 'submitted_by_id' | 'company_id' | 'application_id'>): Promise<boolean> {
  if (userId === issue.submitted_by_id) {
    const u = await getUser(env, userId);
    return !!u && u.status !== 'deactivated';
  }
  return userHasRole(env, userId, issue.company_id, issue.application_id, ['tester']);
}

/** Users eligible to be assigned as developer/owner, or nominated as tester, for a combination. */
export async function eligiblePeople(env: Env, companyId: number, appId: number) {
  const q = (roles: string[]) =>
    env.DB.prepare(
      `SELECT DISTINCT u.id, u.display_name, u.email FROM users u
       WHERE u.status <> 'deactivated' AND (
         u.is_admin = 1
         OR EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id = u.id AND g.company_id = ? AND g.application_id = ? AND g.role IN (${roles.map(() => '?').join(',')}))
       ) ORDER BY u.display_name, u.email`,
    ).bind(companyId, appId, ...roles);
  const [devs, testers] = await env.DB.batch([q(['developer', 'coordinator']), q(['tester'])]);
  return { developers: devs.results as { id: number; display_name: string; email: string }[], testers: testers.results as { id: number; display_name: string; email: string }[] };
}

export function requirePerm(ok: boolean, what = 'perform this action') {
  if (!ok) throw new HttpError(403, `You do not have permission to ${what}.`, 'forbidden');
}

export function accessFor(c: Context<AppEnv>): Access {
  return c.var.access;
}
