import { b64urlDecode, b64urlEncode } from './util';

/**
 * Verifies passwords stored by Arsela Feedback Hub (PBKDF2-SHA256, "pbkdf2$<iterations>$<salt>$<hash>").
 * Same format as Feedback Hub's src/worker/auth/password.ts, so staff use one password for both.
 * The App Hub never sets or changes passwords: that stays in Feedback Hub.
 */
const ITERATIONS = 100_000;
const MAX_ITERATIONS = 1_000_000;

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [alg, it, salt, hash] = (stored ?? '').split('$');
  const iterations = Number(it);
  if (alg !== 'pbkdf2' || !salt || !hash || !Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    // Same work as a real check, so response time does not reveal whether the account exists.
    await derive(password, new Uint8Array(16), ITERATIONS);
    return false;
  }
  return sameBytes(await derive(password, b64urlDecode(salt), iterations), b64urlDecode(hash));
}

/** Used only by local seeding and tests (Feedback Hub owns real password changes). */
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(await derive(password, salt, ITERATIONS))}`;
}
