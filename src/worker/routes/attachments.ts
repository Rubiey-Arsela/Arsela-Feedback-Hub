import { newRouter } from '../app';
import { getSettings, historyStmt, loadIssue, requirePerm } from '../issues-lib';
import { HttpError, nowIso, randomToken } from '../util';

export const attachmentRoutes = newRouter();

type Kind = 'image/png' | 'image/jpeg' | 'video/mp4' | 'video/quicktime' | 'video/webm';
const EXT: Record<Kind, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

/** Decide the type from the file's own bytes, never from the browser's claim. */
function sniff(bytes: Uint8Array): Kind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** Upload one picture or short video. The client sends files one at a time so each can fail and retry on its own. */
attachmentRoutes.post('/issues/:ref/attachments', async (c) => {
  const access = c.var.access;
  const issue = await loadIssue(c, c.req.param('ref'));
  requirePerm(access.issuePermissions(issue).attach, 'add pictures or videos to this issue');
  const settings = await getSettings(c.env);
  const maxBytes = Number(settings.max_screenshot_bytes) || 2 * 1024 * 1024;
  const maxCount = Number(settings.max_screenshots) || 10;
  const videoOn = settings.video_enabled === 'true';
  const maxVideo = videoOn ? Number(settings.max_video_bytes) || 50 * 1024 * 1024 : 0;
  const mb = (n: number) => (n / 1048576).toFixed(0);

  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > Math.max(maxBytes, maxVideo) + 64 * 1024) throw new HttpError(413, `The file is too large. Pictures up to ${mb(maxBytes)} MB${videoOn ? `, videos up to ${mb(maxVideo)} MB` : ''}.`, 'too_large');
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new HttpError(400, 'Expected a file upload', 'validation');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'No file received', 'validation');
  if (file.size === 0) throw new HttpError(400, 'The file is empty', 'validation');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type || (type.startsWith('video/') && !videoOn)) {
    throw new HttpError(415, videoOn ? 'Use a PNG or JPEG picture, or an MP4, MOV or WebM video.' : 'Only PNG or JPEG pictures are supported.', 'unsupported_type');
  }
  const limit = type.startsWith('video/') ? maxVideo : maxBytes;
  if (file.size > limit) throw new HttpError(413, `${type.startsWith('video/') ? 'Videos' : 'Pictures'} must be ${mb(limit)} MB or smaller.`, 'too_large');

  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM attachments WHERE issue_id = ? AND deleted_at IS NULL').bind(issue.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= maxCount) throw new HttpError(409, `This ticket already has the maximum of ${maxCount} pictures and videos.`, 'limit_reached');

  const key = `issues/${issue.id}/${randomToken(16)}.${EXT[type]}`;
  const filename = (file.name || (type.startsWith('video/') ? 'video' : 'picture')).replace(/[^\w.\- ]+/g, '_').slice(0, 120);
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
      throw new HttpError(409, `This ticket already has the maximum of ${maxCount} pictures and videos.`, 'limit_reached');
    }
    return c.json({ id, filename, content_type: type, size_bytes: bytes.length }, 201);
  } catch (e) {
    if (!(e instanceof HttpError)) await c.env.EVIDENCE.delete(key);
    throw e;
  }
});

/** Serve a picture or video only to users who can see its ticket. Supports byte ranges (needed for video on iPhone). */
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
  const headers: Record<string, string> = {
    'content-type': row.content_type,
    'content-disposition': `inline; filename="${row.filename.replace(/"/g, '')}"`,
    'cache-control': 'private, max-age=300',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
  if (m && (m[1] || m[2])) {
    const head = await c.env.EVIDENCE.head(row.r2_key);
    if (!head) throw new HttpError(404, 'Not found', 'not_found');
    const size = head.size;
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    const obj = await c.env.EVIDENCE.get(row.r2_key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) throw new HttpError(404, 'Not found', 'not_found');
    return new Response(obj.body, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
  }
  const obj = await c.env.EVIDENCE.get(row.r2_key);
  if (!obj) throw new HttpError(404, 'Not found', 'not_found');
  return new Response(obj.body, { headers: { ...headers, 'content-length': String(obj.size) } });
});
