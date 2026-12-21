-- MMC Daily Brief is live: point its card at it (opens its own sign-in page).
UPDATE hub_apps SET launch_url = 'https://mmc-group-brief.arsela.workers.dev/', pending_note = '',
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'MMC Daily Brief' AND (launch_url IS NULL OR launch_url = '');
