import { useEffect, useMemo, useState } from 'preact/hooks';
import { ApiError, PLATFORM_LABELS, request, type Config, type DirectoryApp, type InstallOption, type Platform } from './api';
import { AppIcon, SignInForm, SrOnly } from './ui';

const normalise = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Every word typed must appear in the app's name, description or category. */
export function matches(app: DirectoryApp, query: string) {
  const words = normalise(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = normalise(`${app.name} ${app.description} ${app.category} ${app.pending_note}`);
  return words.every((w) => hay.includes(w));
}

function thisDevice(): Platform | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  if (/Macintosh/.test(ua)) return 'macos';
  return null;
}

function InstallOptions({ app }: { app: DirectoryApp }) {
  const [open, setOpen] = useState(false);
  const device = useMemo(thisDevice, []);
  const options = useMemo(() => {
    const list = [...app.install_options];
    // Put the option for this device first; keep the rest in their usual order.
    return list.sort((a, b) => Number(b.platform === device) - Number(a.platform === device));
  }, [app.install_options, device]);
  const panelId = `install-${app.id}`;
  return (
    <div class="install">
      <button type="button" class="install-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        Install options<SrOnly> for {app.name}</SrOnly>
        <span class="chev" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      <ul class="install-list" id={panelId} hidden={!open}>
        {options.map((o) => (
          <InstallItem key={o.platform} option={o} appName={app.name} isThisDevice={o.platform === device} />
        ))}
      </ul>
    </div>
  );
}

function InstallItem({ option, appName, isThisDevice }: { option: InstallOption; appName: string; isThisDevice: boolean }) {
  const label = PLATFORM_LABELS[option.platform];
  return (
    <li class="install-item">
      <span class="install-platform">
        {label.title}
        {isThisDevice && <span class="tag">This device</span>}
      </span>
      {option.instructions && <p class="install-steps">{option.instructions}</p>}
      {option.url && (
        <a href={option.url} target="_blank" rel="noopener">
          {label.action}
          <SrOnly>
            {' '}
            for {appName} (opens in a new tab)
          </SrOnly>
        </a>
      )}
    </li>
  );
}

function AppCard({ app }: { app: DirectoryApp }) {
  const placeholder = !app.url;
  return (
    <li class={`card${app.featured ? ' card-featured' : ''}${placeholder ? ' card-placeholder' : ''}`} data-app={app.name}>
      <AppIcon name={app.name} src={app.logo_url} />
      <div class="card-body">
        <h2 class="card-title">{app.name}</h2>
        <p class="card-desc">{app.description || app.pending_note}</p>
        {app.category && <span class="tag tag-category">{app.category}</span>}
        <div class="card-actions">
          {app.url ? (
            <a class="open-link" href={app.url} target="_blank" rel="noopener">
              Open app
              <SrOnly>
                {' '}
                {app.name} (opens in a new tab)
              </SrOnly>
              <span class="arrow" aria-hidden="true">
                →
              </span>
            </a>
          ) : (
            app.description && <span class="pending">{app.pending_note}</span>
          )}
          {app.install_options.length > 0 && <InstallOptions app={app} />}
        </div>
      </div>
    </li>
  );
}

export function Directory({ config, onAuthChange }: { config: Config; onAuthChange: () => void }) {
  const [apps, setApps] = useState<DirectoryApp[] | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  const load = () => {
    setError('');
    request<{ apps: DirectoryApp[] }>('GET', '/api/apps')
      .then((r) => {
        setApps(r.apps);
        setNeedsSignIn(false);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) setNeedsSignIn(true);
        else setError('The app list could not be loaded. Check your connection and try again.');
      });
  };
  useEffect(load, [config.user?.id]);

  const shown = useMemo(() => (apps ?? []).filter((a) => matches(a, query)), [apps, query]);
  const feedback = config.feedback_url;
  const signOut = async () => {
    await request('POST', '/auth/logout').catch(() => undefined);
    onAuthChange();
  };

  return (
    <div class="page">
      <div class="panel">
        <header class="hub-header">
          <h1>Arsela App Hub</h1>
          {feedback && (
            <a class="btn btn-primary btn-feedback" href={feedback} target="_blank" rel="noopener">
              Report an issue or share feedback
              <SrOnly> (opens Arsela Feedback Hub in a new tab)</SrOnly>
            </a>
          )}
        </header>
        <main>
          {needsSignIn ? (
            <SignInForm feedbackUrl={feedback} intro="Use your Arsela Feedback Hub email and password to see Arsela apps." onSignedIn={onAuthChange} />
          ) : (
            <>
              <div class="search" role="search">
                <label for="app-search" class="sr-only">
                  Search apps
                </label>
                <svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2" />
                  <path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                </svg>
                <input id="app-search" type="search" placeholder="Search apps" autocomplete="off" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
              </div>
              <p class="sr-only" role="status" aria-live="polite">
                {apps ? (query ? `${shown.length} ${shown.length === 1 ? 'app matches' : 'apps match'} your search` : `${apps.length} apps`) : ''}
              </p>
              {error && (
                <p class="alert alert-error" role="alert">
                  {error}{' '}
                  <button type="button" class="btn-link" onClick={load}>
                    Try again
                  </button>
                </p>
              )}
              {!apps && !error && <p class="muted">Loading apps…</p>}
              {apps && shown.length > 0 && (
                <ul class="grid" aria-label="Arsela apps">
                  {shown.map((a) => (
                    <AppCard key={a.id} app={a} />
                  ))}
                </ul>
              )}
              {apps && shown.length === 0 && (
                <div class="empty">
                  <p>
                    No apps match “{query}”.{' '}
                    <button type="button" class="btn-link" onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  </p>
                  {feedback && (
                    <p class="muted small">
                      Can’t find an app you need?{' '}
                      <a href={feedback} target="_blank" rel="noopener">
                        Tell us in Feedback Hub<SrOnly> (opens in a new tab)</SrOnly>
                      </a>
                      .
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      <footer class="hub-footer">
        <img src="/brand/arsela-logo-navy.png" alt="Arsela Resources" width={86} height={26} />
        <span class="muted small">Each app has its own sign-in.</span>
        <span class="spacer" />
        {config.user ? (
          <>
            {config.user.isAdmin && (
              <a class="small" href="/admin">
                Manage apps
              </a>
            )}
            <button type="button" class="btn-link small" onClick={signOut}>
              Sign out
            </button>
          </>
        ) : (
          <a class="small muted" href="/admin">
            Admin sign-in
          </a>
        )}
      </footer>
    </div>
  );
}
