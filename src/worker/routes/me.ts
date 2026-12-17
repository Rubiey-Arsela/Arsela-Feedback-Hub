import { newRouter } from '../app';
import { getSettings } from '../issues-lib';

export const meRoutes = newRouter();

const PUBLIC_SETTINGS = ['app_name', 'max_screenshots', 'max_screenshot_bytes', 'logo_light_url', 'logo_dark_url', 'favicon_url', 'video_enabled', 'max_video_bytes'];

meRoutes.get('/', async (c) => {
  const access = c.var.access;
  const u = access.user;
  const db = c.env.DB;
  const settings = await getSettings(c.env);
  const combosSql = access.isAdmin
    ? `SELECT ca.company_id, ca.application_id, (ca.active AND c.active AND a.active) AS reportable FROM company_applications ca JOIN companies c ON c.id = ca.company_id JOIN applications a ON a.id = ca.application_id`
    : `SELECT DISTINCT g.company_id, g.application_id,
         COALESCE((SELECT ca.active FROM company_applications ca WHERE ca.company_id = g.company_id AND ca.application_id = g.application_id), 0) AND c.active AND a.active AS reportable
       FROM access_grants g JOIN companies c ON c.id = g.company_id JOIN applications a ON a.id = g.application_id WHERE g.user_id = ?`;
  const combosStmt = access.isAdmin ? db.prepare(combosSql) : db.prepare(combosSql).bind(u.id);
  const [combosRes, companies, apps] = await db.batch([
    combosStmt,
    db.prepare('SELECT id, name, active FROM companies ORDER BY name'),
    db.prepare('SELECT id, name, description, active FROM applications ORDER BY name'),
  ]);
  const combos = (combosRes.results as { company_id: number; application_id: number; reportable: number }[]).map((r) => ({
    company_id: r.company_id,
    application_id: r.application_id,
    roles: [...access.rolesFor(r.company_id, r.application_id)],
    can_report: !!r.reportable && access.canReport(r.company_id, r.application_id),
    can_triage: access.canTriage(r.company_id, r.application_id),
  }));
  const companyIds = new Set(combos.map((x) => x.company_id));
  const appIds = new Set(combos.map((x) => x.application_id));
  const allRoles = new Set(access.grants.map((g) => g.role));
  return c.json({
    user: { id: u.id, email: u.email, display_name: u.display_name, is_admin: access.isAdmin, home_company_id: u.home_company_id, must_change_password: !!u.must_change_password },
    settings: Object.fromEntries(PUBLIC_SETTINGS.map((k) => [k, settings[k] ?? ''])),
    companies: (companies.results as { id: number }[]).filter((x) => access.isAdmin || companyIds.has(x.id)),
    applications: (apps.results as { id: number }[]).filter((x) => access.isAdmin || appIds.has(x.id)),
    combos,
    capabilities: {
      triage: access.isAdmin || combos.some((x) => x.can_triage),
      develop: access.isAdmin || allRoles.has('developer') || allRoles.has('coordinator'),
      test: access.isAdmin || allRoles.has('tester'),
      report: combos.some((x) => x.can_report),
    },
    environment: c.env.ENVIRONMENT,
  });
});
