import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, CHANNEL_LABEL, CLOSE_LABEL, fmtDate, PRIORITY_LABEL, STATUS_LABEL, TYPE_LABEL, type Me } from './api';
import { Field, Lightbox, PriorityChip, StatusChip, toast, TypeChip, useEscape } from './ui';
import { FilePickerButton, UploadList, useUploads } from './uploads';

type D = any;
type Person = { id: number; display_name: string; email: string };

export function IssuePanel({ me, issueRef, onClose, onChanged }: { me: Me; issueRef: string; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<D | null>(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEscape(onClose);
  const reload = () => {
    setTick((t) => t + 1);
    onChanged();
  };
  useEffect(() => {
    let live = true;
    api('GET', `/issues/${encodeURIComponent(issueRef)}`)
      .then((x) => live && (setD(x), setErr('')))
      .catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [issueRef, tick]);

  return (
    <>
      <div class="panel-overlay" onClick={onClose} />
      <div class="panel" role="dialog" aria-modal="true" aria-labelledby="panel-title">
        <div class="panel-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div class="row" style={{ marginBottom: '.25rem' }}>
              <strong style={{ color: 'var(--navy)' }}>{issueRef}</strong>
              {d && (
                <>
                  <TypeChip t={d.issue.type} />
                  <StatusChip s={d.issue.status} />
                  {d.issue.overdue && <span class="chip overdue">Overdue</span>}
                  {d.issue.archived_at && <span class="chip archived">Archived</span>}
                </>
              )}
            </div>
            <h2 id="panel-title" style={{ margin: 0 }}>
              {d ? d.issue.title : err ? 'Issue unavailable' : 'Loading…'}
            </h2>
          </div>
          <button class="icon-btn" aria-label="Close issue details" onClick={onClose}>
            ×
          </button>
        </div>
        <div class="panel-body">
          {err && (
            <div class="notice notice-error" role="alert">
              {err}
            </div>
          )}
          {d && <IssueBody me={me} d={d} reload={reload} onGone={() => (onChanged(), onClose())} />}
        </div>
      </div>
    </>
  );
}

function IssueBody({ me, d, reload, onGone }: { me: Me; d: D; reload: () => void; onGone: () => void }) {
  const i = d.issue;
  const p = d.permissions;
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const ed = useAction(() => {
    setEditing(false);
    reload();
  });
  return (
    <>
      <dl class="meta">
        <Meta k="Company" v={i.company_name} />
        <Meta k="Application" v={i.app_name} />
        <Meta k="Priority" v={<PriorityChip p={i.priority} />} />
        <Meta k="Triage owner" v={i.triage_owner_name || <span style={{ color: 'var(--danger)' }}>Unassigned (admin queue)</span>} />
        <Meta k="Assigned developer" v={<AssigneeEditor d={d} reload={reload} />} />
        <Meta k="Tester" v={i.tester_name || <span class="muted">Not nominated</span>} />
        <Meta k="Target date" v={i.target_date ? fmtDate(i.target_date) : <span class="muted">Not set</span>} />
        <Meta k="Affected area" v={i.area || <span class="muted">–</span>} />
        <Meta k="Submitted by" v={`${i.submitted_by_name || i.submitted_by_email}`} />
        <Meta k="Logged" v={fmtDate(i.created_at, true)} />
        {(i.raised_by_name || i.raised_by_email) && <Meta k="Raised by" v={[i.raised_by_name, i.raised_by_email].filter(Boolean).join(' · ')} />}
        {i.intake_channel !== 'direct' && <Meta k="Came in via" v={CHANNEL_LABEL[i.intake_channel]} />}
      </dl>

      <Section title="Description">
        {p.edit && !editing && (
          <div class="row" style={{ justifyContent: 'flex-end', marginTop: '-2.1rem', marginBottom: '.5rem' }}>
            <button type="button" class="btn" onClick={() => setEditing(true)}>
              Edit ticket
            </button>
          </div>
        )}
        {editing && (
          <>
            {ed.err && (
              <div class="notice notice-error" role="alert" style={{ marginBottom: '.6rem' }}>
                {ed.err}
              </div>
            )}
            <EditForm issue={i} busy={ed.busy} onCancel={() => setEditing(false)} onSubmit={(b) => ed.run(() => api('PATCH', `/issues/${i.ref}/content`, b), 'Ticket updated')} />
          </>
        )}
        <p class="prewrap" style={{ marginTop: 0 }}>
          {i.description}
        </p>
        {i.steps && <Block k="Steps to reproduce" v={i.steps} />}
        {i.expected && <Block k="Expected result" v={i.expected} />}
        {i.actual && <Block k="Actual result" v={i.actual} />}
        {i.benefit && <Block k="Benefit" v={i.benefit} />}
        {i.environment && <Block k="Device, browser or environment" v={i.environment} />}
        {i.status === 'closed' && (
          <div class="notice notice-ok" style={{ marginTop: '.75rem' }}>
            Closed as <strong>{CLOSE_LABEL[i.close_reason] ?? i.close_reason}</strong>
            {i.close_note && <>: {i.close_note}</>}
            {i.duplicate_of && (
              <>
                {' '}
                (duplicate of <a href={`/issues/${i.duplicate_of.ref}`}>{i.duplicate_of.ref}</a>)
              </>
            )}
          </div>
        )}
        {i.duplicates?.length > 0 && <p class="small muted">Duplicates of this issue: {i.duplicates.map((x: D) => x.ref).join(', ')}</p>}
        {i.archived_at && <div class="notice notice-warn">Archived: {i.archive_reason}</div>}
      </Section>

      <Actions me={me} d={d} reload={reload} onGone={onGone} />

      <Section title={`Pictures and videos (${d.attachments.length})`}>
        {d.attachments.length > 0 && (
          <div class="thumbs">
            {d.attachments.map((a: D) =>
              String(a.content_type).startsWith('video/') ? (
                <video class="thumb-video" src={`/api/attachments/${a.id}`} controls playsInline preload="metadata" aria-label={a.filename} />
              ) : (
                <button class="thumb" onClick={() => setLightbox({ src: `/api/attachments/${a.id}`, alt: a.filename })} aria-label={`View ${a.filename} full size`}>
                  <img src={`/api/attachments/${a.id}`} alt={a.filename} loading="lazy" />
                </button>
              ),
            )}
          </div>
        )}
        {p.attach && <AddScreenshots me={me} issueRef={i.ref} existing={d.attachments.length} onDone={reload} />}
        {!d.attachments.length && !p.attach && <p class="muted small">No pictures or videos.</p>}
      </Section>

      {i.github_connected || d.github_links.length ? <GitHubSection d={d} reload={reload} /> : null}

      {(d.submissions.length > 0 || d.tests.length > 0 || d.closures.length > 0) && (
        <Section title="Testing and closure records">
          <ul class="timeline">
            {[
              ...d.submissions.map((s: D) => ({ at: s.created_at, el: <><strong>Submitted for testing</strong> by {s.user_name}<div class="prewrap">What changed: {s.what_changed}{'\n'}Where to test: {s.where_to_test}</div></> })),
              ...d.tests.map((t: D) => ({
                at: t.created_at,
                el: (
                  <>
                    <strong style={{ color: t.result === 'pass' ? 'var(--ok)' : 'var(--danger)' }}>Test {t.result === 'pass' ? 'passed' : 'failed'}</strong> · tested by {t.tester_name} on {fmtDate(t.tested_at)}
                    {t.recorded_by_name !== t.tester_name && ` (recorded by ${t.recorded_by_name})`}
                    <div class="prewrap">{t.notes}</div>
                  </>
                ),
              })),
              ...d.closures.map((c: D) => ({
                at: c.closed_at,
                el: (
                  <>
                    <strong>Closed ({CLOSE_LABEL[c.reason]})</strong> by {c.closed_by_name} {c.note && <div class="prewrap">{c.note}</div>}
                    {c.duplicate_of && <div>Duplicate of {c.duplicate_of.ref}</div>}
                    {c.reopened_at && (
                      <div>
                        Reopened by {c.reopened_by_name} on {fmtDate(c.reopened_at, true)}: {c.reopen_reason}
                      </div>
                    )}
                  </>
                ),
              })),
            ]
              .sort((a, b) => (a.at < b.at ? -1 : 1))
              .map((x) => (
                <li>
                  <span class="muted small">{fmtDate(x.at, true)}</span>
                  <div>{x.el}</div>
                </li>
              ))}
          </ul>
        </Section>
      )}

      <Comments d={d} reload={reload} />

      <Section title="History">
        <ul class="timeline">
          {d.history.map((h: D) => (
            <li>
              <span class="muted small">{fmtDate(h.created_at, true)}</span> · <strong>{h.user_name || h.user_email}</strong> {describeHistory(h)}
              {h.note && <div class="prewrap muted small">{h.note}</div>}
            </li>
          ))}
        </ul>
      </Section>
      {lightbox && <Lightbox {...lightbox} onClose={() => setLightbox(null)} />}
    </>
  );
}

/** Shows the assigned developer, with a quick Change for triage owners and admins (e.g. when someone is on leave). */
function AssigneeEditor({ d, reload }: { d: D; reload: () => void }) {
  const i = d.issue;
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [sel, setSel] = useState<string>(String(i.assignee_id ?? ''));
  const a = useAction(() => {
    setOpen(false);
    reload();
  });
  const start = () => {
    setOpen(true);
    setSel(String(i.assignee_id ?? ''));
    api<{ developers: Person[] }>('GET', `/issues/${i.ref}/people`)
      .then((r) => setPeople(r.developers))
      .catch(() => setPeople([]));
  };
  const name = i.assignee_name || <span class="muted">Unassigned</span>;
  if (!d.permissions.triage) return <>{name}</>;
  if (!open)
    return (
      <span class="row" style={{ gap: '.5rem' }}>
        {name}
        <button type="button" class="btn-link" onClick={start} aria-label="Change assigned developer">
          Change
        </button>
      </span>
    );
  return (
    <span class="stack" style={{ gap: '.4rem' }}>
      <select value={sel} onChange={(e) => setSel((e.target as HTMLSelectElement).value)} aria-label="Assigned developer" disabled={!people}>
        <option value="">Unassigned</option>
        {(people ?? []).map((u) => (
          <option value={u.id}>{u.display_name || u.email}</option>
        ))}
      </select>
      {a.err && <span class="small" style={{ color: 'var(--danger)' }}>{a.err}</span>}
      <span class="row" style={{ gap: '.4rem' }}>
        <button type="button" class="btn btn-primary" disabled={a.busy || !people || sel === String(i.assignee_id ?? '')} onClick={() => a.run(() => api('PATCH', `/issues/${i.ref}`, { assignee_id: Number(sel) || null }), 'Developer changed')}>
          Save
        </button>
        <button type="button" class="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
    </span>
  );
}

function describeHistory(h: D): string {
  const v = (x: string | null, map?: Record<string, string>) => (x === null || x === '' ? 'none' : map?.[x] ?? x);
  switch (h.field) {
    case 'created':
      return 'logged this issue';
    case 'status':
      return `changed status from ${v(h.old_value, STATUS_LABEL)} to ${v(h.new_value, STATUS_LABEL)}`;
    case 'priority':
      return `set priority from ${v(h.old_value, PRIORITY_LABEL)} to ${v(h.new_value, PRIORITY_LABEL)}`;
    case 'target_date':
      return `changed target date from ${h.old_value ? fmtDate(h.old_value) : 'none'} to ${h.new_value ? fmtDate(h.new_value) : 'none'}`;
    case 'assignee':
      return `changed developer from ${v(h.old_value)} to ${v(h.new_value)}`;
    case 'tester':
      return `changed tester from ${v(h.old_value)} to ${v(h.new_value)}`;
    case 'triage_owner':
      return `handed off triage from ${v(h.old_value)} to ${v(h.new_value)}`;
    case 'attachment':
      return `added ${h.new_value}`;
    case 'archived':
      return 'archived this issue';
    case 'restored':
      return 'restored this issue';
    case 'github':
      return `linked GitHub issue ${h.new_value}`;
    default:
      if (String(h.field).startsWith('edit:')) return `edited the ${EDIT_LABEL[h.field.slice(5)] ?? h.field.slice(5)}`;
      return `changed ${h.field}`;
  }
}

const Meta = ({ k, v }: { k: string; v: any }) => (
  <div>
    <dt>{k}</dt>
    <dd>{v}</dd>
  </div>
);
const Block = ({ k, v }: { k: string; v: string }) => (
  <div style={{ marginTop: '.6rem' }}>
    <div class="small muted" style={{ fontWeight: 600 }}>
      {k}
    </div>
    <div class="prewrap">{v}</div>
  </div>
);
const Section = ({ title, children }: { title: string; children: any }) => (
  <section class="section">
    <h3>{title}</h3>
    {children}
  </section>
);

function useAction(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      if (ok) toast(ok);
      reload();
      return true;
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Something went wrong');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run, setErr };
}

function Actions({ me, d, reload, onGone }: { me: Me; d: D; reload: () => void; onGone: () => void }) {
  const i = d.issue;
  const p = d.permissions;
  const ref = i.ref;
  const [form, setForm] = useState<string | null>(null);
  const [people, setPeople] = useState<{ developers: Person[]; testers: Person[] } | null>(null);
  const a = useAction(() => {
    setForm(null);
    reload();
  });
  useEffect(() => {
    if (p.triage || p.nominateTester) api('GET', `/issues/${ref}/people`).then(setPeople).catch(() => setPeople(null));
  }, [ref, p.triage]);
  const post = (body: unknown, ok: string) => a.run(() => api('POST', `/issues/${ref}/transition`, body), ok);
  const any = p.triage || p.start || p.submitForTesting || p.recordTest || p.close || p.reopen || p.handoff || p.archive || p.restore;
  const own = d.is_own;
  if (!any) return null;
  void me;

  return (
    <Section title="Actions">
      {a.err && (
        <div class="notice notice-error" role="alert" style={{ marginBottom: '.6rem' }}>
          {a.err}
        </div>
      )}
      {p.triage && people && <Triage d={d} people={people} run={a.run} busy={a.busy} />}
      <div class="actions" style={{ marginTop: '.75rem' }}>
        {p.start && (
          <button class="btn btn-primary" disabled={a.busy} onClick={() => post({ action: 'start' }, 'Moved to In Progress')}>
            Start work
          </button>
        )}
        {p.submitForTesting && (
          <button class="btn btn-primary" onClick={() => setForm('submit')}>
            Submit for testing
          </button>
        )}
        {p.recordTest && (
          <button class="btn btn-primary" onClick={() => setForm('test')}>
            Record test result
          </button>
        )}
        {p.close && (
          <button class="btn" onClick={() => setForm('close')}>
            Close issue
          </button>
        )}
        {p.reopen && (
          <button class="btn" onClick={() => setForm('reopen')}>
            Reopen
          </button>
        )}
        {p.handoff && i.has_secondary_owner && (
          <button class="btn" disabled={a.busy} onClick={() => a.run(() => api('POST', `/issues/${ref}/handoff`), 'Handed off to the secondary owner')}>
            Hand off to secondary
          </button>
        )}
        {p.archive && (
          <button class="btn btn-danger" onClick={() => setForm('archive')}>
            {own ? 'Delete ticket' : 'Archive (entered in error)'}
          </button>
        )}
        {p.restore && (
          <button class="btn" disabled={a.busy} onClick={() => a.run(() => api('POST', `/issues/${ref}/restore`), 'Ticket restored')}>
            Restore ticket
          </button>
        )}
      </div>
      {form === 'submit' && <SubmitTestingForm people={people} canNominate={p.nominateTester} currentTester={i.tester_id} busy={a.busy} onCancel={() => setForm(null)} onSubmit={(b) => post({ action: 'submit_testing', ...b }, 'Submitted for testing')} />}
      {form === 'test' && <TestForm busy={a.busy} onCancel={() => setForm(null)} onSubmit={(b) => post({ action: 'test_result', ...b }, b.result === 'pass' ? 'Test passed' : 'Test failed: returned to In Progress')} />}
      {form === 'close' && <CloseForm status={i.status} busy={a.busy} onCancel={() => setForm(null)} onSubmit={(b) => post({ action: 'close', ...b }, 'Issue closed')} />}
      {form === 'reopen' && <ReasonForm label="Reason for reopening" submit="Reopen issue" busy={a.busy} onCancel={() => setForm(null)} onSubmit={(reason) => post({ action: 'reopen', reason }, 'Issue reopened')} />}
      {form === 'archive' &&
        (own ? (
          <DeleteConfirm
            isAdmin={me.user.is_admin}
            busy={a.busy}
            onCancel={() => setForm(null)}
            onConfirm={async () => {
              if (await a.run(() => api('POST', `/issues/${ref}/archive`, {}), 'Ticket deleted') && !me.user.is_admin) onGone();
            }}
          />
        ) : (
          <ReasonForm label="Why was this entered in error?" submit="Archive issue" busy={a.busy} onCancel={() => setForm(null)} onSubmit={(reason) => a.run(() => api('POST', `/issues/${ref}/archive`, { reason }), 'Issue archived')} />
        ))}
    </Section>
  );
}

function Triage({ d, people, run, busy }: { d: D; people: { developers: Person[]; testers: Person[] }; run: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>; busy: boolean }) {
  const i = d.issue;
  const [v, setV] = useState({ priority: i.priority ?? '', assignee_id: i.assignee_id ?? '', tester_id: i.tester_id ?? '', target_date: i.target_date ?? '' });
  const dirty = (v.priority || null) !== i.priority || (Number(v.assignee_id) || null) !== i.assignee_id || (Number(v.tester_id) || null) !== i.tester_id || (v.target_date || null) !== i.target_date;
  const label = (u: Person) => u.display_name || u.email;
  return (
    <form
      class="subform stack"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () =>
            api('PATCH', `/issues/${i.ref}`, {
              priority: v.priority || null,
              assignee_id: Number(v.assignee_id) || null,
              tester_id: Number(v.tester_id) || null,
              target_date: v.target_date || null,
            }),
          'Triage saved',
        );
      }}
    >
      <div class="grid2">
        <Field label="Priority">
          <select value={v.priority} onChange={(e) => setV({ ...v, priority: (e.target as HTMLSelectElement).value })} name="priority">
            <option value="">Not set</option>
            {Object.entries(PRIORITY_LABEL).map(([k, l]) => (
              <option value={k}>{l}</option>
            ))}
          </select>
        </Field>
        <Field label="Target date">
          <input type="date" value={v.target_date} onInput={(e) => setV({ ...v, target_date: (e.target as HTMLInputElement).value })} name="target_date" />
        </Field>
        <Field label="Assigned developer / owner">
          <select value={String(v.assignee_id)} onChange={(e) => setV({ ...v, assignee_id: (e.target as HTMLSelectElement).value })} name="assignee">
            <option value="">Unassigned</option>
            {people.developers.map((u) => (
              <option value={u.id}>{label(u)}</option>
            ))}
          </select>
        </Field>
        <Field label="Tester">
          <select value={String(v.tester_id)} onChange={(e) => setV({ ...v, tester_id: (e.target as HTMLSelectElement).value })} name="tester">
            <option value="">Not nominated</option>
            {people.testers.map((u) => (
              <option value={u.id}>{label(u)}</option>
            ))}
          </select>
        </Field>
      </div>
      <div>
        <button class="btn btn-navy" disabled={!dirty || busy}>
          Save triage
        </button>
      </div>
    </form>
  );
}

function SubmitTestingForm(props: { people: { testers: Person[] } | null; canNominate: boolean; currentTester: number | null; busy: boolean; onCancel: () => void; onSubmit: (b: D) => void }) {
  const [v, setV] = useState({ what_changed: '', where_to_test: '', tester_id: props.currentTester ? String(props.currentTester) : '' });
  return (
    <form class="subform stack" onSubmit={(e) => (e.preventDefault(), props.onSubmit({ what_changed: v.what_changed, where_to_test: v.where_to_test, ...(v.tester_id && props.canNominate ? { tester_id: Number(v.tester_id) } : {}) }))}>
      <Field label="What changed" required>
        <textarea value={v.what_changed} onInput={(e) => setV({ ...v, what_changed: (e.target as HTMLTextAreaElement).value })} required />
      </Field>
      <Field label="Where to test it" required hint="Environment, URL or build">
        <input type="text" value={v.where_to_test} onInput={(e) => setV({ ...v, where_to_test: (e.target as HTMLInputElement).value })} required />
      </Field>
      {props.canNominate && props.people && (
        <Field label="Tester">
          <select value={v.tester_id} onChange={(e) => setV({ ...v, tester_id: (e.target as HTMLSelectElement).value })}>
            <option value="">Not nominated</option>
            {props.people.testers.map((u) => (
              <option value={u.id}>{u.display_name || u.email}</option>
            ))}
          </select>
        </Field>
      )}
      <div class="row">
        <button class="btn btn-primary" disabled={props.busy}>
          Submit for testing
        </button>
        <button type="button" class="btn" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function TestForm(props: { busy: boolean; onCancel: () => void; onSubmit: (b: { result: string; notes: string; tested_at: string }) => void }) {
  const [v, setV] = useState({ result: 'pass', notes: '', tested_at: new Date().toISOString().slice(0, 10) });
  return (
    <form class="subform stack" onSubmit={(e) => (e.preventDefault(), props.onSubmit(v))}>
      <div class="seg" role="group" aria-label="Test result">
        <button type="button" aria-pressed={v.result === 'pass'} onClick={() => setV({ ...v, result: 'pass' })}>
          Passed
        </button>
        <button type="button" aria-pressed={v.result === 'fail'} onClick={() => setV({ ...v, result: 'fail' })}>
          Failed
        </button>
      </div>
      <Field label={v.result === 'pass' ? 'What was tested and passed' : 'Why it failed'} required>
        <textarea value={v.notes} onInput={(e) => setV({ ...v, notes: (e.target as HTMLTextAreaElement).value })} required />
      </Field>
      <Field label="Tested on">
        <input type="date" value={v.tested_at} onInput={(e) => setV({ ...v, tested_at: (e.target as HTMLInputElement).value })} />
      </Field>
      <div class="row">
        <button class="btn btn-primary" disabled={props.busy}>
          Record result
        </button>
        <button type="button" class="btn" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CloseForm(props: { status: string; busy: boolean; onCancel: () => void; onSubmit: (b: D) => void }) {
  const [v, setV] = useState({ reason: props.status === 'testing_complete' ? 'verified' : 'duplicate', note: '', duplicate_of_ref: '' });
  return (
    <form class="subform stack" onSubmit={(e) => (e.preventDefault(), props.onSubmit({ reason: v.reason, note: v.note, ...(v.reason === 'duplicate' ? { duplicate_of_ref: v.duplicate_of_ref } : {}) }))}>
      <Field label="Reason" required>
        <select value={v.reason} onChange={(e) => setV({ ...v, reason: (e.target as HTMLSelectElement).value })}>
          {Object.entries(CLOSE_LABEL)
            .filter(([k]) => k !== 'verified' || props.status === 'testing_complete')
            .map(([k, l]) => (
              <option value={k}>{l}</option>
            ))}
        </select>
      </Field>
      {v.reason === 'duplicate' && (
        <Field label="Original issue reference" required>
          <input type="text" placeholder="FH-00012" value={v.duplicate_of_ref} onInput={(e) => setV({ ...v, duplicate_of_ref: (e.target as HTMLInputElement).value })} />
        </Field>
      )}
      <Field label="Closing note" hint="Sent to the reporter in the closure email">
        <textarea value={v.note} onInput={(e) => setV({ ...v, note: (e.target as HTMLTextAreaElement).value })} />
      </Field>
      <div class="row">
        <button class="btn btn-primary" disabled={props.busy}>
          Close issue
        </button>
        <button type="button" class="btn" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const EDIT_LABEL: Record<string, string> = {
  type: 'type',
  title: 'title',
  description: 'description',
  area: 'affected area',
  steps: 'steps to reproduce',
  expected: 'expected result',
  actual: 'actual result',
  environment: 'device or environment',
  benefit: 'benefit',
};

function EditForm({ issue, busy, onCancel, onSubmit }: { issue: D; busy: boolean; onCancel: () => void; onSubmit: (b: Record<string, string>) => void }) {
  const [v, setV] = useState<Record<string, string>>({
    type: issue.type,
    title: issue.title,
    description: issue.description,
    area: issue.area || '',
    steps: issue.steps || '',
    expected: issue.expected || '',
    actual: issue.actual || '',
    environment: issue.environment || '',
    benefit: issue.benefit || '',
  });
  const set = (k: string) => (e: Event) => setV({ ...v, [k]: (e.target as HTMLInputElement).value });
  const bug = v.type === 'bug';
  return (
    <form class="subform stack" aria-label="Edit ticket" onSubmit={(e) => (e.preventDefault(), onSubmit(v))}>
      <Field label="Type" required>
        <select value={v.type} onChange={set('type')}>
          <option value="bug">Bug</option>
          <option value="feature">Feature request</option>
        </select>
      </Field>
      <Field label="Title" required>
        <input value={v.title} onInput={set('title')} maxLength={200} required minLength={3} />
      </Field>
      <Field label="Description" required>
        <textarea value={v.description} onInput={set('description')} maxLength={5000} required />
      </Field>
      <Field label="Affected area">
        <input value={v.area} onInput={set('area')} maxLength={200} />
      </Field>
      {bug ? (
        <>
          <Field label="Steps to reproduce">
            <textarea value={v.steps} onInput={set('steps')} maxLength={5000} />
          </Field>
          <Field label="Expected result">
            <textarea value={v.expected} onInput={set('expected')} maxLength={2000} />
          </Field>
          <Field label="Actual result">
            <textarea value={v.actual} onInput={set('actual')} maxLength={2000} />
          </Field>
        </>
      ) : (
        <Field label="Benefit">
          <textarea value={v.benefit} onInput={set('benefit')} maxLength={2000} />
        </Field>
      )}
      <Field label="Device, browser or environment">
        <input value={v.environment} onInput={set('environment')} maxLength={500} />
      </Field>
      <div class="row">
        <button class="btn btn-primary" disabled={busy || v.title.trim().length < 3 || !v.description.trim()}>
          Save changes
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function DeleteConfirm({ isAdmin, busy, onCancel, onConfirm }: { isAdmin: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div class="subform stack" role="alertdialog" aria-label="Delete ticket">
      <p style={{ margin: 0 }}>
        Delete this ticket? It will be removed from the queue for everyone.{isAdmin ? ' You can restore it later.' : ' An admin can restore it if needed.'}
      </p>
      <div class="row">
        <button class="btn btn-danger" disabled={busy} onClick={onConfirm}>
          Yes, delete ticket
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ReasonForm(props: { label: string; submit: string; busy: boolean; onCancel: () => void; onSubmit: (r: string) => void }) {
  const [r, setR] = useState('');
  return (
    <form class="subform stack" onSubmit={(e) => (e.preventDefault(), props.onSubmit(r))}>
      <Field label={props.label} required>
        <textarea value={r} onInput={(e) => setR((e.target as HTMLTextAreaElement).value)} required />
      </Field>
      <div class="row">
        <button class="btn btn-primary" disabled={props.busy || !r.trim()}>
          {props.submit}
        </button>
        <button type="button" class="btn" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddScreenshots({ me, issueRef, existing, onDone }: { me: Me; issueRef: string; existing: number; onDone: () => void }) {
  const max = Number(me.settings.max_screenshots) || 10;
  const up = useUploads(max, Number(me.settings.max_screenshot_bytes) || 2097152, existing, Number(me.settings.max_video_bytes) || 50 * 1024 * 1024);
  const [busy, setBusy] = useState(false);
  const pending = up.items.filter((x) => x.state === 'queued' || x.state === 'error').length;
  return (
    <div style={{ marginTop: '.75rem' }}>
      <div class="row">
        <FilePickerButton onFiles={up.add} disabled={busy || existing >= max} />
        {pending > 0 && (
          <button
            class="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const failed = await up.uploadAll(issueRef);
              setBusy(false);
              if (!failed) {
                toast('Uploaded');
                up.setItems([]);
                onDone();
              }
            }}
          >
            Upload {pending}
          </button>
        )}
        {existing >= max && <span class="muted small">Limit of {max} reached.</span>}
      </div>
      <UploadList items={up.items} onRemove={up.remove} onRetry={(it) => up.uploadOne(issueRef, it).then((ok) => ok && onDone())} />
    </div>
  );
}

function Comments({ d, reload }: { d: D; reload: () => void }) {
  const [body, setBody] = useState('');
  const a = useAction(() => {
    setBody('');
    reload();
  });
  return (
    <Section title={`Comments (${d.comments.length})`}>
      {d.comments.map((c: D) => (
        <div class="comment">
          <div class="small">
            <strong>{c.author_name || c.author_email}</strong> <span class="muted">· {fmtDate(c.created_at, true)}</span>
          </div>
          <div class="prewrap">{c.body}</div>
        </div>
      ))}
      {d.permissions.comment && (
        <form class="stack" onSubmit={(e) => (e.preventDefault(), a.run(() => api('POST', `/issues/${d.issue.ref}/comments`, { body }), 'Comment posted'))}>
          {a.err && <div class="notice notice-error">{a.err}</div>}
          <label class="sr-only" for="comment">
            Add a comment
          </label>
          <textarea id="comment" placeholder="Add an update (the reporter is emailed)" value={body} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} />
          <div>
            <button class="btn btn-navy" disabled={a.busy || !body.trim()}>
              Post comment
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}

function GitHubSection({ d, reload }: { d: D; reload: () => void }) {
  const i = d.issue;
  const [state, setState] = useState<D | null>(null);
  const [mode, setMode] = useState<'create' | 'link' | null>(null);
  const [title, setTitle] = useState(i.title);
  const [desc, setDesc] = useState([i.description, i.steps && `Steps to reproduce:\n${i.steps}`, i.expected && `Expected:\n${i.expected}`, i.actual && `Actual:\n${i.actual}`, i.benefit && `Benefit:\n${i.benefit}`].filter(Boolean).join('\n\n'));
  const [num, setNum] = useState('');
  const a = useAction(() => {
    setMode(null);
    reload();
  });
  useEffect(() => {
    if (i.github_issue_number) api('GET', `/issues/${i.ref}/github/state`).then(setState).catch(() => setState(null));
  }, [i.github_issue_number]);
  return (
    <Section title="GitHub">
      {i.github_issue_number ? (
        <p style={{ margin: 0 }}>
          <a href={i.github_issue_url} target="_blank" rel="noopener noreferrer">
            {i.github_repo}#{i.github_issue_number}
          </a>{' '}
          · GitHub state: <strong>{state ? (state.state ? (state.state === 'open' ? 'Open' : 'Closed') : 'Unavailable') : 'checking…'}</strong>
          {state?.message && <span class="muted small"> ({state.message})</span>}
          <div class="muted small">Closing the GitHub issue does not close this ticket. Testing and closure stay here.</div>
        </p>
      ) : (
        d.permissions.github && (
          <div class="row">
            <button class="btn" onClick={() => setMode('create')}>
              Create GitHub issue
            </button>
            <button class="btn" onClick={() => setMode('link')}>
              Link existing issue
            </button>
          </div>
        )
      )}
      {a.err && <div class="notice notice-error" style={{ marginTop: '.5rem' }}>{a.err}</div>}
      {mode === 'create' && (
        <form class="subform stack" onSubmit={(e) => (e.preventDefault(), a.run(() => api('POST', `/issues/${i.ref}/github/create`, { title, body: desc }), 'GitHub issue created'))}>
          <p class="small muted" style={{ margin: 0 }}>
            Review before sending. Only this title, description and the reference {i.ref} go to GitHub. Reporter details, comments and screenshots stay here.
          </p>
          <Field label="Title" required>
            <input type="text" value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
          </Field>
          <Field label="Description">
            <textarea rows={6} value={desc} onInput={(e) => setDesc((e.target as HTMLTextAreaElement).value)} />
          </Field>
          <div class="row">
            <button class="btn btn-primary" disabled={a.busy}>
              {a.busy ? 'Creating…' : 'Create issue'}
            </button>
            <button type="button" class="btn" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {mode === 'link' && (
        <form class="subform row" onSubmit={(e) => (e.preventDefault(), a.run(() => api('POST', `/issues/${i.ref}/github/link`, { number: Number(num) }), 'GitHub issue linked'))}>
          <input type="number" min={1} placeholder="Issue number" value={num} onInput={(e) => setNum((e.target as HTMLInputElement).value)} style={{ maxWidth: '180px' }} aria-label="GitHub issue number" />
          <button class="btn btn-primary" disabled={a.busy || !num}>
            Link
          </button>
          <button type="button" class="btn" onClick={() => setMode(null)}>
            Cancel
          </button>
        </form>
      )}
      {d.github_links.length > 1 && (
        <p class="small muted">
          Link history: {d.github_links.map((l: D) => `${l.repo}#${l.issue_number} (${l.action} by ${l.user_name})`).join('; ')}
        </p>
      )}
    </Section>
  );
}

export { TYPE_LABEL };
