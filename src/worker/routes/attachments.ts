import { newRouter } from '../app';
import { getSettings, historyStmt, loadIssue, requirePerm } from '../issues-lib';
import { HttpError, nowIso, randomToken } from '../util';

export const attachmentRoutes = newRouter();

function sniff(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/** Upload one screenshot. The client sends files one at a time so each can fail and retry on its own. */
attachmentRoutes.post('/issues/:ref/attachments', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).attach, 'add screenshots to this issue');
  const settings = await getSettings(c.env);
  const maxBytes = Number(settings.max_screenshot_bytes) || 2 * 1024 * 1024;
  const maxCount = Number(settings.max_screenshots) || 10;

  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > maxBytes + 64 * 1024) throw new HttpError(413, `Each screenshot must be ${(maxBytes / 1048576).toFixed(0)} MB or smaller.`, 'too_large');
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new HttpError(400, 'Expected a file upload', 'validation');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'No file received', 'validation');
  if (file.size > maxBytes) throw new HttpError(413, `Each screenshot must be ${(maxBytes / 1048576).toFixed(0)} MB or smaller.`, 'too_large');
  if (file.size === 0) throw new HttpError(400, 'The file is empty', 'validation');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) throw new HttpError(415, 'Only PNG or JPEG screenshots are supported.', 'unsupported_type');

  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM attachments WHERE issue_id = ? AND deleted_at IS NULL').bind(issue.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= maxCount) throw new HttpError(409, `This ticket already has the maximum of ${maxCount} screenshots.`, 'limit_reached');

  const key = `issues/${issue.id}/${randomToken(16)}.${type === 'image/png' ? 'png' : 'jpg'}`;
  const filename = (file.name || 'screenshot').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
  await c.env.EVIDENCE.put(key, bytes, { httpMetadata: { contentType: type } });
  const now = nowIso();
  try {
    const [ins] = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO attachments (issue_id, uploaded_by_id, r2_key, filename, content_type, size_bytes, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM attachments WHERE issue_id = ? AND deleted_at IS NULL) < ? RETURNING id`,
      ).bind(issue.id, access.user.id, key, filename, type, bytes.length, now, issue.id, maxCount),
      historyStmt(c.env, issue.id, access.user.id, 'attachment', null, filename, '', now),
      c.env.DB.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').bind(now, issue.id),
    ]);
    const id = (ins.results[0] as { id: number } | undefined)?.id;
    if (!id) {
      await c.env.EVIDENCE.delete(key);
      await c.env.DB.prepare(`DELETE FROM issue_history WHERE issue_id = ? AND field = 'attachment' AND created_at = ?`).bind(issue.id, now).run();
      throw new HttpError(409, `This ticket already has the maximum of ${maxCount} screenshots.`, 'limit_reached');
    }
    return c.json({ id, filename, content_type: type, size_bytes: bytes.length }, 201);
  } catch (e) {
    if (!(e instanceof HttpError)) await c.env.EVIDENCE.delete(key);
    throw e;
  }
});

/** Serve a screenshot only to users who can see its ticket. */
attachmentRoutes.get('/attachments/:id', async (c) => {
  const access = c.var.access;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) throw new HttpError(404, 'Not found', 'not_found');
  const row = await c.env.DB.prepare(
    `SELECT a.r2_key, a.content_type, a.filename FROM attachments a JOIN issues i ON i.id = a.issue_id
     WHERE a.id = ? AND a.deleted_at IS NULL AND (i.archived_at IS NULL OR ?) AND ${access.scopeSql('i')}`,
  )
    .bind(id, access.isAdmin ? 1 : 0, ...access.scopeBinds())
    .first<{ r2_key: string; content_type: string; filename: string }>();
  if (!row) throw new HttpError(404, 'Not found', 'not_found');
  const obj = await c.env.EVIDENCE.get(row.r2_key);
  if (!obj) throw new HttpError(404, 'Not found', 'not_found');
  return new Response(obj.body, {
    headers: {
      'content-type': row.content_type,
      'content-disposition': `inline; filename="${row.filename.replace(/"/g, '')}"`,
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
});
