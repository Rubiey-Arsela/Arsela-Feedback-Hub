#!/usr/bin/env node
// LOCAL DEVELOPMENT AND TESTS ONLY. A tiny OpenID Connect provider so the real sign-in code path
// (authorization code + PKCE, RS256 ID token, JWKS) can be exercised without Arsela's identity provider.
// Staging and production point OIDC_ISSUER at the real managed provider; this server is never deployed.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_IDP_PORT || 8788);
const ISSUER = `http://localhost:${PORT}`;
const CLIENT_ID = 'feedback-hub-local';
const CLIENT_SECRET = 'local-mock-idp-secret';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-1', alg: 'RS256', use: 'sig' };
const codes = new Map();

const ACCOUNTS = [
  ['rubieysuhaimi@arselaresources.com.au', 'Rubiey Suhaimi (launch admin)'],
  ['keithsymondson@arselaresources.com.au', 'Keith Symondson (launch admin)'],
  ['mv.reporter@example.test', 'Mia Reporter (Maida Vale reporter)'],
  ['sfr.reporter@example.test', 'Sam Reporter (SFR reporter)'],
  ['dev.one@example.test', 'Dev One (developer)'],
  ['tester.one@example.test', 'Tess Tester (tester)'],
  ['coord.one@example.test', 'Cora Coordinator (coordinator)'],
  ['support.shared@example.test', 'Shared Support (Maida Vale + SFR)'],
  ['viewer.one@example.test', 'Vic Viewer (read only)'],
];

const b64url = (b) => Buffer.from(b).toString('base64url');
function sign(claims) {
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'mock-1' }))}.${b64url(JSON.stringify(claims))}`;
  const s = createSign('RSA-SHA256');
  s.update(unsigned);
  return `${unsigned}.${s.sign(privateKey).toString('base64url')}`;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(q) {
  const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method'].map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`).join('');
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock sign-in (local only)</title>
<style>body{font-family:system-ui;max-width:480px;margin:2rem auto;padding:0 1rem;color:#2b2f33}h1{color:#0b2a4a;font-size:1.3rem}
.warn{background:#fffaeb;color:#b54708;padding:.6rem;border-radius:6px}button{display:block;width:100%;margin:.4rem 0;padding:.7rem;border:1px solid #e5e7eb;border-radius:8px;background:#fff;text-align:left;font-size:1rem;cursor:pointer}
button:hover{border-color:#2f80ed}input[type=email]{width:100%;padding:.6rem;font-size:1rem;box-sizing:border-box}</style>
<h1>Mock identity provider</h1><p class="warn">Local development only. Not used in staging or production.</p>
<form method="post" action="/authorize">${hidden}
${ACCOUNTS.map(([e, n]) => `<button name="email" value="${e}">${esc(n)}<br><small>${e}</small></button>`).join('')}
<hr><label>Other email <input type="email" name="other" placeholder="someone@example.test"></label>
<label style="display:block;margin:.5rem 0"><input type="checkbox" name="unverified" value="1"> Report email as <b>unverified</b></label>
<button name="email" value="__other">Sign in with the email above</button></form>`;
}

createServer(async (req, res) => {
  const url = new URL(req.url, ISSUER);
  const send = (status, body, type = 'application/json', headers = {}) => {
    res.writeHead(status, { 'content-type': type, ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const readBody = () => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(new URLSearchParams(d))); });

  if (url.pathname === '/.well-known/openid-configuration') {
    return send(200, { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`, end_session_endpoint: `${ISSUER}/logout`, id_token_signing_alg_values_supported: ['RS256'] });
  }
  if (url.pathname === '/jwks') return send(200, { keys: [jwk] });
  if (url.pathname === '/authorize' && req.method === 'GET') {
    if (url.searchParams.get('client_id') !== CLIENT_ID) return send(400, 'unknown client', 'text/plain');
    return send(200, page(url.searchParams), 'text/html');
  }
  if (url.pathname === '/authorize' && req.method === 'POST') {
    const f = await readBody();
    const email = f.get('email') === '__other' ? (f.get('other') || '').trim().toLowerCase() : f.get('email');
    const code = randomBytes(16).toString('hex');
    codes.set(code, { email, verified: f.get('unverified') !== '1', nonce: f.get('nonce'), challenge: f.get('code_challenge'), redirect: f.get('redirect_uri') });
    const back = new URL(f.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', f.get('state'));
    return send(302, '', 'text/plain', { location: back.toString() });
  }
  if (url.pathname === '/token' && req.method === 'POST') {
    const f = await readBody();
    if (f.get('client_id') !== CLIENT_ID || f.get('client_secret') !== CLIENT_SECRET) return send(401, { error: 'invalid_client' });
    const c = codes.get(f.get('code'));
    codes.delete(f.get('code'));
    if (!c || c.redirect !== f.get('redirect_uri')) return send(400, { error: 'invalid_grant' });
    if (createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== c.challenge) return send(400, { error: 'invalid_grant', error_description: 'PKCE' });
    const now = Math.floor(Date.now() / 1000);
    const id_token = sign({ iss: ISSUER, aud: CLIENT_ID, sub: `mock|${c.email}`, email: c.email, email_verified: c.verified, name: c.email.split('@')[0], iat: now, exp: now + 300, nonce: c.nonce });
    return send(200, { id_token, token_type: 'Bearer', expires_in: 300 });
  }
  if (url.pathname === '/logout') {
    const to = url.searchParams.get('post_logout_redirect_uri');
    return send(302, '', 'text/plain', { location: to && to.startsWith('http://localhost') ? to : '/' });
  }
  send(404, { error: 'not_found' });
}).listen(PORT, () => console.log(`Mock IdP (local only) on ${ISSUER}`));
