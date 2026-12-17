import { z } from 'zod';
import type { Context } from 'hono';
import { newRouter, type AppEnv } from '../app';
import { createIssue, findIssueByRef, getIssue, GitHubError, type GhIssue, type RepoConn } from '../github';
import { historyStmt, loadIssue, requirePerm } from '../issues-lib';
import type { IssueRow } from '../env';
import { HttpError, nowIso } from '../util';

export const githubIssueRoutes = newRouter();

async function connFor(env: import('../env').Env, appId: number): Promise<RepoConn> {
  const conn = await env.DB.prepare('SELECT repo_owner, repo_name, installation_id FROM app_github WHERE application_id = ? AND enabled = 1').bind(appId).first<RepoConn>();
  if (!conn) throw new HttpError(400, 'This application is not connected to a GitHub repository.', 'github_not_connected');
  return conn;
}

const ghErr = (e: unknown) => {
  if (e instanceof GitHubError) return new HttpError(502, e.message, 'github_error');
  return e;
};

async function storeLink(c: Context<AppEnv>, issue: IssueRow, conn: RepoConn, gi: GhIssue, action: 'created' | 'linked') {
  const repo = `${conn.repo_owner}/${conn.repo_name}`;
  const now = nowIso();
  const uid = c.var.access.user.id;
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE issues SET github_repo = ?, github_issue_number = ?, github_issue_url = ?, github_create_state = 'done', updated_at = ? WHERE id = ?`).bind(repo, gi.number, gi.html_url, now, issue.id),
    c.env.DB.prepare('INSERT INTO issue_github_links (issue_id, repo, issue_number, url, action, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(issue.id, repo, gi.number, gi.html_url, action, uid, now),
    historyStmt(c.env, issue.id, uid, 'github', issue.github_issue_url, gi.html_url, action === 'created' ? 'GitHub issue created' : 'Existing GitHub issue linked', now),
  ]);
}

githubIssueRoutes.post('/:ref/github/create', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).github, 'create GitHub issues for this ticket');
  const input = z.object({ title: z.string().trim().min(1).max(200), body: z.string().trim().max(8000) }).safeParse(await c.req.json().catch(() => null));
  if (!input.success) throw new HttpError(400, 'A reviewed title and description are required.', 'validation');
  const conn = await connFor(c.env, issue.application_id);

  // Already linked: repeated clicks return the existing issue.
  if (issue.github_issue_number) return c.json({ ok: true, number: issue.github_issue_number, url: issue.github_issue_url, existing: true });

  // Claim the create atomically. A stale or uncertain previous attempt may be retried, after a lookup.
  const now = nowIso();
  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString();
  const claim = await c.env.DB.prepare(
    `UPDATE issues SET github_create_state = 'creating', github_create_started_at = ?
     WHERE id = ? AND github_issue_number IS NULL
       AND (github_create_state IS NULL OR github_create_state = 'unknown' OR (github_create_state = 'creating' AND github_create_started_at < ?))
     RETURNING github_create_state`,
  )
    .bind(now, issue.id, staleBefore)
    .first();
  if (!claim) throw new HttpError(409, 'A GitHub issue is already being created for this ticket. Refresh in a moment.', 'in_progress');

  try {
    if (issue.github_create_state === 'unknown' || issue.github_create_state === 'creating') {
      const found = await findIssueByRef(c.env, conn, issue.ref);
      if (found) {
        await storeLink(c, issue, conn, found, 'created');
        return c.json({ ok: true, number: found.number, url: found.html_url, existing: true });
      }
    }
    // Only the approved title, description and the Feedback Hub reference are sent.
    const gi = await createIssue(c.env, conn, `[${issue.ref}] ${input.data.title}`, `${input.data.body}\n\n---\nFeedback Hub reference: ${issue.ref}`);
    await storeLink(c, issue, conn, gi, 'created');
    return c.json({ ok: true, number: gi.number, url: gi.html_url, existing: false }, 201);
  } catch (e) {
    const uncertain = e instanceof GitHubError ? e.uncertain : true;
    await c.env.DB.prepare(`UPDATE issues SET github_create_state = ? WHERE id = ? AND github_issue_number IS NULL`).bind(uncertain ? 'unknown' : null, issue.id).run();
    throw ghErr(e);
  }
});

githubIssueRoutes.post('/:ref/github/link', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).github, 'link GitHub issues to this ticket');
  const input = z.object({ number: z.number().int().positive() }).safeParse(await c.req.json().catch(() => null));
  if (!input.success) throw new HttpError(400, 'Give the GitHub issue number.', 'validation');
  const conn = await connFor(c.env, issue.application_id);
  let gi: GhIssue;
  try {
    gi = await getIssue(c.env, conn, input.data.number);
  } catch (e) {
    throw ghErr(e);
  }
  if (gi.pull_request) throw new HttpError(400, 'That number is a pull request, not an issue.', 'validation');
  await storeLink(c, issue, conn, gi, 'linked');
  return c.json({ ok: true, number: gi.number, url: gi.html_url });
});

/** Read the GitHub state when the ticket is opened. Shown separately from the internal status. */
githubIssueRoutes.get('/:ref/github/state', async (c) => {
  const issue = await loadIssue(c, c.req.param('ref'));
  if (!issue.github_issue_number || !issue.github_repo) return c.json({ linked: false });
  const [owner, name] = issue.github_repo.split('/');
  const conn = await c.env.DB.prepare('SELECT repo_owner, repo_name, installation_id FROM app_github WHERE application_id = ? AND enabled = 1 AND repo_owner = ? AND repo_name = ?')
    .bind(issue.application_id, owner, name)
    .first<RepoConn>();
  const base = { linked: true, repo: issue.github_repo, number: issue.github_issue_number, url: issue.github_issue_url };
  if (!conn) return c.json({ ...base, state: null, message: 'GitHub connection disabled; link kept for reference.' });
  try {
    const gi = await getIssue(c.env, conn, issue.github_issue_number);
    return c.json({ ...base, state: gi.state });
  } catch (e) {
    return c.json({ ...base, state: null, message: e instanceof Error ? e.message : 'GitHub request failed' });
  }
});
