-- CoProjecta tracks projects for every company, not only Arsela's (owner's correction, 18 Dec 2026).
UPDATE hub_apps SET description = 'Track projects, tasks, owners and progress for every company in one shared, role-based workspace.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'CoProjecta' AND description = 'Track Arsela''s project portfolio: projects, tasks, owners and progress in one shared, role-based workspace.';
