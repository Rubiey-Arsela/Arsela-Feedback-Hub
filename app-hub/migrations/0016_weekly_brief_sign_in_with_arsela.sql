-- Maida Vale Weekly Brief now supports "Sign in with Arsela" for staff: the card signs people straight in.
UPDATE hub_apps SET launch_url = 'https://maida-vale-weekly-brief.pages.dev/auth/arsela/start', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Maida Vale Weekly Brief' AND launch_url = 'https://maida-vale-weekly-brief.pages.dev/';
