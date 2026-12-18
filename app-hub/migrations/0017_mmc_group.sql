-- MMC (owner decision 18 Dec 2026): MMC staff can open every app except
-- Maida Vale Weekly Brief, WiraSafe and Haqsetara.
-- Only mmc.com.my for now; other MMC group companies' email domains are added once confirmed.
INSERT OR IGNORE INTO hub_domains (domain, label) VALUES ('mmc.com.my', 'MMC');
INSERT OR IGNORE INTO hub_domain_rules (domain, app_id) SELECT 'mmc.com.my', id FROM hub_apps
  WHERE name NOT IN ('Maida Vale Weekly Brief', 'WiraSafe', 'Haqsetara');

-- Two MMC staff read the Maida Vale Weekly Brief (Nur Azah also edits it there), so they get it by name.
INSERT OR IGNORE INTO hub_user_access (email, app_id, effect, set_by)
  SELECT e.email, a.id, 'grant', 'rubieysuhaimi@arselaresources.com.au' FROM hub_apps a
  JOIN (SELECT 'nur.azah@mmc.com.my' AS email UNION ALL SELECT 'azmi.yaakop@mmc.com.my') e
  WHERE a.name = 'Maida Vale Weekly Brief';
