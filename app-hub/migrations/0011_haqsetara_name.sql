-- The app's name is spelled Haqsetara (owner, 18 Dec 2026).
UPDATE hub_apps SET name = 'Haqsetara', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Haqsatara' AND NOT EXISTS (SELECT 1 FROM hub_apps WHERE name = 'Haqsetara');
