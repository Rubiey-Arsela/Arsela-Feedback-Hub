-- Add Evolusi and Comentrix (owner request, 18 Dec 2026), available to every company and user.
INSERT INTO applications (name, description, reference_url, primary_owner_id)
SELECT 'Evolusi', 'Training platform', 'https://evolusilearning.com/en/home',
       (SELECT id FROM users WHERE email = 'rubieysuhaimi@arselaresources.com.au')
WHERE NOT EXISTS (SELECT 1 FROM applications WHERE name = 'Evolusi');

INSERT INTO applications (name, description, reference_url, primary_owner_id)
SELECT 'Comentrix', 'Policy compliance: acknowledgements, quizzes and role-based access for HR teams', 'https://comentrix.pages.dev',
       (SELECT id FROM users WHERE email = 'rubieysuhaimi@arselaresources.com.au')
WHERE NOT EXISTS (SELECT 1 FROM applications WHERE name = 'Comentrix');

-- Offer both apps to every company.
INSERT OR IGNORE INTO company_applications (company_id, application_id, active)
SELECT c.id, a.id, 1 FROM companies c, applications a WHERE a.name IN ('Evolusi', 'Comentrix');

-- Existing staff can report on both apps for their own company (new staff get this when they sign up).
INSERT OR IGNORE INTO access_grants (user_id, company_id, application_id, role)
SELECT u.id, u.home_company_id, a.id, 'reporter'
FROM users u, applications a
WHERE a.name IN ('Evolusi', 'Comentrix') AND u.is_admin = 0 AND u.status <> 'deactivated' AND u.home_company_id IS NOT NULL;
