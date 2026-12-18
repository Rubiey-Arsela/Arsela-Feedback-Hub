-- Haqsatara's link confirmed by the owner (18 Dec 2026).
UPDATE hub_apps SET launch_url = 'https://humanrightsos.pages.dev/login', pending_note = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Haqsatara' AND launch_url = '';
