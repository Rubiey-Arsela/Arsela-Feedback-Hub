import { useEffect } from 'preact/hooks';
import { request, type Config } from './api';
import { HubMark, SignInScreen, SrOnly } from './ui';

/** Only ever continue to the App Hub's own authorize endpoint, never to an address taken from the link. */
function continueTarget() {
  const next = new URLSearchParams(location.search).get('continue') ?? '';
  return next.startsWith('/oauth/authorize?') ? next : '/';
}

/** "Sign in with Arsela": an app sent the person here; after signing in they go straight back. */
export function ContinueSignIn({ config, onAuthChange: _ }: { config: Config; onAuthChange: () => void }) {
  const target = continueTarget();
  useEffect(() => {
    if (config.user) location.replace(target);
  }, [config.user?.id]);
  if (config.user) return <p class="loading muted">Signing you in…</p>;
  return <SignInScreen mode="continue" feedbackUrl={config.feedback_url} onSignedIn={() => location.replace(target)} />;
}

/** Shown when a signed-in person opens an app (through Sign in with Arsela) that they cannot use. */
export function NoAccess({ config, onAuthChange }: { config: Config; onAuthChange: () => void }) {
  const app = (new URLSearchParams(location.search).get('app') ?? '').slice(0, 60) || 'this app';
  const signOut = async () => {
    await request('POST', '/auth/logout').catch(() => undefined);
    onAuthChange();
    location.assign('/');
  };
  return (
    <div class="page">
      <div class="panel no-access">
        <HubMark />
        <h1>You don’t have access to {app}</h1>
        {config.user ? (
          <p>
            You are signed in as <strong>{config.user.email}</strong>. Your company’s apps don’t include {app}, or an admin has turned it off for you.
          </p>
        ) : (
          <p>Sign in to the App Hub to see the apps you can open.</p>
        )}
        <div class="row">
          {config.feedback_url && (
            <a class="btn btn-primary" href={config.feedback_url} target="_blank" rel="noopener">
              Request access<SrOnly> to {app} in Feedback Hub (opens in a new tab)</SrOnly>
            </a>
          )}
          <a class="btn" href="/">
            Back to App Hub
          </a>
          {config.user && (
            <button type="button" class="btn-link" onClick={signOut}>
              Sign in as someone else
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
