-- Haqsatara is the migrant workers app (owner, 18 Dec 2026). Its link is still to be confirmed.
UPDATE hub_apps SET description = 'Arsela''s migrant workers app.', category = CASE WHEN category = '' THEN 'Workforce' ELSE category END,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Haqsatara' AND description = '';
