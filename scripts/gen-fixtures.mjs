#!/usr/bin/env node
// Generates SYNTHETIC test data (example.test accounts, fictional tickets) for local and staging.
// Adds two synthetic test apps so the queue can be checked with 10 apps and 120 active tickets (SOW 5 / AC 3).
// Usage: node scripts/gen-fixtures.mjs > fixtures/synthetic.sql
//        wrangler d1 execute DB --local --file fixtures/synthetic.sql            (local)
//        wrangler d1 execute DB --remote --env staging --file fixtures/synthetic.sql (staging only, never production)
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const out = [];
const sub = (sql) => `(${sql})`;
const co = (n) => sub(`SELECT id FROM companies WHERE name=${q(n)}`);
const app = (n) => sub(`SELECT id FROM applications WHERE name=${q(n)}`);
const user = (e) => sub(`SELECT id FROM users WHERE email=${q(e)}`);

out.push('-- SYNTHETIC TEST DATA. Do not load into production.');
out.push(`INSERT OR IGNORE INTO applications (name, description) VALUES ('Test App Nine', 'Synthetic app for scale testing'), ('Test App Ten', 'Synthetic app for scale testing');`);
out.push(`INSERT OR IGNORE INTO company_applications (company_id, application_id) SELECT c.id, a.id FROM companies c, applications a WHERE a.name IN ('Test App Nine','Test App Ten');`);

const people = [
  ...(process.argv.includes('--review')
    ? [
        ['review.admin.a@example.test', 'Review Admin A', 'Arsela Resources', []],
        ['review.admin.b@example.test', 'Review Admin B', 'Arsela Resources', []],
      ]
    : []),
  ['mv.reporter@example.test', 'Mia Reporter', 'Maida Vale', [['Maida Vale', '*', 'reporter']]],
  ['sfr.reporter@example.test', 'Sam Reporter', 'SFR', [['SFR', '*', 'reporter']]],
  ['dev.one@example.test', 'Dev One', 'Arsela Resources', [['*', '*', 'developer']]],
  ['tester.one@example.test', 'Tess Tester', 'Arsela Resources', [['*', '*', 'tester']]],
  ['coord.one@example.test', 'Cora Coordinator', 'Arsela Resources', [['*', '*', 'coordinator']]],
  ['support.shared@example.test', 'Shared Support', 'Arsela Resources', [['Maida Vale', '*', 'reporter'], ['SFR', '*', 'reporter'], ['Maida Vale', '*', 'coordinator'], ['SFR', '*', 'coordinator']]],
  ['viewer.one@example.test', 'Vic Viewer', 'Meridien One', [['Meridien One', '*', 'viewer']]],
];
for (const [email, name, home, grants] of people) {
  out.push(`INSERT OR IGNORE INTO users (email, display_name, home_company_id, status) VALUES (${q(email)}, ${q(name)}, ${co(home)}, 'invited');`);
  for (const [c, a, role] of grants) {
    out.push(
      `INSERT OR IGNORE INTO access_grants (user_id, company_id, application_id, role) SELECT ${user(email)}, c.id, a.id, ${q(role)} FROM companies c, applications a WHERE ${c === '*' ? '1=1' : `c.name=${q(c)}`} AND ${a === '*' ? '1=1' : `a.name=${q(a)}`};`,
    );
  }
}
if (process.argv.includes('--review')) out.push(`UPDATE users SET is_admin = 1 WHERE email IN ('review.admin.a@example.test','review.admin.b@example.test');`);
// Secondary owners for testing hand-off (real secondaries are still to be confirmed).
out.push(`UPDATE applications SET secondary_owner_id = ${user('coord.one@example.test')} WHERE secondary_owner_id IS NULL AND name IN ('CoProjecta','Costentra');`);
out.push(`UPDATE applications SET primary_owner_id = ${user('coord.one@example.test')} WHERE name = 'Test App Nine';`);

const companies = ['Arsela Resources', 'Maida Vale', 'Meridien One', 'SFR'];
const apps = ['CoProjecta', 'Weekly Brief', 'Beacon by Arsela', 'Costentra', 'Coordinatra', 'Haqsatara', 'WiraSafe', 'RoboCapture', 'Test App Nine', 'Test App Ten'];
const statuses = ['open', 'open', 'in_progress', 'needs_testing', 'testing_complete'];
const prios = [null, 'low', 'medium', 'high', 'critical'];
const areas = ['Login', 'Dashboard', 'Reports', 'Approvals', 'Mobile upload', 'Settings', 'Exports'];
const NEXT = `(SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='issues'), 0) + 1)`;
const base = Date.parse('2026-11-01T00:00:00Z');
for (let n = 1; n <= 120; n++) {
  const c = companies[n % 4];
  const a = apps[n % 10];
  const type = n % 3 === 0 ? 'feature' : 'bug';
  const st = statuses[Math.floor(n / 10) % statuses.length];
  const pr = prios[(n * 3) % prios.length];
  const created = new Date(base + n * 3600_000 * 7).toISOString();
  const target = n % 4 === 0 ? `'2026-12-${String((n % 27) + 1).padStart(2, '0')}'` : 'NULL';
  const assignee = st === 'open' && n % 2 ? 'NULL' : user('dev.one@example.test');
  const tester = st === 'needs_testing' || st === 'testing_complete' ? user('tester.one@example.test') : 'NULL';
  const submitter = c === 'SFR' ? 'sfr.reporter@example.test' : 'mv.reporter@example.test';
  out.push(
    `INSERT INTO issues (id, ref, company_id, application_id, type, title, description, area, status, priority, triage_owner_id, assignee_id, tester_id, target_date, submitted_by_id, created_at, updated_at) VALUES (${NEXT}, 'FH-' || printf('%05d', ${NEXT}), ${co(c)}, ${app(a)}, '${type}', ${q(`Synthetic ${type === 'bug' ? 'bug' : 'request'} ${n}: ${areas[n % areas.length]} in ${a}`)}, 'Synthetic test record for queue and dashboard verification.', ${q(areas[n % areas.length])}, '${st}', ${pr ? `'${pr}'` : 'NULL'}, (SELECT primary_owner_id FROM applications WHERE name=${q(a)}), ${assignee}, ${tester}, ${target}, ${user(submitter)}, '${created}', '${created}');`,
  );
}
console.log(out.join('\n'));
