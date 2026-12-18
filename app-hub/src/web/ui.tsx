import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, request } from './api';

/** Small screen-reader-only text. */
export const SrOnly = ({ children }: { children: ComponentChildren }) => <span class="sr-only">{children}</span>;

const TILE_COLOURS = ['#e8efff', '#ece8fd', '#e2f5ec', '#fdf0dc', '#fde2e2', '#e0f2fe'];
const INK_COLOURS = ['#1f6fd8', '#3f2aa8', '#0f7a57', '#a15c07', '#b42318', '#0b6aa2'];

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

/** The Arsela Resources logo with the hub's name beside it (navy logo on light backgrounds, per the brand guidelines). */
export function HubMark({ as = 'a' }: { as?: 'a' | 'h1' }) {
  const inner = (
    <>
      <img src="/brand/arsela-logo-navy.png" alt="Arsela" width={147} height={44} />
      <span class="hub-mark-name">App Hub</span>
    </>
  );
  return as === 'h1' ? (
    <h1 class="hub-mark">{inner}</h1>
  ) : (
    <a class="hub-mark" href="/" aria-label="Arsela App Hub">
      {inner}
    </a>
  );
}

/** "Powered by Arsela Resources" badge: white logo on navy. */
export function PoweredBy() {
  return (
    <span class="powered-by">
      <span class="powered-by-label">Powered by</span>
      <img src="/brand/arsela-logo-white.png" alt="Arsela Resources" width={96} height={26} />
    </span>
  );
}

// Decorative tiles for the brand panel (the apps' icons).
const SHOWCASE = [
  '/brand/feedback-hub-icon.png',
  '/icons/coprojecta.svg',
  '/icons/coordinatra.svg',
  '/icons/weekly-brief.svg',
  '/icons/costentra.png',
  '/icons/wirasafe.svg',
  '/icons/beacon.png',
  '/icons/haqsetara.png',
  '/icons/evolusi.png',
  '/icons/comentrix.png',
];

const COPY = {
  admin: {
    title: 'Welcome back',
    sub: 'Sign in to manage the apps, links and install options staff see in the App Hub.',
  },
  directory: {
    title: 'Sign in to your apps',
    sub: 'Use your company email to open every Arsela app you have access to, on your laptop or phone.',
  },
  continue: {
    title: 'Sign in with Arsela',
    sub: 'Sign in once with your company email and you’ll go straight on to the app you were opening. Other connected apps won’t ask again.',
  },
};

/**
 * Full-screen sign-in with the user's Arsela Feedback Hub email and password.
 * Same split layout as the Feedback Hub sign-in, so the suite feels consistent.
 */
export function SignInScreen({ mode, feedbackUrl, onSignedIn }: { mode: 'admin' | 'directory' | 'continue'; feedbackUrl: string | null; onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  useEffect(() => emailRef.current?.focus(), []);
  const copy = COPY[mode];

  const submit = async (e: Event) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) return setError('Enter your email address and password.');
    setBusy(true);
    try {
      await request('POST', '/auth/password', { email, password, remember });
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Check your connection and try again.');
      setBusy(false);
    }
  };

  const fhLink = (text: string) =>
    feedbackUrl ? (
      <a href={feedbackUrl} target="_blank" rel="noopener">
        {text}
        <SrOnly> (opens in a new tab)</SrOnly>
      </a>
    ) : (
      text
    );

  return (
    <div class="auth">
      <main class="auth-left" aria-labelledby="signin-title">
        <div class="auth-top">
          <HubMark />
          <a class="auth-back" href="/">
            ← Back to apps
          </a>
        </div>

        <div class="auth-body">
          {mode === 'admin' && <span class="auth-badge">Admin</span>}
          <h1 id="signin-title">{copy.title}</h1>
          <p class="auth-sub">{copy.sub}</p>

          <form class="auth-form" onSubmit={submit} noValidate>
            <label class="auth-field">
              <span>Email address</span>
              <span class="input-icon">
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
                  <path d="M4 7l8 6 8-6" />
                </svg>
                <input ref={emailRef} type="email" autocomplete="username" inputMode="email" placeholder="you@company.com" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
              </span>
            </label>
            <label class="auth-field">
              <span>Password</span>
              <span class="input-icon">
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" />
                  <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
                </svg>
                <input type={(show ? 'text' : 'password') as 'password'} autocomplete="current-password" required value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
                <button type="button" class="eye" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                    <circle cx="12" cy="12" r="3" />
                    {show && <path d="M4 20L20 4" />}
                  </svg>
                </button>
              </span>
            </label>

            <div class="auth-row">
              <label class="check">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} /> Keep me signed in
              </label>
              <button type="button" class="btn-link" aria-expanded={help} onClick={() => setHelp(!help)}>
                Forgot password?
              </button>
            </div>

            {help && (
              <p class="auth-note" role="status">
                Your App Hub password is your Arsela Feedback Hub password. Reset or set it up in {fhLink('Arsela Feedback Hub')}, then sign in here. Still stuck? Ask Rubiey
                or Keith.
              </p>
            )}
            {error && (
              <p class="alert alert-error" role="alert">
                {error}
              </p>
            )}

            <button class="auth-submit" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy && (
                <span class="arrow" aria-hidden="true">
                  →
                </span>
              )}
            </button>
          </form>

          <p class="auth-hint">
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v6M12 7.5v.5" />
            </svg>
            <span>One account for both: use the email and password you use for {fhLink('Arsela Feedback Hub')}. First time? Sign in there once to choose your password.</span>
          </p>
        </div>

        <footer class="auth-foot">
          <PoweredBy />
          <span class="muted small">© {new Date().getFullYear()} Arsela Resources</span>
        </footer>
      </main>

      <aside class="auth-right" aria-hidden="true">
        <span class="auth-eyebrow">
          <span class="dot" /> Arsela app suite
        </span>
        <div class="auth-hero">
          <div class="auth-tiles">
            {SHOWCASE.map((src, i) => (
              <span class="auth-tile" style={{ animationDelay: `${i * 80}ms` }} key={src}>
                <img src={src} alt="" />
              </span>
            ))}
          </div>
          <h2>
            Every Arsela app.
            <br />
            <span class="b">One place.</span>
          </h2>
          <p>Open the tools you use every day, install them on your phone, and report an issue in one tap.</p>
          <div class="auth-stats">
            <div>
              <strong>1 link</strong>
              <span>For every app</span>
            </div>
            <div>
              <strong>Any device</strong>
              <span>Laptop, iPhone, Android</span>
            </div>
            <div>
              <strong>1 tap</strong>
              <span>To share feedback</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
