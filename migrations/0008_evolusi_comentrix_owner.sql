-- Keith Symondson owns Evolusi and Comentrix (owner correction, 18 Dec 2026).
UPDATE applications SET primary_owner_id = (SELECT id FROM users WHERE email = 'keithsymondson@arselaresources.com.au')
WHERE name IN ('Evolusi', 'Comentrix');
