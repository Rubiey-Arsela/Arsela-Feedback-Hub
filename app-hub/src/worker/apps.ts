import { z } from 'zod';
import type { Env } from './env';

export const PLATFORMS = ['ios', 'android', 'windows', 'macos', 'web'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Built-in icons. Feedback Hub's logo and Costentra's mark (from its own site) are real; the others are temporary until approved logos arrive. */
export const BUILTIN_ICONS: Record<string, string> = {
  'feedback-hub': '/brand/feedback-hub-icon.png',
  coprojecta: '/icons/coprojecta.svg',
  coordinatra: '/icons/coordinatra.svg',
  'weekly-brief': '/icons/weekly-brief.svg',
  costentra: '/icons/costentra.png',
  wirasafe: '/icons/wirasafe.svg',
  beacon: '/icons/beacon.png',
  haqsatara: '/icons/haqsatara.svg',
};

/** Approved app-store hosts. Other install links must be HTTPS. */
const STORE_HOSTS: Partial<Record<Platform, string[]>> = {
  ios: ['apps.apple.com', 'testflight.apple.com'],
  android: ['play.google.com'],
};

/** HTTPS only (plain HTTP is allowed for localhost while developing). No embedded credentials. */
export function isSafeUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

const text = (max: number) => z.string().trim().max(max);
const url = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || isSafeUrl(v), 'Enter a full https:// address.');

export const installOptionInput = z
  .object({
    platform: z.enum(PLATFORMS),
    url,
    instructions: text(600),
    verified: z.boolean(),
  })
  .superRefine((o, ctx) => {
    if (o.platform === 'web') {
      if (!o.instructions) ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'Browser install needs short instructions.' });
      return;
    }
    if (!o.url) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'Add the store or download link.' });
      return;
    }
    const hosts = STORE_HOSTS[o.platform];
    if (hosts && !hosts.includes(new URL(o.url).hostname)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: `Use an approved store link (${hosts.join(' or ')}).` });
    }
  });

export const appInput = z
  .object({
    name: text(60).min(1, 'Enter the app name.'),
    description: text(120),
    category: text(30),
    link_source: z.enum(['custom', 'feedback_hub']),
    launch_url: url,
    pending_note: text(60),
    icon: z.string().refine((v) => v === '' || v in BUILTIN_ICONS, 'Choose an icon from the list.'),
    featured: z.boolean(),
    visible: z.boolean(),
    install_options: z.array(installOptionInput).max(PLATFORMS.length),
  })
  .superRefine((a, ctx) => {
    const seen = new Set<string>();
    a.install_options.forEach((o, i) => {
      if (seen.has(o.platform)) ctx.addIssue({ code: 'custom', path: ['install_options', i, 'platform'], message: 'Each platform can be listed once.' });
      seen.add(o.platform);
    });
  });
export type AppInput = z.infer<typeof appInput>;

export interface AppRow {
  id: number;
  name: string;
  description: string;
  category: string;
  link_source: 'custom' | 'feedback_hub';
  launch_url: string;
  pending_note: string;
  icon: string;
  logo_version: string | null;
  featured: number;
  visible: number;
  sort_order: number;
  updated_at: string;
  updated_by: string;
}

export interface InstallRow {
  id: number;
  app_id: number;
  platform: Platform;
  url: string;
  instructions: string;
  verified: number;
}

export const feedbackUrl = (env: Env) => (isSafeUrl(env.FEEDBACK_HUB_URL ?? '') ? env.FEEDBACK_HUB_URL : '');

export function resolvedUrl(env: Env, a: AppRow): string {
  return a.link_source === 'feedback_hub' ? feedbackUrl(env) : a.launch_url;
}

export function logoUrl(a: AppRow): string | null {
  if (a.logo_version) return `/logos/${a.id}?v=${a.logo_version}`;
  return BUILTIN_ICONS[a.icon] ?? null;
}

export async function loadApps(env: Env, opts: { includeHidden: boolean }) {
  const [apps, opts2] = await env.HUB_DB.batch([
    env.HUB_DB.prepare(`SELECT * FROM hub_apps ${opts.includeHidden ? '' : 'WHERE visible = 1'} ORDER BY sort_order, id`),
    env.HUB_DB.prepare(`SELECT * FROM hub_install_options ORDER BY app_id, CASE platform WHEN 'ios' THEN 1 WHEN 'android' THEN 2 WHEN 'windows' THEN 3 WHEN 'macos' THEN 4 ELSE 5 END`),
  ]);
  const byApp = new Map<number, InstallRow[]>();
  for (const o of (opts2.results ?? []) as unknown as InstallRow[]) {
    if (!byApp.has(o.app_id)) byApp.set(o.app_id, []);
    byApp.get(o.app_id)!.push(o);
  }
  return ((apps.results ?? []) as unknown as AppRow[]).map((a) => ({ app: a, options: byApp.get(a.id) ?? [] }));
}

/** What staff see: visible apps, resolved links, and only verified install options. */
export function publicApp(env: Env, a: AppRow, options: InstallRow[]) {
  const url = resolvedUrl(env, a);
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    category: a.category,
    url: url || null,
    pending_note: url ? '' : a.pending_note || 'Link to be confirmed',
    logo_url: logoUrl(a),
    featured: a.featured === 1,
    install_options: options.filter((o) => o.verified === 1).map((o) => ({ platform: o.platform, url: o.url || null, instructions: o.instructions })),
  };
}

export function adminApp(env: Env, a: AppRow, options: InstallRow[]) {
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    category: a.category,
    link_source: a.link_source,
    launch_url: a.launch_url,
    resolved_url: resolvedUrl(env, a) || null,
    pending_note: a.pending_note,
    icon: a.icon,
    has_logo: !!a.logo_version,
    logo_url: logoUrl(a),
    featured: a.featured === 1,
    visible: a.visible === 1,
    sort_order: a.sort_order,
    updated_at: a.updated_at,
    updated_by: a.updated_by,
    install_options: options.map((o) => ({ platform: o.platform, url: o.url, instructions: o.instructions, verified: o.verified === 1 })),
  };
}
