-- CoProjecta now supports "Sign in with Arsela" (live 18 Dec 2026): the card signs people straight in.
UPDATE hub_apps SET launch_url = 'https://coprojecta.pages.dev/api/auth/arsela/start', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'CoProjecta' AND launch_url = 'https://coprojecta.pages.dev/#/login';
