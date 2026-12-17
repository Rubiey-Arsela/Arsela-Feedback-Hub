import { useEffect, useState } from 'preact/hooks';
import { api, fmtDate, PRIORITY_LABEL, STATUS_LABEL, type Me } from './api';
import { PriorityChip, StatusChip, TypeChip } from './ui';

export type Filters = Record<string, string>;
export const FILTER_KEYS = ['company', 'app', 'type', 'status', 'priority', 'assignee', 'view', 'q', 'sort', 'offset'];
const PAGE = 50;

interface Item {
  id: number;
  ref: string;
  type: string;
  title: string;
  area: string;
  status: string;
  priority: string | null;
  target_date: string | null;
  updated_at: string;
  company_name: string;
  app_name: string;
  assignee_name: string | null;
  assignee_email: string | null;
  overdue: boolean;
  archived_at: string | null;
  created_at: string;
  submitted_by_name: string;
  submitted_by_email: string;
  raised_by_name: string;
  raised_by_email: string;
}

/** Who the ticket is from: the person it was raised for if logged on their behalf, otherwise the submitter. */
export function fromWho(i: Item) {
  const submitter = i.submitted_by_name || i.submitted_by_email;
  const raised = i.raised_by_name || i.raised_by_email;
  return raised ? `${raised} (logged by ${submitter})` : submitter;
}

export function Queue(props: { me: Me; filters: Filters; setFilters: (f: Filters) => void; openIssue: (ref: string) => void; refreshKey: number }) {
  const { me, filters: f, setFilters } = props;
  const [data, setData] = useState<{ items: Item[]; total: number } | null>(null);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState(f.q ?? '');
  const [collapsed, setCollapsed] = useState(true);

  const qs = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && FILTER_KEYS.includes(k))).toString();
  const scopeQs = new URLSearchParams(Object.entries({ company: f.company ?? '', app: f.app ?? '' }).filter(([, v]) => v)).toString();

  useEffect(() => {
    let live = true;
    setErr('');
    api(`GET`, `/issues?${qs}&limit=${PAGE}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [qs, props.refreshKey]);
  useEffect(() => {
    api('GET', `/issues/dashboard?${scopeQs}`)
      .then((d) => setCounts(d.counts))
      .catch(() => setCounts(null));
  }, [scopeQs, props.refreshKey]);
  useEffect(() => setSearch(f.q ?? ''), [f.q]);
  useEffect(() => {
    const id = setTimeout(() => (search !== (f.q ?? '') ? setFilters({ ...f, q: search, offset: '' }) : null), 350);
    return () => clearTimeout(id);
  }, [search]);

  const setF = (k: string, v: string) => setFilters({ ...f, [k]: v, offset: '' });
  /** Dashboard count → matching list, keeping the company/app selection. */
  const drill = (patch: Filters) => setFilters({ company: f.company ?? '', app: f.app ?? '', sort: f.sort ?? '', ...patch });
  const isActive = (patch: Filters) => Object.entries(patch).every(([k, v]) => (f[k] ?? '') === v) && ['type', 'status', 'priority', 'view'].every((k) => (f[k] ?? '') === (patch[k] ?? ''));

  const appsForCompany = f.company ? me.applications.filter((a) => me.user.is_admin || me.combos.some((c) => String(c.company_id) === f.company && c.application_id === a.id)) : me.applications;

  const tiles: { label: string; key: string; patch: Filters; alert?: boolean }[] = [
    { label: 'Bugs', key: 'bugs', patch: { type: 'bug' } },
    { label: 'Feature requests', key: 'features', patch: { type: 'feature' } },
    { label: 'Open', key: 'open', patch: { status: 'open' } },
    { label: 'In Progress', key: 'in_progress', patch: { status: 'in_progress' } },
    { label: 'Needs Testing', key: 'needs_testing', patch: { status: 'needs_testing' } },
    { label: 'Testing Complete', key: 'testing_complete', patch: { status: 'testing_complete' } },
    { label: 'Closed', key: 'closed', patch: { status: 'closed' } },
    { label: 'Critical (active)', key: 'critical', patch: { view: 'critical' }, alert: true },
    { label: 'Overdue', key: 'overdue', patch: { view: 'overdue' }, alert: true },
  ];
  if (me.user.is_admin) tiles.push({ label: 'Unassigned triage', key: 'unrouted', patch: { view: 'unrouted' }, alert: true });

  const views: { label: string; v: string; show: boolean }[] = [
    { label: 'All issues', v: '', show: true },
    { label: 'Assigned to me', v: 'mine', show: me.capabilities.develop },
    { label: 'My test queue', v: 'tests', show: me.capabilities.test },
    { label: 'Awaiting my triage', v: 'triage', show: me.capabilities.triage },
    { label: 'Overdue', v: 'overdue', show: true },
    { label: 'Unassigned triage', v: 'unrouted', show: me.user.is_admin },
  ];
  const offset = Number(f.offset) || 0;

  return (
    <div>
      <nav class="app-bar" aria-label="Applications">
        <button aria-pressed={!f.app} onClick={() => setFilters({ ...f, app: '', offset: '' })}>
          All applications
        </button>
        {appsForCompany.map((a) => (
          <button aria-pressed={f.app === String(a.id)} onClick={() => setFilters({ ...f, app: f.app === String(a.id) ? '' : String(a.id), offset: '' })}>
            {a.name}
          </button>
        ))}
      </nav>
      <section aria-label="Dashboard" class="tiles">
        {tiles.map((t) => (
          <button class={`tile${t.alert && (counts?.[t.key] ?? 0) > 0 ? ' alert' : ''}`} aria-pressed={isActive(t.patch)} onClick={() => drill(isActive(t.patch) ? {} : t.patch)} data-testid={`tile-${t.key}`}>
            <span class="n">{counts ? (counts[t.key] ?? 0) : '–'}</span>
            <span class="l">{t.label}</span>
          </button>
        ))}
      </section>

      <div class="views" role="toolbar" aria-label="Queue views">
        {views
          .filter((v) => v.show)
          .map((v) => (
            <button aria-pressed={(f.view ?? '') === v.v} onClick={() => setF('view', v.v)}>
              {v.label}
            </button>
          ))}
      </div>

      <div class={`filters${collapsed ? ' collapsed' : ''}`}>
        <div class="search row" style={{ flexWrap: 'nowrap' }}>
          <label class="sr-only" for="q">
            Search by reference, title or description
          </label>
          <input id="q" type="search" placeholder="Search reference, title or description" value={search} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
          <button class="btn filters-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            Filters
          </button>
        </div>
        <Select label="Company" value={f.company} onChange={(v) => setFilters({ ...f, company: v, app: '', offset: '' })} options={me.companies.map((c) => [String(c.id), c.name])} />
        <Select label="Application" value={f.app} onChange={(v) => setF('app', v)} options={appsForCompany.map((a) => [String(a.id), a.name])} />
        <Select label="Type" value={f.type} onChange={(v) => setF('type', v)} options={[['bug', 'Bug'], ['feature', 'Feature Request']]} />
        <Select label="Status" value={f.status} onChange={(v) => setF('status', v)} options={[['active', 'All active'], ...Object.entries(STATUS_LABEL)]} />
        <Select label="Priority" value={f.priority} onChange={(v) => setF('priority', v)} options={[...Object.entries(PRIORITY_LABEL), ['none', 'Not set']]} />
        <Select label="Assignee" value={f.assignee} onChange={(v) => setF('assignee', v)} options={[['me', 'Me'], ['unassigned', 'Unassigned']]} />
        <Select label="Sort" value={f.sort} placeholder="Last updated" onChange={(v) => setF('sort', v)} options={[['target', 'Target date'], ['priority', 'Priority'], ['created', 'Newest']]} />
      </div>

      {err && (
        <div class="notice notice-error" role="alert">
          {err}
        </div>
      )}

      <div class="card">
        {!data ? (
          <div class="empty">Loading…</div>
        ) : data.items.length === 0 ? (
          <div class="empty">No issues match these filters.</div>
        ) : (
          <>
            <table class="issues" aria-label="Issues">
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Issue</th>
                  <th>Submitted by</th>
                  <th>Company / App</th>
                  <th>Area</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Assignee</th>
                  <th>Target</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr onClick={() => props.openIssue(i.ref)} data-ref={i.ref}>
                    <td class="ref">
                      <a href={`/issues/${i.ref}`} onClick={(e) => (e.preventDefault(), props.openIssue(i.ref))}>
                        {i.ref}
                      </a>
                    </td>
                    <td>
                      <div class="issue-title">{i.title}</div>
                      <TypeChip t={i.type} /> {i.archived_at && <span class="chip archived">Archived</span>}
                    </td>
                    <td>
                      {fromWho(i)}
                      <div class="muted small">{fmtDate(i.created_at)}</div>
                    </td>
                    <td>
                      {i.company_name}
                      <div class="muted small">{i.app_name}</div>
                    </td>
                    <td>{i.area || <span class="muted">–</span>}</td>
                    <td>
                      <PriorityChip p={i.priority} />
                    </td>
                    <td>
                      <StatusChip s={i.status} />
                    </td>
                    <td>{i.assignee_name || i.assignee_email || <span class="muted">Unassigned</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {i.target_date ? fmtDate(i.target_date) : <span class="muted">–</span>}
                      {i.overdue && (
                        <div>
                          <span class="chip overdue">Overdue</span>
                        </div>
                      )}
                    </td>
                    <td class="muted small" style={{ whiteSpace: 'nowrap' }}>
                      {fmtDate(i.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul class="issue-list" aria-label="Issues">
              {data.items.map((i) => (
                <li data-ref={i.ref}>
                  <button onClick={() => props.openIssue(i.ref)}>
                    <div class="top">
                      <strong style={{ color: 'var(--navy)' }}>{i.ref}</strong>
                      <TypeChip t={i.type} />
                      <StatusChip s={i.status} />
                      {i.priority && <PriorityChip p={i.priority} />}
                      {i.overdue && <span class="chip overdue">Overdue</span>}
                    </div>
                    <div class="issue-title">{i.title}</div>
                    <div class="meta">
                      <span>
                        From <strong>{fromWho(i)}</strong> · {fmtDate(i.created_at)}
                      </span>
                    </div>
                    <div class="meta">
                      <span>
                        {i.company_name} · {i.app_name}
                      </span>
                      {i.area && <span>{i.area}</span>}
                      <span>{i.assignee_name || i.assignee_email || 'Unassigned'}</span>
                      {i.target_date && <span>Target {fmtDate(i.target_date)}</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <div class="pager">
              <span>
                {offset + 1}–{offset + data.items.length} of {data.total}
              </span>
              <span class="row">
                <button class="btn btn-sm" disabled={offset === 0} onClick={() => setFilters({ ...f, offset: String(Math.max(0, offset - PAGE)) })}>
                  Previous
                </button>
                <button class="btn btn-sm" disabled={offset + PAGE >= data.total} onClick={() => setFilters({ ...f, offset: String(offset + PAGE) })}>
                  Next
                </button>
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const ALL_LABEL: Record<string, string> = { Company: 'All companies', Application: 'All applications', Type: 'All types', Status: 'All statuses', Priority: 'All priorities', Assignee: 'Anyone' };

function Select(props: { label: string; value?: string; onChange: (v: string) => void; options: [string, string][]; placeholder?: string }) {
  const id = `f-${props.label.toLowerCase().replace(/\W/g, '')}`;
  return (
    <div>
      <label class="sr-only" for={id}>
        {props.label}
      </label>
      <select id={id} value={props.value ?? ''} onChange={(e) => props.onChange((e.target as HTMLSelectElement).value)} aria-label={props.label}>
        <option value="">{props.placeholder ?? ALL_LABEL[props.label] ?? 'All'}</option>
        {props.options.map(([v, l]) => (
          <option value={v}>{l}</option>
        ))}
      </select>
    </div>
  );
}
