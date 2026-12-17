import type { Context } from 'hono';
import { requireAdmin, newRouter, type AppEnv } from './app';
import { adminApp, appInput, feedbackUrl, loadApps, publicApp, type AppInput, type AppRow } from './apps';
import { HttpError, nowIso, sha256Hex } from './util';

// ----- Staff directory -----

export const publicRoutes = newRouter();

publicRoutes.get('/config', (c) =>
  c.json({
    environment: c.env.ENVIRONMENT,
    feedback_url: feedbackUrl(c.env) || null,
    directory_access: c.env.DIRECTORY_ACCESS === 'signed_in' ? 'signed_in' : 'open',
    user: c.var.user,
  }),
);

publicRoutes.get('/apps', async (c) => {
  if (c.env.DIRECTORY_ACCESS === 'signed_in' && !c.var.user) throw new HttpError(401, 'Sign in to see Arsela apps.', 'unauthenticated');
  const rows = await loadApps(c.env, { includeHidden: false });
  return c.json({ apps: rows.map(({ app, options }) => publicApp(c.env, app, options)) });
});

// ----- Admin (server-enforced: Feedback Hub admins only) -----

export const adminRoutes = newRouter();
adminRoutes.use('*', requireAdmin);

const MAX_LOGO_BYTES = 256 * 1024;

function parseApp(body: unknown): AppInput {
  const r = appInput.safeParse(body);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new HttpError(400, first?.message ?? 'Check the form and try again.', 'validation');
  }
  return r.data;
}

async function audit(c: Context<AppEnv>, action: string, detail: unknown) {
  await c.env.HUB_DB.prepare('INSERT INTO hub_audit (user_email, action, detail) VALUES (?, ?, ?)').bind(c.var.user!.email, action, JSON.stringify(detail)).run();
}

async function getApp(c: Context<AppEnv>, id: number) {
  const row = Number.isInteger(id) ? await c.env.HUB_DB.prepare('SELECT * FROM hub_apps WHERE id = ?').bind(id).first<AppRow>() : null;
  if (!row) throw new HttpError(404, 'App not found', 'not_found');
  return row;
}

async function nameTaken(c: Context<AppEnv>, name: string, exceptId = 0) {
  return !!(await c.env.HUB_DB.prepare('SELECT 1 FROM hub_apps WHERE name = ? COLLATE NOCASE AND id <> ?').bind(name, exceptId).first());
}

function optionStatements(c: Context<AppEnv>, appId: number, input: AppInput) {
  const db = c.env.HUB_DB;
  return [
    db.prepare('DELETE FROM hub_install_options WHERE app_id = ?').bind(appId),
    ...input.install_options.map((o) =>
      db.prepare('INSERT INTO hub_install_options (app_id, platform, url, instructions, verified) VALUES (?, ?, ?, ?, ?)').bind(appId, o.platform, o.url, o.instructions, o.verified ? 1 : 0),
    ),
  ];
}

async function respondWithApp(c: Context<AppEnv>, id: number, status: 200 | 201 = 200) {
  const rows = await loadApps(c.env, { includeHidden: true });
  const found = rows.find((r) => r.app.id === id)!;
  return c.json({ app: adminApp(c.env, found.app, found.options) }, status);
}

adminRoutes.get('/apps', async (c) => {
  const rows = await loadApps(c.env, { includeHidden: true });
  return c.json({ apps: rows.map(({ app, options }) => adminApp(c.env, app, options)) });
});

adminRoutes.post('/apps', async (c) => {
  const input = parseApp(await c.req.json().catch(() => null));
  if (await nameTaken(c, input.name)) throw new HttpError(409, 'An app with this name already exists.', 'duplicate');
  const db = c.env.HUB_DB;
  const max = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM hub_apps').first<{ m: number }>();
  const created = await db
    .prepare(
      `INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(input.name, input.description, input.category, input.link_source, input.launch_url, input.pending_note, input.icon, input.featured ? 1 : 0, input.visible ? 1 : 0, (max?.m ?? 0) + 10, nowIso(), c.var.user!.email)
    .first<{ id: number }>();
  await db.batch(optionStatements(c, created!.id, input));
  await audit(c, 'app.create', { id: created!.id, name: input.name });
  return respondWithApp(c, created!.id, 201);
});

adminRoutes.put('/apps/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const before = await getApp(c, id);
  const input = parseApp(await c.req.json().catch(() => null));
  if (await nameTaken(c, input.name, id)) throw new HttpError(409, 'An app with this name already exists.', 'duplicate');
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare(
      `UPDATE hub_apps SET name = ?, description = ?, category = ?, link_source = ?, launch_url = ?, pending_note = ?, icon = ?, featured = ?, visible = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
    ).bind(input.name, input.description, input.category, input.link_source, input.launch_url, input.pending_note, input.icon, input.featured ? 1 : 0, input.visible ? 1 : 0, nowIso(), c.var.user!.email, id),
    ...optionStatements(c, id, input),
  ]);
  await audit(c, 'app.update', { id, name: input.name, launch_url: before.launch_url !== input.launch_url ? { from: before.launch_url, to: input.launch_url } : undefined, visible: input.visible });
  return respondWithApp(c, id);
});

adminRoutes.patch('/apps/:id', async (c) => {
  const id = Number(c.req.param('id'));
  await getApp(c, id);
  const body = (await c.req.json().catch(() => ({}))) as { visible?: unknown };
  if (typeof body.visible !== 'boolean') throw new HttpError(400, 'Send visible: true or false.', 'validation');
  await c.env.HUB_DB.prepare('UPDATE hub_apps SET visible = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(body.visible ? 1 : 0, nowIso(), c.var.user!.email, id).run();
  await audit(c, body.visible ? 'app.show' : 'app.hide', { id });
  return respondWithApp(c, id);
});

adminRoutes.delete('/apps/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const app = await getApp(c, id);
  if (app.visible) throw new HttpError(409, 'Hide the app before deleting it.', 'still_visible');
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('DELETE FROM hub_install_options WHERE app_id = ?').bind(id),
    c.env.HUB_DB.prepare('DELETE FROM hub_logos WHERE app_id = ?').bind(id),
    c.env.HUB_DB.prepare('DELETE FROM hub_apps WHERE id = ?').bind(id),
  ]);
  await audit(c, 'app.delete', { id, name: app.name });
  return c.json({ ok: true });
});

adminRoutes.post('/reorder', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = Array.isArray(body.ids) ? body.ids : [];
  const all = ((await c.env.HUB_DB.prepare('SELECT id FROM hub_apps').all<{ id: number }>()).results ?? []).map((r) => r.id);
  const valid = ids.length === all.length && new Set(ids).size === ids.length && ids.every((x) => Number.isInteger(x) && all.includes(x as number));
  if (!valid) throw new HttpError(400, 'The list changed. Reload and try again.', 'validation');
  await c.env.HUB_DB.batch((ids as number[]).map((id, i) => c.env.HUB_DB.prepare('UPDATE hub_apps SET sort_order = ? WHERE id = ?').bind((i + 1) * 10, id)));
  await audit(c, 'app.reorder', { ids });
  return c.json({ ok: true });
});

/** PNG, JPEG or WebP, recognised by content (not by name or declared type). SVG is refused. */
function sniffImage(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

adminRoutes.put('/apps/:id/logo', async (c) => {
  const id = Number(c.req.param('id'));
  await getApp(c, id);
  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > MAX_LOGO_BYTES) throw new HttpError(413, 'Logos must be 256 KB or smaller.', 'too_large');
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > MAX_LOGO_BYTES) throw new HttpError(413, 'Logos must be 256 KB or smaller.', 'too_large');
  const type = sniffImage(bytes);
  if (!type) throw new HttpError(415, 'Upload a PNG, JPEG or WebP image.', 'unsupported_type');
  const version = (await sha256Hex(bytes)).slice(0, 12);
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('INSERT OR REPLACE INTO hub_logos (app_id, content_type, bytes, created_at) VALUES (?, ?, ?, ?)').bind(id, type, bytes, nowIso()),
    c.env.HUB_DB.prepare('UPDATE hub_apps SET logo_version = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(version, nowIso(), c.var.user!.email, id),
  ]);
  await audit(c, 'app.logo', { id, type, size: bytes.length });
  return respondWithApp(c, id);
});

adminRoutes.delete('/apps/:id/logo', async (c) => {
  const id = Number(c.req.param('id'));
  await getApp(c, id);
  await c.env.HUB_DB.batch([
    c.env.HUB_DB.prepare('DELETE FROM hub_logos WHERE app_id = ?').bind(id),
    c.env.HUB_DB.prepare('UPDATE hub_apps SET logo_version = NULL, updated_at = ?, updated_by = ? WHERE id = ?').bind(nowIso(), c.var.user!.email, id),
  ]);
  await audit(c, 'app.logo_remove', { id });
  return respondWithApp(c, id);
});

// ----- Uploaded logos (served from the App Hub's own database) -----

export const logoRoutes = newRouter();
logoRoutes.get('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const row = Number.isInteger(id)
    ? await c.env.HUB_DB.prepare('SELECT l.content_type, l.bytes, a.visible FROM hub_logos l JOIN hub_apps a ON a.id = l.app_id WHERE l.app_id = ?').bind(id).first<{
        content_type: string;
        bytes: ArrayBuffer | number[];
        visible: number;
      }>()
    : null;
  if (!row) return c.text('Not found', 404);
  const body = row.bytes instanceof ArrayBuffer ? new Uint8Array(row.bytes) : new Uint8Array(row.bytes);
  return new Response(body, {
    headers: {
      'content-type': row.content_type,
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
});
