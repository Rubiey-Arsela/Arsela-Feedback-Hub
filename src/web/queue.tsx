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

const COLS_KEY = 'fh.queue.columns';
type OptionalCol = 'submitted' | 'area' | 'updated';
const OPTIONAL_COLS: [OptionalCol, string][] = [
  ['submitted', 'Submitted by'],
  ['area', 'Affected area'],
  ['updated', 'Last updated'],
];
function loadCols(): Record<OptionalCol, boolean> {
  try {
    return { submitted: true, area: false, updated: false, ...JSON.parse(localStorage.getItem(COLS_KEY) ?? '{}') };
  } catch {
    return { submitted: true, area: false, updated: false };
  }
}

/** Small click-to-open menu that closes on outside click or Escape. */
function Menu(props: { label: string; children: preact.ComponentChildren; badge?: number; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.menu')) setOpen(false);
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    return () => (document.removeEventListener('click', close), document.removeEventListener('keydown', close));
  }, [open]);
  return (
    <div class="menu">
      <button type="button" class="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.label}
        {props.badge ? <span class="badge">{props.badge}</span> : null} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div class={`menu-pop${props.align === 'right' ? ' right' : ''}`} onClick={(e) => (e.target as HTMLElement).closest('[data-close]') && setOpen(false)}>
          {props.children}
        </div>
      )}
    </div>
  );
}

export function Queue(props: { me: Me; filters: Filters; setFilters: (f: Filters) => void; openIssue: (ref: string) => void; refreshKey: number }) {
  const { me, filters: f, setFilters } = props;
  const [data, setData] = useState<{ items: Item[]; total: number } | null>(null);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState(f.q ?? '');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [cols, setCols] = useState(loadCols);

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
  useEffect(() => localStorage.setItem(COLS_KEY, JSON.stringify(cols)), [cols]);

  const setF = (k: string, v: string) => setFilters({ ...f, [k]: v, offset: '' });
  /** Count → matching list, keeping the company/app selection (counts always reflect it). */
  const drill = (patch: Filters) => setFilters({ company: f.company ?? '', app: f.app ?? '', sort: f.sort ?? '', ...patch });
  const isActive = (patch: Filters) => Object.entries(patch).every(([k, v]) => (f[k] ?? '') === v) && ['type', 'status', 'priority', 'view'].every((k) => (f[k] ?? '') === (patch[k] ?? ''));

  const appsForCompany = f.company ? me.applications.filter((a) => me.user.is_admin || me.combos.some((c) => String(c.company_id) === f.company && c.application_id === a.id)) : me.applications;

  type Count = { label: string; key: string; patch: Filters; alert?: boolean };
  const headline: Count[] = [
    { label: 'Open', key: 'open', patch: { status: 'open' } },
    { label: 'Needs Testing', key: 'needs_testing', patch: { status: 'needs_testing' } },
    { label: 'Critical', key: 'critical', patch: { view: 'critical' }, alert: true },
    { label: 'Overdue', key: 'overdue', patch: { view: 'overdue' }, alert: true },
  ];
  const byType: Count[] = [
    { label: 'Bugs', key: 'bugs', patch: { type: 'bug' } },
    { label: 'Feature requests', key: 'features', patch: { type: 'feature' } },
  ];
  const workflow: Count[] = [
    { label: 'Open', key: 'open', patch: { status: 'open' } },
    { label: 'In Progress', key: 'in_progress', patch: { status: 'in_progress' } },
    { label: 'Needs Testing', key: 'needs_testing', patch: { status: 'needs_testing' } },
    { label: 'Testing Complete', key: 'testing_complete', patch: { status: 'testing_complete' } },
    { label: 'Closed', key: 'closed', patch: { status: 'closed' } },
  ];
  if (me.user.is_admin) workflow.push({ label: 'Unassigned triage', key: 'unrouted', patch: { view: 'unrouted' }, alert: true });
  const countBtn = (t: Count, cls: string) => (
    <button class={`${cls}${t.alert && (counts?.[t.key] ?? 0) > 0 ? ' alert' : ''}`} aria-pressed={isActive(t.patch)} onClick={() => drill(isActive(t.patch) ? {} : t.patch)} data-testid={`tile-${t.key}`}>
      <span class="n">{counts ? (counts[t.key] ?? 0) : '–'}</span>
      <span class="l">{t.label}</span>
    </button>
  );

  // Views: the ones that match the signed-in person's roles come first; the rest sit under "More views".
  const allViews: { label: string; v: string; mine: boolean }[] = [
    { label: 'All issues', v: '', mine: true },
    { label: 'Awaiting my triage', v: 'triage', mine: me.capabilities.triage },
    { label: 'Assigned to me', v: 'mine', mine: me.capabilities.develop },
    { label: 'My test queue', v: 'tests', mine: me.capabilities.test },
    { label: 'Unassigned triage', v: 'unrouted', mine: me.user.is_admin },
    { label: 'Overdue', v: 'overdue', mine: false },
    { label: 'Critical', v: 'critical', mine: false },
  ];
  const primaryViews = allViews.filter((v) => v.mine).slice(0, 4);
  const moreViews = allViews.filter((v) => !primaryViews.includes(v) && (v.v !== 'unrouted' || me.user.is_admin));
  const moreViewActive = moreViews.find((v) => v.v === (f.view ?? ''));

  const moreFilterKeys = ['type', 'priority', 'assignee', 'sort'];
  const moreCount = moreFilterKeys.filter((k) => f[k]).length;

  const nameOf = (list: { id: number; name: string }[], id?: string) => list.find((x) => String(x.id) === id)?.name ?? id ?? '';
  const chips: [string, string][] = [];
  if (f.q) chips.push(['q', `Search: “${f.q}”`]);
  if (f.company) chips.push(['company', `Company: ${nameOf(me.companies, f.company)}`]);
  if (f.app) chips.push(['app', `App: ${nameOf(me.applications, f.app)}`]);
  if (f.status) chips.push(['status', `Status: ${f.status === 'active' ? 'All active' : STATUS_LABEL[f.status] ?? f.status}`]);
  if (f.type) chips.push(['type', `Type: ${f.type === 'bug' ? 'Bug' : 'Feature Request'}`]);
  if (f.priority) chips.push(['priority', `Priority: ${f.priority === 'none' ? 'Not set' : PRIORITY_LABEL[f.priority] ?? f.priority}`]);
  if (f.assignee) chips.push(['assignee', `Assignee: ${f.assignee === 'me' ? 'Me' : 'Unassigned'}`]);
  if (f.view) chips.push(['view', `View: ${allViews.find((v) => v.v === f.view)?.label ?? f.view}`]);
  if (f.sort) chips.push(['sort', `Sort: ${{ target: 'Target date', priority: 'Priority', created: 'Newest' }[f.sort] ?? f.sort}`]);

  const offset = Number(f.offset) || 0;

  return (
    <div>
      <section class="counts" aria-label="Summary counts">
        {headline.map((t) => countBtn(t, 'count'))}
        <button class="summary-toggle btn-link" aria-expanded={summaryOpen} aria-controls="summary" onClick={() => setSummaryOpen(!summaryOpen)}>
          {summaryOpen ? 'Hide summary' : 'Full summary'}
        </button>
      </section>
      {summaryOpen && (
        <section id="summary" class="summary card" aria-label="Full summary">
          <div>
            <div class="summary-title">By type</div>
            <div class="summary-row">{byType.map((t) => countBtn(t, 'count'))}</div>
          </div>
          <div>
            <div class="summary-title">Workflow</div>
            <div class="summary-row">{workflow.map((t) => countBtn(t, 'count'))}</div>
          </div>
        </section>
      )}

      <div class="views" role="toolbar" aria-label="Queue views">
        {primaryViews.map((v) => (
          <button aria-pressed={(f.view ?? '') === v.v} onClick={() => setF('view', v.v)}>
            {v.label}
          </button>
        ))}
        {moreViews.length > 0 && (
          <Menu label={moreViewActive ? moreViewActive.label : 'More views'}>
            {moreViews.map((v) => (
              <button type="button" class="menu-item" data-close aria-pressed={(f.view ?? '') === v.v} onClick={() => setF('view', v.v)}>
                {v.label}
              </button>
            ))}
          </Menu>
        )}
      </div>

      <div class="filters">
        <div class="search">
          <label class="sr-only" for="q">
            Search by reference, title or description
          </label>
          <input id="q" type="search" placeholder="Search reference, title or description" value={search} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
        </div>
        <Select label="Company" value={f.company} onChange={(v) => setFilters({ ...f, company: v, app: appsForCompanyIds(me, v).includes(f.app ?? '') ? f.app ?? '' : '', offset: '' })} options={me.companies.map((c) => [String(c.id), c.name])} />
        <Select label="Application" value={f.app} onChange={(v) => setF('app', v)} options={appsForCompany.map((a) => [String(a.id), a.name])} />
        <Select label="Status" value={f.status} onChange={(v) => setF('status', v)} options={[['active', 'All active'], ...Object.entries(STATUS_LABEL)]} />
        <Menu label="More filters" badge={moreCount} align="right">
          <div class="menu-form">
            <Select label="Type" visibleLabel value={f.type} onChange={(v) => setF('type', v)} options={[['bug', 'Bug'], ['feature', 'Feature Request']]} />
            <Select label="Priority" visibleLabel value={f.priority} onChange={(v) => setF('priority', v)} options={[...Object.entries(PRIORITY_LABEL), ['none', 'Not set']]} />
            <Select label="Assignee" visibleLabel value={f.assignee} onChange={(v) => setF('assignee', v)} options={[['me', 'Me'], ['unassigned', 'Unassigned']]} />
            <Select label="Sort" visibleLabel value={f.sort} placeholder="Last updated" onChange={(v) => setF('sort', v)} options={[['target', 'Target date'], ['priority', 'Priority'], ['created', 'Newest']]} />
          </div>
        </Menu>
      </div>

      {chips.length > 0 && (
        <div class="chips" aria-label="Active filters">
          {chips.map(([k, label]) => (
            <button class="fchip" onClick={() => (k === 'q' && setSearch(''), setF(k, ''))} aria-label={`Remove filter ${label}`}>
              {label} <span aria-hidden="true">×</span>
            </button>
          ))}
          <button class="btn-link" onClick={() => (setSearch(''), setFilters({}))}>
            Clear all
          </button>
        </div>
      )}

      {err && (
        <div class="notice notice-error" role="alert">
          {err}
        </div>
      )}

      <div class="card">
        <div class="list-head">
          <span class="muted small">{data ? `${data.total} issue${data.total === 1 ? '' : 's'}` : ''}</span>
          <Menu label="Columns" align="right">
            <div class="menu-form">
              {OPTIONAL_COLS.map(([k, label]) => (
                <label class="row" style={{ gap: '.5rem' }}>
                  <input type="checkbox" checked={cols[k]} onChange={(e) => setCols({ ...cols, [k]: (e.target as HTMLInputElement).checked })} />
                  {label}
                </label>
              ))}
            </div>
          </Menu>
        </div>
        {!data ? (
          <div class="empty">Loading…</div>
        ) : data.items.length === 0 ? (
          <div class="empty">No issues match these filters.</div>
        ) : (
          <>
            <table class="issues" aria-label="Issues">
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Company / App</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Assignee</th>
                  <th>Target</th>
                  {cols.submitted && <th>Submitted by</th>}
                  {cols.area && <th>Area</th>}
                  {cols.updated && <th>Updated</th>}
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr onClick={() => props.openIssue(i.ref)} data-ref={i.ref}>
                    <td class="issue-cell">
                      <a class="issue-link" href={`/issues/${i.ref}`} onClick={(e) => (e.preventDefault(), e.stopPropagation(), props.openIssue(i.ref))}>
                        {i.title}
                      </a>
                      <div class="sub">
                        <span class="ref">{i.ref}</span> <TypeChip t={i.type} /> {i.archived_at && <span class="chip archived">Archived</span>}
                      </div>
                    </td>
                    <td>
                      {i.company_name}
                      <div class="muted small">{i.app_name}</div>
                    </td>
                    <td>
                      <StatusChip s={i.status} />
                    </td>
                    <td>
                      <PriorityChip p={i.priority} />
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
                    {cols.submitted && (
                      <td>
                        {fromWho(i)}
                        <div class="muted small">{fmtDate(i.created_at)}</div>
                      </td>
                    )}
                    {cols.area && <td>{i.area || <span class="muted">–</span>}</td>}
                    {cols.updated && (
                      <td class="muted small" style={{ whiteSpace: 'nowrap' }}>
                        {fmtDate(i.updated_at)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul class="issue-list" aria-label="Issues">
              {data.items.map((i) => (
                <li data-ref={i.ref}>
                  <button onClick={() => props.openIssue(i.ref)}>
                    <div class="issue-title">{i.title}</div>
                    <div class="top">
                      <span class="ref">{i.ref}</span>
                      <TypeChip t={i.type} />
                      <StatusChip s={i.status} />
                      {i.priority && <PriorityChip p={i.priority} />}
                      {i.overdue && <span class="chip overdue">Overdue</span>}
                    </div>
                    <div class="meta">
                      <span>
                        {i.company_name} · {i.app_name}
                      </span>
                      <span>{i.assignee_name || i.assignee_email || 'Unassigned'}</span>
                      {i.target_date && <span>Target {fmtDate(i.target_date)}</span>}
                    </div>
                    <div class="meta">
                      <span>
                        From {fromWho(i)} · {fmtDate(i.created_at)}
                      </span>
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

function appsForCompanyIds(me: Me, company: string) {
  return company ? me.applications.filter((a) => me.user.is_admin || me.combos.some((c) => String(c.company_id) === company && c.application_id === a.id)).map((a) => String(a.id)) : me.applications.map((a) => String(a.id));
}

const ALL_LABEL: Record<string, string> = { Company: 'All companies', Application: 'All applications', Type: 'All types', Status: 'All statuses', Priority: 'All priorities', Assignee: 'Anyone' };

function Select(props: { label: string; value?: string; onChange: (v: string) => void; options: [string, string][]; placeholder?: string; visibleLabel?: boolean }) {
  const id = `f-${props.label.toLowerCase().replace(/\W/g, '')}`;
  return (
    <div>
      <label class={props.visibleLabel ? 'menu-label' : 'sr-only'} for={id}>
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
