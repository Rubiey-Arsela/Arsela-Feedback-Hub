/* MMC Group Brief — reader + admin client. Vanilla JS, no external dependencies.
   All report content is escaped before insertion; links are restricted to http(s). */
'use strict'

// ------------------------------------------------------------ utilities
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const d0 = (iso) => new Date(iso + 'T00:00:00Z')
const fmtDate = (iso, opt = {}) => {
  if (!iso) return ''
  const d = d0(iso.slice(0, 10))
  if (isNaN(d)) return iso
  return `${opt.dow ? DOW[d.getUTCDay()] + ', ' : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${opt.noYear ? '' : ' ' + d.getUTCFullYear()}`
}
const fmtShort = (iso) => fmtDate(iso, { noYear: true })
const fmtTs = (ts) => (ts ? `${fmtDate(ts.slice(0, 10))}, ${ts.slice(11, 16)} UTC` : '')
const plural = (n, w, p) => `${n} ${n === 1 ? w : p || w + 's'}`
const isLicensed = (u) => /isentia\.(asia|com)/i.test(u || '')
const LANG = { en: 'EN', ms: 'BM', zh: '中文', ta: 'TA' }

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'x-requested-with': 'mmcb' } }
  if (opts.body instanceof FormData) init.body = opts.body
  else if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body) }
  const r = await fetch(path, init)
  if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent('/'); throw new Error('Signed out') }
  const j = await r.json().catch(() => ({ ok: false, error: 'Unexpected response' }))
  if (!r.ok && !opts.allowError) { const e = new Error(j.error || `Request failed (${r.status})`); e.data = j; e.status = r.status; throw e }
  return Object.assign(j, { _status: r.status })
}
function toast(msg, ms = 3200) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg
  document.body.appendChild(t); setTimeout(() => t.remove(), ms)
}
function track(action, detail = '', extra = {}) {
  api('/api/track', { method: 'POST', body: { action, detail, report_type: S.product, edition_id: S.editionId, ...extra }, allowError: true }).catch(() => {})
}
function closePops() { $$('.pop').forEach((p) => p.remove()) }
document.addEventListener('click', (e) => { if (!e.target.closest('.pop') && !e.target.closest('[data-pop]')) closePops() })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePops(); $$('.modal-back').forEach((m) => m.remove()) } })
function popover(anchor, html) {
  closePops()
  const p = document.createElement('div'); p.className = 'pop'; p.innerHTML = html
  document.body.appendChild(p)
  const r = anchor.getBoundingClientRect()
  const left = Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - p.offsetWidth - 8)
  p.style.left = Math.max(8, left) + 'px'; p.style.top = window.scrollY + r.bottom + 6 + 'px'
  return p
}
function modal(html) {
  const back = document.createElement('div'); back.className = 'modal-back'
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`
  back.addEventListener('click', (e) => { if (e.target === back) back.remove() })
  document.body.appendChild(back)
  return back
}
// Tooltip for chart marks: elements with data-tip.
const tipEl = () => $('#tip')
document.addEventListener('pointerover', (e) => {
  const t = e.target.closest('[data-tip]'); if (!t) return
  const el = tipEl(); el.innerHTML = t.getAttribute('data-tip'); el.classList.remove('hidden')
})
document.addEventListener('pointermove', (e) => {
  const el = tipEl(); if (el.classList.contains('hidden')) return
  el.style.left = Math.min(e.clientX + 14, window.innerWidth - el.offsetWidth - 8) + 'px'; el.style.top = e.clientY + 14 + 'px'
})
document.addEventListener('pointerout', (e) => { if (e.target.closest('[data-tip]')) tipEl().classList.add('hidden') })

// --------------------------------------------------------------- state
const S = {
  me: null, boot: null, product: 'daily', editionId: null, tab: 'summary', group: 'all', company: '', mode: 'cards',
  cache: {}, companies: {}, adminTab: 'editions',
}
const TABS = [
  ['summary', 'Executive Summary'], ['report', 'Full Report'], ['ask', 'Ask'], ['trends', 'Trends'],
  ['indicators', 'Macro Indicators', 'weekly'], ['archive', 'Search Archive'], ['watchlist', 'Watchlist', 'weekly'], ['admin', 'Admin', 'staff'],
]
const GROUP_LABEL = { mmc: 'A. MMC Group', other: 'Key highlights (no group heading in report)', drb_hicom: 'B. DRB-HICOM Group', tradewinds: 'C. Tradewinds Group' }
const GROUP_ORDER = ['mmc', 'other', 'drb_hicom', 'tradewinds']
const isStaff = () => S.me && S.me.permissions.includes('admin_area')
const can = (p) => S.me && S.me.permissions.includes(p)
const editions = (type) => S.boot.editions.filter((e) => e.type === type).sort((a, b) => b.edition_date.localeCompare(a.edition_date))
const companyName = (id) => S.companies[id]?.name || id
const wsOfCompany = (id) => S.companies[id]?.group || ''
function companyAndChildren(id) {
  const set = new Set([id]); let grew = true
  while (grew) { grew = false; for (const c of Object.values(S.companies)) if (c.parent && set.has(c.parent) && !set.has(c.id)) { set.add(c.id); grew = true } }
  return set
}

// -------------------------------------------------------------- routing
function parseHash() {
  const [, type, id, tab] = (location.hash || '').replace(/^#/, '').split('/')
  return { type: type === 'weekly' || type === 'daily' ? type : null, id: id || null, tab: tab || null }
}
function setHash(replace) {
  const h = `#/${S.product}/${S.editionId || ''}/${S.tab}`
  if (location.hash !== h) { replace ? history.replaceState(null, '', h) : history.pushState(null, '', h) }
}
function defaultEdition(type) {
  const list = editions(type)
  return (list.find((e) => !e.placeholder) || list[0] || {}).id || null
}
async function route(replace) {
  if (!S.me || !S.boot) return
  const h = parseHash()
  const allowed = S.me.report_types
  S.product = h.type && allowed.includes(h.type) ? h.type : allowed.includes(S.product) ? S.product : allowed[0]
  const list = editions(S.product)
  S.editionId = h.id && list.some((e) => e.id === h.id) ? h.id : defaultEdition(S.product)
  const tabOk = (t) => TABS.some(([id, , only]) => id === t && (!only || only === S.product || (only === 'staff' && isStaff())))
  S.tab = h.tab && tabOk(h.tab) ? h.tab : tabOk(S.tab) ? S.tab : 'summary'
  setHash(replace !== false)
  await render()
}
window.addEventListener('popstate', () => route(true))
function go(patch) { Object.assign(S, patch); setHash(false); render() }

// ------------------------------------------------------------- loading
async function loadEdition(id) {
  if (!id) return null
  if (!S.cache[id]) S.cache[id] = await api(`/api/edition/${encodeURIComponent(id)}`)
  return S.cache[id]
}

async function boot() {
  const [me, b] = await Promise.all([api('/api/me'), api('/api/bootstrap')])
  S.me = me; S.boot = b
  S.companies = Object.fromEntries(b.companies.map((c) => [c.id, c]))
  $('#userName').textContent = me.name
  $$('#productSwitch button').forEach((btn) => {
    if (!me.report_types.includes(btn.dataset.product)) btn.classList.add('hidden')
    btn.addEventListener('click', () => { if (S.product !== btn.dataset.product) { S.cache.trends = null; go({ product: btn.dataset.product, editionId: defaultEdition(btn.dataset.product), tab: ['indicators', 'watchlist'].includes(S.tab) ? 'summary' : S.tab }) } })
  })
  if (me.report_types.length < 2) $('#productSwitch').classList.add('hidden')
  $('#logoutBtn').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', allowError: true }); location.href = '/login' })
  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('mmcb-theme', next) } catch (e) {}
  })
  const notice = new URLSearchParams(location.search).get('notice')
  if (notice) { toast(notice === 'share_expired' ? 'That shared link has expired. Showing the latest edition.' : 'That shared edition is not available to your access code.'); history.replaceState(null, '', '/' + location.hash) }
  await route(true)
}

// --------------------------------------------------------------- render
let lastOpened = ''
async function render() {
  $$('#productSwitch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.product === S.product)))
  renderTabs()
  const view = $('#view')
  let ed = null
  try { ed = S.editionId ? await loadEdition(S.editionId) : null } catch (e) { view.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
  renderEditionBar(ed)
  if (ed && lastOpened !== S.editionId) { lastOpened = S.editionId; track('open_edition') }
  track('view_tab', S.tab)
  const fn = { summary: renderSummary, report: renderReport, ask: renderAsk, trends: renderTrends, indicators: renderIndicators, archive: renderArchive, watchlist: renderWatchlist, admin: renderAdmin }[S.tab]
  try { await fn(view, ed) } catch (e) { console.error(e); view.innerHTML = `<div class="banner banner-err">Could not display this view: ${esc(e.message)}</div>` }
}

function renderTabs() {
  $('#tabs').innerHTML = TABS.filter(([, , only]) => !only || only === S.product || (only === 'staff' && isStaff()))
    .map(([id, label]) => `<button class="tab" role="tab" aria-selected="${S.tab === id}" data-tab="${id}">${label}</button>`).join('')
  $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => go({ tab: b.dataset.tab })))
}

function statusChips(m) {
  const out = []
  if (m.placeholder) out.push('<span class="chip chip-demo">Placeholder — awaiting GSC report</span>')
  else if (m.is_demo) out.push(`<span class="chip chip-demo">${m.type === 'weekly' ? 'Representative edition' : 'Demo content'}</span>`)
  else out.push('<span class="chip chip-ok">Published</span>')
  return out.join('')
}

function renderEditionBar(ed) {
  const bar = $('#editionBar')
  const list = editions(S.product)
  const m = ed?.meta
  if (!list.length) { bar.innerHTML = `<span class="muted small">No ${S.product} editions are available to you yet.</span>`; return }
  const idx = list.findIndex((e) => e.id === S.editionId)
  const older = list[idx + 1], newer = list[idx - 1]
  let nav
  if (S.product === 'daily') {
    nav = `<div class="ed-nav">
      <button class="btn btn-icon" id="edPrev" ${older ? '' : 'disabled'} aria-label="Previous edition" title="${older ? esc(fmtDate(older.edition_date, { dow: true })) : ''}">‹</button>
      <button class="ed-date" id="edCal" data-pop aria-haspopup="dialog" aria-label="Choose edition date">📅 ${m ? esc(fmtDate(m.edition_date, { dow: true })) : '—'}</button>
      <button class="btn btn-icon" id="edNext" ${newer ? '' : 'disabled'} aria-label="Next edition" title="${newer ? esc(fmtDate(newer.edition_date, { dow: true })) : ''}">›</button></div>`
  } else {
    nav = `<label class="sr-only" for="edSel">Week</label><select class="input" id="edSel">${list.map((e) => `<option value="${esc(e.id)}" ${e.id === S.editionId ? 'selected' : ''}>Week ${+e.id.split('-')[2]}, ${e.id.split('-')[1]} · ${esc(fmtShort(e.period_start))} – ${esc(fmtDate(e.period_end))}</option>`).join('')}</select>`
  }
  bar.innerHTML = `${nav}
    ${m ? `<div class="row">${statusChips(m)}</div>
    <div class="ed-meta"><span>Prepared by <b>${esc(m.owner === 'GSC' ? 'Group Strategic Communications (GSC)' : m.owner)}</b></span>
      ${m.period_start ? `<span>Coverage <b>${esc(fmtShort(m.period_start))} – ${esc(fmtDate(m.period_end))}</b></span>` : ''}
      ${m.published_at ? `<span class="hide-sm">Published <b>${esc(fmtTs(m.published_at))}</b></span>` : ''}</div>` : ''}
    <span class="spacer"></span>
    ${m && !m.placeholder ? `<div class="row no-print"><button class="btn btn-sm" id="shareBtn" data-pop>Share ▾</button><button class="btn btn-sm" id="exportBtn" data-pop>Export ▾</button></div>` : ''}`
  $('#edPrev')?.addEventListener('click', () => go({ editionId: older.id }))
  $('#edNext')?.addEventListener('click', () => go({ editionId: newer.id }))
  $('#edSel')?.addEventListener('change', (e) => go({ editionId: e.target.value }))
  $('#edCal')?.addEventListener('click', (e) => openCalendar(e.currentTarget, m ? m.edition_date : list[0].edition_date))
  $('#shareBtn')?.addEventListener('click', (e) => openShare(e.currentTarget, m))
  $('#exportBtn')?.addEventListener('click', (e) => openExport(e.currentTarget, m))
}

function openCalendar(anchor, iso) {
  const list = editions('daily')
  const byDate = Object.fromEntries(list.map((e) => [e.edition_date, e]))
  let cur = d0(iso)
  const draw = () => {
    const y = cur.getUTCFullYear(), mo = cur.getUTCMonth()
    const first = new Date(Date.UTC(y, mo, 1)), days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate()
    const lead = (first.getUTCDay() + 6) % 7
    let cells = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => `<div class="dow">${d}</div>`).join('')
    for (let i = 0; i < lead; i++) cells += '<div></div>'
    for (let d = 1; d <= days; d++) {
      const k = `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      const e = byDate[k]
      cells += `<button type="button" ${e ? `data-id="${esc(e.id)}"` : 'disabled'} class="${e ? 'has' : ''} ${e?.placeholder ? 'ph' : ''} ${e?.id === S.editionId ? 'sel' : ''}" aria-label="${fmtDate(k, { dow: true })}${e ? (e.placeholder ? ' — placeholder' : ' — edition available') : ' — no edition'}">${d}</button>`
    }
    pop.innerHTML = `<div class="cal"><div class="cal-head"><button class="btn btn-sm btn-ghost" data-m="-1" aria-label="Previous month">‹</button><span>${MONTHS[mo]} ${y}</span><button class="btn btn-sm btn-ghost" data-m="1" aria-label="Next month">›</button></div>
      <div class="cal-grid">${cells}</div><p class="tiny muted" style="margin:.5rem .2rem 0"><span class="dot dot-mmc"></span> edition &nbsp; <span class="dot" style="background:#f79009"></span> placeholder &nbsp; blank = no edition</p></div>`
    $$('[data-m]', pop).forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); cur = new Date(Date.UTC(y, mo + +b.dataset.m, 1)); draw() }))
    $$('[data-id]', pop).forEach((b) => b.addEventListener('click', () => { closePops(); go({ editionId: b.dataset.id }) }))
  }
  const pop = popover(anchor, '')
  draw()
}

function openShare(anchor, m) {
  const p = popover(anchor, `<div class="menu"><p class="tiny muted" style="margin:.2rem .5rem .4rem;max-width:240px">Shares a protected link. Recipients must sign in with their own access code; no report content or codes are included.</p>
    <button data-s="whatsapp">WhatsApp</button><button data-s="telegram">Telegram</button><button data-s="email">Email</button><button data-s="copy">Copy link</button></div>`)
  $$('[data-s]', p).forEach((b) => b.addEventListener('click', async () => {
    const r = await api('/api/share', { method: 'POST', body: { edition_id: m.id, view: S.tab === 'admin' ? 'summary' : S.tab } })
    const text = `MMC Group ${m.type === 'daily' ? 'Daily' : 'Weekly'} Brief — ${fmtDate(m.edition_date)} (sign-in required): ${r.url}`
    const how = b.dataset.s
    track('share', how)
    closePops()
    if (how === 'whatsapp') window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener')
    else if (how === 'telegram') window.open('https://t.me/share/url?url=' + encodeURIComponent(r.url) + '&text=' + encodeURIComponent(`MMC Group ${m.type === 'daily' ? 'Daily' : 'Weekly'} Brief — ${fmtDate(m.edition_date)} (sign-in required)`), '_blank', 'noopener')
    else if (how === 'email') location.href = 'mailto:?subject=' + encodeURIComponent(`MMC Group Brief — ${fmtDate(m.edition_date)}`) + '&body=' + encodeURIComponent(text)
    else { try { await navigator.clipboard.writeText(r.url); toast('Link copied — valid for 14 days, sign-in required.') } catch (e) { prompt('Copy this link', r.url) } }
  }))
}

function openExport(anchor, m) {
  const p = popover(anchor, `<div class="menu">
    <a href="/api/export/${esc(m.id)}.docx?mode=summary" data-x="docx_summary">Word — ${m.type === 'daily' ? 'summary (key highlights)' : 'full brief'}</a>
    ${m.type === 'daily' ? `<a href="/api/export/${esc(m.id)}.docx?mode=full" data-x="docx_full">Word — full report with media tables</a>` : ''}
    <button data-x="print">Print / save as PDF</button></div>`)
  $$('[data-x]', p).forEach((b) => b.addEventListener('click', () => {
    track('export', b.dataset.x === 'print' ? 'print' : b.dataset.x)
    closePops()
    if (b.dataset.x === 'print') { if (S.tab !== 'report') go({ tab: 'report' }); setTimeout(() => window.print(), 600) }
  }))
}

// ------------------------------------------------------------- shared bits
function demoBanner(m) {
  if (!m) return ''
  if (m.placeholder) return `<div class="banner banner-demo"><b>Placeholder.</b>&nbsp;${esc(m.demo_note)}</div>`
  if (m.is_demo) return `<div class="banner banner-demo"><span>⚠</span><span><b>${m.type === 'weekly' ? 'Representative edition.' : 'Demonstration content.'}</b> ${esc(m.demo_note)}</span></div>`
  return ''
}
function filterBar(opts = {}) {
  const groups = [['all', 'All Groups']].concat(S.me.workspaces.includes('mmc') ? [['mmc', 'MMC Group']] : []).concat(S.me.workspaces.includes('albukhary') ? [['albukhary', 'ALBUKHARY Group']] : [])
  const comps = Object.values(S.companies).filter((c) => S.group === 'all' || c.group === S.group)
  const opt = (g, label) => { const cs = comps.filter((c) => c.group === g); return cs.length ? `<optgroup label="${label}">${cs.map((c) => `<option value="${esc(c.id)}" ${S.company === c.id ? 'selected' : ''}>${esc(c.name)}${c.confirmed ? '' : ' (to confirm)'}</option>`).join('')}</optgroup>` : '' }
  return `<div class="filterbar no-print">
    ${groups.length > 2 ? `<div class="seg" role="group" aria-label="Group filter">${groups.map(([g, l]) => `<button type="button" data-g="${g}" aria-pressed="${S.group === g}">${g !== 'all' ? `<span class="dot dot-${g === 'mmc' ? 'mmc' : 'ab'}"></span>` : ''}${l}</button>`).join('')}</div>` : ''}
    <label class="sr-only" for="coSel">Company</label>
    <select class="input" id="coSel"><option value="">All companies</option>${opt('mmc', 'MMC Group')}${opt('albukhary', 'ALBUKHARY Group')}</select>
    ${opts.modes ? `<span class="spacer"></span><div class="seg" role="group" aria-label="View mode">${[['cards', 'Cards'], ['table', 'Table'], ['wording', 'Wording']].map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${S.mode === k}">${l}</button>`).join('')}</div>` : ''}
  </div>`
}
function wireFilterBar(root) {
  $$('[data-g]', root).forEach((b) => b.addEventListener('click', () => { S.group = b.dataset.g; if (S.company && S.group !== 'all' && wsOfCompany(S.company) !== S.group) S.company = ''; track('filter_group', S.group); render() }))
  $('#coSel', root)?.addEventListener('change', (e) => { S.company = e.target.value; if (S.company) track('filter_company', S.company); render() })
  $$('[data-mode]', root).forEach((b) => b.addEventListener('click', () => { S.mode = b.dataset.mode; track('view_mode', S.mode); render() }))
}
function linkOut(url, label = 'Original article') {
  const u = safeUrl(url)
  if (!u) return `<span class="muted">Link not supplied</span>`
  return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>${isLicensed(u) ? ' <span class="chip chip-grey" title="Licensed media service: a subscription may be needed and links can expire">Isentia · licensed</span>' : ''}`
}
function companyChips(ids, label) {
  if (!ids?.length) return label ? `<span class="chip chip-grey">${esc(label)}</span>` : '<span class="chip chip-grey">Company not tagged</span>'
  return ids.map((id) => `<span class="chip ${wsOfCompany(id) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(id))}</span>`).join('')
}
function sectionTitle(n, title, extra = '') {
  return `<div class="section-title"><span class="num">${n}</span><h2>${esc(title)}</h2>${extra}<span class="line"></span></div>`
}
function scrollToAnchor(id) {
  setTimeout(() => { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1700) } }, 80)
}
function placeholderView(m) {
  return `${demoBanner(m)}<div class="empty" style="margin-top:1rem"><h3>No published content for ${esc(fmtDate(m.edition_date, { dow: true }))}</h3>
    <p>This edition is shown for navigation only. It is not a zero-news day: content appears once GSC approves and publishes the report.</p>
    ${can('daily_edit') ? '<button class="btn btn-primary" id="goImport">Import this report</button>' : ''}</div>`
}

// ================================================================= DAILY
function hlVisible(h) {
  const ws = h.group === 'mmc' ? 'mmc' : h.group === 'other' ? (h.company_ids.map(wsOfCompany).find(Boolean) || 'mmc') : 'albukhary'
  if (S.group !== 'all' && ws !== S.group) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!h.company_ids.some((c) => set.has(c))) return false }
  return true
}
function rowVisible(r, table) {
  const ws = table === 'mmc_table' ? 'mmc' : 'albukhary'
  if (S.group !== 'all' && ws !== S.group) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!set.has(r.company_id)) return false }
  return true
}
function sortedHighlights(v) {
  return v.data.highlights.filter(hlVisible).sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
}
function storyCard(h, v, opts = {}) {
  const ab = h.group === 'drb_hicom' || h.group === 'tradewinds' || (h.group === 'other' && h.company_ids.some((c) => wsOfCompany(c) === 'albukhary'))
  const rel = v.related[h.id] || []
  const u = safeUrl(h.url)
  return `<article class="story ${ab ? 'ab' : ''}" id="hl-${esc(h.id)}">
    <div class="story-top">${companyChips(h.company_ids, h.source_company_label)}${h.lang && h.lang !== 'en' ? `<span class="lang" title="Original-language headline preserved">${LANG[h.lang] || esc(h.lang)}</span>` : ''}${opts.groupChip ? `<span class="chip chip-grey">${esc(GROUP_LABEL[h.group])}</span>` : ''}</div>
    <h3>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(h.headline)}</a>` : esc(h.headline)}</h3>
    ${h.brief ? `<p><span class="lbl">Brief</span>${esc(h.brief)}</p>` : '<p class="muted small">Brief not supplied.</p>'}
    ${opts.compact ? `<details class="related"><summary>Insight</summary><div class="insight"><span class="lbl">Insight</span>${esc(h.insight || 'Not supplied.')}</div></details>` : `<div class="insight"><span class="lbl">Insight</span>${esc(h.insight || 'Not supplied.')}</div>`}
    <div class="story-meta"><span>${h.publisher ? esc(h.publisher) : 'Publisher not stated'}</span><span>Article date: ${h.article_date ? esc(fmtDate(h.article_date)) : 'not stated'}</span>${linkOut(h.url)}</div>
    ${rel.length ? `<details class="related"><summary>Related previous coverage (${rel.length})</summary><ul>${rel.map((r) => `<li><a href="#/daily/${esc(r.edition_id)}/report">${esc(fmtShort(r.edition_date))} edition</a> — ${esc(r.headline)}${r.media ? ` <span class="muted">(${esc(r.media)})</span>` : ''}</li>`).join('')}</ul></details>` : ''}
  </article>`
}
function changesPanel(v) {
  const c = v.changes
  if (!c.previous) return `<p class="muted small">No earlier edition is available to compare with.</p>`
  const vis = (x) => (S.company ? companyAndChildren(S.company).has(x.company_id) : S.group === 'all' || wsOfCompany(x.company_id) === S.group || (!x.company_id && S.group === 'mmc'))
  const rows = [
    ...c.new.filter(vis).map((x) => `<div class="change-row"><span class="badge badge-new">NEW</span><span>${esc(x.headline)} <span class="muted small">· ${esc(x.company_id ? companyName(x.company_id) : 'untagged')}${x.records > 1 ? ` · ${x.records} sources` : ''}</span></span></div>`),
    ...c.continuing.filter(vis).map((x) => `<div class="change-row"><span class="badge badge-cont">CONTINUING</span><span>${esc(x.headline)} <span class="muted small">· ${esc(x.company_id ? companyName(x.company_id) : 'untagged')} · ${x.records} source${x.records > 1 ? 's' : ''} today, ${x.previous_records} previously</span></span></div>`),
  ]
  const gone = c.not_repeated.filter(vis)
  return `<p class="small muted" style="margin:0 0 .4rem">Compared with the <a href="#/daily/${esc(c.previous.id)}/summary">${esc(fmtDate(c.previous.edition_date, { dow: true }))}</a> edition. Coverage counts are media volume, not a measure of business performance.</p>
    ${rows.join('') || '<p class="muted small">No stories in this filter.</p>'}
    ${gone.length ? `<details class="related"><summary>${gone.length} earlier ${gone.length === 1 ? 'story' : 'stories'} not repeated today</summary><ul>${gone.map((g) => `<li>${esc(g.headline)}</li>`).join('')}</ul></details>` : ''}`
}
function dailyKpis(v) {
  const d = v.data, st = v.stats
  const hs = d.highlights.filter(hlVisible)
  const mmc = hs.filter((h) => h.group === 'mmc' || (h.group === 'other' && !h.company_ids.some((c) => wsOfCompany(c) === 'albukhary'))).length
  const supplied = d.tables_supplied !== false
  return `<div class="kpis">
    <div class="kpi"><div class="v">${hs.length}</div><div class="l">Key highlights</div><div class="s">in current filter</div></div>
    <div class="kpi"><div class="v"><span class="dot dot-mmc"></span> ${mmc}</div><div class="l">MMC Group</div></div>
    <div class="kpi"><div class="v"><span class="dot dot-ab"></span> ${hs.length - mmc}</div><div class="l">ALBUKHARY Group</div></div>
    <div class="kpi"><div class="v">${supplied ? st.source_records : '<span class="na">Not supplied</span>'}</div><div class="l">Media records</div><div class="s">${supplied ? `${st.unique_stories} unique stories` : 'no media tables in this report'}</div></div>
    <div class="kpi"><div class="v">${v.changes.previous ? st.new_stories : '—'}</div><div class="l">New stories</div><div class="s">${v.changes.previous ? `${st.continuing_stories} continuing` : 'no earlier edition'}</div></div>
  </div>`
}

function renderDailySummary(view, ed) {
  const m = ed.meta, v = ed.view
  const hs = sortedHighlights(v)
  const groups = GROUP_ORDER.map((g) => [g, hs.filter((h) => h.group === g)]).filter(([, l]) => l.length)
  view.innerHTML = `${demoBanner(m)}
    <div class="hero"><div><div class="eyebrow">Daily Brief · MMC Group Media Monitoring</div><h1>${esc(fmtDate(m.edition_date, { dow: true }))}</h1>
      <p>Key media coverage for MMC Group and the ALBUKHARY Group, prepared by GSC.</p></div></div>
    ${filterBar()}
    <div style="margin-top:1rem">${dailyKpis(v)}</div>
    <div class="grid g-side" style="margin-top:1rem">
      <section class="panel panel-navy"><h2>Daily Executive Highlights</h2>
        ${hs.length ? `<ol class="hl-list">${hs.map((h, i) => `<li><span class="idx">${i + 1}</span><span><button class="linkish" data-jump="hl-${esc(h.id)}">${esc(h.headline)}</button><br><span class="small muted">${esc(h.company_ids.map(companyName).join(', ') || h.source_company_label || 'Company not tagged')} · ${esc(GROUP_LABEL[h.group].replace(/^[A-C]\. /, ''))}</span></span></li>`).join('')}</ol>` : '<p class="muted">No highlights in this filter.</p>'}
      </section>
      <section class="panel"><h2>What has changed since the previous edition</h2>${changesPanel(v)}</section>
    </div>
    ${groups.map(([g, list]) => `<div class="section-title"><h2>${esc(GROUP_LABEL[g])}</h2><span class="chip ${g === 'mmc' ? 'chip-mmc' : g === 'other' ? 'chip-grey' : 'chip-ab'}">${plural(list.length, 'story', 'stories')}</span><span class="line"></span></div>
      <div class="stories">${list.map((h) => storyCard(h, v, { compact: true })).join('')}</div>`).join('')}
    ${v.data.takeaways?.length && S.group === 'all' && !S.company ? `<section class="panel" style="margin-top:1.2rem"><h2>Overall Key Takeaways <span class="chip chip-grey">as supplied by GSC</span></h2><ul class="takeaways">${v.data.takeaways.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
    ${digestSection(v.data, 0, { limit: 6 })}`
  wireFilterBar(view)
  $$('[data-jump]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor(b.dataset.jump)))
  $$('[data-goreport]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }); scrollToAnchor('sec-s1') }))
}

function mediaTable(rows, clusters, tableKey) {
  const vis = rows.filter((r) => rowVisible(r, tableKey))
  if (!vis.length) return '<div class="empty">No records in this filter.</div>'
  const byCluster = clusters.filter((c) => c.records.some((r) => vis.includes(r)))
  return `<div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Headline</th><th>Company</th><th>Media title</th></tr></thead><tbody>
    ${byCluster.map((c) => c.records.filter((r) => vis.includes(r)).map((r, i) => `<tr id="row-${esc(r.id)}" ${i === 0 && c.records.length > 1 ? 'class="cluster-head"' : ''}>
      <td class="nowrap">${esc(fmtShort(r.date))}</td>
      <td>${safeUrl(r.url) ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.headline)}</a>` : esc(r.headline)} ${r.lang && r.lang !== 'en' ? `<span class="lang">${LANG[r.lang] || esc(r.lang)}</span>` : ''}
        ${i === 0 && c.records.length > 1 ? `<br><span class="chip chip-grey" title="Repeated coverage of one story, grouped; every source record is kept">${c.records.length} sources · related coverage</span>` : ''}${i > 0 ? '<span class="tiny muted"> ↳ same story</span>' : ''}</td>
      <td>${r.company_id ? esc(companyName(r.company_id)) : `${esc(r.company_label)} <span class="chip chip-demo" title="Label not mapped to the taxonomy; kept as supplied">unmapped</span>`}</td>
      <td>${esc(r.media)}</td></tr>`).join('')).join('')}
  </tbody></table></div>`
}

function renderDailyReport(view, ed) {
  const m = ed.meta, v = ed.view, d = v.data
  const hs = sortedHighlights(v)
  const by = (g) => hs.filter((h) => h.group === g)
  const supplied = d.tables_supplied !== false
  const hlBlock = (list) => {
    if (!list.length) return '<div class="empty">No highlights in this section for the current filter.</div>'
    if (S.mode === 'table') return `<div class="table-wrap"><table class="data"><thead><tr><th>Headline</th><th>Company</th><th>Brief</th><th>Insight</th><th>Source</th></tr></thead><tbody>${list.map((h) => `<tr id="hl-${esc(h.id)}"><td><b>${esc(h.headline)}</b></td><td>${esc(h.company_ids.map(companyName).join(', ') || h.source_company_label)}</td><td>${esc(h.brief)}</td><td>${esc(h.insight)}</td><td class="nowrap">${linkOut(h.url, 'Article')}</td></tr>`).join('')}</tbody></table></div>`
    if (S.mode === 'wording') return `<div class="wording">${list.map((h, i) => `<div id="hl-${esc(h.id)}"><h3>${i + 1}. ${safeUrl(h.url) ? `<a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">${esc(h.headline)}</a>` : esc(h.headline)}</h3><p><b>Brief:</b> ${esc(h.brief)}</p><p><b>Insight:</b> ${esc(h.insight)}</p></div>`).join('')}</div>`
    return `<div class="stories">${list.map((h) => storyCard(h, v)).join('')}</div>`
  }
  const notSupplied = '<div class="empty">Not supplied in this report. This is not a zero-coverage day — this section was not included in the source report.</div>'
  const showMMC = S.group !== 'albukhary', showAB = S.group !== 'mmc'
  let n = 0
  view.innerHTML = `${demoBanner(m)}
    <div class="print-head"><img src="/static/mmc-logo.png" alt="MMC" style="height:34px"><h1>MMC Group Daily Brief — ${esc(fmtDate(m.edition_date, { dow: true }))}</h1><p>Confidential — authorised recipients only.</p></div>
    ${filterBar({ modes: true })}
    ${sectionTitle(++n, 'Daily Executive Highlights')}
    <section class="panel"><ol class="hl-list">${hs.map((h, i) => `<li><span class="idx">${i + 1}</span><button class="linkish" data-jump="hl-${esc(h.id)}">${esc(h.headline)}</button></li>`).join('') || '<li class="muted">No highlights in this filter.</li>'}</ol></section>
    ${sectionTitle(++n, 'What Has Changed Since the Previous Edition')}
    <section class="panel">${changesPanel(v)}</section>
    ${showMMC ? sectionTitle(++n, 'Key Highlights — MMC Group') + hlBlock(by('mmc')) : ''}
    ${by('other').length ? sectionTitle('•', 'Key Highlights — no group heading in report', '<span class="chip chip-demo">group to confirm</span>') + hlBlock(by('other')) : ''}
    ${showMMC ? sectionTitle(++n, 'MMC Group Company Media Coverage') + (supplied ? mediaTable(d.mmc_table, v.clusters.mmc, 'mmc_table') : notSupplied) : ''}
    ${showAB ? sectionTitle(++n, 'Key Highlights — DRB-HICOM Group') + hlBlock(by('drb_hicom')) : ''}
    ${showAB ? sectionTitle(++n, 'Key Highlights — Tradewinds Group') + hlBlock(by('tradewinds')) : ''}
    ${showAB ? sectionTitle(++n, 'Other ALBUKHARY Group Media Coverage') + (supplied ? mediaTable(d.others_table, v.clusters.others, 'others_table') : notSupplied) : ''}
    ${sectionTitle(++n, 'Front-Page Business News Highlights')}
    ${!supplied ? notSupplied : d.front_page.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Headline</th><th>Media title</th><th>Attachment</th></tr></thead><tbody>${d.front_page.map((f) => `<tr id="fp-${esc(f.id)}"><td class="nowrap">${esc(fmtShort(f.date))}</td><td>${esc(f.headline)} ${f.lang && f.lang !== 'en' ? `<span class="lang">${LANG[f.lang] || esc(f.lang)}</span>` : ''}</td><td>${esc(f.media)}</td><td>${f.attachment ? `<a href="/api/attachments/${esc(f.attachment)}" target="_blank" rel="noopener">View</a>` : '<span class="muted">Not supplied</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No front-page records.</div>'}
    <div id="sec-s1">${digestSection(d, d.digest?.items?.length ? ++n : 0)}</div>
    ${d.takeaways?.length ? sectionTitle('•', 'Overall Key Takeaways', '<span class="chip chip-grey">as supplied by GSC</span>') + `<section class="panel"><ul class="takeaways">${d.takeaways.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}`
  wireFilterBar(view)
  $$('[data-jump]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor(b.dataset.jump)))
}


// ------------------------------------------------------------- S1 digest
const S1_NOTE = 'Compiled by S1 with ChatGPT (AI). Separate from GSC’s media monitoring and not reviewed by GSC. “S1 impact” lines are AI-generated assessments. Check the original source before relying on any item.'
function digestRank(it) {
  const gs = it.company_ids.map(wsOfCompany)
  return gs.includes('mmc') ? 0 : gs.includes('albukhary') ? 1 : 2
}
function digestItems(d) {
  const items = (d.digest?.items || []).filter((it) => {
    if (S.company) { const set = companyAndChildren(S.company); return it.company_ids.some((c) => set.has(c)) }
    if (S.group !== 'all') return it.company_ids.some((c) => wsOfCompany(c) === S.group)
    return true
  })
  return items.map((it, i) => ({ it, i })).sort((a, b) => digestRank(a.it) - digestRank(b.it) || a.i - b.i).map((x) => x.it)
}
function digestCard(it) {
  const r = digestRank(it)
  return `<article class="story s1 ${r === 1 ? 'ab' : r === 2 ? 'neutral' : ''}" id="s1-${esc(it.id)}">
    <div class="story-top"><span class="chip chip-ai" title="${esc(S1_NOTE)}">S1 · AI-compiled</span>${it.company_ids.length ? `<span class="tiny muted">Relevant to (per S1):</span> ${companyChips(it.company_ids)}` : ''}${it.pillars.map((p) => `<span class="chip chip-grey">${esc(p)}</span>`).join('')}</div>
    <h3>${esc(it.headline)}</h3>
    ${it.what ? `<p><span class="lbl">What happened</span>${esc(it.what)}</p>` : ''}
    ${it.impact ? `<div class="insight ai"><span class="lbl">S1 impact · AI-generated</span>${esc(it.impact)}</div>` : ''}
    <div class="story-meta"><span>Source (as stated by S1): ${esc(it.source || 'not stated')}</span>${it.source_date ? `<span>${esc(fmtDate(it.source_date))}</span>` : ''}<span class="muted">No link supplied</span></div>
  </article>`
}
function digestSection(d, n, opts = {}) {
  if (!d.digest?.items?.length) return ''
  const items = digestItems(d)
  const shown = opts.limit ? items.slice(0, opts.limit) : items
  const title = 'Wider Business News — S1 Daily News'
  const head = n ? sectionTitle(n, title, '<span class="chip chip-ai">AI-compiled</span>') : `<div class="section-title"><h2>${title}</h2><span class="chip chip-ai">AI-compiled</span><span class="chip chip-grey">${plural(items.length, 'item')}</span><span class="line"></span></div>`
  const tableView = S.mode === 'table' && !opts.limit
  const body = !shown.length ? '<div class="empty">No S1 items in this filter.</div>'
    : tableView ? `<div class="table-wrap"><table class="data"><thead><tr><th>Headline</th><th>Relevant to</th><th>What happened</th><th>S1 impact (AI)</th><th>Source</th></tr></thead><tbody>${shown.map((it) => `<tr id="s1-${esc(it.id)}"><td><b>${esc(it.headline)}</b></td><td class="small">${esc(it.company_ids.map(companyName).join(', ') || '—')}</td><td class="small">${esc(it.what)}</td><td class="small">${esc(it.impact)}</td><td class="small">${esc(it.source)}${it.source_date ? ', ' + esc(fmtShort(it.source_date)) : ''}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="stories">${shown.map(digestCard).join('')}</div>`
  const full = !opts.limit && S.group === 'all' && !S.company
  return `${head}
    <div class="banner banner-ai"><span>ⓘ</span><span>${esc(S1_NOTE)}</span></div>
    ${d.digest.intro && full ? `<p class="small muted">${esc(d.digest.intro)}</p>` : ''}
    ${body}
    ${opts.limit && items.length > opts.limit ? `<p style="margin-top:.6rem"><button class="btn btn-sm" data-goreport="s1">See all ${items.length} S1 items in the Full Report →</button></p>` : ''}
    ${full && d.digest.watch?.length ? `<section class="panel" style="margin-top:.8rem"><h3 style="margin-top:0">S1 signals and watch items <span class="chip chip-ai">AI-compiled</span></h3><ol class="takeaways">${d.digest.watch.map((w) => `<li>${esc(w)}</li>`).join('')}</ol></section>` : ''}`
}

// ================================================================ WEEKLY
const gradeChip = (g) => (g ? `<span class="grade grade-${esc(g.toLowerCase())}">${esc(g)}</span>` : '')
function wiVisible(i) {
  const ws = /^MMC Group/.test(i.section) ? 'mmc' : /^ALBUKHARY/.test(i.section) ? 'albukhary' : 'shared'
  if (S.group !== 'all' && ws !== 'shared' && ws !== S.group) return false
  if (S.group !== 'all' && ws === 'shared' && !(i.entities || []).some((e) => wsOfCompany(e) === S.group)) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!(i.entities || []).some((e) => set.has(e))) return false }
  return true
}
function weeklyItemCard(i) {
  const ws = /^ALBUKHARY/.test(i.section) ? 'ab' : ''
  return `<article class="story ${ws}" id="wi-${esc(i.id)}">
    <div class="story-top">${gradeChip(i.grade)}${(i.entities || []).filter((e) => S.companies[e]).slice(0, 5).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join('')}</div>
    <h3>${esc(i.headline)}</h3>
    <p><span class="lbl">Summary</span>${esc(i.summary)}</p>
    ${i.impact ? `<div class="insight"><span class="lbl">Near-term impact &amp; strategic implications</span>${esc(i.impact)}</div>` : ''}
    ${i.regulatory ? `<div class="insight" style="margin-top:.4rem"><span class="lbl">Regulatory / policy changes</span>${esc(i.regulatory)}</div>` : ''}
    <div class="story-meta"><span>Source: ${esc(i.source || 'not stated')}</span>${safeUrl(i.source_url) ? linkOut(i.source_url, 'Original source') : ''}</div>
  </article>`
}
function renderWeeklySummary(view, ed) {
  const m = ed.meta, v = ed.view
  const lead = v.mmc_lead.filter((x) => !S.company || (x.entities || []).some((e) => companyAndChildren(S.company).has(e)))
  const heat = v.sector_heat.filter((h) => S.group === 'all' || h.workspace === S.group || h.workspace === 'shared')
  const wk = +m.id.split('-')[2]
  view.innerHTML = `${demoBanner(m)}
    <div class="hero"><div><div class="eyebrow">Weekly Brief · Strategic intelligence</div><h1>Week ${wk}, ${esc(m.id.split('-')[1])}</h1>
      <p>Coverage ${esc(fmtDate(m.period_start))} – ${esc(fmtDate(m.period_end))}. A curated assessment, prepared by Maida Vale.</p></div></div>
    ${filterBar()}
    <div class="grid g-side" style="margin-top:1rem">
      <div class="grid">
        ${S.group !== 'albukhary' ? `<section class="panel panel-navy"><h2><span class="dot dot-mmc"></span> MMC Group at a glance</h2>
          ${lead.length ? `<ol class="hl-list">${lead.map((x, i) => `<li><span class="idx">${i + 1}</span><span><button class="linkish" data-item="${esc(x.id)}">${esc(x.headline)}</button><br><span class="small muted">${esc(x.section.replace('MMC Group — ', ''))}</span> ${gradeChip(x.grade)}</span></li>`).join('')}</ol>` : '<p class="muted">No MMC items in this filter.</p>'}
          <p class="tiny muted" style="margin:.5rem 0 0">Retrieved from this edition's MMC sections, ordered by severity. No new text is generated.</p></section>` : ''}
        <section class="panel"><h2>Executive Summary</h2><div class="prose">${v.data.exec_summary.split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join('')}</div></section>
        <section class="panel"><h2>Ranked Speed Read</h2><ol class="hl-list">${v.speed_read_ranked.map((s, i) => `<li><span class="idx">${i + 1}</span><span>${s.item_id ? `<button class="linkish" data-item="${esc(s.item_id)}">${esc(s.text)}</button>` : esc(s.text)} ${s.mmc ? '<span class="chip chip-mmc">MMC</span>' : ''}</span></li>`).join('')}</ol></section>
      </div>
      <div class="grid" style="align-content:start">
        <section class="panel"><h2>What changed since last week</h2>
          ${v.changes.previous ? `<p class="small muted" style="margin:0 0 .4rem">Compared with <a href="#/weekly/${esc(v.changes.previous.id)}/summary">week ${+v.changes.previous.id.split('-')[2]}</a>.</p>
            ${v.changes.new_items.filter((x) => S.group === 'all' || !/^(MMC|ALBUKHARY)/.test(x.section) || (S.group === 'mmc') === /^MMC/.test(x.section)).slice(0, 8).map((x) => `<div class="change-row"><span class="badge badge-new">NEW</span><span><button class="linkish" style="all:unset;cursor:pointer" data-item="${esc(x.id)}">${esc(x.headline)}</button> <span class="muted small">· ${esc(x.section)}</span></span></div>`).join('')}
            ${v.changes.watch_new.length ? `<h3>New on the watchlist</h3>${v.changes.watch_new.slice(0, 4).map((w) => `<div class="change-row"><span class="badge badge-cont">WATCH</span><span class="small">${esc(w)}</span></div>`).join('')}` : ''}`
            : '<p class="muted small">No earlier weekly edition is available to compare with.</p>'}
          <h3>Macro Pulse moves</h3>${v.changes.pulse_moves.slice(0, 6).map((p) => `<div class="change-row"><span class="${/↑/.test(p.direction) ? 'dir-up' : /↓/.test(p.direction) ? 'dir-down' : 'dir-flat'}">${/↑/.test(p.direction) ? '▲' : /↓/.test(p.direction) ? '▼' : '■'}</span><span class="small"><b>${esc(p.indicator)}</b>: ${esc(p.weekly)} <span class="muted">(was ${esc(p.previous)}; ${esc(p.direction)})</span></span></div>`).join('')}
          <p class="tiny muted">Arrows show the published direction of the value, not whether the move is good or bad.</p>
        </section>
        <section class="panel"><h2>Sector heat</h2><div class="sector-heat">${heat.map((h) => `<button class="heat" data-sec="${esc(h.section)}" type="button"><div class="t">${esc(h.section)}</div><div class="small muted">${plural(h.items, 'item')} · ${h.negative} negative · ${h.positive} positive · ${h.mixed} mixed/neutral</div>
          <div class="bar" aria-hidden="true">${h.negative ? `<span style="flex:${h.negative};background:var(--danger)"></span>` : ''}${h.mixed ? `<span style="flex:${h.mixed};background:var(--muted)"></span>` : ''}${h.positive ? `<span style="flex:${h.positive};background:var(--ok)"></span>` : ''}</div></button>`).join('')}</div></section>
      </div>
    </div>`
  wireFilterBar(view)
  $$('[data-item]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }); scrollToAnchor('wi-' + b.dataset.item) }))
  $$('[data-sec]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }); scrollToAnchor('sec-' + slug(b.dataset.sec)) }))
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
function renderWeeklyReport(view, ed) {
  const m = ed.meta, v = ed.view
  const secs = v.sections.map((s) => ({ ...s, items: s.items.filter(wiVisible) })).filter((s) => s.items.length)
  const regs = v.regulatory.filter((r) => wiVisible({ section: r.section, entities: r.entities }))
  const body = (s) => S.mode === 'table'
    ? `<div class="table-wrap"><table class="data"><thead><tr><th>Headline</th><th>Grade</th><th>Summary</th><th>Near-term impact &amp; implications</th><th>Source</th></tr></thead><tbody>${s.items.map((i) => `<tr id="wi-${esc(i.id)}"><td><b>${esc(i.headline)}</b></td><td>${gradeChip(i.grade)}</td><td>${esc(i.summary)}</td><td>${esc(i.impact)}</td><td>${esc(i.source)}</td></tr>`).join('')}</tbody></table></div>`
    : S.mode === 'wording' ? `<div class="wording">${s.items.map((i) => `<div id="wi-${esc(i.id)}"><h3>${esc(i.headline)}</h3><p>${esc(i.summary)}</p>${i.impact ? `<p><b>Near-term Impact &amp; Strategic Implications:</b> ${esc(i.impact)}</p>` : ''}${i.regulatory ? `<p><b>Regulatory/Policy Changes:</b> ${esc(i.regulatory)}</p>` : ''}<p class="small muted">Source: ${esc(i.source)}</p></div>`).join('')}</div>`
    : `<div class="stories">${s.items.map(weeklyItemCard).join('')}</div>`
  let n = 0
  view.innerHTML = `${demoBanner(m)}
    <div class="print-head"><img src="/static/mmc-logo.png" alt="MMC" style="height:34px"><h1>MMC Group Weekly Brief — Week ${+m.id.split('-')[2]}, ${esc(m.id.split('-')[1])}</h1><p>Confidential — authorised recipients only.</p></div>
    ${filterBar({ modes: true })}
    ${secs.map((s) => `<div id="sec-${slug(s.title)}">${sectionTitle(++n, s.title, `<span class="dot dot-${s.workspace === 'albukhary' ? 'ab' : s.workspace === 'mmc' ? 'mmc' : 'weekly'}"></span>`)}${body(s)}</div>`).join('') || '<div class="empty" style="margin-top:1rem">No items match this filter.</div>'}
    ${v.data.structural && S.group === 'all' && !S.company ? sectionTitle(++n, 'Structural & Strategic Positioning') + `<section class="panel prose">${v.data.structural.split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join('')}</section>` : ''}
    ${regs.length ? sectionTitle(++n, 'Regulatory & Policy Changes') + `<section class="panel">${regs.map((r) => `<div class="change-row"><span class="badge badge-cont">POLICY</span><span><button class="linkish" style="all:unset;cursor:pointer;font-weight:600" data-item="${esc(r.id)}">${esc(r.headline)}</button><br><span class="small">${esc(r.text)}</span></span></div>`).join('')}</section>` : ''}
    ${v.data.source_reference ? `<p class="tiny muted" style="margin-top:1rem">Content of record: ${esc(v.data.source_reference)}.</p>` : ''}`
  wireFilterBar(view)
  $$('[data-item]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor('wi-' + b.dataset.item)))
}

function renderSummary(view, ed) {
  if (!ed) return (view.innerHTML = '<div class="empty" style="margin-top:1rem">No editions are available to you yet.</div>')
  if (ed.meta.placeholder) { view.innerHTML = placeholderView(ed.meta); $('#goImport')?.addEventListener('click', () => { S.adminTab = 'import'; S.importDate = ed.meta.edition_date; go({ tab: 'admin' }) }); return }
  return S.product === 'daily' ? renderDailySummary(view, ed) : renderWeeklySummary(view, ed)
}
function renderReport(view, ed) {
  if (!ed) return (view.innerHTML = '<div class="empty" style="margin-top:1rem">No editions are available to you yet.</div>')
  if (ed.meta.placeholder) { view.innerHTML = placeholderView(ed.meta); $('#goImport')?.addEventListener('click', () => { S.adminTab = 'import'; S.importDate = ed.meta.edition_date; go({ tab: 'admin' }) }); return }
  return S.product === 'daily' ? renderDailyReport(view, ed) : renderWeeklyReport(view, ed)
}

// ------------------------------------------------------- indicators/watch
function sparkline(series, opts = {}) {
  const W = opts.w || 260, H = opts.h || 70, P = 6
  if (!series.length) return ''
  const vals = series.map((p) => p.value), min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, series.length - 1)
  const y = (val) => H - 18 - ((val - min) / span) * (H - 30)
  const pts = series.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label || 'trend')}">
    <polyline points="${pts}" fill="none" stroke="var(--s-mmc)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${series.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.value)}" r="4" fill="var(--s-mmc)" stroke="var(--surface)" stroke-width="2"/><circle cx="${x(i)}" cy="${y(p.value)}" r="12" fill="transparent" data-tip="${esc(fmtDate(p.date))}<br><b>${esc(p.value)}${esc(opts.unit ? ' ' + opts.unit : '')}</b>"/>`).join('')}
    ${series.map((p, i) => `<text x="${x(i)}" y="${H - 3}" text-anchor="${i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'}">${esc(fmtShort(p.date))}</text>`).join('')}
  </svg>`
}
async function renderIndicators(view, ed) {
  const t = await api('/api/trends?type=weekly')
  const pulse = ed?.view?.data?.pulse || []
  view.innerHTML = `${demoBanner(ed?.meta)}
    <div class="hero"><div><div class="eyebrow">Macro Pulse</div><h1>Macro indicators</h1><p>Only values published in approved Weekly Briefs are shown. Each keeps its date, unit and comparison basis; missing values are not calculated.</p></div></div>
    <section class="panel"><h2>This week's Pulse table</h2>
      ${pulse.length ? `<div class="table-wrap"><table class="data pulse"><thead><tr><th>Indicator</th><th>This week</th><th>Previous</th><th>Direction</th><th>Implication for the Group</th></tr></thead><tbody>
      ${pulse.map((p) => `<tr><td>${esc(p.indicator)}</td><td>${esc(p.weekly)}</td><td>${esc(p.previous)}</td><td class="nowrap"><span class="${/↑/.test(p.direction) ? 'dir-up' : /↓/.test(p.direction) ? 'dir-down' : 'dir-flat'}">${esc(p.direction)}</span></td><td class="small">${esc(p.implication || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">This edition has no Pulse table.</p>'}</section>
    <div class="section-title"><h2>Validated series</h2><span class="line"></span></div>
    <div class="grid g3">${t.indicators.map((i) => {
      const s = i.series, last = s[s.length - 1], prev = s[s.length - 2]
      const ch = prev ? (((last.value - prev.value) / Math.abs(prev.value)) * 100).toFixed(2) : null
      return `<div class="spark-card"><div class="t">${esc(i.label)}${i.unit ? ` <span class="muted small">(${esc(i.unit)})</span>` : ''}</div>
        <div class="row"><span class="v">${esc(last?.value ?? '—')}</span>${ch !== null ? `<span class="small ${ch > 0 ? 'dir-up' : ch < 0 ? 'dir-down' : 'dir-flat'}">${ch > 0 ? '▲' : ch < 0 ? '▼' : '■'} ${Math.abs(ch)}% vs ${esc(fmtShort(prev.date))}</span>` : ''}</div>
        ${sparkline(s, { label: i.label, unit: i.unit })}
        <p class="tiny muted" style="margin:.3rem 0 0">${esc(i.note || '')}</p><p class="tiny muted" style="margin:.2rem 0 0">${plural(s.length, 'published value')} · ${esc(i.source || '')}</p></div>`
    }).join('')}</div>`
}
function renderWatchlist(view, ed) {
  if (!ed?.view) return (view.innerHTML = '<div class="empty">No weekly edition selected.</div>')
  const v = ed.view
  const list = v.watchlist_ranked.filter((w) => (S.group === 'all' || w.workspace === S.group || w.workspace === 'shared') && (!S.company || w.entities.some((e) => companyAndChildren(S.company).has(e))))
  view.innerHTML = `${demoBanner(ed.meta)}
    <div class="hero"><div><div class="eyebrow">Next seven days</div><h1>Watchlist</h1><p>Ordered MMC Group first, then ALBUKHARY Group, then wider developments.</p></div></div>
    ${filterBar()}
    <section class="panel" style="margin-top:1rem"><ol class="hl-list">${list.map((w, i) => `<li><span class="idx">${i + 1}</span><span>${esc(w.text)}<br>${w.entities.filter((e) => S.companies[e]).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join(' ')}</span></li>`).join('') || '<li class="muted">Nothing on the watchlist for this filter.</li>'}</ol></section>`
  wireFilterBar(view)
}

// ---------------------------------------------------------------- trends
function stackedBars(cols, opts) {
  // cols: [{label, sub, missing, values:{mmc, ab}}]
  const W = Math.max(560, cols.length * 64), H = 240, top = 22, bottom = 40, left = 30
  const max = Math.max(1, ...cols.map((c) => (c.values ? c.values.mmc + c.values.ab : 0)))
  const sy = (v) => (v / max) * (H - top - bottom)
  const bw = Math.min(34, (W - left) / cols.length - 18)
  const ticks = [0, Math.ceil(max / 2), max]
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label)}">`
  for (const t of ticks) svg += `<line class="grid" x1="${left}" x2="${W}" y1="${H - bottom - sy(t)}" y2="${H - bottom - sy(t)}"/><text x="${left - 6}" y="${H - bottom - sy(t) + 4}" text-anchor="end">${t}</text>`
  cols.forEach((c, i) => {
    const cx = left + 12 + i * ((W - left - 12) / cols.length) + ((W - left - 12) / cols.length - bw) / 2
    if (c.missing) {
      svg += `<rect x="${cx}" y="${top}" width="${bw}" height="${H - top - bottom}" fill="none" stroke="var(--line-strong)" stroke-dasharray="3 3" rx="4" data-tip="${esc(c.label)}<br>No edition — not a zero-news day"/><text x="${cx + bw / 2}" y="${H - bottom - 6}" text-anchor="middle" style="font-size:9px">none</text>`
    } else {
      const hm = sy(c.values.mmc), ha = sy(c.values.ab)
      const tip = `${esc(c.label)}${c.demo ? ' (demo)' : ''}<br><span style="color:#9cc3f5">■</span> MMC Group: <b>${c.values.mmc}</b><br><span style="color:#f7b48a">■</span> ALBUKHARY Group: <b>${c.values.ab}</b>`
      if (hm) svg += `<rect x="${cx}" y="${H - bottom - hm}" width="${bw}" height="${hm}" fill="var(--s-mmc)" rx="${ha ? 0 : 4}" data-tip="${esc(tip)}"/>`
      if (ha) svg += `<rect x="${cx}" y="${H - bottom - hm - ha}" width="${bw}" height="${Math.max(0, ha - 2)}" fill="var(--s-ab)" rx="4" data-tip="${esc(tip)}"/>`
      svg += `<text class="lab" x="${cx + bw / 2}" y="${H - bottom - hm - ha - 6}" text-anchor="middle">${c.values.mmc + c.values.ab}</text>`
      if (c.demo) svg += `<text x="${cx + bw / 2}" y="${H - bottom + 28}" text-anchor="middle" style="font-size:9px">demo</text>`
    }
    svg += `<text x="${cx + bw / 2}" y="${H - bottom + 15}" text-anchor="middle">${esc(c.short)}</text>`
  })
  return svg + '</svg>'
}
function barList(rows, cls = '') {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return `<div class="bars">${rows.map((r) => `<div class="barrow"><span title="${esc(r.label)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span><span class="track"><span class="fill ${r.cls || cls}" style="width:${(r.value / max) * 100}%" data-tip="${esc(r.label)}: <b>${r.value}</b>"></span></span><span class="val">${r.value}</span></div>`).join('')}</div>`
}
async function renderTrends(view) {
  if (!S.cache['trends-' + S.product]) S.cache['trends-' + S.product] = await api(`/api/trends?type=${S.product}`)
  const t = S.cache['trends-' + S.product]
  if (S.product === 'daily') {
    const all = [...t.editions.map((e) => ({ ...e, missing: false })), ...t.missing.map((d) => ({ edition_date: d, missing: true }))].sort((a, b) => a.edition_date.localeCompare(b.edition_date))
    const counts = (e) => {
      // highlights per group from company counts is not enough; use stats + company table
      let mmc = 0, ab = 0
      for (const cc of e.company_counts) { if (S.company && !companyAndChildren(S.company).has(cc.company_id)) continue; const g = wsOfCompany(cc.company_id); if (g === 'albukhary') ab += cc.stories; else if (g === 'mmc' || !g) mmc += cc.stories }
      return { mmc: S.group === 'albukhary' ? 0 : mmc, ab: S.group === 'mmc' ? 0 : ab }
    }
    const cols = all.map((e) => ({ label: fmtDate(e.edition_date, { dow: true }), short: fmtShort(e.edition_date), missing: e.missing, demo: e.is_demo, values: e.missing ? null : counts(e) }))
    const agg = {}
    for (const e of t.editions) for (const cc of e.company_counts) { if (!S.companies[cc.company_id]) continue; if (S.group !== 'all' && wsOfCompany(cc.company_id) !== S.group) continue; agg[cc.company_id] = (agg[cc.company_id] || 0) + cc.stories }
    const top = Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id, v]) => ({ label: companyName(id), value: v, cls: wsOfCompany(id) === 'albukhary' ? 'ab' : '' }))
    view.innerHTML = `<div class="hero"><div><div class="eyebrow">Daily Brief</div><h1>Coverage trends</h1><p>Unique stories per edition by group. Story counts measure media attention, not business performance. Missing editions are marked, never shown as zero.</p></div></div>
      ${filterBar()}
      <div class="grid g-side" style="margin-top:1rem">
        <section class="panel"><h2>Stories per edition</h2><div class="legend"><span><span class="dot dot-mmc"></span>MMC Group</span><span><span class="dot dot-ab"></span>ALBUKHARY Group</span></div>
          <div style="overflow-x:auto">${stackedBars(cols, { label: 'Unique stories per daily edition by group' })}</div>
          <details class="related"><summary>Show as table</summary><div class="table-wrap" style="margin-top:.5rem"><table class="data"><thead><tr><th>Edition</th><th class="num">MMC</th><th class="num">ALBUKHARY</th><th>Note</th></tr></thead><tbody>${cols.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${c.missing ? '—' : c.values.mmc}</td><td class="num">${c.missing ? '—' : c.values.ab}</td><td class="small muted">${c.missing ? 'No edition' : c.demo ? 'Demo content' : ''}</td></tr>`).join('')}</tbody></table></div></details></section>
        <section class="panel"><h2>Most-covered companies</h2><p class="small muted" style="margin-top:-.3rem">Unique stories across ${plural(t.editions.length, 'edition')}.</p>${top.length ? barList(top) : '<p class="muted">No tagged stories in this filter.</p>'}</section>
      </div>`
    wireFilterBar(view)
  } else {
    const trends = t.trends || []
    const cols = t.editions.map((e) => ({ label: `Week ${+e.id.split('-')[2]}`, short: `W${+e.id.split('-')[2]}`, values: { mmc: S.group === 'albukhary' ? 0 : e.mmc, ab: S.group === 'mmc' ? 0 : e.albukhary } }))
    view.innerHTML = `<div class="hero"><div><div class="eyebrow">Weekly Brief</div><h1>Trends across editions</h1><p>Validated macro series and recurring developments from published weekly editions.</p></div></div>
      ${filterBar()}
      <div class="grid g-side" style="margin-top:1rem">
        <section class="panel"><h2>Recurring developments</h2>${trends.filter((x) => !S.company || (x.entities || []).some((e) => companyAndChildren(S.company).has(e))).map((x) => `<div class="change-row"><span class="badge badge-cont">TREND</span><span><b>${esc(x.title)}</b><br><span class="small">${esc(x.detail)}</span><br>${(x.entities || []).filter((e) => S.companies[e]).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join(' ')}</span></div>`).join('') || '<p class="muted">None for this filter.</p>'}</section>
        <section class="panel"><h2>Group items per edition</h2><div class="legend"><span><span class="dot dot-mmc"></span>MMC Group sections</span><span><span class="dot dot-ab"></span>ALBUKHARY Group sections</span></div>${stackedBars(cols, { label: 'Weekly items per edition by group' })}
          <h3>Macro series</h3><div class="grid">${t.indicators.slice(0, 4).map((i) => `<div class="spark-card"><div class="t">${esc(i.label)}</div>${sparkline(i.series, { label: i.label, unit: i.unit, h: 60 })}</div>`).join('')}</div>
          <p class="tiny muted">See Macro Indicators for all validated series.</p></section>
      </div>`
    wireFilterBar(view)
  }
}

// ------------------------------------------------------------------- ask
const SUGGESTIONS = [
  'What are the latest developments affecting MMC Ports?',
  'What has changed for Malakoff this week?',
  'What are the implications of recent freight and shipping developments for PTP?',
  'What regulatory changes should MMC management monitor?',
  'Summarise the key developments in Gas Malaysia over the past month.',
  'What is the latest coverage of Proton?',
]
function evidenceCard(e) {
  const label = { daily_highlight: 'Daily · key highlight', daily_media: 'Daily · media record', daily_front_page: 'Daily · front page', weekly_item: 'Weekly · news item', weekly_watch: 'Weekly · watchlist', weekly_pulse: 'Weekly · Macro Pulse', daily_digest: 'Daily · S1 digest (AI-compiled)' }[e.kind]
  return `<div class="evidence"><div class="row"><span class="chip ${e.report_type === 'daily' ? 'chip-mmc' : 'chip-grey'}">${esc(label)}</span><span class="small muted">Edition ${esc(fmtDate(e.edition_date))}</span>${e.is_demo ? '<span class="chip chip-demo">demo</span>' : ''}${(e.companies || []).filter((c) => S.companies[c]).slice(0, 3).map((c) => `<span class="chip ${wsOfCompany(c) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(c))}</span>`).join('')}</div>
    <h4>${esc(e.title)}</h4>${e.body ? `<p class="small" style="margin:.2rem 0">${esc(e.body)}</p>` : ''}
    ${e.extra.map((x) => `<p class="small" style="margin:.25rem 0"><b>${esc(x.label)}:</b> ${esc(x.text)}</p>`).join('')}
    <div class="story-meta"><span>Source: ${esc(e.source || 'not stated')}</span>${safeUrl(e.url) ? linkOut(e.url, 'Original') : ''}<a href="#/${esc(e.report_type)}/${esc(e.edition_id)}/report" data-anchor="${esc(e.anchor)}">Open in report →</a></div></div>`
}
function askFilters(prefix) {
  const comps = Object.values(S.companies)
  return `<div class="filterbar">
    <select class="input" id="${prefix}Type" aria-label="Report type"><option value="">Daily and Weekly</option>${S.me.report_types.map((t) => `<option value="${t}">${t === 'daily' ? 'Daily Brief only' : 'Weekly Brief only'}</option>`).join('')}</select>
    <select class="input" id="${prefix}Group" aria-label="Group"><option value="">All groups</option>${S.me.workspaces.map((w) => `<option value="${w}">${w === 'mmc' ? 'MMC Group' : 'ALBUKHARY Group'}</option>`).join('')}</select>
    <select class="input" id="${prefix}Co" aria-label="Company"><option value="">All companies</option>${comps.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
    <label class="small muted">From <input class="input" type="date" id="${prefix}From"></label><label class="small muted">To <input class="input" type="date" id="${prefix}To"></label></div>`
}
const readFilters = (p) => ({ report_type: $(`#${p}Type`).value, group: $(`#${p}Group`).value, company: $(`#${p}Co`).value, from: $(`#${p}From`).value, to: $(`#${p}To`).value })
function wireOpenInReport(root) {
  $$('[data-anchor]', root).forEach((a) => a.addEventListener('click', () => { const id = a.dataset.anchor; setTimeout(() => scrollToAnchor(id), 400) }))
}
function renderAsk(view) {
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Ask the Brief</div><h1>Ask about approved Daily and Weekly editions</h1>
    <p>Answers are retrieved from published editions you are authorised to read, with the edition date and source for every item. Nothing is generated or inferred; if the evidence is thin, you will be told.</p></div></div>
    <section class="panel"><form id="askForm" class="ask-box"><label class="sr-only" for="askQ">Question</label><input class="input" id="askQ" maxlength="300" placeholder="e.g. What are the latest developments affecting MMC Ports?" autocomplete="off"><button class="btn btn-primary" type="submit">Ask</button></form>
      ${askFilters('ask')}
      <div class="suggest">${SUGGESTIONS.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>
    <div id="askOut" style="margin-top:1rem" aria-live="polite"></div>`
  const run = async (q) => {
    if (!q.trim()) return
    $('#askQ').value = q
    const out = $('#askOut'); out.innerHTML = '<p class="muted">Searching approved editions…</p>'
    try {
      const { result: r } = await api('/api/ask', { method: 'POST', body: { question: q, filters: readFilters('ask') } })
      out.innerHTML = `<section class="panel ${r.status === 'answered' ? 'panel-navy' : ''}"><h2>${r.status === 'answered' ? 'What the approved editions say' : 'Not enough information'}</h2>
        ${r.interpretation.length ? `<div class="row" style="margin-bottom:.5rem">${r.interpretation.map((i) => `<span class="chip chip-grey">${esc(i)}</span>`).join('')}</div>` : ''}
        ${r.answer_lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        ${r.timeline.length ? `<h3>Recurring across editions</h3>${r.timeline.map((t) => `<div style="margin:.4rem 0"><b>${esc(t.company_name)}</b><div class="timeline">${t.points.map((p) => `<div class="pt"><a href="#/${esc(p.report_type)}/${esc(p.edition_id)}/report">${esc(fmtShort(p.edition_date))} · ${p.report_type === 'daily' ? 'Daily' : 'Weekly'}</a><br><span class="muted">${esc(p.title.slice(0, 90))}</span></div>`).join('')}</div></div>`).join('')}` : ''}
        <p class="tiny muted" style="margin-bottom:0">Retrieved extracts below are quoted from the editions. Brief/Summary lines are factual extracts; Insight and Implication lines are the editors' analytical interpretation.</p></section>
        ${r.evidence.length ? `<div class="grid" style="margin-top:.8rem">${r.evidence.map(evidenceCard).join('')}</div>` : ''}`
      wireOpenInReport(out)
    } catch (e) { out.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
  }
  $('#askForm').addEventListener('submit', (e) => { e.preventDefault(); run($('#askQ').value) })
  $$('[data-q]', view).forEach((b) => b.addEventListener('click', () => run(b.dataset.q)))
}

// --------------------------------------------------------------- archive
function renderArchive(view) {
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Search Archive</div><h1>Find coverage across every edition</h1><p>Ranked matches from all published Daily and Weekly editions available to you.</p></div></div>
    <section class="panel"><form id="arcForm" class="ask-box"><label class="sr-only" for="arcQ">Search</label><input class="input" id="arcQ" placeholder="Keyword, company, publisher…"><button class="btn btn-primary">Search</button></form>${askFilters('arc')}</section>
    <div id="arcOut" style="margin-top:1rem"></div>`
  const run = async () => {
    const f = readFilters('arc'); const p = new URLSearchParams({ q: $('#arcQ').value, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k === 'report_type' ? 'report_type' : k, v])) })
    const out = $('#arcOut'); out.innerHTML = '<p class="muted">Searching…</p>'
    const r = await api('/api/search?' + p.toString())
    out.innerHTML = r.hits.length ? `<p class="small muted">${plural(r.hits.length, 'result')}${r.query ? ` for “${esc(r.query)}”` : ' (latest records)'}.</p><div class="table-wrap"><table class="data"><thead><tr><th>Edition</th><th>Type</th><th>Headline / item</th><th>Company</th><th>Source</th></tr></thead><tbody>
      ${r.hits.map((h) => `<tr><td class="nowrap">${esc(fmtShort(h.edition_date))} ${h.is_demo ? '<span class="chip chip-demo">demo</span>' : ''}</td><td class="nowrap small">${h.report_type === 'daily' ? 'Daily' : 'Weekly'}</td><td><a href="#/${esc(h.report_type)}/${esc(h.edition_id)}/report" data-anchor="${esc(h.anchor)}">${esc(h.title === 'Watchlist' ? h.body.slice(0, 140) : h.title)}</a></td><td class="small">${esc((h.companies || []).filter((c) => S.companies[c]).map(companyName).join(', '))}</td><td class="small">${esc(h.source)} ${safeUrl(h.url) ? linkOut(h.url, '↗') : ''}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No matching records in the editions available to you.</div>'
    wireOpenInReport(out)
  }
  $('#arcForm').addEventListener('submit', (e) => { e.preventDefault(); run() })
  run()
}

// ================================================================= ADMIN
const ADMIN_TABS = [['editions', 'Editions', 'admin_area'], ['import', 'Import Daily', 'daily_edit'], ['weekly', 'Upload Weekly PDF', 'weekly_edit'], ['taxonomy', 'Companies', 'manage_taxonomy'], ['access', 'Access codes', 'manage_access'], ['analytics', 'Reader analytics', 'view_analytics'], ['audit', 'Audit log', 'view_audit']]
async function renderAdmin(view) {
  const tabs = ADMIN_TABS.filter(([, , p]) => can(p))
  if (!tabs.some(([k]) => k === S.adminTab)) S.adminTab = tabs[0][0]
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Administration</div><h1>Report management</h1><p>Roles: ${S.me.roles.map((r) => `<span class="chip chip-grey">${esc(r.replace('_', ' '))}</span>`).join(' ')}</p></div></div>
    <div class="subnav" role="group">${tabs.map(([k, l]) => `<button type="button" data-a="${k}" aria-pressed="${S.adminTab === k}">${l}</button>`).join('')}</div><div id="adminView"></div>`
  $$('[data-a]', view).forEach((b) => b.addEventListener('click', () => { S.adminTab = b.dataset.a; renderAdmin(view) }))
  const av = $('#adminView')
  try { await ({ editions: adminEditions, import: adminImport, weekly: adminWeekly, taxonomy: adminTaxonomy, access: adminAccess, analytics: adminAnalytics, audit: adminAudit }[S.adminTab])(av) } catch (e) { av.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
}
const STATUS_LABEL = { draft: 'Draft', in_review: 'In review', approved: 'Approved', published: 'Published', placeholder: 'Placeholder' }
async function refreshBoot() { S.boot = await api('/api/bootstrap'); S.cache = {} }

async function adminEditions(av) {
  const { editions: rows } = await api('/api/admin/editions')
  av.innerHTML = `<section class="panel"><h2>Editions</h2><p class="small muted">Readers only ever see the last published version. Editing creates a new draft that must be submitted, approved and published again; the published version stays live meanwhile.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Edition</th><th>Type</th><th>Working copy</th><th>Readers see</th><th>Updated</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${esc(r.type === 'daily' ? fmtDate(r.edition_date, { dow: true }) : r.title)}</b><br><span class="tiny muted">${esc(r.id)}</span></td><td>${r.type === 'daily' ? 'Daily' : 'Weekly'}</td>
      <td><span class="chip ${r.status === 'published' ? 'chip-ok' : r.status === 'placeholder' ? 'chip-demo' : 'chip-grey'}">${STATUS_LABEL[r.status] || esc(r.status)}</span> <span class="tiny muted">v${r.version}</span>${r.is_demo ? ' <span class="chip chip-demo">demo</span>' : ''}</td>
      <td>${r.withdrawn ? '<span class="chip chip-danger">Withdrawn</span>' : r.has_published ? `v${r.published_version}` : '<span class="muted small">Nothing published</span>'}</td>
      <td class="small">${esc(fmtTs(r.updated_at))}</td><td><button class="btn btn-sm" data-open="${esc(r.id)}">Manage</button></td></tr>`).join('')}</tbody></table></div></section>`
  $$('[data-open]', av).forEach((b) => b.addEventListener('click', () => openEditionManager(b.dataset.open, () => adminEditions(av))))
}

async function openEditionManager(id, onDone) {
  const r = await api(`/api/admin/edition/${encodeURIComponent(id)}`)
  const e = r.edition
  const canEd = can(e.type === 'daily' ? 'daily_edit' : 'weekly_edit'), canPub = can(e.type === 'daily' ? 'daily_publish' : 'weekly_publish')
  const actions = []
  if (canEd && e.status === 'draft') actions.push(['submit', 'Submit for approval', 'btn-primary'])
  if (canPub && e.status === 'in_review') actions.push(['approve', 'Approve', 'btn-primary'], ['return', 'Return to draft', ''])
  if (canPub && e.status === 'approved') actions.push(['publish', 'Publish to readers', 'btn-primary'], ['return', 'Return to draft', ''])
  if (canPub && e.published_version && !e.withdrawn) actions.push(['withdraw', 'Withdraw from readers', 'btn-danger'])
  if (canPub && e.withdrawn) actions.push(['restore', 'Restore for readers', ''])
  const m = modal(`<div class="row"><h2 style="font-size:1.2rem">${esc(e.title)} — ${esc(fmtDate(e.edition_date, { dow: true }))}</h2><span class="spacer"></span><button class="btn btn-sm" data-close>Close</button></div>
    <p class="small muted">Working copy: <b>${STATUS_LABEL[e.status]}</b> v${e.version} · Readers see: ${e.withdrawn ? 'withdrawn' : e.published_version ? 'v' + e.published_version : 'nothing'} ${e.submitted_by ? `· submitted by ${esc(e.submitted_by)}` : ''} ${e.approved_by ? `· approved by ${esc(e.approved_by)}` : ''}</p>
    ${r.issues.length ? `<div class="banner banner-err"><span><b>Must fix before publishing:</b><br>${r.issues.map(esc).join('<br>')}</span></div>` : ''}
    <div class="row" style="margin:.8rem 0">${actions.map(([a, l, c]) => `<button class="btn ${c}" data-act="${a}">${l}</button>`).join('')}</div>
    ${canEd ? `<h3>Edit content (JSON)</h3><p class="tiny muted">Correct headlines, company tags, Brief/Insight, links or clusters. Set <code>"ai_reviewed": true</code> on any AI-drafted item after checking it. Saving creates a new draft version.</p>
    <textarea class="input" id="edJson" rows="18" spellcheck="false">${esc(JSON.stringify(e.data, null, 2))}</textarea>
    <div class="row" style="margin-top:.5rem"><input class="input" id="edNote" placeholder="Change note (e.g. corrected company tag)" style="flex:1"><button class="btn btn-primary" id="edSave">Save as new draft</button></div>` : ''}
    <h3>Revision history</h3><div class="table-wrap" style="max-height:220px;overflow:auto"><table class="data"><thead><tr><th>Version</th><th>Action</th><th>By</th><th>When</th><th></th></tr></thead><tbody>
    ${r.revisions.map((v) => `<tr><td>v${v.version}</td><td>${esc(v.action)} <span class="tiny muted">${esc(v.status)}</span></td><td>${esc(v.actor)}</td><td class="small">${esc(fmtTs(v.ts))}</td><td>${canPub && v.status === 'published' && v.version !== e.published_version ? `<button class="btn btn-sm" data-revert="${v.version}">Restore this published version</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`)
  const close = () => { m.remove(); onDone && onDone() }
  $('[data-close]', m).addEventListener('click', close)
  $$('[data-act]', m).forEach((b) => b.addEventListener('click', async () => {
    try {
      const res = await api(`/api/admin/edition/${encodeURIComponent(id)}/${b.dataset.act}`, { method: 'POST', body: {} })
      toast(`${b.textContent} — done.${res.warnings?.length ? ' ' + res.warnings.join(' ') : ''}`)
      await refreshBoot(); m.remove(); openEditionManager(id, onDone)
    } catch (err) { toast(err.message + (err.data?.issues ? ' ' + err.data.issues.join(' ') : ''), 6000) }
  }))
  $$('[data-revert]', m).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Show readers published version v${b.dataset.revert} again?`)) return
    try { await api(`/api/admin/edition/${encodeURIComponent(id)}/revert`, { method: 'POST', body: { version: +b.dataset.revert } }); toast('Readers now see the restored version.'); await refreshBoot(); m.remove(); openEditionManager(id, onDone) } catch (err) { toast(err.message) }
  }))
  $('#edSave', m)?.addEventListener('click', async () => {
    let data
    try { data = JSON.parse($('#edJson', m).value) } catch (err) { return toast('The JSON is not valid: ' + err.message, 6000) }
    try { const res = await api(`/api/admin/edition/${encodeURIComponent(id)}`, { method: 'PUT', body: { data, note: $('#edNote', m).value } }); toast(`Saved as draft v${res.version}.`); await refreshBoot(); m.remove(); openEditionManager(id, onDone) } catch (err) { toast(err.message, 6000) }
  })
}

function previewHtml(p) {
  const d = p.data
  const GL = GROUP_LABEL
  return `<div class="grid g2" style="margin-top:1rem">
    <section class="panel"><h2>Detected</h2><p>Edition date: <b>${p.edition_date ? esc(fmtDate(p.edition_date, { dow: true })) : '<span style="color:var(--danger)">not found</span>'}</b><br><span class="tiny muted">${esc(p.edition_date_source || '')}</span></p>
      <div class="kpis" style="grid-template-columns:repeat(3,1fr)"><div class="kpi"><div class="v">${p.stats.highlights}</div><div class="l">Highlights</div></div><div class="kpi"><div class="v">${p.stats.mmc_table + p.stats.others_table}</div><div class="l">Media records</div></div><div class="kpi"><div class="v">${p.stats.front_page}</div><div class="l">Front-page</div></div></div>
      ${d.takeaways?.length ? `<p class="small">+ ${d.takeaways.length} key takeaway line(s)</p>` : ''}</section>
    <section class="panel"><h2>Checks <span class="chip chip-grey">${p.flags.length}</span></h2><ul class="flags">${p.flags.map((f) => `<li class="${f.level}"><b>${esc(f.where)}</b> — ${esc(f.message)}</li>`).join('') || '<li class="info">No issues found.</li>'}</ul></section></div>
    <section class="panel" style="margin-top:1rem"><h2>Parsed highlights</h2><div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Headline</th><th>Company</th><th>Brief / Insight</th><th>Link</th></tr></thead><tbody>
      ${d.highlights.map((h) => `<tr><td class="small">${esc(GL[h.group])}</td><td><b>${esc(h.headline)}</b> ${h.lang !== 'en' ? `<span class="lang">${LANG[h.lang] || esc(h.lang)}</span>` : ''}<br><span class="tiny muted">${esc(h.publisher || 'publisher not stated')} · ${h.article_date ? esc(fmtDate(h.article_date)) : 'date not stated'}</span></td><td class="small">${esc(h.company_ids.map(companyName).join(', ') || '—')}</td><td class="small">${esc(h.brief.slice(0, 140))}${h.brief.length > 140 ? '…' : ''}<br><i>${esc(h.insight.slice(0, 100))}${h.insight.length > 100 ? '…' : ''}</i></td><td>${safeUrl(h.url) ? '✓' : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">None</td></tr>'}</tbody></table></div>
      ${d.mmc_table.length + d.others_table.length ? `<h3>Media records</h3><div class="table-wrap"><table class="data"><thead><tr><th>Table</th><th>Date</th><th>Headline</th><th>Company</th><th>Media</th></tr></thead><tbody>${[...d.mmc_table.map((r) => ['MMC', r]), ...d.others_table.map((r) => ['Others', r])].map(([t, r]) => `<tr><td>${t}</td><td>${esc(r.date)}</td><td>${esc(r.headline)}</td><td>${r.company_id ? esc(companyName(r.company_id)) : `<span class="chip chip-demo">${esc(r.company_label || 'blank')}</span>`}</td><td>${esc(r.media)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${p.unparsed.length ? `<h3>Lines not recognised (${p.unparsed.length})</h3><pre class="small" style="white-space:pre-wrap;background:var(--surface-2);padding:.6rem;border-radius:8px;max-height:200px;overflow:auto">${esc(p.unparsed.join('\n'))}</pre>` : ''}</section>`
}

function adminImport(av) {
  av.innerHTML = `<section class="panel"><h2>Import a GSC daily report</h2>
    <p class="small muted">Paste the report email body (keep the headings, Brief/Insight lines and tables), or upload the email as .txt, .eml, .html or PDF. You will see a preview with checks before anything is saved. Email headers and distribution lists are discarded. Original wording, languages and links are preserved.</p>
    <div class="row" style="margin-bottom:.6rem"><label class="field">Edition date (optional — read from the report if blank)<input class="input" type="date" id="impDate" value="${esc(S.importDate || '')}"></label>
      <label class="field">Or upload a file<input class="input" type="file" id="impFile" accept=".txt,.eml,.html,.htm,.pdf"></label></div>
    <textarea class="input" id="impText" rows="14" placeholder="A. Key highlights for MMC Group&#10;&#10;1. Headline&#10;Brief: …&#10;Insight: …&#10;&#10;MMC GROUP OF COMPANIES&#10;Date&#9;Headline&#9;Company&#9;Media Title&#10;…"></textarea>
    <div class="row" style="margin-top:.6rem"><button class="btn" id="impPrev">Preview</button><button class="btn btn-primary" id="impSave" disabled>Save as draft</button><span class="small muted" id="impMsg"></span></div></section>
    <div id="impOut"></div>
    <section class="panel" style="margin-top:1rem"><h2>Add the S1 Daily News digest <span class="chip chip-ai">AI-compiled</span></h2>
      <p class="small muted">Upload the S1 digest (PDF or text). Each day's items are added to that day's edition as a separate, labelled section — never mixed into GSC's highlights — and the edition returns to draft for approval. Days without a GSC report are skipped.</p>
      <div class="row"><input class="input" type="file" id="s1File" accept=".pdf,.txt"><button class="btn" id="s1Prev">Preview</button><button class="btn btn-primary" id="s1Save" disabled>Add to editions</button></div>
      <div id="s1Out" style="margin-top:.8rem"></div></section>`
  const s1Send = async (mode) => {
    const f = $('#s1File').files[0]; if (!f) { toast('Choose the S1 file first.'); return null }
    const fd = new FormData(); fd.append('file', f); fd.append('mode', mode)
    return api('/api/admin/daily/digest', { method: 'POST', body: fd, allowError: true })
  }
  $('#s1Prev').addEventListener('click', async () => {
    const r = await s1Send('preview'); if (!r) return
    if (!r.ok) return toast(r.error || 'Preview failed', 5000)
    const p = r.preview
    $('#s1Save').disabled = p.flags.some((f) => f.level === 'error') || !p.plan.some((x) => /^add/.test(x.action))
    $('#s1Out').innerHTML = `<div class="grid g2"><div><h3 style="margin-top:0">${p.stats.items} items over ${plural(p.stats.days, 'day')}</h3><table class="data"><thead><tr><th>Edition</th><th class="num">Items</th><th>Action</th></tr></thead><tbody>${p.plan.map((x) => `<tr><td>${esc(fmtDate(x.date, { dow: true }))}</td><td class="num">${x.items}</td><td class="small">${esc(x.action)}</td></tr>`).join('')}</tbody></table></div>
      <div><h3 style="margin-top:0">Checks</h3><ul class="flags">${p.flags.map((f) => `<li class="${f.level}"><b>${esc(f.where)}</b> — ${esc(f.message)}</li>`).join('') || '<li class="info">No issues found.</li>'}</ul></div></div>`
  })
  $('#s1Save').addEventListener('click', async () => {
    const r = await s1Send('save'); if (!r) return
    if (!r.ok) return toast(r.error || 'Save failed', 6000)
    toast(`S1 items added to ${plural(r.saved.length, 'edition')} as new drafts. Submit them for approval from Editions.`, 6000)
    await refreshBoot(); S.adminTab = 'editions'; renderAdmin($('#view'))
  })
  let last = null
  const send = async (mode, replace = false) => {
    const file = $('#impFile').files[0]
    if (file) {
      const fd = new FormData(); fd.append('file', file); fd.append('mode', mode); fd.append('edition_date', $('#impDate').value); fd.append('replace', String(replace))
      return api('/api/admin/daily/import-file', { method: 'POST', body: fd, allowError: true })
    }
    return api('/api/admin/daily/import', { method: 'POST', body: { text: $('#impText').value, edition_date: $('#impDate').value, mode, replace }, allowError: true })
  }
  $('#impPrev').addEventListener('click', async () => {
    const r = await send('preview')
    if (!r.ok) return toast(r.error || 'Preview failed', 5000)
    last = r
    const blocking = r.preview.flags.some((f) => f.level === 'error')
    $('#impSave').disabled = blocking
    $('#impMsg').innerHTML = blocking ? '<span style="color:var(--danger)">Fix the errors before saving.</span>' : r.existing ? `An edition for this date exists (${esc(STATUS_LABEL[r.existing.status] || r.existing.status)}${r.existing.is_demo ? ', demo content' : ''}${r.existing.identical ? ', identical content' : ''}). Saving replaces its working copy; readers keep the published version until the new one is published.` : 'Will create a new draft edition.'
    $('#impOut').innerHTML = previewHtml(r.preview)
  })
  $('#impSave').addEventListener('click', async () => {
    let r = await send('save')
    if (r.needs_confirmation) { if (!confirm('An edition for this date already exists. Replace its working copy with this import?')) return; r = await send('save', true) }
    if (!r.ok) return toast(r.error || 'Save failed', 6000)
    toast(r.unchanged ? r.message : `Saved as draft ${r.edition_id}. Submit it for approval from Editions.`, 5000)
    S.importDate = ''
    await refreshBoot()
    S.adminTab = 'editions'; renderAdmin($('#view'))
  })
}

function adminWeekly(av) {
  av.innerHTML = `<section class="panel"><h2>Upload a Weekly Brief PDF</h2>
    <p class="small muted">The reporting date and period are read from the PDF's own text, never the upload date. Content is extracted into the MMC weekly template as a <b>draft</b> for review. If the PDF does not match the template, or extraction is not configured, nothing is saved and you will see why.</p>
    <div class="row"><input class="input" type="file" id="wkFile" accept="application/pdf"><button class="btn btn-primary" id="wkGo">Upload and extract</button></div><div id="wkOut" style="margin-top:.8rem"></div></section>`
  $('#wkGo').addEventListener('click', async () => {
    const f = $('#wkFile').files[0]; if (!f) return toast('Choose a PDF first.')
    const fd = new FormData(); fd.append('file', f)
    $('#wkOut').innerHTML = '<p class="muted">Reading the PDF… this can take up to a minute.</p>'
    const r = await api('/api/admin/weekly/upload', { method: 'POST', body: fd, allowError: true })
    $('#wkOut').innerHTML = r.ok ? `<div class="banner banner-info">Draft ${esc(r.edition_id)} created with ${r.items} items (detected: ${esc(r.detected.evidence)}). ${r.warnings.map(esc).join(' ')}</div>` : `<div class="banner banner-err">${esc(r.error)}${r.detected?.evidence ? `<br>Detected: ${esc(r.detected.evidence)}` : ''}</div>`
    if (r.ok) await refreshBoot()
  })
}

async function adminTaxonomy(av) {
  const { companies } = await api('/api/admin/companies')
  const sectors = S.boot.sectors
  av.innerHTML = `<section class="panel"><h2>Company taxonomy</h2><p class="small muted">Aliases map spelling variants to one company. Source labels in reports are always kept as supplied; unmapped labels are flagged, never reassigned. Items marked “to confirm” need GSC confirmation of group membership.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Company</th><th>Group</th><th>Parent</th><th>Sector</th><th>Aliases</th><th></th></tr></thead><tbody>
    ${companies.map((c) => `<tr><td><b>${esc(c.name)}</b><br><span class="tiny muted">${esc(c.id)}</span>${c.confirmed ? '' : ' <span class="chip chip-demo">to confirm</span>'}</td><td>${c.group_id === 'mmc' ? 'MMC' : c.group_id === 'albukhary' ? 'ALBUKHARY' : 'External'}</td><td class="small">${esc(c.parent ? companies.find((x) => x.id === c.parent)?.name || c.parent : '')}</td><td class="small">${esc(sectors.find((s) => s.id === c.sector)?.name || c.sector)}</td><td class="small">${esc(c.aliases.join(', '))}</td><td><button class="btn btn-sm" data-edit="${esc(c.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>
    <button class="btn" id="coAdd" style="margin-top:.6rem">Add company</button></section>`
  const edit = (c) => {
    c = c || { id: '', name: '', group_id: 'mmc', parent: '', sector: '', aliases: [], sort_order: 500, confirmed: 0 }
    const m = modal(`<h2 style="font-size:1.15rem">${c.id ? 'Edit' : 'Add'} company</h2><div class="grid g2" style="margin-top:.8rem">
      <label class="field">ID<input class="input" id="cId" value="${esc(c.id)}" ${c.id ? 'readonly' : ''} placeholder="e.g. mmc_ports"></label><label class="field">Name<input class="input" id="cName" value="${esc(c.name)}"></label>
      <label class="field">Group<select class="input" id="cGroup">${['mmc', 'albukhary', 'external'].map((g) => `<option ${c.group_id === g ? 'selected' : ''} value="${g}">${g}</option>`).join('')}</select></label>
      <label class="field">Parent<select class="input" id="cParent"><option value="">—</option>${companies.map((x) => `<option value="${esc(x.id)}" ${c.parent === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="field">Sector<select class="input" id="cSector"><option value="">—</option>${sectors.map((s) => `<option value="${esc(s.id)}" ${c.sector === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field">Sort order<input class="input" id="cSort" type="number" value="${c.sort_order}"></label></div>
      <label class="field" style="margin-top:.6rem">Aliases (comma separated)<input class="input" id="cAlias" value="${esc(c.aliases.join(', '))}"></label>
      <label class="row small" style="margin-top:.6rem"><input type="checkbox" id="cConf" ${c.confirmed ? 'checked' : ''}> Group membership confirmed with GSC</label>
      <div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="cSave">Save</button><button class="btn" data-x>Cancel</button></div>`)
    $('[data-x]', m).addEventListener('click', () => m.remove())
    $('#cSave', m).addEventListener('click', async () => {
      try {
        await api(`/api/admin/companies/${encodeURIComponent($('#cId', m).value.trim())}`, { method: 'PUT', body: { name: $('#cName', m).value, group_id: $('#cGroup', m).value, parent: $('#cParent', m).value, sector: $('#cSector', m).value, aliases: $('#cAlias', m).value.split(','), sort_order: $('#cSort', m).value, confirmed: $('#cConf', m).checked } })
        m.remove(); toast('Saved.'); await refreshBoot(); S.companies = Object.fromEntries(S.boot.companies.map((x) => [x.id, x])); adminTaxonomy(av)
      } catch (e) { toast(e.message) }
    })
  }
  $$('[data-edit]', av).forEach((b) => b.addEventListener('click', () => edit(companies.find((c) => c.id === b.dataset.edit))))
  $('#coAdd').addEventListener('click', () => edit(null))
}

const ROLE_LABEL = { reader: 'Reader', gsc_editor: 'GSC Editor', gsc_approver: 'GSC Approver / Publisher', mv_editor: 'Maida Vale Editor / Publisher', workspace_admin: 'Workspace Admin', platform_admin: 'Platform Admin' }
async function adminAccess(av) {
  const [{ codes }, { sessions }, { domains }] = await Promise.all([api('/api/admin/codes'), api('/api/admin/sessions'), api('/api/admin/settings/domains')])
  const grantForm = (c = {}) => `<div class="grid g3">
    <div><div class="eyebrow">Roles</div><div class="checks" style="flex-direction:column">${Object.entries(ROLE_LABEL).filter(([r]) => r !== 'platform_admin' || S.me.roles.includes('platform_admin')).map(([r, l]) => `<label><input type="checkbox" name="role" value="${r}" ${(c.roles || ['reader']).includes(r) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
    <div><div class="eyebrow">Company access</div><div class="checks" style="flex-direction:column"><label><input type="checkbox" name="ws" value="mmc" ${(c.workspaces || ['mmc']).includes('mmc') ? 'checked' : ''}> MMC Group</label><label><input type="checkbox" name="ws" value="albukhary" ${(c.workspaces || []).includes('albukhary') ? 'checked' : ''}> ALBUKHARY Group</label></div></div>
    <div><div class="eyebrow">Report types</div><div class="checks" style="flex-direction:column"><label><input type="checkbox" name="rt" value="daily" ${(c.report_types || ['daily', 'weekly']).includes('daily') ? 'checked' : ''}> Daily Brief</label><label><input type="checkbox" name="rt" value="weekly" ${(c.report_types || ['daily', 'weekly']).includes('weekly') ? 'checked' : ''}> Weekly Brief</label></div></div></div>`
  const readGrant = (root) => ({ roles: $$('[name=role]:checked', root).map((x) => x.value), workspaces: $$('[name=ws]:checked', root).map((x) => x.value), report_types: $$('[name=rt]:checked', root).map((x) => x.value) })
  av.innerHTML = `<div class="banner banner-info" style="margin-top:0"><span>Names typed at sign-in are recorded for accountability but are <b>not proof of identity</b>. Use separate codes per audience so they can be rotated or revoked independently. The production identity model is to be agreed with GSC.</span></div>
    <section class="panel" style="margin-top:1rem"><h2>Allowed email domains</h2><p class="small muted">Sign-in needs an email address on one of these domains <b>and</b> a valid access code. Addresses are not verified by email, so this limits who may use a code rather than proving identity.</p>
      <div class="row"><input class="input" id="domList" value="${esc(domains.join(', '))}" style="flex:1;min-width:260px" ${S.me.roles.includes('platform_admin') ? '' : 'readonly'}>${S.me.roles.includes('platform_admin') ? '<button class="btn" id="domSave">Save domains</button>' : ''}</div></section>
    <section class="panel" style="margin-top:1rem"><h2>Create an access code</h2><div id="newGrant">${grantForm()}</div>
      <div class="row" style="margin-top:.8rem"><input class="input" id="newLabel" placeholder="Label, e.g. GSC pilot readers" style="flex:1;min-width:200px"><input class="input" id="newEmail" type="email" placeholder="Personal: only for this email (optional)" style="width:280px" autocomplete="off">${S.me.roles.includes('platform_admin') ? `<input class="input" id="newCustom" placeholder="Chosen code (optional, readers only)" style="width:250px" autocomplete="off">` : ''}<label class="small muted">Expires after <input class="input" id="newDays" type="number" min="0" max="365" value="30" style="width:80px"> days (0 = no expiry)</label><button class="btn btn-primary" id="newGo">Create code</button></div><div id="newOut"></div></section>
    <section class="panel" style="margin-top:1rem"><h2>Access codes</h2><div class="table-wrap"><table class="data"><thead><tr><th>Label</th><th>Roles</th><th>Access</th><th>Code ends</th><th>Last used</th><th class="num">Signed in</th><th></th></tr></thead><tbody>
    ${codes.map((c) => `<tr ${c.active ? '' : 'style="opacity:.55"'}><td><b>${esc(c.label)}</b>${c.bound_email ? `<br><span class="chip chip-mmc" title="Works only with this email">${esc(c.bound_email)}</span>` : ''}<br><span class="tiny muted">by ${esc(c.created_by)} · ${c.expires_at ? 'expires ' + esc(fmtDate(c.expires_at)) : 'no expiry'}</span></td><td class="small">${c.roles.map((r) => esc(ROLE_LABEL[r] || r)).join(', ')}</td><td class="small">${c.workspaces.map((w) => (w === 'mmc' ? 'MMC' : 'ALBUKHARY')).join(' + ')} · ${c.report_types.join(' + ')}</td><td>${c.code_hint ? `<code>…${esc(c.code_hint)}</code>` : '<span class="muted small">chosen code</span>'}</td><td class="small">${c.last_used_at ? esc(fmtTs(c.last_used_at)) : 'never'} (${c.use_count})</td><td class="num">${c.live_sessions}</td>
      <td class="nowrap">${c.active ? `<button class="btn btn-sm" data-c-edit="${esc(c.id)}">Edit</button> <button class="btn btn-sm" data-c-rot="${esc(c.id)}">Rotate</button> <button class="btn btn-sm btn-danger" data-c-rev="${esc(c.id)}">Revoke</button>` : '<span class="chip chip-danger">Revoked</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No codes yet.</td></tr>'}</tbody></table></div></section>
    <section class="panel" style="margin-top:1rem"><h2>Signed-in sessions</h2><div class="table-wrap"><table class="data"><thead><tr><th>Email / name (self-entered)</th><th>Code</th><th>Device</th><th>Last seen</th><th>Expires</th><th></th></tr></thead><tbody>
    ${sessions.map((s) => `<tr><td>${esc(s.email || '—')}<br><span class="tiny muted">${esc(s.name)}</span></td><td class="small">${esc(s.code_label || (s.code_id === 'bootstrap' ? 'Bootstrap admin' : s.code_id))}</td><td class="small">${esc(s.device)}</td><td class="small">${esc(fmtTs(s.last_seen))}</td><td class="small">${esc(fmtTs(s.expires_at))}</td><td><button class="btn btn-sm btn-danger" data-s-rev="${esc(s.id)}">Sign out</button></td></tr>`).join('')}</tbody></table></div></section>`
  const reveal = (code, note) => { $('#newOut').innerHTML = `<div class="banner banner-info"><span>${esc(note)}<br><span class="code-reveal" id="codeVal">${esc(code)}</span> <button class="btn btn-sm" id="cpy">Copy</button></span></div>`; $('#cpy').addEventListener('click', () => navigator.clipboard.writeText(code).then(() => toast('Copied.'))) }
  $('#domSave')?.addEventListener('click', async () => { try { const r = await api('/api/admin/settings/domains', { method: 'PUT', body: { domains: $('#domList').value.split(/[\s,]+/) } }); toast('Allowed domains: ' + r.domains.join(', ')); adminAccess(av) } catch (e) { toast(e.message, 5000) } })
  $('#newGo').addEventListener('click', async () => {
    try { const r = await api('/api/admin/codes', { method: 'POST', body: { label: $('#newLabel').value, custom_code: $('#newCustom')?.value || '', bound_email: $('#newEmail').value, expires_days: $('#newDays').value, ...readGrant($('#newGrant')) } }); await adminAccess(av); reveal(r.code, r.notice) } catch (e) { toast(e.message, 5000) }
  })
  $$('[data-c-rot]', av).forEach((b) => b.addEventListener('click', async () => { if (!confirm('Issue a new code and sign out everyone using the old one?')) return; try { const r = await api(`/api/admin/codes/${b.dataset.cRot}/rotate`, { method: 'POST', body: {} }); await adminAccess(av); reveal(r.code, r.notice) } catch (e) { toast(e.message) } }))
  $$('[data-c-rev]', av).forEach((b) => b.addEventListener('click', async () => { if (!confirm('Revoke this code and sign out everyone using it?')) return; try { await api(`/api/admin/codes/${b.dataset.cRev}/revoke`, { method: 'POST', body: {} }); toast('Revoked.'); adminAccess(av) } catch (e) { toast(e.message) } }))
  $$('[data-s-rev]', av).forEach((b) => b.addEventListener('click', async () => { await api(`/api/admin/sessions/${b.dataset.sRev}/revoke`, { method: 'POST', body: {} }); toast('Signed out.'); adminAccess(av) }))
  $$('[data-c-edit]', av).forEach((b) => b.addEventListener('click', () => {
    const c = codes.find((x) => x.id === b.dataset.cEdit)
    const m = modal(`<h2 style="font-size:1.15rem">Edit access — ${esc(c.label)}</h2><p class="small muted">Changes apply immediately; current holders are signed out and sign in again under the new access.</p>${grantForm(c)}<div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="gSave">Save</button><button class="btn" data-x>Cancel</button></div>`)
    $('[data-x]', m).addEventListener('click', () => m.remove())
    $('#gSave', m).addEventListener('click', async () => { try { await api(`/api/admin/codes/${c.id}`, { method: 'PUT', body: readGrant(m) }); m.remove(); toast('Saved.'); adminAccess(av) } catch (e) { toast(e.message) } })
  }))
}

function dauChart(rows) {
  const days = [...new Set(rows.map((r) => r.day))].sort()
  if (!days.length) return '<p class="muted">No activity yet.</p>'
  const val = (d, t) => rows.find((r) => r.day === d && r.report_type === t)?.readers || 0
  const W = Math.max(360, days.length * 22), H = 200, bottom = 30, top = 14, left = 28
  const max = Math.max(1, ...days.map((d) => val(d, 'daily') + val(d, 'weekly')))
  const sy = (v) => (v / max) * (H - top - bottom), step = (W - left) / days.length, bw = Math.max(6, step - 6)
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily active readers by report type">`
  for (const t of [0, Math.round(max / 2), max]) s += `<line class="grid" x1="${left}" x2="${W}" y1="${H - bottom - sy(t)}" y2="${H - bottom - sy(t)}"/><text x="${left - 5}" y="${H - bottom - sy(t) + 4}" text-anchor="end">${t}</text>`
  days.forEach((d, i) => {
    const a = val(d, 'daily'), b = val(d, 'weekly'), x = left + i * step + 3
    const tip = `${esc(fmtDate(d, { dow: true }))}<br>Daily Brief readers: <b>${a}</b><br>Weekly Brief readers: <b>${b}</b>`
    if (a) s += `<rect x="${x}" y="${H - bottom - sy(a)}" width="${bw}" height="${sy(a)}" fill="var(--s-mmc)" rx="${b ? 0 : 3}" data-tip="${esc(tip)}"/>`
    if (b) s += `<rect x="${x}" y="${H - bottom - sy(a) - sy(b)}" width="${bw}" height="${Math.max(0, sy(b) - 2)}" fill="var(--s-weekly)" rx="3" data-tip="${esc(tip)}"/>`
    if (i % Math.ceil(days.length / 8) === 0) s += `<text x="${x + bw / 2}" y="${H - bottom + 14}" text-anchor="middle">${esc(fmtShort(d))}</text>`
  })
  return s + '</svg>'
}
async function adminAnalytics(av, opts = { days: 30, sample: true }) {
  const a = await api(`/api/admin/analytics?days=${opts.days}&sample=${opts.sample ? 1 : 0}`)
  const split = Object.fromEntries(a.split.map((x) => [x.report_type, x]))
  const devTotal = a.devices.reduce((s, d) => s + d.readers, 0) || 1
  const maxTerm = Math.max(1, ...a.word_cloud.terms.map((t) => t.n))
  const FEAT = { 'tab:summary': 'Executive Summary', 'tab:report': 'Full Report', 'tab:ask': 'Ask tab', 'tab:trends': 'Trends', 'tab:indicators': 'Macro Indicators', 'tab:archive': 'Search Archive', 'tab:watchlist': 'Watchlist', 'tab:admin': 'Admin', ask: 'Questions asked', search: 'Archive searches', export: 'Exports', share: 'Shares', view_mode: 'View-mode switches' }
  av.innerHTML = `${a.includes_sample ? `<div class="banner banner-demo" style="margin-top:0"><span><b>Includes ${a.sample_events.toLocaleString()} sample events</b> generated for the demonstration. They are flagged in the database and can be removed.</span><span class="spacer"></span><button class="btn btn-sm" id="purge">Remove sample data</button></div>` : ''}
    <div class="filterbar"><div class="seg">${[7, 30, 90].map((d) => `<button data-days="${d}" aria-pressed="${opts.days === d}">${d} days</button>`).join('')}</div><label class="small row"><input type="checkbox" id="incSample" ${opts.sample ? 'checked' : ''}> Include sample data</label><span class="small muted">Window ends ${esc(fmtTs(a.anchor))}</span></div>
    <div class="kpis" style="margin-top:1rem">
      <div class="kpi"><div class="v">${a.active_readers}</div><div class="l">Active readers</div><div class="s">last ${a.days} days</div></div>
      <div class="kpi"><div class="v">${a.weekly_active}</div><div class="l">Weekly active readers</div><div class="s">last 7 days</div></div>
      <div class="kpi"><div class="v"><span class="dot dot-mmc"></span> ${split.daily?.readers || 0}</div><div class="l">Daily Brief readers</div><div class="s">${split.daily?.opens || 0} edition opens</div></div>
      <div class="kpi"><div class="v"><span class="dot dot-weekly"></span> ${split.weekly?.readers || 0}</div><div class="l">Weekly Brief readers</div><div class="s">${split.weekly?.opens || 0} edition opens</div></div>
      <div class="kpi"><div class="v">${a.readers_signed_in}</div><div class="l">Names signed in now</div><div class="s">real sessions</div></div>
    </div>
    <div class="grid g-side" style="margin-top:1rem">
      <section class="panel"><h2>Daily active readers</h2><div class="legend"><span><span class="dot dot-mmc"></span>Daily Brief</span><span><span class="dot dot-weekly"></span>Weekly Brief</span></div><div style="overflow-x:auto">${dauChart(a.dau)}</div>
        <details class="related"><summary>Show as table</summary><div class="table-wrap" style="max-height:240px;overflow:auto;margin-top:.4rem"><table class="data"><thead><tr><th>Day</th><th>Type</th><th class="num">Readers</th></tr></thead><tbody>${a.dau.map((r) => `<tr><td>${esc(r.day)}</td><td>${esc(r.report_type || '—')}</td><td class="num">${r.readers}</td></tr>`).join('')}</tbody></table></div></details></section>
      <section class="panel"><h2>Device categories</h2>${barList(a.devices.map((d) => ({ label: `${d.device} (${Math.round((d.readers / devTotal) * 100)}%)`, value: d.readers })))}
        <h3>Most-viewed companies</h3><p class="tiny muted" style="margin-top:-.3rem">From company filter use.</p>${barList(a.companies.slice(0, 8).map((c) => ({ label: c.name, value: c.n, cls: wsOfCompany(c.company) === 'albukhary' ? 'ab' : '' })))}</section>
    </div>
    <div class="grid g2" style="margin-top:1rem">
      <section class="panel"><h2>Most-used features</h2>${barList(a.features.slice(0, 10).map((f) => ({ label: FEAT[f.feature] || f.feature, value: f.n })))}</section>
      <section class="panel"><h2>Search topics</h2><p class="tiny muted" style="margin-top:-.3rem">Only recognised companies, sectors, indicators and topics are counted — raw questions are never stored. Terms with fewer than ${a.word_cloud.min_count} searches are hidden${a.word_cloud.suppressed ? ` (${a.word_cloud.suppressed} hidden)` : ''}.</p>
        <div class="cloud">${a.word_cloud.terms.map((t) => `<span style="font-size:${(0.85 + (t.n / maxTerm) * 1.5).toFixed(2)}rem;opacity:${(0.55 + (t.n / maxTerm) * 0.45).toFixed(2)}" data-tip="${esc(t.term)}: <b>${t.n}</b> searches">${esc(t.term)}</span>`).join('') || '<span class="muted small" style="font-family:var(--font);font-weight:400">Not enough searches yet.</span>'}</div>
        <details class="related"><summary>Show as table</summary><table class="data" style="margin-top:.4rem"><tbody>${a.word_cloud.terms.map((t) => `<tr><td>${esc(t.term)}</td><td class="num">${t.n}</td></tr>`).join('')}</tbody></table></details></section>
    </div>
    <section class="panel" style="margin-top:1rem"><h2>Edition views</h2>${a.edition_views.length ? barList(a.edition_views.map((e) => ({ label: e.edition_id, value: e.n }))) : '<p class="muted small">No real edition opens recorded yet (sample data does not include edition-level views).</p>'}</section>`
  $$('[data-days]', av).forEach((b) => b.addEventListener('click', () => adminAnalytics(av, { ...opts, days: +b.dataset.days })))
  $('#incSample').addEventListener('change', (e) => adminAnalytics(av, { ...opts, sample: e.target.checked }))
  $('#purge')?.addEventListener('click', async () => { if (!confirm('Delete all sample analytics events?')) return; await api('/api/admin/analytics/purge-sample', { method: 'POST', body: {} }); toast('Sample data removed.'); adminAnalytics(av, { ...opts, sample: false }) })
}
async function adminAudit(av) {
  const { audit } = await api('/api/admin/audit')
  av.innerHTML = `<section class="panel"><h2>Audit log</h2><p class="small muted">Sign-ins, failed sign-ins (codes are never logged), access changes, edition workflow, exports, shares and attachment access. Latest 300.</p>
    <div class="table-wrap" style="max-height:560px;overflow:auto"><table class="data"><thead><tr><th>When (UTC)</th><th>Who</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead><tbody>
    ${audit.map((r) => `<tr><td class="nowrap small">${esc(r.ts)}</td><td>${esc(r.actor)}</td><td><span class="chip ${/failed|forbidden|revoke/.test(r.action) ? 'chip-danger' : 'chip-grey'}">${esc(r.action)}</span></td><td class="small">${esc(r.target)}</td><td class="small">${esc(r.detail)}</td></tr>`).join('')}</tbody></table></div></section>`
}

boot().catch((e) => { console.error(e); $('#view').innerHTML = `<div class="banner banner-err">Could not load the Brief: ${esc(e.message)}</div>` })
