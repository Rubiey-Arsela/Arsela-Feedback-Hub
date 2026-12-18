import { z } from 'zod';
import { newRouter, requireAdmin } from '../app';
import { destroyAllSessionsForUser } from '../auth/session';
import type { UserRow } from '../env';
import { ROLES } from '../env';
import { githubConfigured, GitHubError, testConnection } from '../github';
import { HttpError, normEmail, nowIso } from '../util';

export const adminRoutes = newRouter();
adminRoutes.use('*', requireAdmin);

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const f = r.error.issues[0];
    throw new HttpError(400, `${f.path.join('.') || 'input'}: ${f.message}`, 'validation');
  }
  return r.data;
}
const json = async (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => ({}));
const idParam = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found', 'not_found');
  return n;
};

async function audit(c: { env: import('../env').Env; var: { access: { user: UserRow } } }, action: string, detail: unknown) {
  await c.env.DB.prepare('INSERT INTO admin_audit (user_id, action, detail) VALUES (?, ?, ?)').bind(c.var.access.user.id, action, JSON.stringify(detail).slice(0, 2000)).run();
}

const uniqueErr = (e: unknown, msg: string) => {
  if (String(e).includes('UNIQUE')) throw new HttpError(409, msg, 'conflict');
  throw e;
};

adminRoutes.get('/overview', async (c) => {
  const db = c.env.DB;
  const [companies, apps, links, users, grants, settings, github] = await db.batch([
    db.prepare('SELECT * FROM companies ORDER BY name'),
    db.prepare('SELECT * FROM applications ORDER BY name'),
    db.prepare('SELECT * FROM company_applications'),
    db.prepare('SELECT id, email, display_name, home_company_id, is_admin, status, verified_at, last_login_at, created_at, (idp_subject IS NOT NULL) AS verified FROM users ORDER BY display_name, email'),
    db.prepare('SELECT id, user_id, company_id, application_id, role FROM access_grants ORDER BY user_id, company_id, application_id, role'),
    db.prepare('SELECT key, value FROM settings'),
    db.prepare('SELECT application_id, repo_owner, repo_name, installation_id, enabled, connected_at, last_test_at, last_test_ok, last_test_message FROM app_github'),
  ]);
  return c.json({
    companies: companies.results,
    applications: apps.results,
    company_applications: links.results,
    users: users.results,
    grants: grants.results,
    settings: Object.fromEntries((settings.results as { key: string; value: string }[]).map((r) => [r.key, r.value])),
    github: github.results,
    github_app_configured: githubConfigured(c.env),
    email_mode: c.env.EMAIL_MODE,
  });
});

// ----- Companies -----
adminRoutes.post('/companies', async (c) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), await json(c));
  const r = await c.env.DB.prepare('INSERT INTO companies (name) VALUES (?) RETURNING id').bind(name).first<{ id: number }>().catch((e) => uniqueErr(e, 'A company with that name exists.'));
  await audit(c, 'company.create', { name });
  return c.json({ id: r!.id }, 201);
});

adminRoutes.patch('/companies/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const input = parse(z.object({ name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional() }), await json(c));
  const r = await c.env.DB.prepare('UPDATE companies SET name = COALESCE(?, name), active = COALESCE(?, active) WHERE id = ?')
    .bind(input.name ?? null, input.active === undefined ? null : input.active ? 1 : 0, id)
    .run()
    .catch((e) => uniqueErr(e, 'A company with that name exists.'));
  if (!r!.meta.changes) throw new HttpError(404, 'Company not found', 'not_found');
  await audit(c, 'company.update', { id, ...input });
  return c.json({ ok: true });
});

// ----- Applications -----
const appSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(300).optional().default(''),
  reference_url: z.union([z.literal(''), z.url().max(500)]).optional().default(''),
});

adminRoutes.post('/applications', async (c) => {
  const input = parse(appSchema, await json(c));
  const r = await c.env.DB.prepare('INSERT INTO applications (name, description, reference_url) VALUES (?, ?, ?) RETURNING id')
    .bind(input.name, input.description, input.reference_url)
    .first<{ id: number }>()
    .catch((e) => uniqueErr(e, 'An application with that name exists.'));
  await audit(c, 'application.create', input);
  return c.json({ id: r!.id }, 201);
});

adminRoutes.patch('/applications/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const input = parse(
    appSchema.partial().extend({
      active: z.boolean().optional(),
      primary_owner_id: z.number().int().positive().nullable().optional(),
      secondary_owner_id: z.number().int().positive().nullable().optional(),
      default_developer_id: z.number().int().positive().nullable().optional(),
    }),
    await json(c),
  );
  const cur = await c.env.DB.prepare('SELECT * FROM applications WHERE id = ?').bind(id).first<{ primary_owner_id: number | null; secondary_owner_id: number | null; default_developer_id: number | null }>();
  if (!cur) throw new HttpError(404, 'Application not found', 'not_found');
  const primary = input.primary_owner_id !== undefined ? input.primary_owner_id : cur.primary_owner_id;
  const secondary = input.secondary_owner_id !== undefined ? input.secondary_owner_id : cur.secondary_owner_id;
  if (primary && secondary && primary === secondary) throw new HttpError(400, 'Primary and secondary contacts must be different people.', 'validation');
  const developer = input.default_developer_id !== undefined ? input.default_developer_id : cur.default_developer_id;
  for (const uid of [input.primary_owner_id, input.secondary_owner_id, input.default_developer_id]) {
    if (uid) {
      const u = await c.env.DB.prepare(`SELECT id FROM users WHERE id = ? AND status <> 'deactivated'`).bind(uid).first();
      if (!u) throw new HttpError(400, 'Owners and the developer must be active users.', 'validation');
    }
  }
  await c.env.DB.prepare(
    `UPDATE applications SET name = COALESCE(?, name), description = COALESCE(?, description), reference_url = COALESCE(?, reference_url),
       active = COALESCE(?, active), primary_owner_id = ?, secondary_owner_id = ?, default_developer_id = ? WHERE id = ?`,
  )
    .bind(input.name ?? null, input.description ?? null, input.reference_url ?? null, input.active === undefined ? null : input.active ? 1 : 0, primary, secondary, developer, id)
    .run()
    .catch((e) => uniqueErr(e, 'An application with that name exists.'));
  await audit(c, 'application.update', { id, ...input });
  return c.json({ ok: true });
});

adminRoutes.put('/company-applications', async (c) => {
  const input = parse(z.object({ company_id: z.number().int().positive(), application_id: z.number().int().positive(), active: z.boolean() }), await json(c));
  await c.env.DB.prepare(
    `INSERT INTO company_applications (company_id, application_id, active) VALUES (?, ?, ?)
     ON CONFLICT (company_id, application_id) DO UPDATE SET active = excluded.active`,
  )
    .bind(input.company_id, input.application_id, input.active ? 1 : 0)
    .run();
  await audit(c, 'company_application.set', input);
  return c.json({ ok: true });
});

// ----- Users -----
adminRoutes.post('/users', async (c) => {
  const input = parse(
    z.object({
      email: z.email().max(254),
      display_name: z.string().trim().max(100).optional().default(''),
      home_company_id: z.number().int().positive().nullable().optional().default(null),
      is_admin: z.boolean().optional().default(false),
    }),
    await json(c),
  );
  // Creates an invited account. No email is sent; the person signs in with their verified work account.
  const r = await c.env.DB.prepare(`INSERT INTO users (email, display_name, home_company_id, is_admin, status) VALUES (?, ?, ?, ?, 'invited') RETURNING id`)
    .bind(normEmail(input.email), input.display_name, input.home_company_id, input.is_admin ? 1 : 0)
    .first<{ id: number }>()
    .catch((e) => uniqueErr(e, 'A user with that email exists.'));
  await audit(c, 'user.invite', { email: input.email, is_admin: input.is_admin });
  return c.json({ id: r!.id }, 201);
});

adminRoutes.patch('/users/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.var.access.user;
  const input = parse(
    z.object({
      display_name: z.string().trim().max(100).optional(),
      home_company_id: z.number().int().positive().nullable().optional(),
      is_admin: z.boolean().optional(),
      deactivated: z.boolean().optional(),
      reset_identity: z.literal(true).optional(),
      reset_password: z.literal(true).optional(),
    }),
    await json(c),
  );
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
  if (!user) throw new HttpError(404, 'User not found', 'not_found');
  if (id === me.id && (input.is_admin === false || input.deactivated === true)) throw new HttpError(400, 'You cannot remove your own admin access or deactivate yourself.', 'validation');
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (input.display_name !== undefined) (sets.push('display_name = ?'), binds.push(input.display_name));
  if (input.home_company_id !== undefined) (sets.push('home_company_id = ?'), binds.push(input.home_company_id));
  if (input.is_admin !== undefined) (sets.push('is_admin = ?'), binds.push(input.is_admin ? 1 : 0));
  if (input.deactivated === true) sets.push(`status = 'deactivated'`);
  if (input.deactivated === false) sets.push(`status = CASE WHEN idp_subject IS NULL THEN 'invited' ELSE 'active' END`);
  if (input.reset_identity) sets.push(`idp_issuer = NULL, idp_subject = NULL, verified_at = NULL, status = CASE WHEN status = 'deactivated' THEN status ELSE 'invited' END`);
  if (input.reset_password) sets.push('password_hash = NULL, must_change_password = 0');
  if (!sets.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, id).run();
  if (input.deactivated || input.reset_identity || input.reset_password || input.is_admin === false) await destroyAllSessionsForUser(c.env, id);
  await audit(c, 'user.update', { id, ...input });
  return c.json({ ok: true });
});

// ----- Access grants -----
adminRoutes.post('/grants', async (c) => {
  const input = parse(
    z.object({
      user_id: z.number().int().positive(),
      company_ids: z.array(z.number().int().positive()).min(1).max(50),
      application_ids: z.array(z.number().int().positive()).min(1).max(50),
      roles: z.array(z.enum(ROLES as [string, ...string[]])).min(1),
    }),
    await json(c),
  );
  const stmts = [];
  for (const co of input.company_ids)
    for (const ap of input.application_ids)
      for (const role of input.roles)
        stmts.push(c.env.DB.prepare('INSERT OR IGNORE INTO access_grants (user_id, company_id, application_id, role) VALUES (?, ?, ?, ?)').bind(input.user_id, co, ap, role));
  await c.env.DB.batch(stmts);
  await audit(c, 'grant.add', input);
  return c.json({ ok: true, count: stmts.length }, 201);
});

adminRoutes.delete('/grants/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const g = await c.env.DB.prepare('DELETE FROM access_grants WHERE id = ? RETURNING user_id, company_id, application_id, role').bind(id).first();
  if (!g) throw new HttpError(404, 'Grant not found', 'not_found');
  await audit(c, 'grant.remove', g);
  return c.json({ ok: true });
});

// ----- Settings -----
const SETTING_KEYS = ['app_name', 'max_screenshots', 'max_screenshot_bytes', 'logo_light_url', 'logo_dark_url', 'favicon_url'] as const;
adminRoutes.put('/settings', async (c) => {
  const input = parse(
    z
      .object({
        app_name: z.string().trim().min(1).max(80),
        max_screenshots: z.coerce.number().int().min(1).max(50).transform(String),
        max_screenshot_bytes: z.coerce.number().int().min(102400).max(25 * 1048576).transform(String),
        logo_light_url: z.string().trim().max(500).regex(/^(\/|https:\/\/)/),
        logo_dark_url: z.string().trim().max(500).regex(/^(\/|https:\/\/)/),
        favicon_url: z.string().trim().max(500).regex(/^(\/|https:\/\/)/),
      })
      .partial(),
    await json(c),
  );
  const stmts = SETTING_KEYS.filter((k) => input[k] !== undefined).map((k) =>
    c.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, String(input[k])),
  );
  if (stmts.length) await c.env.DB.batch(stmts);
  await audit(c, 'settings.update', input);
  return c.json({ ok: true });
});

// ----- GitHub connection per app -----
const repoSchema = z.object({ repo: z.string().trim().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'Use owner/repository') });

adminRoutes.put('/applications/:id/github', async (c) => {
  const id = idParam(c.req.param('id'));
  const { repo } = parse(repoSchema, await json(c));
  const [owner, name] = repo.split('/');
  const app = await c.env.DB.prepare('SELECT id FROM applications WHERE id = ?').bind(id).first();
  if (!app) throw new HttpError(404, 'Application not found', 'not_found');
  let installationId: number | null = null;
  let ok = 0;
  let message = '';
  // Before the GitHub App is set up, save the repository so it can be tested later.
  const pending = !githubConfigured(c.env);
  if (pending) message = 'Saved. It will be tested once the GitHub App is set up.';
  else try {
    const r = await testConnection(c.env, owner, name);
    installationId = r.installationId;
    ok = 1;
    message = r.message;
  } catch (e) {
    message = e instanceof GitHubError || e instanceof HttpError ? e.message : String(e);
  }
  if (!ok && !pending) throw new HttpError(400, `Connection test failed: ${message}`, 'github_test_failed');
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO app_github (application_id, repo_owner, repo_name, installation_id, enabled, connected_by_id, connected_at, last_test_at, last_test_ok, last_test_message)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
     ON CONFLICT (application_id) DO UPDATE SET repo_owner = excluded.repo_owner, repo_name = excluded.repo_name, installation_id = excluded.installation_id,
       enabled = 1, connected_by_id = excluded.connected_by_id, connected_at = excluded.connected_at, last_test_at = excluded.last_test_at, last_test_ok = excluded.last_test_ok, last_test_message = excluded.last_test_message`,
  )
    .bind(id, owner, name, installationId, c.var.access.user.id, now, pending ? null : now, ok, message)
    .run();
  await audit(c, 'github.connect', { application_id: id, repo });
  return c.json({ ok: true, pending, message });
});

adminRoutes.post('/applications/:id/github/test', async (c) => {
  const id = idParam(c.req.param('id'));
  const conn = await c.env.DB.prepare('SELECT repo_owner, repo_name FROM app_github WHERE application_id = ?').bind(id).first<{ repo_owner: string; repo_name: string }>();
  if (!conn) throw new HttpError(404, 'Not connected', 'not_found');
  let ok = 0;
  let message: string;
  try {
    const r = await testConnection(c.env, conn.repo_owner, conn.repo_name);
    ok = 1;
    message = r.message;
    await c.env.DB.prepare('UPDATE app_github SET installation_id = ? WHERE application_id = ?').bind(r.installationId, id).run();
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  await c.env.DB.prepare('UPDATE app_github SET last_test_at = ?, last_test_ok = ?, last_test_message = ? WHERE application_id = ?').bind(nowIso(), ok, message, id).run();
  return c.json({ ok: !!ok, message });
});

/** Disconnect: tickets keep their stored GitHub link and history. */
adminRoutes.delete('/applications/:id/github', async (c) => {
  const id = idParam(c.req.param('id'));
  await c.env.DB.prepare('UPDATE app_github SET enabled = 0 WHERE application_id = ?').bind(id).run();
  await audit(c, 'github.disconnect', { application_id: id });
  return c.json({ ok: true });
});

adminRoutes.get('/notifications', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT n.id, n.event, n.recipient_email, n.subject, n.status, n.attempts, n.last_error, n.delivered_to, n.created_at, n.sent_at, i.ref
     FROM notification_jobs n LEFT JOIN issues i ON i.id = n.issue_id ORDER BY n.id DESC LIMIT 200`,
  ).all();
  return c.json({ items: rows.results });
});

adminRoutes.get('/audit', async (c) => {
  const rows = await c.env.DB.prepare(`SELECT a.id, a.action, a.detail, a.created_at, u.email FROM admin_audit a JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200`).all();
  return c.json({ items: rows.results });
});
