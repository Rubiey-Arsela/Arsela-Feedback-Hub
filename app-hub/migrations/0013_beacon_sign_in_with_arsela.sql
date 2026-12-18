-- Beacon now uses "Sign in with Arsela" only (live 18 Dec 2026): the card signs people straight in.
UPDATE hub_apps SET launch_url = 'https://beacon-arsela.pages.dev/api/auth/arsela/start', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Beacon by Arsela' AND launch_url = 'https://beacon-arsela.pages.dev/';
