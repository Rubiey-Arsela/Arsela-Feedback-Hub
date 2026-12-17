-- Initial app list from the App Hub SOW. Admins maintain it afterwards in /admin.
-- No install options are seeded: each must be added and verified by an admin before it is shown.
INSERT INTO hub_apps (name, description, category, link_source, launch_url, pending_note, icon, featured, visible, sort_order, updated_by) VALUES
  ('Arsela Feedback Hub', 'Bugs and feature requests', '', 'feedback_hub', '', '', 'feedback-hub', 1, 1, 10, 'initial list'),
  ('CoProjecta', 'Projects and tasks', '', 'custom', 'https://coprojecta.pages.dev/#/login', '', 'coprojecta', 0, 1, 20, 'initial list'),
  ('Coordinatra', 'Leave management', '', 'custom', 'https://coordinatra.pages.dev/', '', 'coordinatra', 0, 1, 30, 'initial list'),
  ('Maida Vale Weekly Brief', 'Weekly news and analysis', '', 'custom', 'https://maida-vale-weekly-brief.pages.dev/', '', 'weekly-brief', 0, 1, 40, 'initial list'),
  ('Costentra', 'Expense claims', '', 'custom', 'https://costentra-site.pages.dev/', '', 'costentra', 0, 1, 50, 'initial list'),
  -- CONFIRM: whsapp-admin is the admin site; confirm the intended staff link.
  ('WiraSafe', 'Work health and safety', '', 'custom', 'https://whsapp-admin.pages.dev/', '', 'wirasafe', 0, 1, 60, 'initial list'),
  -- Placeholder until its launch URL and description are confirmed.
  ('Haqsatara', '', '', 'custom', '', 'Link to be confirmed', 'haqsatara', 0, 1, 70, 'initial list');
