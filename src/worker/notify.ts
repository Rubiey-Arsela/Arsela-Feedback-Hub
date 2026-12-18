import type { Env, IssueRow, UserRow } from './env';
import { emailList, nowIso } from './util';

/**
 * Email notifications use a transactional outbox:
 * 1. Jobs are inserted in the same D1 batch as the ticket change (INSERT OR IGNORE on a dedupe key),
 *    so a job exists if and only if the change committed, and never twice.
 * 2. After the batch commits, the request dispatches pending jobs (waitUntil); a cron retries failures.
 * 3. Each send passes the dedupe key as Resend's Idempotency-Key, so a retry after an unknown outcome
 *    does not produce a second email.
 */

export interface Job {
  dedupe_key: string;
  issue_id: number;
  event: string;
  recipient_email: string;
  subject: string;
  body_text: string;
}

const MAX_ATTEMPTS = 6;

export function jobStatements(env: Env, jobs: Job[]): D1PreparedStatement[] {
  const now = nowIso();
  const seen = new Set<string>();
  return jobs
    .filter((j) => (seen.has(j.dedupe_key) ? false : (seen.add(j.dedupe_key), true)))
    .map((j) =>
      env.DB.prepare(
        `INSERT OR IGNORE INTO notification_jobs (dedupe_key, issue_id, event, recipient_email, subject, body_text, status, next_attempt_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      ).bind(j.dedupe_key, j.issue_id, j.event, j.recipient_email.toLowerCase(), j.subject, j.body_text, now, now),
    );
}

function link(env: Env, ref: string) {
  return `${env.APP_BASE_URL.replace(/\/$/, '')}/issues/${encodeURIComponent(ref)}`;
}

function footer(env: Env, ref: string) {
  return `\n\nOpen the ticket (sign-in required): ${link(env, ref)}\n\nTicket details and attachments stay in Arsela Feedback Hub.`;
}

const verifiedActive = (u: Pick<UserRow, 'status' | 'idp_subject'> | null | undefined) => !!u && u.status === 'active' && !!u.idp_subject;
/**
 * Admins and app owners are set by an admin (or seeded), so their addresses are trusted even before their
 * first sign-in. Notify them unless deactivated. Reporter-supplied addresses still need verification.
 */
const configuredRecipient = (u: Pick<UserRow, 'status'> | null | undefined) => !!u && u.status !== 'deactivated';

/** New ticket: both launch admins (and any other admin), plus the routed owner if different. One email per recipient. */
export async function newIssueJobs(env: Env, issue: Pick<IssueRow, 'id' | 'ref' | 'title' | 'type'> & { appName: string; companyName: string }, routedOwner: UserRow | null, developer: UserRow | null = null): Promise<Job[]> {
  const admins = (await env.DB.prepare(`SELECT * FROM users WHERE is_admin = 1 AND status <> 'deactivated'`).all<UserRow>()).results;
  const recipients = new Map<string, string>();
  for (const a of admins) recipients.set(a.email.toLowerCase(), 'admin');
  if (routedOwner && configuredRecipient(routedOwner)) recipients.set(routedOwner.email.toLowerCase(), recipients.has(routedOwner.email.toLowerCase()) ? 'admin+owner' : 'owner');
  if (developer && configuredRecipient(developer) && !recipients.has(developer.email.toLowerCase())) recipients.set(developer.email.toLowerCase(), 'developer');
  const kind = issue.type === 'bug' ? 'Bug' : 'Feature request';
  const dev = developer ? `\nAssigned developer: ${developer.display_name || developer.email}` : '\nAssigned developer: none yet';
  return [...recipients.keys()].map((email) => ({
    dedupe_key: `issue:${issue.id}:created:${email}`,
    issue_id: issue.id,
    event: 'created',
    recipient_email: email,
    subject: `[${issue.ref}] New ${kind.toLowerCase()}: ${issue.title}`,
    body_text: `A new ${kind.toLowerCase()} was logged.\n\nReference: ${issue.ref}\nCompany: ${issue.companyName}\nApplication: ${issue.appName}${dev}\nStatus: Open${footer(env, issue.ref)}`,
  }));
}

export async function handoffJobs(env: Env, issue: IssueRow, secondary: UserRow, eventId: string): Promise<Job[]> {
  if (!configuredRecipient(secondary)) return [];
  return [
    {
      dedupe_key: `issue:${issue.id}:handoff:${eventId}:${secondary.email.toLowerCase()}`,
      issue_id: issue.id,
      event: 'handoff',
      recipient_email: secondary.email,
      subject: `[${issue.ref}] Handed off to you for triage: ${issue.title}`,
      body_text: `Ticket ${issue.ref} has been handed off to you as the secondary owner.${footer(env, issue.ref)}`,
    },
  ];
}

/**
 * The person to tell about updates: the original reporter if they have a verified account that can
 * see the ticket, otherwise the submitting staff member. Never the person who made the change.
 */
export async function reporterRecipient(env: Env, issue: IssueRow, actorId: number): Promise<UserRow | null> {
  let target: UserRow | null = null;
  if (issue.raised_by_user_id) {
    const r = await env.DB.prepare(
      `SELECT u.* FROM users u WHERE u.id = ? AND u.status = 'active' AND u.idp_subject IS NOT NULL
       AND (u.is_admin = 1 OR EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id = u.id AND g.company_id = ? AND g.application_id = ?))`,
    )
      .bind(issue.raised_by_user_id, issue.company_id, issue.application_id)
      .first<UserRow>();
    if (r) target = r;
  }
  if (!target) {
    const s = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(issue.submitted_by_id).first<UserRow>();
    if (verifiedActive(s)) target = s;
  }
  if (!target || target.id === actorId) return null;
  return target;
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  needs_testing: 'Needs Testing',
  testing_complete: 'Testing Complete',
  closed: 'Closed',
};

export async function reporterUpdateJobs(
  env: Env,
  issue: IssueRow,
  actorId: number,
  eventId: string,
  kind: 'comment' | 'status' | 'closed',
  detail: string,
): Promise<Job[]> {
  const to = await reporterRecipient(env, issue, actorId);
  if (!to) return [];
  const subject =
    kind === 'closed' ? `[${issue.ref}] Closed: ${issue.title}` : kind === 'status' ? `[${issue.ref}] Status changed: ${issue.title}` : `[${issue.ref}] New update: ${issue.title}`;
  return [
    {
      dedupe_key: `issue:${issue.id}:${kind}:${eventId}:${to.email.toLowerCase()}`,
      issue_id: issue.id,
      event: kind,
      recipient_email: to.email,
      subject,
      body_text: `${detail}\n\nReference: ${issue.ref}${footer(env, issue.ref)}`,
    },
  ];
}

interface JobRow extends Job {
  id: number;
  attempts: number;
}

async function deliver(env: Env, job: JobRow): Promise<{ id: string | null; deliveredTo: string }> {
  // A non-production environment can never send to real recipients.
  if (env.EMAIL_MODE === 'live' && env.ENVIRONMENT !== 'production') throw new Error('EMAIL_MODE=live is only permitted in production');
  if (env.EMAIL_MODE !== 'live' && env.EMAIL_MODE !== 'redirect') {
    // 'log' (default): record only, nothing leaves the Worker.
    return { id: null, deliveredTo: `log:${job.recipient_email}` };
  }
  let to = [job.recipient_email];
  let subject = job.subject;
  if (env.EMAIL_MODE === 'redirect') {
    to = emailList(env.EMAIL_TEST_RECIPIENTS);
    if (!to.length) throw new Error('EMAIL_TEST_RECIPIENTS is empty');
    subject = `[${env.ENVIRONMENT.toUpperCase()} for ${job.recipient_email}] ${job.subject}`;
  }
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
      'idempotency-key': job.dedupe_key.slice(0, 256),
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text: job.body_text }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  return { id: json.id ?? null, deliveredTo: to.join(',') };
}

export async function dispatchPending(env: Env, limit = 25): Promise<{ sent: number; failed: number }> {
  const now = nowIso();
  // Recover jobs stuck in 'sending' (worker died mid-send). Idempotency keys prevent duplicates.
  await env.DB.prepare(`UPDATE notification_jobs SET status = 'failed', last_error = 'interrupted' WHERE status = 'sending' AND next_attempt_at < ?`)
    .bind(new Date(Date.now() - 10 * 60_000).toISOString())
    .run();
  const jobs = (
    await env.DB.prepare(`SELECT * FROM notification_jobs WHERE status IN ('pending','failed') AND attempts < ? AND next_attempt_at <= ? ORDER BY id LIMIT ?`)
      .bind(MAX_ATTEMPTS, now, limit)
      .all<JobRow>()
  ).results;
  let sent = 0;
  let failed = 0;
  for (const job of jobs) {
    const claim = await env.DB.prepare(`UPDATE notification_jobs SET status = 'sending', attempts = attempts + 1, next_attempt_at = ? WHERE id = ? AND status IN ('pending','failed')`)
      .bind(nowIso(), job.id)
      .run();
    if (!claim.meta.changes) continue;
    try {
      const r = await deliver(env, job);
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'sent', sent_at = ?, provider_id = ?, delivered_to = ?, last_error = '' WHERE id = ?`)
        .bind(nowIso(), r.id, r.deliveredTo, job.id)
        .run();
      sent++;
    } catch (e) {
      const backoffMin = Math.min(60, 2 ** (job.attempts + 1));
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'failed', last_error = ?, next_attempt_at = ? WHERE id = ?`)
        .bind(String(e).slice(0, 500), new Date(Date.now() + backoffMin * 60_000).toISOString(), job.id)
        .run();
      console.error('notification failed', job.id, String(e));
      failed++;
    }
  }
  return { sent, failed };
}
