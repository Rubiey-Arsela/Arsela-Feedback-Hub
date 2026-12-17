import type { Env } from './env';
import { b64urlEncode, HttpError } from './util';

/**
 * GitHub App client: authenticates as an Arsela-owned GitHub App, then as its installation on
 * the approved repository. Only issue endpoints are used. Credentials stay in Worker secrets.
 */

export interface RepoConn {
  repo_owner: string;
  repo_name: string;
  installation_id: number | null;
}

export function githubConfigured(env: Env): boolean {
  return Boolean(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY);
}

function derLen(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | out.length, ...out];
}

function pemBody(pem: string): Uint8Array {
  // Keep only base64 characters: tolerates squashed lines, stray spaces or characters added when copying.
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(b64);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

/** GitHub issues PKCS#1 ("BEGIN RSA PRIVATE KEY") keys; WebCrypto needs PKCS#8. Wrap if required. */
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const der = pemBody(pem.replace(/\\n/g, '\n'));
  // Decide by the key's own structure, not its header line (which may have been lost when pasting):
  // PKCS#8 has SEQUENCE { INTEGER 0, SEQUENCE algorithm … }; PKCS#1 has SEQUENCE { INTEGER 0, INTEGER modulus … }.
  if (!isPkcs1(der)) return new Uint8Array(der);
  const algId = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const version = [0x02, 0x01, 0x00];
  const octet = [0x04, ...derLen(der.length), ...der];
  const inner = [...version, ...algId, ...octet];
  return new Uint8Array([0x30, ...derLen(inner.length), ...inner]);
}

function isPkcs1(der: Uint8Array): boolean {
  if (der[0] !== 0x30) return false;
  let i = 1;
  i += der[i] & 0x80 ? 1 + (der[i] & 0x7f) : 1; // skip the outer length
  if (der[i] !== 0x02 || der[i + 1] !== 0x01 || der[i + 2] !== 0x00) return false; // version 0
  return der[i + 3] === 0x02;
}

let keyCache: { pem: string; key: CryptoKey } | null = null;

async function appJwt(env: Env): Promise<string> {
  if (!githubConfigured(env)) throw new HttpError(503, 'The GitHub App is not configured (GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY).', 'github_not_configured');
  const pem = env.GITHUB_APP_PRIVATE_KEY!;
  if (!keyCache || keyCache.pem !== pem) {
    let key: CryptoKey;
    try {
      key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    } catch {
      throw new HttpError(
        503,
        'The GitHub private key saved in Cloudflare (GITHUB_APP_PRIVATE_KEY) is not a valid key. Generate a new private key on the GitHub App page and paste the whole .pem file again.',
        'github_bad_key',
      );
    }
    keyCache = { pem, key };
  }
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iat: now - 60, exp: now + 540, iss: env.GITHUB_APP_ID })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyCache.key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64urlEncode(sig)}`;
}

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
    public uncertain = false,
  ) {
    super(message);
  }
}

async function gh(env: Env, path: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${env.GITHUB_API_BASE.replace(/\/$/, '')}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'arsela-feedback-hub',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    throw new GitHubError(0, `GitHub unreachable: ${String(e)}`, true);
  }
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText;
    throw new GitHubError(res.status, `GitHub ${res.status}: ${msg}`, res.status >= 500);
  }
  return res.status === 204 ? null : res.json();
}

const tokenCache = new Map<string, { token: string; exp: number }>();

export function clearGitHubCaches() {
  tokenCache.clear();
  keyCache = null;
}

async function installationToken(env: Env, conn: RepoConn): Promise<string> {
  const installationId = conn.installation_id ?? (await findInstallation(env, conn.repo_owner, conn.repo_name));
  const ck = `${installationId}:${conn.repo_owner}/${conn.repo_name}`;
  const hit = tokenCache.get(ck);
  if (hit && hit.exp - Date.now() > 5 * 60_000) return hit.token;
  const r = (await gh(env, `/app/installations/${installationId}/access_tokens`, await appJwt(env), {
    method: 'POST',
    body: { repositories: [conn.repo_name], permissions: { issues: 'write', metadata: 'read' } },
  })) as { token: string; expires_at: string };
  tokenCache.set(ck, { token: r.token, exp: Date.parse(r.expires_at) });
  return r.token;
}

export async function findInstallation(env: Env, owner: string, repo: string): Promise<number> {
  try {
    const r = (await gh(env, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/installation`, await appJwt(env))) as { id: number };
    return r.id;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) {
      throw new GitHubError(404, `The Arsela Feedback Hub GitHub App is not installed on ${owner}/${repo}, or that repository does not exist. On GitHub, open the app's Install App page, choose Configure, tick this repository and save.`);
    }
    throw e;
  }
}

export async function testConnection(env: Env, owner: string, repo: string): Promise<{ installationId: number; message: string }> {
  const installationId = await findInstallation(env, owner, repo);
  const token = await installationToken(env, { repo_owner: owner, repo_name: repo, installation_id: installationId });
  const r = (await gh(env, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token)) as { full_name: string; has_issues: boolean };
  if (!r.has_issues) throw new GitHubError(400, 'Issues are disabled on this repository.');
  return { installationId, message: `Connected to ${r.full_name}` };
}

export interface GhIssue {
  number: number;
  html_url: string;
  state: 'open' | 'closed';
  title: string;
  pull_request?: unknown;
}

export async function createIssue(env: Env, conn: RepoConn, title: string, body: string): Promise<GhIssue> {
  const token = await installationToken(env, conn);
  return (await gh(env, `/repos/${encodeURIComponent(conn.repo_owner)}/${encodeURIComponent(conn.repo_name)}/issues`, token, { method: 'POST', body: { title, body } })) as GhIssue;
}

export async function getIssue(env: Env, conn: RepoConn, number: number): Promise<GhIssue> {
  const token = await installationToken(env, conn);
  return (await gh(env, `/repos/${encodeURIComponent(conn.repo_owner)}/${encodeURIComponent(conn.repo_name)}/issues/${number}`, token)) as GhIssue;
}

/** Find an issue previously created for this Feedback Hub reference (used after an uncertain create). */
export async function findIssueByRef(env: Env, conn: RepoConn, ref: string): Promise<GhIssue | null> {
  const token = await installationToken(env, conn);
  const q = encodeURIComponent(`repo:${conn.repo_owner}/${conn.repo_name} is:issue in:title "[${ref}]"`);
  const r = (await gh(env, `/search/issues?q=${q}&per_page=5`, token)) as { items: GhIssue[] };
  return r.items.find((i) => i.title.includes(`[${ref}]`) && !i.pull_request) ?? null;
}
