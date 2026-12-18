import type { Env, IssueRow, Role, UserRow } from './env';

export interface Grant {
  company_id: number;
  application_id: number;
  role: Role;
}

/**
 * Everything the server knows about what the signed-in user may do.
 * Built from the database on every request; nothing comes from the browser.
 */
export class Access {
  readonly isAdmin: boolean;
  private byCombo = new Map<string, Set<Role>>();

  constructor(
    readonly user: UserRow,
    readonly grants: Grant[],
    readonly ownedApps: Set<number>,
  ) {
    this.isAdmin = user.is_admin === 1 && user.status === 'active' && !!user.idp_subject;
    for (const g of grants) {
      const k = `${g.company_id}:${g.application_id}`;
      if (!this.byCombo.has(k)) this.byCombo.set(k, new Set());
      this.byCombo.get(k)!.add(g.role);
    }
  }

  static async load(env: Env, user: UserRow): Promise<Access> {
    const [grants, owned] = await env.DB.batch([
      env.DB.prepare('SELECT company_id, application_id, role FROM access_grants WHERE user_id = ?').bind(user.id),
      env.DB.prepare('SELECT id FROM applications WHERE primary_owner_id = ? OR secondary_owner_id = ?').bind(user.id, user.id),
    ]);
    return new Access(user, (grants.results as unknown as Grant[]) ?? [], new Set(((owned.results as { id: number }[]) ?? []).map((r) => r.id)));
  }

  rolesFor(companyId: number, appId: number): Set<Role> {
    return this.byCombo.get(`${companyId}:${appId}`) ?? new Set();
  }

  has(companyId: number, appId: number, role: Role): boolean {
    return this.rolesFor(companyId, appId).has(role);
  }

  canView(companyId: number, appId: number): boolean {
    return this.isAdmin || this.rolesFor(companyId, appId).size > 0;
  }

  /** App owners triage within the company/app combinations they are authorised for. */
  isOwnerFor(companyId: number, appId: number): boolean {
    return this.ownedApps.has(appId) && this.rolesFor(companyId, appId).size > 0;
  }

  canTriage(companyId: number, appId: number): boolean {
    return this.isAdmin || this.has(companyId, appId, 'coordinator') || this.isOwnerFor(companyId, appId);
  }

  canCoordinate(companyId: number, appId: number): boolean {
    return this.isAdmin || this.has(companyId, appId, 'coordinator');
  }

  canReport(companyId: number, appId: number): boolean {
    return this.isAdmin || this.has(companyId, appId, 'reporter') || this.has(companyId, appId, 'coordinator');
  }

  /** SQL predicate restricting `issues i` to the user's scope. Always pair with `scopeBinds()`. */
  scopeSql(alias = 'i'): string {
    if (this.isAdmin) return '1=1';
    return `EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id = ? AND g.company_id = ${alias}.company_id AND g.application_id = ${alias}.application_id)`;
  }

  scopeBinds(): unknown[] {
    return this.isAdmin ? [] : [this.user.id];
  }

  // ----- Issue-level permissions -----

  isOwnReport(issue: IssueRow): boolean {
    return issue.submitted_by_id === this.user.id || issue.raised_by_user_id === this.user.id;
  }

  issuePermissions(issue: IssueRow) {
    const c = issue.company_id;
    const a = issue.application_id;
    const view = this.canView(c, a);
    const archived = !!issue.archived_at;
    const triage = view && this.canTriage(c, a);
    const coordinate = view && this.canCoordinate(c, a);
    const roles = this.rolesFor(c, a);
    const isAssignee = issue.assignee_id === this.user.id;
    const isTester = issue.tester_id === this.user.id;
    const staffRole = roles.has('developer') || roles.has('tester') || roles.has('coordinator');
    const comment = view && !archived && (this.isAdmin || triage || staffRole || (roles.has('reporter') && this.isOwnReport(issue)));
    const s = issue.status;
    return {
      view,
      comment,
      attach: comment,
      triage: triage && !archived && s !== 'closed',
      start: !archived && s === 'open' && (triage || (isAssignee && roles.has('developer'))),
      submitForTesting: !archived && s === 'in_progress' && (triage || (isAssignee && roles.has('developer'))),
      nominateTester: triage && !archived && s !== 'closed',
      // The nominated tester records the result: a tester, or the submitter testing their own ticket.
      recordTest: !archived && s === 'needs_testing' && (this.isAdmin || (isTester && (roles.has('tester') || issue.submitted_by_id === this.user.id))),
      close: coordinate && !archived && s !== 'closed',
      reopen: coordinate && !archived && s === 'closed',
      handoff: coordinate && !archived && s !== 'closed',
      // Admins can archive anything; submitters can withdraw (archive) and edit their own until it is closed.
      archive: !archived && (this.isAdmin || (view && this.isOwnReport(issue) && s !== 'closed')),
      edit: !archived && s !== 'closed' && (this.isAdmin || (view && this.isOwnReport(issue))),
      restore: this.isAdmin && archived,
      github: coordinate && !archived,
    };
  }
}

export type IssuePermissions = ReturnType<Access['issuePermissions']>;
