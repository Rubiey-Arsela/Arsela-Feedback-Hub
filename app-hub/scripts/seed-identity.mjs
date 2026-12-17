#!/usr/bin/env node
// LOCAL ONLY: writes identity-dev/seed.local.sql with synthetic @example.test accounts for the local
// stand-in of the Feedback Hub users table. Never run against a real Feedback Hub database.
import { webcrypto as crypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const b64url = (b) => Buffer.from(b).toString('base64url');
async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return `pbkdf2$100000$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}
const users = [
  { email: 'admin@example.test', name: 'Local Admin', admin: 1, password: process.env.LOCAL_ADMIN_PASSWORD ?? 'local-admin-password' },
  { email: 'staff@example.test', name: 'Local Staff', admin: 0, password: process.env.LOCAL_STAFF_PASSWORD ?? 'local-staff-password' },
  // Still on the Feedback Hub starting password: the App Hub refuses until they choose their own.
  { email: 'newstarter@example.test', name: 'New Starter', admin: 0, password: null, mustChange: 1 },
];
const q = (s) => (s === null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`);
let sql = 'DELETE FROM users;\n';
for (const u of users) {
  const h = u.password ? await hash(u.password) : null;
  sql += `INSERT INTO users (email, display_name, is_admin, status, idp_issuer, idp_subject, password_hash, must_change_password) VALUES (${q(u.email)}, ${q(u.name)}, ${u.admin}, 'active', 'password', ${q('password:' + u.email)}, ${q(h)}, ${u.mustChange ?? 0});\n`;
}
writeFileSync('identity-dev/seed.local.sql', sql);
console.log('Local accounts: admin@example.test and staff@example.test (passwords in scripts/seed-identity.mjs, or set LOCAL_ADMIN_PASSWORD / LOCAL_STAFF_PASSWORD).');
