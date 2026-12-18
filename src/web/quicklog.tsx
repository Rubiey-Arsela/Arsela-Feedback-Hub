import { useMemo, useState } from 'preact/hooks';
import { api, ApiError, CHANNEL_LABEL, PRIORITY_LABEL, type Me } from './api';
import { Field, Modal, toast } from './ui';
import { FilePickerButton, UploadList, useUploads } from './uploads';

export function QuickLog({ me, onClose, onSaved, queueCompany, queueApp }: { me: Me; onClose: () => void; onSaved: (ref: string) => void; queueCompany?: string; queueApp?: string }) {
  const reportable = me.combos.filter((c) => c.can_report);
  const companyIds = [...new Set(reportable.map((c) => c.company_id))];
  const companies = me.companies.filter((c) => companyIds.includes(c.id));
  // One company: use it. Several: use the queue's company filter when the user can report for it, otherwise ask.
  const filterCompany = Number(queueCompany) || 0;
  const initialCompany = companies.length === 1 ? companies[0].id : companyIds.includes(filterCompany) ? filterCompany : 0;
  const filterApp = Number(queueApp) || 0;
  const initialApp = initialCompany && reportable.some((c) => c.company_id === initialCompany && c.application_id === filterApp) ? filterApp : 0;
  const [f, setF] = useState({
    company_id: initialCompany,
    application_id: initialApp,
    type: 'bug' as 'bug' | 'feature',
    priority: 'medium',
    title: '',
    description: '',
    area: '',
    steps: '',
    expected: '',
    actual: '',
    environment: '',
    benefit: '',
    raised_by_name: '',
    raised_by_email: '',
    intake_channel: 'direct',
  });
  const [onBehalf, setOnBehalf] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [savedRef, setSavedRef] = useState<string | null>(null);
  const maxCount = Number(me.settings.max_screenshots) || 10;
  const maxBytes = Number(me.settings.max_screenshot_bytes) || 2097152;
  const maxVideo = Number(me.settings.max_video_bytes) || 50 * 1024 * 1024;
  const up = useUploads(maxCount, maxBytes, 0, maxVideo);

  const apps = useMemo(() => {
    // Before a company is chosen, offer every app the user can report on, so the field is always usable.
    const ids = reportable.filter((c) => !f.company_id || c.company_id === f.company_id).map((c) => c.application_id);
    return me.applications.filter((a) => ids.includes(a.id));
  }, [f.company_id]);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  const otherCompany = !!me.user.home_company_id && f.company_id !== 0 && f.company_id !== me.user.home_company_id;

  async function save(e?: Event) {
    e?.preventDefault();
    setErr('');
    if (savedRef) {
      // Ticket already saved; only retry the failed uploads.
      const failed = await up.uploadAll(savedRef);
      if (!failed) finish(savedRef);
      return;
    }
    if (!f.company_id || !f.application_id || !f.title.trim() || !f.description.trim()) {
      setErr('Choose the company and application, and enter a title and short description.');
      return;
    }
    setBusy(true);
    try {
      const body = { ...f, ...(onBehalf || otherCompany ? {} : { raised_by_name: '', raised_by_email: '', intake_channel: 'direct' }) };
      const r = await api<{ ref: string }>('POST', '/issues', body);
      setSavedRef(r.ref);
      const failed = await up.uploadAll(r.ref);
      if (failed) {
        setErr(`${r.ref} was saved, but ${failed} file${failed > 1 ? 's' : ''} did not upload. Retry them below or close and add them later.`);
      } else finish(r.ref);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function finish(ref: string) {
    toast(`Saved as ${ref}`);
    onSaved(ref);
  }

  if (!reportable.length) {
    return (
      <Modal title="Log Feedback" onClose={onClose} footer={<button class="btn" onClick={onClose}>Close</button>}>
        <div class="modal-body">You do not have reporter access to any company and application yet. Ask an admin for access.</div>
      </Modal>
    );
  }

  return (
    <Modal
      title={savedRef ? `Saved as ${savedRef}` : 'Log Feedback'}
      onClose={() => (savedRef ? finish(savedRef) : onClose())}
      footer={
        <>
          <button type="button" class="btn" onClick={() => (savedRef ? finish(savedRef) : onClose())} disabled={busy}>
            {savedRef ? 'Done' : 'Cancel'}
          </button>
          <button type="submit" form="quicklog" class="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : savedRef ? 'Retry uploads' : 'Save feedback'}
          </button>
        </>
      }
    >
      <form id="quicklog" class="modal-body stack" onSubmit={save} noValidate>
        {err && (
          <div class="notice notice-error" role="alert">
            {err}
          </div>
        )}
        <fieldset disabled={!!savedRef} style={{ border: 0, padding: 0, margin: 0 }} class="stack">
          <div class="grid2">
            <Field label="Reporting company" required>
              <select value={f.company_id} onChange={(e) => {
                  const company_id = Number((e.target as HTMLSelectElement).value);
                  const keep = reportable.some((c) => c.company_id === company_id && c.application_id === f.application_id);
                  setF({ ...f, company_id, application_id: keep ? f.application_id : 0 });
                }} name="company">
                <option value={0}>Choose company…</option>
                {companies.map((c) => (
                  <option value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Application" required>
              <select value={f.application_id} onChange={(e) => {
                  const application_id = Number((e.target as HTMLSelectElement).value);
                  // If only one of the user's companies uses this app, fill the company in too.
                  const cos = [...new Set(reportable.filter((c) => c.application_id === application_id).map((c) => c.company_id))];
                  setF({ ...f, application_id, company_id: f.company_id || (cos.length === 1 ? cos[0] : 0) });
                }} name="application">
                <option value={0}>Choose application…</option>
                {apps.map((a) => (
                  <option value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div class="typefield" role="group" aria-labelledby="type-label">
            <span id="type-label" class="req" style={{ fontWeight: 600, color: 'var(--navy)', fontSize: '.9rem' }}>
              Issue type
            </span>
            <div class="seg" style={{ marginTop: '.3rem' }}>
              <button type="button" aria-pressed={f.type === 'bug'} onClick={() => setF({ ...f, type: 'bug' })}>
                Bug
              </button>
              <button type="button" aria-pressed={f.type === 'feature'} onClick={() => setF({ ...f, type: 'feature' })}>
                Feature Request
              </button>
            </div>
          </div>
          <div class="typefield" role="group" aria-labelledby="priority-label">
            <span id="priority-label" style={{ fontWeight: 600, color: 'var(--navy)', fontSize: '.9rem' }}>
              Priority
            </span>
            <div class="seg" style={{ marginTop: '.3rem' }}>
              {Object.entries(PRIORITY_LABEL).map(([k, label]) => (
                <button type="button" aria-pressed={f.priority === k} onClick={() => setF({ ...f, priority: k })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Field label="Title" required>
            <input type="text" name="title" value={f.title} onInput={set('title')} maxLength={200} placeholder={f.type === 'bug' ? 'e.g. Leave balance shows 0 after approval' : 'e.g. Export expense claims to CSV'} />
          </Field>
          <Field label="Short description" required>
            <textarea name="description" value={f.description} onInput={set('description')} maxLength={5000} rows={3} />
          </Field>
        </fieldset>

          <div>
            <span style={{ fontWeight: 600, color: 'var(--navy)', fontSize: '.9rem' }}>Pictures and videos</span>
            <p class="muted small" style={{ margin: '.2rem 0 .5rem' }}>
              Up to {maxCount} files. Pictures (PNG or JPEG) up to {(maxBytes / 1048576).toFixed(0)} MB, short videos (MP4, MOV or WebM) up to {(maxVideo / 1048576).toFixed(0)} MB. Please blur or crop out personal or sensitive information first.
            </p>
            <FilePickerButton onFiles={up.add} disabled={busy} />
            <UploadList items={up.items} onRemove={up.remove} onRetry={savedRef ? (it) => up.uploadOne(savedRef, it) : undefined} />
          </div>

        <fieldset disabled={!!savedRef} style={{ border: 0, padding: 0, margin: 0 }} class="stack">
          <button type="button" class="btn-link" aria-expanded={more} onClick={() => setMore(!more)} style={{ alignSelf: 'flex-start' }}>
            {more ? 'Hide optional details' : 'Add optional details'}
          </button>
          {more && (
            <div class="stack">
              <Field label="Affected area" hint="Screen, page or feature">
                <input type="text" value={f.area} onInput={set('area')} maxLength={200} />
              </Field>
              {f.type === 'bug' ? (
                <>
                  <Field label="Steps to reproduce">
                    <textarea value={f.steps} onInput={set('steps')} rows={3} />
                  </Field>
                  <div class="grid2">
                    <Field label="Expected result">
                      <textarea value={f.expected} onInput={set('expected')} rows={2} />
                    </Field>
                    <Field label="Actual result">
                      <textarea value={f.actual} onInput={set('actual')} rows={2} />
                    </Field>
                  </div>
                </>
              ) : (
                <Field label="Benefit" hint="Who benefits and how">
                  <textarea value={f.benefit} onInput={set('benefit')} rows={2} />
                </Field>
              )}
              <Field label="Device, browser or environment">
                <input type="text" value={f.environment} onInput={set('environment')} placeholder="e.g. iPhone 15, Safari" maxLength={500} />
              </Field>
            </div>
          )}

          <label class="row" style={{ fontWeight: 600, color: 'var(--navy)' }}>
            <input type="checkbox" checked={onBehalf || otherCompany} disabled={otherCompany} onChange={(e) => setOnBehalf((e.target as HTMLInputElement).checked)} />
            Logging this for someone else
          </label>
          {(onBehalf || otherCompany) && (
            <div class="grid2">
              <Field label="Raised by (name)">
                <input type="text" value={f.raised_by_name} onInput={set('raised_by_name')} maxLength={200} />
              </Field>
              <Field label="Raised by (email)" hint="If they have an account, they get the update emails">
                <input type="email" value={f.raised_by_email} onInput={set('raised_by_email')} maxLength={254} />
              </Field>
              <Field label="How it came in">
                <select value={f.intake_channel} onChange={set('intake_channel')}>
                  {Object.entries(CHANNEL_LABEL).map(([k, v]) => (
                    <option value={k}>{v}</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
