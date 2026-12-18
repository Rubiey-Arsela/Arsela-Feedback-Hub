import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, fmtDate, type Me } from './api';
import { Field, toast } from './ui';

type O = any;
const ROLES = ['reporter', 'developer', 'tester', 'coordinator', 'viewer'];
const ROLE_LABEL: Record<string, string> = { reporter: 'Reporter', developer: 'Developer', tester: 'Tester', coordinator: 'Coordinator', viewer: 'Viewer' };

async function act(fn: () => Promise<unknown>, ok: string, after: () => void) {
  try {
    await fn();
    toast(ok);
    after();
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'Something went wrong', true);
  }
}

export function Admin({ me, tab, setTab, onMetaChanged }: { me: Me; tab: string; setTab: (t: string) => void; onMetaChanged: () => void }) {
  const [o, setO] = useState<O | null>(null);
  const [err, setErr] = useState('');
  const load = () =>
    api('GET', '/admin/overview')
      .then(setO)
      .catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);
  const refresh = () => {
    load();
    onMetaChanged();
  };
  if (!me.user.is_admin) return <div class="notice notice-error">Admin access required.</div>;
  if (err) return <div class="notice notice-error">{err}</div>;
  if (!o) return <div class="empty">Loading…</div>;
  const tabs: [string, string][] = [
    ['apps', 'Applications'],
    ['companies', 'Companies'],
    ['users', 'Users & access'],
    ['settings', 'Settings'],
    ['notifications', 'Email log'],
    ['audit', 'Audit'],
  ];
  const current = tabs.some(([k]) => k === tab) ? tab : 'apps';
  return (
    <div>
      <h1>Administration</h1>
      <div class="tabs" role="tablist">
        {tabs.map(([k, l]) => (
          <button role="tab" aria-selected={current === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {current === 'apps' && <Apps o={o} refresh={refresh} />}
      {current === 'companies' && <Companies o={o} refresh={refresh} />}
      {current === 'users' && <Users o={o} me={me} refresh={refresh} />}
      {current === 'settings' && <Settings o={o} refresh={refresh} />}
      {current === 'notifications' && <LogTable path="/admin/notifications" cols={[['created_at', 'When'], ['ref', 'Ticket'], ['event', 'Event'], ['recipient_email', 'Recipient'], ['status', 'Status'], ['attempts', 'Tries'], ['delivered_to', 'Delivered to'], ['last_error', 'Error']]} note={`Email mode: ${o.email_mode}. In 'log' mode nothing is sent; in 'redirect' mode every email goes to the staging test recipients.`} />}
      {current === 'audit' && <LogTable path="/admin/audit" cols={[['created_at', 'When'], ['email', 'Admin'], ['action', 'Action'], ['detail', 'Detail']]} />}
    </div>
  );
}

const userLabel = (o: O, id: number | null) => {
  const u = o.users.find((x: O) => x.id === id);
  return u ? u.display_name || u.email : '';
};

function Apps({ o, refresh }: { o: O; refresh: () => void }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <div class="stack">
      <p class="muted" style={{ margin: 0 }}>
        The primary owner receives and triages new tickets; the secondary can take over by hand-off. Ownership does not restrict admin access. Owners also need access grants for the companies they handle (Users &amp; access).
      </p>
      <div class="card table-wrap">
        <table class="plain">
          <thead>
            <tr>
              <th>Application</th>
              <th>Primary owner</th>
              <th>Secondary owner</th>
              <th>GitHub</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {o.applications.map((a: O) => {
              const gh = o.github.find((g: O) => g.application_id === a.id && g.enabled);
              return editing === a.id ? (
                <tr>
                  <td colSpan={6}>
                    <AppEditor o={o} a={a} onDone={() => (setEditing(null), refresh())} />
                  </td>
                </tr>
              ) : (
                <tr class="clickable" onClick={() => setEditing(a.id)} title="Click to edit">
                  <td>
                    <strong>{a.name}</strong>
                    <div class="muted small">{a.description}</div>
                  </td>
                  <td>{userLabel(o, a.primary_owner_id) || <span style={{ color: 'var(--danger)' }}>None</span>}</td>
                  <td>{userLabel(o, a.secondary_owner_id) || <span class="muted">To confirm</span>}</td>
                  <td>{gh ? `${gh.repo_owner}/${gh.repo_name}` : <span class="muted">Not connected</span>}</td>
                  <td>{a.active ? 'Active' : <span class="muted">Deactivated</span>}</td>
                  <td>
                    <button class="btn btn-sm" onClick={(e) => (e.stopPropagation(), setEditing(a.id))}>
                      Edit
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form class="row" onSubmit={(e) => (e.preventDefault(), act(() => api('POST', '/admin/applications', { name }), 'Application added', () => (setName(''), refresh())))}>
        <input type="text" placeholder="New application name" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} style={{ maxWidth: '320px' }} aria-label="New application name" />
        <button class="btn btn-navy" disabled={!name.trim()}>
          Add application
        </button>
      </form>
    </div>
  );
}

function AppEditor({ o, a, onDone }: { o: O; a: O; onDone: () => void }) {
  const gh = o.github.find((g: O) => g.application_id === a.id);
  const [v, setV] = useState({ name: a.name, description: a.description, reference_url: a.reference_url, primary_owner_id: a.primary_owner_id ?? '', secondary_owner_id: a.secondary_owner_id ?? '', default_developer_id: a.default_developer_id ?? '', active: !!a.active });
  const [repo, setRepo] = useState(gh?.enabled ? `${gh.repo_owner}/${gh.repo_name}` : '');
  const active = o.users.filter((u: O) => u.status !== 'deactivated');
  const set = (k: string) => (e: Event) => setV({ ...v, [k]: (e.target as HTMLInputElement).value });
  return (
    <div class="subform stack">
      <div class="grid2">
        <Field label="Name">
          <input type="text" value={v.name} onInput={set('name')} />
        </Field>
        <Field label="Description">
          <input type="text" value={v.description} onInput={set('description')} />
        </Field>
        <Field label="Reference URL">
          <input type="text" value={v.reference_url} onInput={set('reference_url')} placeholder="https://…" />
        </Field>
        <Field label="Status">
          <select value={v.active ? '1' : '0'} onChange={(e) => setV({ ...v, active: (e.target as HTMLSelectElement).value === '1' })}>
            <option value="1">Active</option>
            <option value="0">Deactivated (history kept)</option>
          </select>
        </Field>
        <Field label="Primary owner (triage)">
          <select value={String(v.primary_owner_id)} onChange={set('primary_owner_id')}>
            <option value="">None</option>
            {active.map((u: O) => (
              <option value={u.id}>{u.display_name || u.email}</option>
            ))}
          </select>
        </Field>
        <Field label="Secondary owner">
          <select value={String(v.secondary_owner_id)} onChange={set('secondary_owner_id')}>
            <option value="">None</option>
            {active.map((u: O) => (
              <option value={u.id}>{u.display_name || u.email}</option>
            ))}
          </select>
        </Field>
        <Field label="Developer (auto-assigned)" hint="New tickets are assigned to this person. If empty, the primary owner is assigned. Change it here while someone is on leave.">
          <select value={String(v.default_developer_id)} onChange={set('default_developer_id')} aria-label="Developer (auto-assigned)">
            <option value="">Same as primary owner</option>
            {active.map((u: O) => (
              <option value={u.id}>{u.display_name || u.email}</option>
            ))}
          </select>
        </Field>
      </div>
      <div class="row">
        <button
          class="btn btn-navy"
          onClick={() =>
            act(
              () =>
                api('PATCH', `/admin/applications/${a.id}`, {
                  ...v,
                  primary_owner_id: Number(v.primary_owner_id) || null,
                  secondary_owner_id: Number(v.secondary_owner_id) || null,
                  default_developer_id: Number(v.default_developer_id) || null,
                }),
              'Application saved',
              onDone,
            )
          }
        >
          Save
        </button>
        <button class="btn" onClick={onDone}>
          Cancel
        </button>
      </div>
      <div style={{ borderTop: '1px solid var(--light-grey)', paddingTop: '.75rem' }}>
        <h3>GitHub repository</h3>
        {!o.github_app_configured && <p class="notice notice-warn">GitHub isn't switched on yet. You can save this app's repository now; it will be tested once the GitHub App is set up.</p>}
        <div class="row">
          <input type="text" placeholder="owner/repository" value={repo} onInput={(e) => setRepo((e.target as HTMLInputElement).value)} style={{ maxWidth: '300px' }} aria-label="GitHub repository" />
          <button class="btn" onClick={() => act(() => api('PUT', `/admin/applications/${a.id}/github`, { repo: repo.trim() }), o.github_app_configured ? 'Repository connected' : 'Repository saved', onDone)} disabled={!repo.includes('/')}>
            {o.github_app_configured ? <>Connect &amp; test</> : 'Save repository'}
          </button>
          {gh?.enabled && o.github_app_configured ? (
            <>
              <button class="btn" onClick={() => act(() => api('POST', `/admin/applications/${a.id}/github/test`).then((r: O) => { if (!r.ok) throw new ApiError(400, r.message); }), 'Connection OK', onDone)}>
                Test
              </button>
              <button class="btn btn-danger" onClick={() => act(() => api('DELETE', `/admin/applications/${a.id}/github`), 'Disconnected (ticket links kept)', onDone)}>
                Disconnect
              </button>
            </>
          ) : null}
        </div>
        {gh && !o.github_app_configured && <p class="small muted">Saved: {gh.repo_owner}/{gh.repo_name}. Not tested yet.</p>}
        {gh && o.github_app_configured && <p class="small muted">Last test: {gh.last_test_at ? `${fmtDate(gh.last_test_at, true)}, ${gh.last_test_ok ? 'OK' : 'failed'}: ${gh.last_test_message}` : 'never'}</p>}
      </div>
    </div>
  );
}

function Companies({ o, refresh }: { o: O; refresh: () => void }) {
  const [name, setName] = useState('');
  const linked = (c: number, a: number) => o.company_applications.some((x: O) => x.company_id === c && x.application_id === a && x.active);
  return (
    <div class="stack">
      <div class="card table-wrap">
        <table class="plain">
          <thead>
            <tr>
              <th>Company</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {o.companies.map((c: O) => (
              <tr>
                <td>
                  <strong>{c.name}</strong>
                </td>
                <td>{c.active ? 'Active' : <span class="muted">Deactivated</span>}</td>
                <td class="row">
                  <button
                    class="btn btn-sm"
                    onClick={() => {
                      const n = prompt('Rename company', c.name);
                      if (n && n.trim() && n !== c.name) act(() => api('PATCH', `/admin/companies/${c.id}`, { name: n.trim() }), 'Company renamed', refresh);
                    }}
                  >
                    Rename
                  </button>
                  <button class="btn btn-sm" onClick={() => act(() => api('PATCH', `/admin/companies/${c.id}`, { active: !c.active }), c.active ? 'Company deactivated (history kept)' : 'Company reactivated', refresh)}>
                    {c.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form class="row" onSubmit={(e) => (e.preventDefault(), act(() => api('POST', '/admin/companies', { name }), 'Company added', () => (setName(''), refresh())))}>
        <input type="text" placeholder="New company name" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} style={{ maxWidth: '320px' }} aria-label="New company name" />
        <button class="btn btn-navy" disabled={!name.trim()}>
          Add company
        </button>
      </form>
      <h2 style={{ marginTop: '1rem' }}>Applications used by each company</h2>
      <p class="muted" style={{ margin: 0 }}>
        Pending confirmation (SOW section 8). Unticking stops new reports for that combination; existing issues are kept.
      </p>
      <div class="card table-wrap">
        <table class="plain matrix">
          <thead>
            <tr>
              <th>Company</th>
              {o.applications.map((a: O) => (
                <th>{a.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {o.companies.map((c: O) => (
              <tr>
                <td>{c.name}</td>
                {o.applications.map((a: O) => (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${c.name} uses ${a.name}`}
                      checked={linked(c.id, a.id)}
                      onChange={(e) => act(() => api('PUT', '/admin/company-applications', { company_id: c.id, application_id: a.id, active: (e.target as HTMLInputElement).checked }), 'Saved', refresh)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Users({ o, me, refresh }: { o: O; me: Me; refresh: () => void }) {
  const [inv, setInv] = useState({ email: '', display_name: '', home_company_id: '' });
  const [open, setOpen] = useState<number | null>(null);
  const company = (id: number | null) => o.companies.find((c: O) => c.id === id)?.name ?? '';
  return (
    <div class="stack">
      <form
        class="subform stack"
        onSubmit={(e) => (
          e.preventDefault(),
          act(() => api('POST', '/admin/users', { ...inv, home_company_id: Number(inv.home_company_id) || null }), 'User invited. No email is sent; tell them to sign in with their work account.', () => (setInv({ email: '', display_name: '', home_company_id: '' }), refresh()))
        )}
      >
        <h3 style={{ margin: 0 }}>Invite a user</h3>
        <div class="grid2">
          <Field label="Work email" required>
            <input type="email" value={inv.email} onInput={(e) => setInv({ ...inv, email: (e.target as HTMLInputElement).value })} />
          </Field>
          <Field label="Name">
            <input type="text" value={inv.display_name} onInput={(e) => setInv({ ...inv, display_name: (e.target as HTMLInputElement).value })} />
          </Field>
          <Field label="Home company">
            <select value={inv.home_company_id} onChange={(e) => setInv({ ...inv, home_company_id: (e.target as HTMLSelectElement).value })}>
              <option value="">None</option>
              {o.companies.map((c: O) => (
                <option value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
        </div>
        <div>
          <button class="btn btn-navy" disabled={!inv.email.includes('@')}>
            Invite
          </button>
        </div>
      </form>
      <div class="card table-wrap">
        <table class="plain">
          <thead>
            <tr>
              <th>User</th>
              <th>Home company</th>
              <th>Account</th>
              <th>Access</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {o.users.map((u: O) => {
              const grants = o.grants.filter((g: O) => g.user_id === u.id);
              return [
                <tr class="clickable" onClick={() => setOpen(open === u.id ? null : u.id)} title="Click to manage">
                  <td>
                    <strong>{u.display_name || u.email}</strong>
                    <div class="muted small">{u.email}</div>
                  </td>
                  <td>{company(u.home_company_id)}</td>
                  <td class="small">
                    {u.status === 'deactivated' ? <span class="chip archived">Deactivated</span> : u.verified ? <span class="chip st-testing_complete">Verified</span> : <span class="chip st-needs_testing">Invited, not signed in</span>}
                    {u.is_admin ? (
                      <>
                        {' '}
                        <span class="chip st-in_progress">Admin</span>
                      </>
                    ) : null}
                  </td>
                  <td class="small">{u.is_admin ? 'All companies and apps' : `${grants.length} grant${grants.length === 1 ? '' : 's'}`}</td>
                  <td>
                    <button class="btn btn-sm" onClick={(e) => (e.stopPropagation(), setOpen(open === u.id ? null : u.id))} aria-expanded={open === u.id}>
                      Manage
                    </button>
                  </td>
                </tr>,
                open === u.id && (
                  <tr>
                    <td colSpan={5}>
                      <UserEditor o={o} u={u} self={u.id === me.user.id} grants={grants} refresh={refresh} />
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UserEditor({ o, u, self, grants, refresh }: { o: O; u: O; self: boolean; grants: O[]; refresh: () => void }) {
  const [sel, setSel] = useState<{ companies: number[]; apps: number[]; roles: string[] }>({ companies: [], apps: [], roles: ['reporter'] });
  const toggle = (k: 'companies' | 'apps' | 'roles', v: never) => setSel({ ...sel, [k]: (sel[k] as never[]).includes(v) ? (sel[k] as never[]).filter((x) => x !== v) : [...(sel[k] as never[]), v] });
  const name = (list: O[], id: number) => list.find((x: O) => x.id === id)?.name ?? id;
  return (
    <div class="subform stack">
      <div class="row">
        <Field label="Home company">
          <select value={u.home_company_id ?? ''} onChange={(e) => act(() => api('PATCH', `/admin/users/${u.id}`, { home_company_id: Number((e.target as HTMLSelectElement).value) || null }), 'Saved', refresh)}>
            <option value="">None</option>
            {o.companies.map((c: O) => (
              <option value={c.id}>{c.name}</option>
            ))}
          </select>
        </Field>
        {!self && (
          <>
            <button class="btn btn-sm" onClick={() => confirm(u.is_admin ? `Remove admin access from ${u.email}?` : `Make ${u.email} an admin with access to every company and app?`) && act(() => api('PATCH', `/admin/users/${u.id}`, { is_admin: !u.is_admin }), 'Saved', refresh)}>
              {u.is_admin ? 'Remove admin' : 'Make admin'}
            </button>
            <button class="btn btn-sm btn-danger" onClick={() => confirm(`${u.status === 'deactivated' ? 'Reactivate' : 'Deactivate'} ${u.email}?`) && act(() => api('PATCH', `/admin/users/${u.id}`, { deactivated: u.status !== 'deactivated' }), 'Saved', refresh)}>
              {u.status === 'deactivated' ? 'Reactivate' : 'Deactivate'}
            </button>
            {u.verified ? (
              <button class="btn btn-sm" title="Unlink the sign-in identity so the person can re-verify (e.g. after an email change)" onClick={() => confirm(`Reset the sign-in link for ${u.email}? They will need to sign in again.`) && act(() => api('PATCH', `/admin/users/${u.id}`, { reset_identity: true }), 'Sign-in identity reset', refresh)}>
                Reset sign-in link
              </button>
            ) : null}
          </>
        )}
      </div>
      {u.is_admin ? (
        <p class="muted small">Admins can see and manage every company and application. Grants below only matter if admin access is removed.</p>
      ) : null}
      <div>
        <h3>Current access</h3>
        {grants.length === 0 ? (
          <p class="muted small">No access yet.</p>
        ) : (
          <table class="plain">
            <tbody>
              {grants.map((g: O) => (
                <tr>
                  <td>{name(o.companies, g.company_id)}</td>
                  <td>{name(o.applications, g.application_id)}</td>
                  <td>{ROLE_LABEL[g.role]}</td>
                  <td>
                    <button class="btn btn-sm btn-link" onClick={() => act(() => api('DELETE', `/admin/grants/${g.id}`), 'Access removed', refresh)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <h3>Grant access</h3>
        <p class="muted small" style={{ marginTop: 0 }}>
          Access is granted for each company and application together. Pick one or more of each.
        </p>
        <div class="grid2">
          <fieldset>
            <legend>Companies</legend>
            {o.companies.map((c: O) => (
              <label class="row">
                <input type="checkbox" checked={sel.companies.includes(c.id)} onChange={() => toggle('companies', c.id as never)} /> {c.name}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Applications</legend>
            {o.applications.map((a: O) => (
              <label class="row">
                <input type="checkbox" checked={sel.apps.includes(a.id)} onChange={() => toggle('apps', a.id as never)} /> {a.name}
              </label>
            ))}
          </fieldset>
        </div>
        <fieldset style={{ marginTop: '.5rem' }}>
          <legend>Roles</legend>
          <div class="row">
            {ROLES.map((r) => (
              <label class="row">
                <input type="checkbox" checked={sel.roles.includes(r)} onChange={() => toggle('roles', r as never)} /> {ROLE_LABEL[r]}
              </label>
            ))}
          </div>
        </fieldset>
        <button
          class="btn btn-navy"
          style={{ marginTop: '.6rem' }}
          disabled={!sel.companies.length || !sel.apps.length || !sel.roles.length}
          onClick={() => act(() => api('POST', '/admin/grants', { user_id: u.id, company_ids: sel.companies, application_ids: sel.apps, roles: sel.roles }), 'Access granted', refresh)}
        >
          Grant access
        </button>
      </div>
    </div>
  );
}

function Settings({ o, refresh }: { o: O; refresh: () => void }) {
  const s = o.settings;
  const [v, setV] = useState({
    app_name: s.app_name,
    max_screenshots: s.max_screenshots,
    max_mb: String(Number(s.max_screenshot_bytes) / 1048576),
    logo_light_url: s.logo_light_url,
    logo_dark_url: s.logo_dark_url,
    favicon_url: s.favicon_url,
  });
  const set = (k: string) => (e: Event) => setV({ ...v, [k]: (e.target as HTMLInputElement).value });
  return (
    <form
      class="stack"
      style={{ maxWidth: '640px' }}
      onSubmit={(e) => (
        e.preventDefault(),
        act(
          () =>
            api('PUT', '/admin/settings', {
              app_name: v.app_name,
              max_screenshots: v.max_screenshots,
              max_screenshot_bytes: Math.round(Number(v.max_mb) * 1048576),
              logo_light_url: v.logo_light_url,
              logo_dark_url: v.logo_dark_url,
              favicon_url: v.favicon_url,
            }),
          'Settings saved',
          refresh,
        )
      )}
    >
      <Field label="App name">
        <input type="text" value={v.app_name} onInput={set('app_name')} />
      </Field>
      <div class="grid2">
        <Field label="Pictures and videos per ticket" hint="Default 10">
          <input type="number" min={1} max={50} value={v.max_screenshots} onInput={set('max_screenshots')} />
        </Field>
        <Field label="Max size per picture (MB)" hint="Default 2 MB">
          <input type="number" min={0.1} max={25} step={0.1} value={v.max_mb} onInput={set('max_mb')} />
        </Field>
      </div>
      <Field label="Logo for light backgrounds (URL or /path)">
        <input type="text" value={v.logo_light_url} onInput={set('logo_light_url')} />
      </Field>
      <Field label="Logo for dark backgrounds">
        <input type="text" value={v.logo_dark_url} onInput={set('logo_dark_url')} />
      </Field>
      <Field label="Favicon">
        <input type="text" value={v.favicon_url} onInput={set('favicon_url')} />
      </Field>
      <p class="muted small">Short video clips (MP4, MOV, WebM) are enabled, up to {Number(s.max_video_bytes || 52428800) / 1048576} MB each.</p>
      <div>
        <button class="btn btn-navy">Save settings</button>
      </div>
    </form>
  );
}

function LogTable({ path, cols, note }: { path: string; cols: [string, string][]; note?: string }) {
  const [rows, setRows] = useState<O[] | null>(null);
  useEffect(() => {
    api('GET', path).then((r) => setRows(r.items));
  }, [path]);
  return (
    <div class="stack">
      {note && <p class="muted small" style={{ margin: 0 }}>{note}</p>}
      <div class="card table-wrap">
        {!rows ? (
          <div class="empty">Loading…</div>
        ) : rows.length === 0 ? (
          <div class="empty">Nothing yet.</div>
        ) : (
          <table class="plain">
            <thead>
              <tr>
                {cols.map(([, l]) => (
                  <th>{l}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  {cols.map(([k]) => (
                    <td class="small">{k.endsWith('_at') ? fmtDate(r[k], true) : String(r[k] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
