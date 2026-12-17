import type { AppRow } from './apps';
import type { Env, SessionUser } from './env';

/**
 * Who can open which app. Everyone sees every app; this decides Open vs locked.
 * Precedence: admin > person's block > person's grant > open to everyone > email domain > none.
 * Until an app checks the App Hub's sign-in itself (phase 2), a lock here hides the link but is not
 * a security boundary inside that app.
 */
export type AccessReason = 'admin' | 'blocked' | 'granted' | 'everyone' | 'domain' | 'none' | 'signed_out';
export interface AppAccess {
  allowed: boolean;
  reason: AccessReason;
}

export const domainOf = (email: string) => email.split('@')[1]?.toLowerCase() ?? '';

export async function overridesFor(env: Env, email: string) {
  const rows = (await env.HUB_DB.prepare('SELECT app_id, effect FROM hub_user_access WHERE email = ?').bind(email).all<{ app_id: number; effect: 'grant' | 'block' }>()).results ?? [];
  return new Map(rows.map((r) => [r.app_id, r.effect]));
}

export async function domainAppsFor(env: Env, email: string) {
  const rows = (await env.HUB_DB.prepare('SELECT app_id FROM hub_domain_rules WHERE domain = ?').bind(domainOf(email)).all<{ app_id: number }>()).results ?? [];
  return new Set(rows.map((r) => r.app_id));
}

export function decide(app: AppRow, ctx: { signedIn: boolean; isAdmin: boolean; override?: 'grant' | 'block'; domainAllows: boolean }): AppAccess {
  if (!ctx.signedIn) return app.open_to_all ? { allowed: true, reason: 'everyone' } : { allowed: false, reason: 'signed_out' };
  if (ctx.isAdmin) return { allowed: true, reason: 'admin' };
  if (ctx.override === 'block') return { allowed: false, reason: 'blocked' };
  if (ctx.override === 'grant') return { allowed: true, reason: 'granted' };
  if (app.open_to_all) return { allowed: true, reason: 'everyone' };
  if (ctx.domainAllows) return { allowed: true, reason: 'domain' };
  return { allowed: false, reason: 'none' };
}

/** Access to every app for a person (signed-in user, or someone an admin is looking up). */
export async function accessFor(env: Env, who: { email: string; isAdmin: boolean } | null, apps: AppRow[]) {
  const out = new Map<number, AppAccess>();
  if (!who) {
    for (const a of apps) out.set(a.id, decide(a, { signedIn: false, isAdmin: false, domainAllows: false }));
    return out;
  }
  const [overrides, domainApps] = await Promise.all([overridesFor(env, who.email), domainAppsFor(env, who.email)]);
  for (const a of apps) out.set(a.id, decide(a, { signedIn: true, isAdmin: who.isAdmin, override: overrides.get(a.id), domainAllows: domainApps.has(a.id) }));
  return out;
}

export const sessionWho = (u: SessionUser | null) => (u ? { email: u.email, isAdmin: u.isAdmin } : null);
