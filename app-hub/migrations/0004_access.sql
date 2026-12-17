-- Central app permissions (owner decision 17 Dec 2026).
-- Everyone sees every app in the directory; these rules decide who can OPEN each one.
-- Order of precedence: App Hub admins open everything > a person's block > a person's grant >
-- "open to everyone" apps > their email domain's apps > no access.

-- Company email domains the App Hub recognises.
CREATE TABLE hub_domains (
  domain TEXT PRIMARY KEY COLLATE NOCASE,
  label TEXT NOT NULL
);

-- Which apps staff from each domain can open.
CREATE TABLE hub_domain_rules (
  domain TEXT NOT NULL REFERENCES hub_domains(domain) ON DELETE CASCADE,
  app_id INTEGER NOT NULL REFERENCES hub_apps(id) ON DELETE CASCADE,
  PRIMARY KEY (domain, app_id)
);

-- Per-person exceptions set by admins: grant an extra app, or block one.
CREATE TABLE hub_user_access (
  email TEXT NOT NULL COLLATE NOCASE,
  app_id INTEGER NOT NULL REFERENCES hub_apps(id) ON DELETE CASCADE,
  effect TEXT NOT NULL CHECK (effect IN ('grant','block')),
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (email, app_id)
);

-- Apps anyone can open (Arsela Feedback Hub: any staff can report an issue).
ALTER TABLE hub_apps ADD COLUMN open_to_all INTEGER NOT NULL DEFAULT 0;
UPDATE hub_apps SET open_to_all = 1 WHERE link_source = 'feedback_hub';

INSERT INTO hub_domains (domain, label) VALUES
  ('arselaresources.com.au', 'Arsela Resources'),
  ('maidavale.com.my', 'Maida Vale'),
  ('meridienone.ai', 'Meridien One'),
  ('sfr.com.my', 'SFR');

-- Arsela Resources: every app.
INSERT INTO hub_domain_rules (domain, app_id) SELECT 'arselaresources.com.au', id FROM hub_apps;

-- Maida Vale: CoProjecta, Beacon, Costentra, Coordinatra and Maida Vale Weekly Brief.
INSERT INTO hub_domain_rules (domain, app_id) SELECT 'maidavale.com.my', id FROM hub_apps
  WHERE name IN ('CoProjecta', 'Beacon by Arsela', 'Costentra', 'Coordinatra', 'Maida Vale Weekly Brief');

-- Meridien One and SFR: CoProjecta, Beacon, Costentra and Coordinatra.
INSERT INTO hub_domain_rules (domain, app_id) SELECT d.domain, a.id FROM hub_apps a
  JOIN (SELECT 'meridienone.ai' AS domain UNION ALL SELECT 'sfr.com.my') d
  WHERE a.name IN ('CoProjecta', 'Beacon by Arsela', 'Costentra', 'Coordinatra');
