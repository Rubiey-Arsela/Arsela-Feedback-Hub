import { render } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { Admin } from './admin';
import { api, ApiError, signOut, type Me } from './api';
import { IssuePanel } from './detail';
import { QuickLog } from './quicklog';
import { FILTER_KEYS, Queue, type Filters } from './queue';
import { ToastHost } from './ui';

const SIGNIN_ERRORS: Record<string, string> = {
  email_not_verified: 'Your sign-in provider has not verified your email address, so you cannot be signed in. Contact your IT administrator.',
  not_invited: 'Your account has not been given access to Arsela Feedback Hub. Ask Rubiey or Keith to invite you.',
  deactivated: 'This account has been deactivated. Contact an admin if you need access again.',
  account_conflict: 'This email is already linked to a different sign-in identity. Ask an admin to reset your sign-in link.',
  email_changed: 'The email address on your sign-in account has changed. Ask an admin to update your account.',
  wrong_tenant: 'That account belongs to a different organisation. Sign in with your Arsela work account.',
  rate_limited: 'Too many unsuccessful sign-in attempts. Wait ten minutes and try again.',
  expired_request: 'The sign-in attempt expired. Please try again.',
  not_configured: 'Sign-in has not been configured for this environment yet.',
};

interface Route {
  path: string;
  params: URLSearchParams;
}
const readRoute = (): Route => ({ path: location.pathname, params: new URLSearchParams(location.search) });

type AuthCfg = { configured: boolean; providerLabel: string; environment: string; passwordSignIn?: boolean };

function PoweredBy() {
  return (
    <div class="powered">
      <span>Powered by</span>
      <img src="/brand/arsela-logo-navy.png" alt="Arsela Resources" />
    </div>
  );
}

function SignIn() {
  const [cfg, setCfg] = useState<AuthCfg | null>(null);
  const params = new URLSearchParams(location.search);
  const error = params.get('signin_error');
  const signedOut = params.has('signed_out');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [help, setHelp] = useState(false);
  useEffect(() => {
    fetch('/auth/config')
      .then((r) => r.json() as Promise<AuthCfg>)
      .then(setCfg)
      .catch(() => setCfg({ configured: false, providerLabel: '', environment: '' }));
  }, []);
  const returnTo = location.pathname.startsWith('/issues/') || location.pathname === '/admin' ? location.pathname + location.search.replace(/[?&](signin_error|signed_out)=[^&]*/g, '') : '/';

  async function submit(e: Event) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await fetch('/auth/password', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'feedback-hub' }, body: JSON.stringify({ email, password, remember }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || 'Sign-in failed. Please try again.');
      location.href = returnTo;
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div class="auth">
      <main class="auth-left" aria-labelledby="signin-title">
        <div class="auth-top">
          <img class="auth-logo" src="/brand/feedback-hub-logo.png" alt="Arsela Feedback Hub" />
          <span class="muted small">
            New here?{' '}
            <button type="button" class="btn-link" onClick={() => setHelp(!help)}>
              Request access
            </button>
          </span>
        </div>
        <div class="auth-body">
          <h1 id="signin-title">Welcome back</h1>
          <p class="auth-sub">Sign in to log feedback, track fixes and confirm testing across Arsela's applications.</p>
          {help && (
            <div class="notice notice-info" role="status">
              Sign in with your company email address. If it is not accepted, ask Rubiey or Keith for access.
            </div>
          )}
          {error && (
            <div class="notice notice-error" role="alert">
              {SIGNIN_ERRORS[error] ?? 'Sign-in failed. Please try again.'}
            </div>
          )}
          {signedOut && !error && (
            <div class="notice notice-ok" role="status">
              You have been signed out.
            </div>
          )}
          {!cfg ? (
            <div class="auth-loading" aria-busy="true" />
          ) : cfg.passwordSignIn ? (
            <form class="auth-form" onSubmit={submit} noValidate>
              <label class="auth-field">
                <span>Email address</span>
                <div class="input-icon">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16v12H4z M4 7l8 6 8-6" /></svg>
                  <input type="email" autocomplete="username" inputMode="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="you@company.com" required />
                </div>
              </label>
              <label class="auth-field">
                <span>Password</span>
                <div class="input-icon">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3" /></svg>
                  <input type={(show ? 'text' : 'password') as 'password'} autocomplete="current-password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} required />
                  <button type="button" class="eye" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
                  </button>
                </div>
              </label>
              <div class="auth-row">
                <label class="row" style={{ gap: '.5rem' }}>
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember((e.target as HTMLInputElement).checked)} /> Keep me signed in
                </label>
                <button type="button" class="btn-link" onClick={() => setErr('Forgot your password? Ask Rubiey or Keith to reset it, then sign in with the starting password.')}>
                  Forgot password?
                </button>
              </div>
              {err && (
                <div class="notice notice-error" role="alert">
                  {err}
                </div>
              )}
              <button class="btn btn-primary auth-submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
              <div class="auth-hint">Use your company email. First time? Use the starting password your admin gave you; you will then choose your own.</div>
            </form>
          ) : cfg && !cfg.configured ? (
            <div class="notice notice-warn">Sign-in is not configured for this environment yet.</div>
          ) : (
            <a class="btn btn-primary auth-submit" href={`/auth/login?return_to=${encodeURIComponent(returnTo)}`} aria-disabled={!cfg}>
              Sign in{cfg?.providerLabel ? ` with ${cfg.providerLabel}` : ''}
            </a>
          )}
        </div>
        <footer class="auth-foot">
          <PoweredBy />
          <span class="muted small">© {new Date().getFullYear()} Arsela Resources</span>
        </footer>
      </main>
      <aside class="auth-right" aria-hidden="true">
        <svg class="auth-lines" viewBox="0 0 600 400" preserveAspectRatio="none">
          <polyline points="0,330 120,250 230,280 340,170 450,190 600,80" />
          <circle cx="120" cy="250" r="5" /><circle cx="340" cy="170" r="5" /><circle cx="600" cy="80" r="5" />
        </svg>
        <div class="auth-hero">
          <h2>
            From feedback
            <br />
            <span class="a">to </span>
            <span class="b">fixes.</span>
          </h2>
          <p>One place to log bugs and feature requests, route them to the right app owner, test the fix and close the loop, on any device.</p>
          <div class="auth-stats">
            <div><strong>1 queue</strong><span>Every app, every company</span></div>
            <div><strong>Owner</strong><span>Auto-routed triage</span></div>
            <div><strong>Tested</strong><span>Before it is closed</span></div>
          </div>
        </div>
      </aside>
    </div>
  );
}

function ChangePassword({ me }: { me: Me }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    setErr('');
    if (next !== again) return setErr('The new passwords do not match.');
    setBusy(true);
    const r = await fetch('/auth/change-password', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'feedback-hub' }, body: JSON.stringify({ current: cur, new_password: next }) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) {
      setBusy(false);
      return setErr(j.error || 'Could not change your password.');
    }
    location.reload();
  }
  return (
    <div class="auth">
      <main class="auth-left">
        <div class="auth-top">
          <img class="auth-logo" src="/brand/feedback-hub-logo.png" alt="Arsela Feedback Hub" />
          <button class="btn-link" onClick={signOut}>
            Sign out
          </button>
        </div>
        <div class="auth-body">
          <h1>Choose your password</h1>
          <p class="auth-sub">
            Signed in as <strong>{me.user.email}</strong>. Replace the starting password with your own before you continue. Use at least 10 characters.
          </p>
          <form class="auth-form" onSubmit={submit}>
            <label class="auth-field">
              <span>Current (starting) password</span>
              <input type="password" autocomplete="current-password" value={cur} onInput={(e) => setCur((e.target as HTMLInputElement).value)} />
            </label>
            <label class="auth-field">
              <span>New password</span>
              <input type="password" autocomplete="new-password" minLength={10} value={next} onInput={(e) => setNext((e.target as HTMLInputElement).value)} />
            </label>
            <label class="auth-field">
              <span>Confirm new password</span>
              <input type="password" autocomplete="new-password" value={again} onInput={(e) => setAgain((e.target as HTMLInputElement).value)} />
            </label>
            {err && (
              <div class="notice notice-error" role="alert">
                {err}
              </div>
            )}
            <button class="btn btn-primary auth-submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save and continue'}
            </button>
          </form>
        </div>
        <footer class="auth-foot">
          <PoweredBy />
        </footer>
      </main>
      <aside class="auth-right" aria-hidden="true">
        <div class="auth-hero">
          <h2>
            <span class="a">Your account,</span>
            <br />
            <span class="b">your password.</span>
          </h2>
          <p>Your new password replaces the shared starting password, so only you can sign in as you.</p>
        </div>
      </aside>
    </div>
  );
}

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<'loading' | 'signedout' | 'ready' | 'error'>('loading');
  const [route, setRoute] = useState<Route>(readRoute);
  const [logOpen, setLogOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadMe = useCallback(() => {
    api<Me>('GET', '/me')
      .then((m) => {
        setMe(m);
        setState('ready');
        document.title = m.settings.app_name || 'Arsela Feedback Hub';
        const fav = document.getElementById('favicon') as HTMLLinkElement | null;
        if (fav && m.settings.favicon_url) fav.href = m.settings.favicon_url;
      })
      .catch((e) => setState(e instanceof ApiError && e.status === 401 ? 'signedout' : 'error'));
  }, []);
  useEffect(() => {
    loadMe();
    const onPop = () => setRoute(readRoute());
    const onUnauth = () => setState('signedout');
    window.addEventListener('popstate', onPop);
    window.addEventListener('fh:unauthenticated', onUnauth);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('fh:unauthenticated', onUnauth);
    };
  }, []);

  const navigate = (path: string, params: URLSearchParams, replace = false) => {
    const qs = params.toString();
    const url = `${path}${qs ? `?${qs}` : ''}`;
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    setRoute({ path, params: new URLSearchParams(qs) });
  };

  if (state === 'loading') return <div class="empty">Loading…</div>;
  if (state === 'signedout') return <SignIn />;
  if (state === 'error' || !me) return <div class="empty">Could not load Feedback Hub. Check your connection and refresh.</div>;
  if (me.user.must_change_password) return <ChangePassword me={me} />;

  const filterParams = new URLSearchParams([...route.params].filter(([k]) => FILTER_KEYS.includes(k)));
  const filters: Filters = Object.fromEntries(filterParams);
  const issueMatch = route.path.match(/^\/issues\/([A-Za-z]+-\d+)$/);
  const isAdmin = route.path === '/admin';
  // Read the live path: a delayed search update must not close an issue opened after it was typed.
  const setFilters = (f: Filters) => {
    const open = /^\/issues\/[A-Za-z]+-\d+$/.test(location.pathname);
    navigate(open ? location.pathname : '/', new URLSearchParams(Object.entries(f).filter(([, v]) => v)), true);
  };
  const openIssue = (ref: string) => navigate(`/issues/${ref}`, filterParams);
  const closeIssue = () => navigate('/', filterParams);
  const logo = me.settings.logo_light_url || '/brand/feedback-hub-logo.png';

  const goQueue = (e: Event) => (e.preventDefault(), navigate('/', isAdmin ? new URLSearchParams() : filterParams));
  const goAdmin = (e: Event) => (e.preventDefault(), navigate('/admin', new URLSearchParams()));
  const who = me.user.display_name || me.user.email.split('@')[0];
  const initials = who
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
  const homeCompany = me.companies.find((c) => c.id === me.user.home_company_id)?.name;
  const Icon = ({ d }: { d: string }) => (
    <svg class="nav-ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );

  return (
    <div class="shell">
      <aside class="sidebar" aria-label="Main navigation">
        <a class="side-logo" href="/" onClick={goQueue}>
          <img src={logo} alt={me.settings.app_name || 'Arsela Feedback Hub'} />
        </a>
        <div class="side-label">Menu</div>
        <nav class="side-nav">
          <a href="/" aria-current={!isAdmin ? 'page' : undefined} onClick={goQueue}>
            <Icon d="M4 6h16M4 12h16M4 18h10" /> Feedback queue
          </a>
          {me.capabilities.report && (
            <a href="#log" onClick={(e) => (e.preventDefault(), setLogOpen(true))}>
              <Icon d="M12 5v14M5 12h14" /> Log Feedback
            </a>
          )}
          {me.user.is_admin && (
            <a href="/admin" aria-current={isAdmin ? 'page' : undefined} onClick={goAdmin}>
              <Icon d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM3 12h2M19 12h2M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /> Administration
            </a>
          )}
        </nav>
        <div class="spacer" />
        <div class="side-user">
          <span class="avatar" aria-hidden="true">
            {initials}
          </span>
          <div class="side-who">
            <strong>{who}</strong>
            <span>{me.user.is_admin ? 'Administrator' : homeCompany || 'Staff'}</span>
          </div>
        </div>
        <button class="side-signout" onClick={signOut}>
          Sign out
        </button>
        <div class="side-powered">
          Powered by <img src="/brand/arsela-logo-white.png" alt="Arsela Resources" />
        </div>
      </aside>

      <div class="content">
        {me.environment !== 'production' && <div class="env-banner">{me.environment.toUpperCase()} site: for testing before go-live</div>}
        <header class="pagebar">
          <a class="mobile-brand" href="/" onClick={goQueue}>
            <img src="/brand/feedback-hub-icon.png" alt="Arsela Feedback Hub" />
          </a>
          <h1 class="page-title">{isAdmin ? 'Administration' : 'Feedback queue'}</h1>
          <div class="spacer" />
          {homeCompany && <span class="page-company">{homeCompany}</span>}
          <nav class="mobile-nav" aria-label="Main">
            {isAdmin ? (
              <a href="/" onClick={goQueue}>
                Queue
              </a>
            ) : (
              me.user.is_admin && (
                <a href="/admin" onClick={goAdmin}>
                  Admin
                </a>
              )
            )}
            <button class="btn btn-sm" onClick={signOut}>
              Sign out
            </button>
          </nav>
          {!isAdmin && me.capabilities.report && (
            <button class="btn btn-primary log-btn" onClick={() => setLogOpen(true)}>
              + Log Feedback
            </button>
          )}
        </header>
        <main>
          {isAdmin ? (
            <Admin me={me} tab={route.params.get('tab') ?? 'apps'} setTab={(t) => navigate('/admin', new URLSearchParams({ tab: t }), true)} onMetaChanged={loadMe} />
          ) : (
            <Queue me={me} filters={filters} setFilters={setFilters} openIssue={openIssue} refreshKey={refreshKey} />
          )}
        </main>
      </div>
      {issueMatch && <IssuePanel me={me} issueRef={issueMatch[1].toUpperCase()} onClose={closeIssue} onChanged={() => setRefreshKey((k) => k + 1)} />}
      {logOpen && (
        <QuickLog
          me={me}
          queueCompany={filters.company}
          queueApp={filters.app}
          onClose={() => setLogOpen(false)}
          onSaved={() => {
            setLogOpen(false);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
      <ToastHost />
    </div>
  );
}

render(<App />, document.getElementById('app')!);
