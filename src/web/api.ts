export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = '',
  ) {
    super(message);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'feedback-hub', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new CustomEvent('fh:unauthenticated'));
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.code);
  }
  return data as T;
}

/** Upload one file with progress. Resolves with the server response or rejects with ApiError. */
export function uploadFile(ref: string, file: File, onProgress: (pct: number) => void): Promise<{ id: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/issues/${encodeURIComponent(ref)}/attachments`);
    xhr.setRequestHeader('x-requested-with', 'feedback-hub');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: any = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error || `Upload failed (${xhr.status})`, data.code));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Network error. Check your connection and retry.'));
    const fd = new FormData();
    fd.append('file', file, file.name);
    xhr.send(fd);
  });
}

export async function signOut() {
  try {
    const r = await fetch('/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'feedback-hub' }, credentials: 'same-origin' });
    const data: any = await r.json().catch(() => ({}));
    window.location.href = data.redirect || '/?signed_out=1';
  } catch {
    window.location.href = '/?signed_out=1';
  }
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  needs_testing: 'Needs Testing',
  testing_complete: 'Testing Complete',
  closed: 'Closed',
};
export const PRIORITY_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
export const TYPE_LABEL: Record<string, string> = { bug: 'Bug', feature: 'Feature Request' };
export const CHANNEL_LABEL: Record<string, string> = { direct: 'Logged directly', email: 'Email', whatsapp: 'WhatsApp', teams: 'Teams', phone: 'Phone', in_person: 'In person', other: 'Other' };
export const CLOSE_LABEL: Record<string, string> = { verified: 'Verified', duplicate: 'Duplicate', deferred: 'Deferred', declined: 'Declined', cannot_reproduce: 'Cannot reproduce' };

export function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return withTime
    ? d.toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

export interface Me {
  user: { id: number; email: string; display_name: string; is_admin: boolean; home_company_id: number | null; must_change_password?: boolean };
  settings: Record<string, string>;
  companies: { id: number; name: string; active: number }[];
  applications: { id: number; name: string; description: string; active: number }[];
  combos: { company_id: number; application_id: number; roles: string[]; can_report: boolean; can_triage: boolean }[];
  capabilities: { triage: boolean; develop: boolean; test: boolean; report: boolean };
  environment: string;
}
