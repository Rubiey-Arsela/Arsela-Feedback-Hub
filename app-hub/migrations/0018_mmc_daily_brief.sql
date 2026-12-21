-- MMC Daily Brief (owner request 18 Dec 2026): a separate app from the Maida Vale Weekly Brief.
-- Only Arsela Resources and MMC staff can open it (plus admins). Its link is not known yet, so the card
-- shows "Link to be confirmed" until an admin adds it in /admin. Uses MMC's own logo.
INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_by)
SELECT 'MMC Daily Brief', 'A daily briefing for MMC Group: the news, market signals and developments that matter to MMC companies.', 'Insights', 'custom',
       '', 'Link to be confirmed', 'mmc', 0, 1,
       COALESCE((SELECT sort_order FROM hub_apps WHERE name = 'Maida Vale Weekly Brief'), 40) + 1, 'owner request'
WHERE NOT EXISTS (SELECT 1 FROM hub_apps WHERE name = 'MMC Daily Brief' COLLATE NOCASE);

INSERT OR IGNORE INTO hub_domain_rules (domain, app_id)
SELECT d.domain, a.id FROM hub_apps a
  JOIN (SELECT 'arselaresources.com.au' AS domain UNION ALL SELECT 'mmc.com.my') d
  WHERE a.name = 'MMC Daily Brief' AND EXISTS (SELECT 1 FROM hub_domains WHERE domain = d.domain);
