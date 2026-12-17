-- Fuller card descriptions and a category label, written from each app's own site or README.
-- Only replaces text an admin has not changed since the initial list.
UPDATE hub_apps SET description = 'Report bugs, suggest features and follow each request through to the fix, for every Arsela app.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Arsela Feedback Hub' AND description = 'Bugs and feature requests';
UPDATE hub_apps SET description = 'Track Arsela''s project portfolio: projects, tasks, owners and progress in one shared, role-based workspace.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'CoProjecta' AND description = 'Projects and tasks';
UPDATE hub_apps SET description = 'Leave management: request time off and keep track of leave across the team.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Coordinatra' AND description = 'Leave management';
UPDATE hub_apps SET description = 'Maida Vale''s weekly industry brief: executive summary, market indicators, trends and sourced answers to your questions.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Maida Vale Weekly Brief' AND description = 'Weekly news and analysis';
UPDATE hub_apps SET description = 'Capture receipts, submit expense claims, manage approvals and track spending across teams.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Costentra' AND description = 'Expense claims';
UPDATE hub_apps SET description = 'Hazard reporting, incident investigation and safety insights for workplace health and safety.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'WiraSafe' AND description = 'Work health and safety';
UPDATE hub_apps SET description = 'Budgets, planning and invoicing, with expense approvals, cash flow and financial reports.', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE name = 'Beacon by Arsela' AND description = 'Budgeting and invoicing';

UPDATE hub_apps SET category = 'Feedback' WHERE name = 'Arsela Feedback Hub' AND category = '';
UPDATE hub_apps SET category = 'Projects' WHERE name = 'CoProjecta' AND category = '';
UPDATE hub_apps SET category = 'People' WHERE name = 'Coordinatra' AND category = '';
UPDATE hub_apps SET category = 'Insights' WHERE name = 'Maida Vale Weekly Brief' AND category = '';
UPDATE hub_apps SET category = 'Finance' WHERE name = 'Costentra' AND category = '';
UPDATE hub_apps SET category = 'Safety' WHERE name = 'WiraSafe' AND category = '';
UPDATE hub_apps SET category = 'Finance' WHERE name = 'Beacon by Arsela' AND category = '';
