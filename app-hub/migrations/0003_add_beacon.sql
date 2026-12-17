-- Beacon by Arsela (owner request 17 Dec 2026): budgeting and invoicing. Placed after WiraSafe, before the
-- Haqsatara placeholder. Skipped if an app with this name already exists (e.g. added in /admin).
INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_by)
SELECT 'Beacon by Arsela', 'Budgeting and invoicing', '', 'custom', 'https://beacon-arsela.pages.dev/', '', 'beacon', 0, 1,
       COALESCE((SELECT sort_order FROM hub_apps WHERE name = 'WiraSafe'), 60) + 5, 'owner request'
WHERE NOT EXISTS (SELECT 1 FROM hub_apps WHERE name = 'Beacon by Arsela' COLLATE NOCASE);
