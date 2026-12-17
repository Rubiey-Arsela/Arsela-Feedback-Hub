import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ApiError, request } from './api';

/** Small screen-reader-only text. */
export const SrOnly = ({ children }: { children: ComponentChildren }) => <span class="sr-only">{children}</span>;

const TILE_COLOURS = ['#e8efff', '#ece8fd', '#e2f5ec', '#fdf0dc', '#fde2e2', '#e0f2fe'];
const INK_COLOURS = ['#155eef', '#3f2aa8', '#0f7a57', '#a15c07', '#b42318', '#0b6aa2'];

/** The app's logo, or a temporary lettered tile when no logo has been provided. */
export function AppIcon({ name, src, size = 56 }: { name: string; src: string | null; size?: number }) {
  if (src) return <img class="app-icon" src={src} alt="" width={size} height={size} loading="lazy" decoding="async" />;
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const i = h % TILE_COLOURS.length;
  return (
    <span class="app-icon app-icon-letter" style={{ width: size, height: size, background: TILE_COLOURS[i], color: INK_COLOURS[i] }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function Brand() {
  return (
    <a class="brand" href="/">
      <img src="/brand/arsela-logo-navy.png" alt="Arsela Resources" width={96} height={29} />
    </a>
  );
}

/** Sign-in with the user's Arsela Feedback Hub email and password. */
export function SignInForm({ feedbackUrl, intro, onSignedIn }: { feedbackUrl: string | null; intro: string; onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request('POST', '/auth/password', { email, password, remember });
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="signin" onSubmit={submit} noValidate>
      <h2>Sign in</h2>
      <p class="muted">{intro}</p>
      <label class="field">
        Email
        <input type="email" autocomplete="username" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
      </label>
      <label class="field">
        Password
        <input type="password" autocomplete="current-password" required value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
      </label>
      <label class="check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} /> Keep me signed in on this device
      </label>
      {error && (
        <p class="alert alert-error" role="alert">
          {error}
        </p>
      )}
      <button class="btn btn-primary" type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {feedbackUrl && (
        <p class="small muted">
          New here or forgotten your password? Use{' '}
          <a href={feedbackUrl} target="_blank" rel="noopener">
            Arsela Feedback Hub
            <SrOnly> (opens in a new tab)</SrOnly>
          </a>{' '}
          to set it up, then come back.
        </p>
      )}
    </form>
  );
}
