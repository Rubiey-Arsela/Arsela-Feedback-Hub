-- Haqsatara is not Arsela's own workers app: describe it neutrally (owner, 18 Dec 2026).
UPDATE hub_apps SET description = 'A migrant workers app.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Haqsatara' AND description = 'Arsela''s migrant workers app.';
