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

function SignIn() {
  const [cfg, setCfg] = useState<{ configured: boolean; providerLabel: string; environment: string } | null>(null);
  const params = new URLSearchParams(location.search);
  const error = params.get('signin_error');
  const signedOut = params.has('signed_out');
  useEffect(() => {
    fetch('/auth/config')
      .then((r) => r.json() as Promise<{ configured: boolean; providerLabel: string; environment: string }>)
      .then(setCfg)
      .catch(() => setCfg({ configured: false, providerLabel: '', environment: '' }));
  }, []);
  const returnTo = location.pathname.startsWith('/issues/') || location.pathname === '/admin' ? location.pathname + location.search.replace(/[?&](signin_error|signed_out)=[^&]*/g, '') : '/';
  return (
    <div class="signin">
      <main class="signin-card" aria-labelledby="signin-title">
        <h1 id="signin-title" style={{ margin: 0 }}>
          <img class="logo" src="/brand/feedback-hub-logo.png" alt="Arsela Feedback Hub" />
        </h1>
        <p class="muted" style={{ marginTop: 0 }}>
          Log and track bugs and feature requests across Arsela applications.
        </p>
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
        {cfg && !cfg.configured ? (
          <div class="notice notice-warn" style={{ marginTop: '1rem' }}>
            Sign-in is not configured for this environment yet.
          </div>
        ) : (
          <a class="btn btn-primary" href={`/auth/login?return_to=${encodeURIComponent(returnTo)}`} aria-disabled={!cfg}>
            Sign in{cfg?.providerLabel ? ` with ${cfg.providerLabel}` : ''}
          </a>
        )}
        <p class="muted small" style={{ marginTop: '1.25rem', marginBottom: 0 }}>
          For authorised Arsela staff and invited testers only.
        </p>
      </main>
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

  const filterParams = new URLSearchParams([...route.params].filter(([k]) => FILTER_KEYS.includes(k)));
  const filters: Filters = Object.fromEntries(filterParams);
  const issueMatch = route.path.match(/^\/issues\/([A-Za-z]+-\d+)$/);
  const isAdmin = route.path === '/admin';
  const setFilters = (f: Filters) => navigate(issueMatch ? route.path : '/', new URLSearchParams(Object.entries(f).filter(([, v]) => v)), true);
  const openIssue = (ref: string) => navigate(`/issues/${ref}`, filterParams);
  const closeIssue = () => navigate('/', filterParams);
  const logo = me.settings.logo_light_url || '/brand/feedback-hub-logo.png';

  return (
    <>
      {me.environment !== 'production' && <div class="env-banner">{me.environment.toUpperCase()} site: for testing before go-live</div>}
      <header class="topbar">
        <div class="topbar-inner">
          <a class="brand" href="/" onClick={(e) => (e.preventDefault(), navigate('/', isAdmin ? new URLSearchParams() : filterParams))}>
            <img class="logo-full" src={logo} alt={me.settings.app_name || 'Arsela Feedback Hub'} />
            <img class="logo-icon" src="/brand/feedback-hub-icon.png" alt="" aria-hidden="true" />
          </a>
          <nav class="nav" aria-label="Main">
            <a href="/" aria-current={!isAdmin ? 'page' : undefined} onClick={(e) => (e.preventDefault(), navigate('/', isAdmin ? new URLSearchParams() : filterParams))}>
              Queue
            </a>
            {me.user.is_admin && (
              <a href="/admin" aria-current={isAdmin ? 'page' : undefined} onClick={(e) => (e.preventDefault(), navigate('/admin', new URLSearchParams()))}>
                Admin
              </a>
            )}
          </nav>
          <div class="spacer" />
          <div class="usermenu">
            <div class="who">
              <div style={{ fontWeight: 600 }}>{me.user.display_name || me.user.email}</div>
              <div class="muted small">{me.user.is_admin ? 'Admin' : me.user.email}</div>
            </div>
            <button class="btn btn-sm" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main>
        {isAdmin ? (
          <Admin me={me} tab={route.params.get('tab') ?? 'apps'} setTab={(t) => navigate('/admin', new URLSearchParams({ tab: t }), true)} onMetaChanged={loadMe} />
        ) : (
          <>
            <div class="queue-head">
              <h1 style={{ margin: 0 }}>Feedback queue</h1>
              <div class="spacer" />
              {me.capabilities.report && (
                <button class="btn btn-primary" onClick={() => setLogOpen(true)} style={{ minHeight: '44px', padding: '.5rem 1.2rem' }}>
                  + Log Feedback
                </button>
              )}
            </div>
            <Queue me={me} filters={filters} setFilters={setFilters} openIssue={openIssue} refreshKey={refreshKey} />
          </>
        )}
      </main>
      {issueMatch && <IssuePanel me={me} issueRef={issueMatch[1].toUpperCase()} onClose={closeIssue} onChanged={() => setRefreshKey((k) => k + 1)} />}
      {logOpen && (
        <QuickLog
          me={me}
          onClose={() => setLogOpen(false)}
          onSaved={() => {
            setLogOpen(false);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
      <img class="wave" src="/brand/data-wave.svg" alt="" aria-hidden="true" />
      <ToastHost />
    </>
  );
}

render(<App />, document.getElementById('app')!);
