export type Platform = 'ios' | 'android' | 'windows' | 'macos' | 'web';

export interface InstallOption {
  platform: Platform;
  url: string | null;
  instructions: string;
}

export interface DirectoryApp {
  id: number;
  name: string;
  description: string;
  category: string;
  url: string | null;
  pending_note: string;
  logo_url: string | null;
  featured: boolean;
  /** A demo app: the card shows a "Demo" badge. */
  demo: boolean;
  /** open: can open. sign_in: signed out. locked: no access for this person. pending: no link yet. */
  access: 'open' | 'sign_in' | 'locked' | 'pending';
  install_options: InstallOption[];
}

export interface AdminInstallOption {
  platform: Platform;
  url: string;
  instructions: string;
  verified: boolean;
}

export interface AdminApp {
  id: number;
  name: string;
  description: string;
  category: string;
  link_source: 'custom' | 'feedback_hub';
  launch_url: string;
  resolved_url: string | null;
  pending_note: string;
  icon: string;
  has_logo: boolean;
  logo_url: string | null;
  featured: boolean;
  visible: boolean;
  open_to_all: boolean;
  demo: boolean;
  domains: string[];
  updated_at: string;
  updated_by: string;
  install_options: AdminInstallOption[];
}

export interface Domain {
  domain: string;
  label: string;
}

export type AccessReason = 'admin' | 'blocked' | 'granted' | 'everyone' | 'domain' | 'none' | 'signed_out';

export interface PersonApp {
  id: number;
  name: string;
  visible: boolean;
  logo_url: string | null;
  allowed: boolean;
  reason: AccessReason;
  override: 'grant' | 'block' | null;
  default_allowed: boolean;
}

export interface Person {
  email: string;
  company: string | null;
  account: { name: string; status: string; is_admin: boolean } | null;
  apps: PersonApp[];
}

export interface Override {
  email: string;
  effect: 'grant' | 'block';
  set_by: string;
  set_at: string;
  app_id: number;
  app: string;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
}

export interface Config {
  environment: string;
  feedback_url: string | null;
  directory_access: 'open' | 'signed_in';
  user: SessionUser | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'x-requested-with': 'app-hub' };
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    payload = body;
    headers['content-type'] = body.type || 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong. Please try again.', data.code ?? 'error');
  return data as T;
}

export const PLATFORM_LABELS: Record<Platform, { title: string; action: string }> = {
  ios: { title: 'iPhone and iPad', action: 'Get it on the App Store' },
  android: { title: 'Android', action: 'Get it on Google Play' },
  windows: { title: 'Windows', action: 'Download for Windows' },
  macos: { title: 'macOS', action: 'Download for Mac' },
  web: { title: 'Install from your browser', action: 'Open install guide' },
};
