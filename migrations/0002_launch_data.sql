-- Launch configuration from the SOW (17 Dec 2026). Not test data.
INSERT INTO companies (name) VALUES ('Arsela Resources'), ('Maida Vale'), ('Meridien One'), ('SFR');

-- Launch admins. Admin rights only take effect after the person signs in through the
-- configured identity provider with a verified email that matches exactly.
INSERT INTO users (email, display_name, is_admin, home_company_id, status)
VALUES ('rubieysuhaimi@arselaresources.com.au', 'Rubiey Suhaimi', 1, (SELECT id FROM companies WHERE name='Arsela Resources'), 'invited'),
       ('keithsymondson@arselaresources.com.au', 'Keith Symondson', 1, (SELECT id FROM companies WHERE name='Arsela Resources'), 'invited');

INSERT INTO applications (name, description, reference_url, primary_owner_id) VALUES
 ('CoProjecta', 'Project and task management', 'https://coprojecta.pages.dev/#/login', (SELECT id FROM users WHERE email='rubieysuhaimi@arselaresources.com.au')),
 ('Weekly Brief', 'Weekly Brief platform', 'https://maida-vale-weekly-brief.pages.dev/', (SELECT id FROM users WHERE email='rubieysuhaimi@arselaresources.com.au')),
 ('Beacon by Arsela', 'Budgeting and reporting', 'https://coplanistra.pages.dev/#/reports', (SELECT id FROM users WHERE email='rubieysuhaimi@arselaresources.com.au')),
 ('Costentra', 'Expense claims', 'https://costentra-site.pages.dev/', (SELECT id FROM users WHERE email='keithsymondson@arselaresources.com.au')),
 ('Coordinatra', 'Leave management', 'https://coordinatra.pages.dev/', (SELECT id FROM users WHERE email='keithsymondson@arselaresources.com.au')),
 ('Haqsatara', 'To confirm', '', (SELECT id FROM users WHERE email='keithsymondson@arselaresources.com.au')),
 ('WiraSafe', 'Occupational health and safety software', '', (SELECT id FROM users WHERE email='keithsymondson@arselaresources.com.au')),
 ('RoboCapture', 'Mobile capture app', '', (SELECT id FROM users WHERE email='keithsymondson@arselaresources.com.au'));

-- Which apps each company uses is a decision pending approval (SOW section 8).
-- Until confirmed, every launch company is linked to every launch app; admins can change this.
INSERT INTO company_applications (company_id, application_id)
SELECT c.id, a.id FROM companies c CROSS JOIN applications a;

INSERT INTO settings (key, value) VALUES
 ('app_name', 'Arsela Feedback Hub'),
 ('max_screenshots', '10'),
 ('max_screenshot_bytes', '2097152'),
 ('logo_light_url', '/brand/arsela-logo-navy.png'),
 ('logo_dark_url', '/brand/arsela-logo-white.png'),
 ('favicon_url', '/brand/favicon.png'),
 ('video_enabled', 'false');
