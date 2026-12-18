-- Owner request (18 Dec 2026): Evolusi Learning and Comentrix are open to everyone, like Feedback Hub.
-- Each app still has its own sign-in.
UPDATE hub_apps SET open_to_all = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name IN ('Evolusi Learning', 'Comentrix');
