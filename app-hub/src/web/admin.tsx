import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, PLATFORM_LABELS, request, type AdminApp, type AdminInstallOption, type Config, type Platform } from './api';
import { AppIcon, SignInScreen, SrOnly } from './ui';

const PLATFORMS: Platform[] = ['ios', 'android', 'windows', 'macos', 'web'];

/** Keep in step with BUILTIN_ICONS in src/worker/apps.ts. */
const ICONS: { key: string; label: string; src: string }[] = [
  { key: 'feedback-hub', label: 'Arsela Feedback Hub (approved logo)', src: '/brand/feedback-hub-icon.png' },
  { key: 'coprojecta', label: 'CoProjecta (temporary)', src: '/icons/coprojecta.svg' },
  { key: 'coordinatra', label: 'Coordinatra (temporary)', src: '/icons/coordinatra.svg' },
  { key: 'weekly-brief', label: 'Maida Vale Weekly Brief (temporary)', src: '/icons/weekly-brief.svg' },
  { key: 'costentra', label: 'Costentra (logo from its site)', src: '/icons/costentra.png' },
  { key: 'wirasafe', label: 'WiraSafe (temporary)', src: '/icons/wirasafe.svg' },
  { key: 'beacon', label: 'Beacon by Arsela (logo from its site)', src: '/icons/beacon.png' },
  { key: 'haqsatara', label: 'Haqsatara (temporary)', src: '/icons/haqsatara.svg' },
];

const URL_LABELS: Record<Platform, string> = {
  ios: 'App Store link (apps.apple.com or testflight.apple.com)',
  android: 'Google Play link (play.google.com)',
  windows: 'Windows download link (https)',
  macos: 'Mac download link (https)',
  web: 'Install guide link (optional, https)',
};

interface Draft {
  name: string;
  description: string;
  category: string;
  link_source: 'custom' | 'feedback_hub';
  launch_url: string;
  pending_note: string;
  icon: string;
  featured: boolean;
  visible: boolean;
  options: Record<Platform, AdminInstallOption & { enabled: boolean }>;
}

function toDraft(a: AdminApp | null): Draft {
  const options = {} as Draft['options'];
  for (const p of PLATFORMS) {
    const o = a?.install_options.find((x) => x.platform === p);
    options[p] = { platform: p, url: o?.url ?? '', instructions: o?.instructions ?? '', verified: o?.verified ?? false, enabled: !!o };
  }
  return {
    name: a?.name ?? '',
    description: a?.description ?? '',
    category: a?.category ?? '',
    link_source: a?.link_source ?? 'custom',
    launch_url: a?.launch_url ?? '',
    pending_note: a?.pending_note ?? 'Link to be confirmed',
    icon: a?.icon ?? '',
    featured: a?.featured ?? false,
    visible: a?.visible ?? true,
    options,
  };
}

function fromDraft(d: Draft) {
  return {
    name: d.name,
    description: d.description,
    category: d.category,
    link_source: d.link_source,
    launch_url: d.link_source === 'feedback_hub' ? '' : d.launch_url,
    pending_note: d.pending_note,
    icon: d.icon,
    featured: d.featured,
    visible: d.visible,
    install_options: PLATFORMS.filter((p) => d.options[p].enabled).map((p) => {
      const { enabled: _e, ...o } = d.options[p];
      return o;
    }),
  };
}

function AppForm({ app, config, onDone }: { app: AdminApp | null; config: Config; onDone: (message: string) => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(app));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setOpt = (p: Platform, patch: Partial<Draft['options'][Platform]>) => setD((x) => ({ ...x, options: { ...x.options, [p]: { ...x.options[p], ...patch } } }));

  const pickFile = (f: File | null) => {
    setError('');
    if (f && !['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) return setError('Upload a PNG, JPEG or WebP image.');
    if (f && f.size > 256 * 1024) return setError('Logos must be 256 KB or smaller.');
    setFile(f);
    setRemoveLogo(false);
    setPreview(f ? URL.createObjectURL(f) : null);
  };

  const iconPreview = preview ?? (app?.has_logo && !removeLogo ? app.logo_url : ICONS.find((i) => i.key === d.icon)?.src ?? null);

  const save = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = fromDraft(d);
      const saved = app ? await request<{ app: AdminApp }>('PUT', `/api/admin/apps/${app.id}`, body) : await request<{ app: AdminApp }>('POST', '/api/admin/apps', body);
      if (file) await request('PUT', `/api/admin/apps/${saved.app.id}/logo`, file);
      else if (removeLogo && app?.has_logo) await request('DELETE', `/api/admin/apps/${saved.app.id}/logo`);
      onDone(app ? `${saved.app.name} saved.` : `${saved.app.name} added.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!app || !confirm(`Delete ${app.name} from the App Hub? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await request('DELETE', `/api/admin/apps/${app.id}`);
      onDone(`${app.name} deleted.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete.');
      setBusy(false);
    }
  };

  return (
    <form class="admin-form stack" onSubmit={save} noValidate>
      <div class="row">
        <h2 tabIndex={-1} ref={heading}>
          {app ? `Edit ${app.name}` : 'Add an app'}
        </h2>
        <span class="spacer" />
        <button type="button" class="btn" onClick={() => onDone('')}>
          Cancel
        </button>
      </div>

      <fieldset class="box stack">
        <legend>Card</legend>
        <div class="grid2">
          <label class="field">
            <span class="req">App name</span>
            <input type="text" required maxLength={60} value={d.name} onInput={(e) => set('name', e.currentTarget.value)} />
          </label>
          <label class="field">
            Category <span class="hint">Optional label, e.g. Finance or Safety</span>
            <input type="text" maxLength={30} value={d.category} onInput={(e) => set('category', e.currentTarget.value)} />
          </label>
        </div>
        <label class="field">
          One-line description
          <input type="text" maxLength={120} value={d.description} onInput={(e) => set('description', e.currentTarget.value)} />
        </label>
        <div class="icon-row">
          <AppIcon name={d.name || '?'} src={iconPreview} size={64} />
          <div class="stack grow">
            <label class="field">
              Built-in icon <span class="hint">Used when no logo is uploaded. With none, a lettered tile is shown.</span>
              <select value={d.icon} onChange={(e) => set('icon', e.currentTarget.value)}>
                <option value="">None (lettered tile)</option>
                {ICONS.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </select>
            </label>
            <label class="field">
              Upload approved logo <span class="hint">PNG, JPEG or WebP, square, up to 256 KB</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => pickFile(e.currentTarget.files?.[0] ?? null)} />
            </label>
            {app?.has_logo && !file && (
              <label class="check">
                <input type="checkbox" checked={removeLogo} onChange={(e) => setRemoveLogo(e.currentTarget.checked)} /> Remove the uploaded logo
              </label>
            )}
          </div>
        </div>
      </fieldset>

      <fieldset class="box stack">
        <legend>Link</legend>
        <label class="check">
          <input type="checkbox" checked={d.link_source === 'feedback_hub'} onChange={(e) => set('link_source', e.currentTarget.checked ? 'feedback_hub' : 'custom')} /> Use the configured Feedback Hub address
          {config.feedback_url && <span class="hint"> ({config.feedback_url})</span>}
        </label>
        {d.link_source === 'custom' && (
          <>
            <label class="field">
              Launch URL <span class="hint">Full https:// address. Leave empty to show a placeholder card.</span>
              <input type="url" inputMode="url" maxLength={500} placeholder="https://" value={d.launch_url} onInput={(e) => set('launch_url', e.currentTarget.value)} />
            </label>
            {!d.launch_url.trim() && (
              <label class="field">
                Placeholder text <span class="hint">Shown instead of “Open app” until there is a link</span>
                <input type="text" maxLength={60} value={d.pending_note} onInput={(e) => set('pending_note', e.currentTarget.value)} />
              </label>
            )}
          </>
        )}
        <label class="check">
          <input type="checkbox" checked={d.visible} onChange={(e) => set('visible', e.currentTarget.checked)} /> Visible in the directory
        </label>
        <label class="check">
          <input type="checkbox" checked={d.featured} onChange={(e) => set('featured', e.currentTarget.checked)} /> Highlight this card
        </label>
      </fieldset>

      <fieldset class="box stack">
        <legend>Install options</legend>
        <p class="muted small">
          Optional. “Open app” stays the main action. Staff see “Install options” only for options marked as checked and approved, and only for the platforms
          listed here.
        </p>
        {PLATFORMS.map((p) => {
          const o = d.options[p];
          return (
            <div class="install-edit" key={p}>
              <label class="check">
                <input type="checkbox" checked={o.enabled} onChange={(e) => setOpt(p, { enabled: e.currentTarget.checked })} /> {PLATFORM_LABELS[p].title}
              </label>
              {o.enabled && (
                <div class="stack indent">
                  <label class="field">
                    {URL_LABELS[p]}
                    <input type="url" inputMode="url" maxLength={500} placeholder="https://" value={o.url} onInput={(e) => setOpt(p, { url: e.currentTarget.value })} />
                  </label>
                  {p === 'web' && (
                    <label class="field">
                      <span class="req">Instructions</span>
                      <textarea
                        maxLength={600}
                        placeholder="For example: On iPhone, open the app in Safari, tap Share, then Add to Home Screen. In Chrome or Edge, choose Install from the address bar."
                        value={o.instructions}
                        onInput={(e) => setOpt(p, { instructions: e.currentTarget.value })}
                      />
                    </label>
                  )}
                  <label class="check">
                    <input type="checkbox" checked={o.verified} onChange={(e) => setOpt(p, { verified: e.currentTarget.checked })} /> I have checked this option and it is approved
                    to show to staff
                  </label>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>

      {error && (
        <p class="alert alert-error" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
      )}
      <div class="row">
        <button type="submit" class="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : app ? 'Save changes' : 'Add app'}
        </button>
        <button type="button" class="btn" onClick={() => onDone('')}>
          Cancel
        </button>
        <span class="spacer" />
        {app && !app.visible && (
          <button type="button" class="btn btn-danger" onClick={remove} disabled={busy}>
            Delete app
          </button>
        )}
      </div>
    </form>
  );
}

function AppList({ config }: { config: Config }) {
  const [apps, setApps] = useState<AdminApp[] | null>(null);
  const [editing, setEditing] = useState<AdminApp | 'new' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const load = () =>
    request<{ apps: AdminApp[] }>('GET', '/api/admin/apps')
      .then((r) => setApps(r.apps))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load apps.'));
  useEffect(() => void load(), []);

  const move = async (index: number, delta: number) => {
    if (!apps) return;
    const next = [...apps];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    setApps(next);
    setError('');
    try {
      await request('POST', '/api/admin/reorder', { ids: next.map((a) => a.id) });
      setStatus(`${item.name} moved to position ${index + delta + 1} of ${next.length}.`);
      // Keep focus on the control that was used (or its pair once the item reaches an end).
      requestAnimationFrame(() => {
        const dir = delta < 0 ? 'up' : 'down';
        const btn = document.getElementById(`${dir}-${item.id}`) as HTMLButtonElement | null;
        (btn && !btn.disabled ? btn : (document.getElementById(`${dir === 'up' ? 'down' : 'up'}-${item.id}`) as HTMLButtonElement | null))?.focus();
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the new order.');
      load();
    }
  };

  const toggle = async (a: AdminApp) => {
    setError('');
    try {
      await request('PATCH', `/api/admin/apps/${a.id}`, { visible: !a.visible });
      setStatus(`${a.name} is now ${a.visible ? 'hidden from' : 'shown in'} the directory.`);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update.');
    }
  };

  if (editing) {
    return (
      <AppForm
        app={editing === 'new' ? null : editing}
        config={config}
        onDone={(msg) => {
          const id = editing === 'new' ? null : editing.id;
          setEditing(null);
          setStatus(msg);
          load().then(() => requestAnimationFrame(() => (id ? document.getElementById(`edit-${id}`) : document.getElementById('add-app'))?.focus()));
        }}
      />
    );
  }

  return (
    <div class="stack">
      <div class="row">
        <h2>Apps in the directory</h2>
        <span class="spacer" />
        <button id="add-app" type="button" class="btn btn-primary" onClick={() => setEditing('new')}>
          Add app
        </button>
      </div>
      <p class="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {status && <p class="alert alert-ok" aria-hidden="true">{status}</p>}
      {error && (
        <p class="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!apps && !error && <p class="muted">Loading…</p>}
      {apps && (
        <ol class="admin-list">
          {apps.map((a, i) => {
            const verified = a.install_options.filter((o) => o.verified).length;
            const pending = a.install_options.length - verified;
            return (
              <li key={a.id} class={`admin-row${a.visible ? '' : ' is-hidden'}`} data-app={a.name}>
                <AppIcon name={a.name} src={a.logo_url} size={44} />
                <div class="admin-info">
                  <strong>{a.name}</strong>
                  <span class="small muted">{a.description || '(no description)'}</span>
                  <span class="small link-text">{a.resolved_url ?? a.pending_note ?? 'No link'}</span>
                  <span class="tags">
                    {!a.visible && <span class="tag tag-warn">Hidden</span>}
                    {a.featured && <span class="tag">Highlighted</span>}
                    {!a.resolved_url && <span class="tag tag-warn">No link yet</span>}
                    {a.link_source === 'feedback_hub' && <span class="tag">Feedback Hub address</span>}
                    {a.category && <span class="tag">{a.category}</span>}
                    {verified > 0 && <span class="tag tag-ok">{verified} install option{verified > 1 ? 's' : ''}</span>}
                    {pending > 0 && <span class="tag tag-warn">{pending} not yet approved</span>}
                  </span>
                </div>
                <div class="admin-actions">
                  <button id={`up-${a.id}`} type="button" class="btn btn-sm" disabled={i === 0} onClick={() => move(i, -1)}>
                    <span aria-hidden="true">↑</span>
                    <SrOnly>Move {a.name} up</SrOnly>
                  </button>
                  <button id={`down-${a.id}`} type="button" class="btn btn-sm" disabled={i === apps.length - 1} onClick={() => move(i, 1)}>
                    <span aria-hidden="true">↓</span>
                    <SrOnly>Move {a.name} down</SrOnly>
                  </button>
                  <button id={`edit-${a.id}`} type="button" class="btn btn-sm" onClick={() => setEditing(a)}>
                    Edit<SrOnly> {a.name}</SrOnly>
                  </button>
                  <button type="button" class="btn btn-sm" onClick={() => toggle(a)}>
                    {a.visible ? 'Hide' : 'Show'}
                    <SrOnly> {a.name}</SrOnly>
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function Admin({ config, onAuthChange }: { config: Config; onAuthChange: () => void }) {
  const signOut = async () => {
    await request('POST', '/auth/logout').catch(() => undefined);
    onAuthChange();
  };
  // After signing in, go to the app directory (easiest place to open apps); admins reach this page via "Manage apps".
  if (!config.user) return <SignInScreen mode="admin" feedbackUrl={config.feedback_url} onSignedIn={() => location.assign('/')} />;
  return (
    <div class="page page-admin">
      <div class="panel">
        <header class="hub-header">
          <h1>Manage Arsela App Hub</h1>
          <a class="btn" href="/">
            View directory
          </a>
        </header>
        <main>
          {!config.user.isAdmin && (
            <div class="stack">
              <p class="alert alert-error" role="alert">
                You are signed in as {config.user.email}, which does not have admin access to the App Hub. Feedback Hub admins can manage the directory.
              </p>
              <div class="row">
                <a class="btn" href="/">
                  Back to the directory
                </a>
                <button type="button" class="btn" onClick={signOut}>
                  Sign out
                </button>
              </div>
            </div>
          )}
          {config.user.isAdmin && <AppList config={config} />}
        </main>
      </div>
      {(
        <footer class="hub-footer">
          <span class="small muted">Signed in as {config.user.email}</span>
          <span class="spacer" />
          <button type="button" class="btn-link small" onClick={signOut}>
            Sign out
          </button>
        </footer>
      )}
    </div>
  );
}
