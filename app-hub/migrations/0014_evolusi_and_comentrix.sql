-- Two more apps (owner request 18 Dec 2026), placed after Haqsetara. Skipped if an app with the same name
-- already exists (e.g. added in /admin). Like other apps not assigned to a company, only Arsela staff
-- (and admins) can open them until an admin adds rules under "Who can open it".
INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_by)
SELECT 'Evolusi Learning', 'A training platform for courses and staff development, to help people learn, grow and advance.', 'Training', 'custom',
       'https://evolusilearning.com/en/home', '', 'evolusi', 0, 1,
       COALESCE((SELECT MAX(sort_order) FROM hub_apps), 70) + 10, 'owner request'
WHERE NOT EXISTS (SELECT 1 FROM hub_apps WHERE name = 'Evolusi Learning' COLLATE NOCASE);

INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_by)
SELECT 'Comentrix', 'Policy compliance made simple: share policies, track acknowledgements in real time and check understanding with built-in quizzes.', 'Compliance', 'custom',
       'https://comentrix.pages.dev/', '', 'comentrix', 0, 1,
       COALESCE((SELECT MAX(sort_order) FROM hub_apps), 80) + 10, 'owner request'
WHERE NOT EXISTS (SELECT 1 FROM hub_apps WHERE name = 'Comentrix' COLLATE NOCASE);

INSERT OR IGNORE INTO hub_domain_rules (domain, app_id)
SELECT 'arselaresources.com.au', id FROM hub_apps WHERE name IN ('Evolusi Learning', 'Comentrix')
  AND EXISTS (SELECT 1 FROM hub_domains WHERE domain = 'arselaresources.com.au');
