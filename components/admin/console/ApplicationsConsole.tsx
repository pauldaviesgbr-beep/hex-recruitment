'use client'

// APPLICATIONS (admin round 3, 8 Dec 2026).
//
// One persistent console under app/admin/applications/layout.tsx, so opening
// the application panel (/admin/applications/<id>) never reloads the list.
// Built on the Jobs and Users pieces.
//
// THE ADDRESS IS THE STATE: view, filters, sort and page are query parameters.
// THE COUNTS COME FROM THE LIST'S OWN PASS (api/admin/applications,
// lib/adminApplications). "Not opened since 1 Oct" is the Overview's own
// unopenedSinceOct(), so it is the menu badge's number.
//
// ADMIN LOOKS AND EXPORTS. There is no status change anywhere on this page:
// moving an application stays the employer's job. The bulk bar copies emails
// and exports, and nothing else.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, Columns3, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  FileText, SlidersHorizontal, ArrowUpDown, Link2, Copy, Users as UsersIcon, Briefcase,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, useDismiss, consoleStyles as c } from './ui'
import u from './users.module.css'
import j from './jobs.module.css'
import a from './applications.module.css'
import { roleFromTitle } from '@/lib/jobTitle'

type View = 'all' | 'not-opened' | 'not-opened-since-oct' | 'opened' | 'withdrawn' | 'erased' | 'test'
type Source = 'goldenkeys' | 'host' | 'employer' | 'imported'
type Badge = 'waiting' | 'opened' | 'reviewing' | 'withdrawn' | 'erased' | 'other'
interface Row {
  id: string; candidateId: string | null; erased: boolean; name: string | null; email: string | null
  hasCv: boolean; cvUrl: string | null; test: boolean; jobId: string; title: string | null; company: string | null
  source: Source; appliedAt: string; viewedAt: string | null; status: string | null; badge: Badge; badgeText: string
  waitDays: number | null
}
interface ListRes {
  view: View; rows: Row[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<View, number>
  options: { employers: string[]; sources: Source[]; statuses: Badge[] }
}
interface Line { key: string; title: string; at: string | null; note: string | null; amber?: boolean; faint?: boolean }
interface Detail {
  application: Row
  coverLetter: string | null
  cvSignedUrl: string | null
  timeline: Line[]
  candidate: { completeness: number | null; hasCv: boolean; hasPhoto: boolean; applied: number; heardBack: number } | null
  advert: { id: string; state: 'live' | 'archived' | 'filled'; reason: string | null; applications: number; notOpenedSinceOct: number; notOpenedBeforeOct: number; lastOpened: string | null; test: boolean } | null
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'not-opened', label: 'Not opened' },
  { key: 'not-opened-since-oct', label: 'Not opened since 1 Oct' },
  { key: 'opened', label: 'Opened' },
  { key: 'withdrawn', label: 'Withdrawn' },
  { key: 'erased', label: 'Erased candidates' },
  { key: 'test', label: 'Test accounts' },
]
const LEGACY: Record<string, View> = { 'unopened-since-oct': 'not-opened-since-oct' }
const FILTER_KEYS = ['q', 'employer', 'source', 'applied', 'status'] as const
const APPLIED: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
const STATUS_NAME: Record<string, string> = { waiting: 'Waiting', opened: 'Opened', reviewing: 'Reviewing', withdrawn: 'Withdrawn' }
const SOURCE_LINE: Record<Source, string> = { goldenkeys: 'Imported · Goldenkeys', host: 'Imported · Host', employer: 'Posted by employer', imported: 'Imported by Thrive' }
const SOURCE_NAME: Record<Source, string> = { goldenkeys: 'Goldenkeys', host: 'Host', employer: 'Posted by employer', imported: 'Imported, other' }
const OPTIONAL_COLS = ['applied', 'opened', 'status'] as const
type Col = typeof OPTIONAL_COLS[number]
const COL_LABEL: Record<Col, string> = { applied: 'Applied', opened: 'Employer opened', status: 'Status' }
const FOOTER_NOTE = 'Opened means the employer loaded their applicant list with this application in it.'
const isNotOpened = (v: View) => v === 'not-opened' || v === 'not-opened-since-oct'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dayWord = (n: number) => plural(n, 'day')

function StatusBadge({ r, long }: { r: Pick<Row, 'badge' | 'badgeText' | 'waitDays'>; long?: boolean }) {
  const text = long && r.badge === 'waiting' && r.waitDays !== null ? `Waiting · ${dayWord(r.waitDays)}` : r.badgeText
  const cls = r.badge === 'waiting' ? c.bdgW : r.badge === 'opened' || r.badge === 'reviewing' ? c.bdgOk : undefined
  return <span className={cx(c.bdg, cls)} data-testid="status-badge" data-badge={r.badge}>{text}</span>
}
function Avatar({ r }: { r: Pick<Row, 'erased' | 'name'> }) {
  if (r.erased) return <div className={cx(c.av, a.avErased)} aria-hidden="true">—</div>
  return <div className={c.av} aria-hidden="true">{initials(r.name)}</div>
}
const candName = (r: Pick<Row, 'erased' | 'name'>) => (r.erased ? 'Erased candidate' : r.name || 'No name given')
const candSub = (r: Pick<Row, 'erased' | 'hasCv'>) => (r.erased ? 'Account erased · details removed' : r.hasCv ? 'Candidate · CV' : 'Candidate · no CV')

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
function downloadCsv(rows: Row[], name: string) {
  const head = ['Candidate', 'Email', 'CV', 'Advert', 'Company', 'Source', 'Applied', 'Employer opened', 'Status', 'Days waiting', 'Test account', 'Application id']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(r => [
    candName(r), r.email || '', r.erased ? '' : r.hasCv ? 'yes' : 'no', r.title, r.company, SOURCE_LINE[r.source],
    r.appliedAt ? r.appliedAt.slice(0, 10) : '', r.viewedAt ? r.viewedAt.slice(0, 10) : '', r.badgeText,
    r.waitDays ?? '', r.test ? 'yes' : 'no', r.id,
  ].map(csvCell).join(',')))
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const el = document.createElement('a')
  el.href = URL.createObjectURL(blob)
  el.download = name
  document.body.appendChild(el); el.click(); el.remove()
  setTimeout(() => URL.revokeObjectURL(el.href), 1000)
}

function Dropdown({ label, children, right, buttonClass, testid }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; right?: boolean; buttonClass?: string; testid?: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  return (
    <div className={c.menuWrap} ref={ref}>
      <button type="button" className={buttonClass || cx(c.b, c.bDash, u.addF)} aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid={testid}>{label}</button>
      {open && <div className={cx(u.pop, right && u.popR)} role="menu">{children(close)}</div>}
    </div>
  )
}

interface Toast { text: string; id: number }

export default function ApplicationsConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/applications'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/applications\/([0-9a-f-]{36})/) || [])[1] || null

  // The Overview's old address keeps working: ?filter=unopened-since-oct
  // becomes ?view=not-opened-since-oct, so the address shows the real state.
  useEffect(() => {
    const legacy = LEGACY[sp.get('filter') || '']
    if (!legacy) return
    const p = new URLSearchParams(sp.toString())
    p.delete('filter')
    if (!p.get('view')) p.set('view', legacy)
    router.replace(`${pathname}?${p.toString()}`, { scroll: false })
  }, [sp, pathname, router])

  const view = (VIEWS.some(v => v.key === sp.get('view')) ? sp.get('view') : LEGACY[sp.get('filter') || ''] || 'all') as View
  const qsString = sp.toString()
  const [tick, setTick] = useState(0)
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    p.delete('filter')
    if (!p.get('view')) p.set('view', view)
    p.set('t', String(tick))
    return `/api/admin/applications?${p.toString()}`
  }, [qsString, tick, view])
  const list = useAdminFetch<ListRes>(listUrl)
  const [lastGood, setLastGood] = useState<ListRes | null>(null)
  useEffect(() => { if (list.state === 'ok') setLastGood(list.data) }, [list])
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString())
    p.delete('filter')
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    const base = openId ? `/admin/applications/${openId}` : '/admin/applications'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openApp = (id: string) => router.push(`/admin/applications/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeApp = useCallback(() => router.push(`/admin/applications${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

  const [q, setQ] = useState(sp.get('q') || '')
  useEffect(() => { setQ(sp.get('q') || '') }, [sp])
  useEffect(() => {
    const cur = sp.get('q') || ''
    if (q === cur) return
    const t = setTimeout(() => go({ q: q || null }), 300)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── selection, highlight, columns ───────────────────────────────────────
  const [selected, setSelected] = useState<Map<string, Row>>(new Map())
  const filterKey = FILTER_KEYS.map(k => sp.get(k) || '').join('|') + view
  useEffect(() => { setSelected(new Map()) }, [filterKey])
  const [hi, setHi] = useState(-1)
  useEffect(() => { setHi(-1) }, [qsString])
  const [cols, setCols] = useState<Record<Col, boolean>>({ applied: true, opened: true, status: true })
  const [phoneFilters, setPhoneFilters] = useState(false)
  const rows = data?.rows || []
  const toggle = (r: Row) => setSelected(m => { const n = new Map(m); n.has(r.id) ? n.delete(r.id) : n.set(r.id, r); return n })
  const allOnPage = rows.length > 0 && rows.every(r => selected.has(r.id))
  const someOnPage = !allOnPage && rows.some(r => selected.has(r.id))
  const togglePage = () => setSelected(m => {
    const n = new Map(m)
    if (allOnPage) rows.forEach(r => n.delete(r.id)); else rows.forEach(r => n.set(r.id, r))
    return n
  })

  // ── toast, copy, export ──────────────────────────────────────────────────
  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 8000)
    return () => clearTimeout(t)
  }, [toast])
  const say = useCallback((text: string) => setToast({ text, id: Date.now() }), [])

  const copyEmails = async () => {
    const picked = Array.from(selected.values())
    const erased = picked.filter(r => r.erased).length
    const emails = Array.from(new Set(picked.filter(r => !r.erased && r.email).map(r => r.email as string)))
    const noEmail = picked.filter(r => !r.erased && !r.email).length
    const tail = [
      erased ? `${plural(erased, 'erased candidate')} ${erased === 1 ? 'has' : 'have'} no email` : '',
      noEmail ? `${noEmail} with no email on file` : '',
    ].filter(Boolean).join(' · ')
    if (!emails.length) { say(`Nothing copied${tail ? `: ${tail}` : ''}.`); return }
    try {
      await navigator.clipboard.writeText(emails.join(', '))
      say(`${plural(emails.length, 'email')} copied${tail ? ` · ${tail}` : ''}`)
    } catch { say('Copying isn’t allowed here, so nothing was copied.') }
  }
  // The CV is signed by the server. The tab is opened first, inside the click,
  // so a pop-up blocker allows it; it is closed again if signing fails.
  const openCv = async (appId: string) => {
    const w = window.open('about:blank', '_blank')
    const r = await fetch(`/api/admin/applications?appId=${appId}&cv=1`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (r && r.ok && res?.url) { if (w) w.location.href = res.url; else window.location.href = res.url }
    else { w?.close(); say('The CV couldn’t be opened.') }
  }
  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`/api/admin/applications?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { say('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(res.rows, `thrive-applications-${view}.csv`)
  }

  // ── keys: J/K move, X ticks, Enter opens, Esc closes ─────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (openId) { if (e.key === 'Escape') closeApp(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (k === 'x' && hi >= 0) { e.preventDefault(); toggle(rows[hi]) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openApp(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('employer')) chips.push({ key: 'employer', label: `Employer: ${sp.get('employer')}` })
  if (sp.get('source')) chips.push({ key: 'source', label: `Source: ${SOURCE_NAME[sp.get('source') as Source] || sp.get('source')}` })
  if (sp.get('applied')) chips.push({ key: 'applied', label: `Applied: ${APPLIED[sp.get('applied') as string] || sp.get('applied')}` })
  if (sp.get('status')) chips.push({ key: 'status', label: `Status: ${STATUS_NAME[sp.get('status') as string] || sp.get('status')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, employer: null, source: null, applied: null, status: null }) }
  const opts = data?.options
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.length ? items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)
        : <button type="button" disabled>Nothing to choose in this view</button>}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('employer', 'Employer', (opts?.employers || []).map(x => [x, x]))}
      {menu('source', 'Source', (opts?.sources || []).map(x => [x, SOURCE_NAME[x]]))}
      {menu('applied', 'Applied', Object.entries(APPLIED))}
      {menu('status', 'Status', (opts?.statuses || []).filter(x => STATUS_NAME[x]).map(x => [x, STATUS_NAME[x]]))}
    </>
  )

  const defaultSort = 'applied'
  const sortBy = (key: string) => {
    const cur = sp.get('sort') || defaultSort
    const dir = cur === key && sp.get('dir') !== 'asc' ? 'asc' : 'desc'
    go({ sort: key, dir })
  }
  const thSort = (key: string, label: string) => (
    <th aria-sort={(sp.get('sort') || defaultSort) === key ? (sp.get('dir') === 'asc' || (!sp.get('dir') && isNotOpened(view) && key === 'applied') ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={u.thBtn} onClick={() => sortBy(key)}>{label}<ArrowUpDown size={11} /></button>
    </th>
  )

  const counts = list.state === 'error' ? null : data?.counts || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[0]
  const rowMenu = (r: Row) => (
    <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />} testid="row-menu">{close => (<>
      {r.candidateId
        ? <button type="button" onClick={() => { close(); router.push(`/admin/users/${r.candidateId}`) }}>Open candidate</button>
        : <button type="button" disabled>Open candidate · account erased</button>}
      <button type="button" onClick={() => { close(); router.push(`/admin/jobs/${r.jobId}`) }}>Open advert</button>
      {r.cvUrl && <button type="button" onClick={() => { close(); openCv(r.id) }}>View CV</button>}
    </>)}</Dropdown>
  )
  const sourceLine = (s: Source) => <span className={s === 'employer' ? j.srcEmp : j.srcImp}>{SOURCE_LINE[s]}</span>
  const openedCell = (r: Row) => r.viewedAt
    ? <span>{shortDate(r.viewedAt)}</span>
    : r.waitDays !== null ? <span className={c.amberTx}>Not opened · {dayWord(r.waitDays)}</span>
    : <span className={c.faint}>Not opened</span>

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Applications</h1>
          <p data-testid="apps-sub">{counts ? `${plural(counts.all, 'application')} · test accounts left out` : list.state === 'error' ? 'The count didn’t load' : ' '}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO)} onClick={exportAll} disabled={list.state !== 'ok'}><Download size={15} strokeWidth={1.8} /> Export CSV</button>
        </div>
      </div>

      {counts && (
        <div className={u.views}>
          <div className={cx(c.seg, u.segDesk)} role="tablist" aria-label="Saved views">
            {VIEWS.map(v => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={cx(c.segBtn, view === v.key && c.segOn)}
                onClick={() => go({ view: v.key, sort: null, dir: null })} data-testid={`view-${v.key}`}>
                {v.label}<b data-testid={`count-${v.key}`}>{counts[v.key]}</b>
              </button>
            ))}
          </div>
          <div className={u.viewMenu}>
            <Dropdown label={<>{curView.label} · {counts[view]} <ChevronDown size={14} /></>} buttonClass={cx(c.b, c.bO)} testid="view-menu">{close => (<>
              {VIEWS.map(v => <button type="button" key={v.key} aria-checked={view === v.key} role="menuitemradio" onClick={() => { close(); go({ view: v.key, sort: null, dir: null }) }}>{v.label} · {counts[v.key]}</button>)}
            </>)}</Dropdown>
          </div>
        </div>
      )}

      <section className={c.cd}>
        <div className={u.tb}>
          <label className={u.search}>
            <Search size={15} strokeWidth={1.8} />
            <input type="search" placeholder="Search candidate or advert" value={q} onChange={e => setQ(e.target.value)} aria-label="Search candidate or advert" data-testid="apps-search" />
          </label>
          <button type="button" className={cx(c.b, c.bO, u.filtersBtn)} onClick={() => setPhoneFilters(f => !f)} aria-expanded={phoneFilters}>
            <SlidersHorizontal size={15} strokeWidth={1.8} /> Filters{chips.length ? ` ${chips.length}` : ''}
          </button>
          {chips.map(ch => (
            <button key={ch.key} type="button" className={u.chip} onClick={() => go({ [ch.key]: null })} aria-label={`Remove ${ch.label}`} data-testid={`chip-${ch.key}`}>
              {ch.label}<X size={13} />
            </button>
          ))}
          <span className={u.tbWide} style={{ display: 'contents' }}>{filterMenus}</span>
          {anyFilter && <button type="button" className={cx(c.b, c.bGh)} onClick={resetFilters}>Reset</button>}
          <div className={cx(u.tbR, u.tbWide, u.colsWrap)}>
            <Dropdown right buttonClass={cx(c.b, c.bO)} label={<><Columns3 size={15} strokeWidth={1.8} /> Columns</>}>{() => (<>
              {OPTIONAL_COLS.map(k => (
                <label key={k} className={u.popL}><input type="checkbox" className={u.cb} checked={cols[k]} onChange={() => setCols(cc => ({ ...cc, [k]: !cc[k] }))} />{COL_LABEL[k]}</label>
              ))}
            </>)}</Dropdown>
          </div>
          {phoneFilters && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>{filterMenus}</div>}
        </div>
        <div className={cx(u.addr, j.addr)} data-testid="apps-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/applications<b>{listQs ? `?${listQs}` : ''}</b></code></div>

        {list.state === 'error' && <Failed what="The applications" onRetry={list.retry} body="Nothing was read, so no applications and no counts are shown. That doesn’t mean there are none." />}
        {list.state === 'loading' && !lastGood && <Skeleton lines={8} height={16} />}
        {data && list.state !== 'error' && (data.total === 0
          ? (anyFilter
            ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title="No applications match these filters"
                body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters}>Reset filters</button>} />
            : <EmptyView view={view} />)
          : (
            <>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, j.jt)} data-testid="apps-table">
                  <thead><tr>
                    <th className={u.cbCell}><input type="checkbox" className={u.cb} checked={allOnPage} ref={el => { if (el) el.indeterminate = someOnPage }} onChange={togglePage} aria-label="Select every application on this page" /></th>
                    {thSort('candidate', 'Candidate')}
                    <th>Advert</th>
                    {cols.applied && thSort('applied', 'Applied')}
                    {cols.opened && thSort('opened', 'Employer opened')}
                    {cols.status && <th>Status</th>}
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className={cx(u.row, selected.has(r.id) && u.rowOn, hi === i && u.rowHi)} onClick={() => openApp(r.id)} data-testid="app-row" data-app-id={r.id}>
                        <td className={u.cbCell} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(r.id)} onChange={() => toggle(r)} aria-label={`Select ${candName(r)}`} /></td>
                        <td>
                          <div className={c.who}>
                            <Avatar r={r} />
                            <div className={a.cand}>
                              <b className={r.erased ? c.faint : undefined}>{candName(r)}{r.test && <span className={c.prop}>TEST</span>}</b>
                              <span>{candSub(r)}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className={j.advert} title={`${r.title || ''} · ${r.company || ''}`}>
                            <b>{roleFromTitle(r.title) || <span className={c.faint}>Untitled advert</span>}</b>
                            <span>{r.company || 'Unknown company'}</span>
                            {sourceLine(r.source)}
                          </div>
                        </td>
                        {cols.applied && <td>{shortDate(r.appliedAt)}</td>}
                        {cols.opened && <td>{openedCell(r)}</td>}
                        {cols.status && <td><StatusBadge r={r} /></td>}
                        <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="apps-cards">
                <div className={j.cardHead}>
                  <label className={u.cardCb}><input type="checkbox" className={u.cb} checked={allOnPage} ref={el => { if (el) el.indeterminate = someOnPage }} onChange={togglePage} aria-label="Select every application on this page" /></label>
                  <span>{plural(data.total, 'application')}</span>
                  <Dropdown right buttonClass={cx(c.b, c.bGh)} label={<>{(sp.get('sort') || 'applied') === 'applied' ? ((sp.get('dir') || (isNotOpened(view) ? 'asc' : 'desc')) === 'asc' ? 'Longest wait' : 'Newest') : sp.get('sort') === 'opened' ? 'Recently opened' : 'By name'} <ChevronDown size={14} /></>}>{close => (<>
                    <button type="button" onClick={() => { close(); go({ sort: 'applied', dir: 'desc' }) }}>Newest</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'applied', dir: 'asc' }) }}>Longest wait</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'opened', dir: 'desc' }) }}>Recently opened</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'candidate', dir: 'asc' }) }}>By name</button>
                  </>)}</Dropdown>
                </div>
                {rows.map(r => (
                  <div key={r.id} className={cx(u.card, selected.has(r.id) && u.rowOn)} onClick={() => openApp(r.id)} data-testid="app-card">
                    <label className={u.cardCb} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(r.id)} onChange={() => toggle(r)} aria-label={`Select ${candName(r)}`} /></label>
                    <div className={u.tx}>
                      <b className={r.erased ? c.faint : undefined}>{candName(r)}{r.test && <span className={c.prop}>TEST</span>}</b>
                      <span className={u.l} title={r.title || undefined}>{roleFromTitle(r.title) || 'Untitled advert'} · {r.company || 'Unknown company'}</span>
                      <span className={u.l}>
                        Applied {shortDate(r.appliedAt)} · {r.viewedAt ? `opened ${shortDate(r.viewedAt)}` : r.waitDays !== null ? <span className={c.amberTx}>not opened · {dayWord(r.waitDays)}</span> : 'not opened'}
                        {r.badge !== 'waiting' && r.badge !== 'opened' ? ` · ${r.badgeText}` : ''}
                      </span>
                    </div>
                    <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                  </div>
                ))}
              </div>
              <div className={c.tf}>
                <span data-testid="apps-selected"><b>{selected.size}</b> of <b data-testid="apps-total">{data.total}</b> selected<span className={j.footNote}><span className={j.sep}> · </span>{FOOTER_NOTE}</span></span>
                <div className={c.r}>
                  <span>Page <b data-testid="apps-page">{data.page}</b> of <b>{data.totalPages}</b></span>
                  <span className={u.pager}>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page" data-testid="next-page"><ChevronRight size={16} /></button>
                  </span>
                </div>
              </div>
            </>
          ))}
      </section>

      <div className={c.keys} data-testid="keys-row">
        <span><kbd className={c.kbd}>J</kbd><kbd className={c.kbd}>K</kbd> move</span>
        <span><kbd className={c.kbd}>X</kbd> tick</span>
        <span><kbd className={c.kbd}>Enter</kbd> open</span>
        <span><kbd className={c.kbd}>Esc</kbd> close</span>
      </div>

      {selected.size > 0 && !openId && (
        <div className={u.bulk} role="toolbar" aria-label="Selected applications" data-testid="bulk-bar">
          <span className={u.bulkN}>{selected.size}</span>
          <span className={u.bulkTx}>selected</span>
          <button type="button" onClick={copyEmails} data-testid="bulk-copy"><Copy size={15} /> <span className={u.bulkLong}>Copy candidate emails</span><span className={u.bulkShort}>Emails</span></button>
          <button type="button" onClick={() => downloadCsv(Array.from(selected.values()), 'thrive-applications-selected.csv')}><Download size={15} /> <span className={u.bulkLong}>Export CSV</span><span className={u.bulkShort}>CSV</span></button>
          <button type="button" className={u.bulkX} onClick={() => setSelected(new Map())} aria-label="Clear selection"><X size={16} /></button>
        </div>
      )}

      {toast && !openId && (
        <div className={c.toast} role="status" style={selected.size > 0 ? { bottom: 'calc(84px + var(--consent-h, 0px))' } : undefined} data-testid="toast">
          <span>{toast.text}</span>
        </div>
      )}

      {openId && <AppPanel id={openId} onClose={closeApp} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const text: Record<View, [string, string]> = {
    all: ['No applications yet', 'Applications appear here when a candidate applies to an advert.'],
    'not-opened': ['Every application has been opened', 'An application appears here while the employer hasn’t loaded their applicant list with it in. Erased candidates are left out: nobody is waiting on them.'],
    'not-opened-since-oct': ['Every application since 1 Oct has been opened', 'An application appears here while the employer hasn’t loaded their applicant list with it in. This is the Overview’s number and the menu badge.'],
    opened: ['No application has been opened yet', 'An application appears here once the employer loads their applicant list with it in.'],
    withdrawn: ['No withdrawn applications', 'An application appears here when the candidate withdraws it.'],
    erased: ['No erased candidates', 'An application stays here, with no name, when the candidate erases their account.'],
    test: ['No test-account applications', 'Applications by or to accounts flagged as ours appear here.'],
  }
  return <Empty icon={<FileText size={20} strokeWidth={1.8} />} title={text[view][0]} body={text[view][1]} />
}

// ── the application panel ──────────────────────────────────────────────────

const when = (iso: string) => {
  const d = new Date(iso)
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

function AppPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter()
  const r = useAdminFetch<Detail>(`/api/admin/applications?appId=${id}`)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [id])
  const d = r.state === 'ok' ? r.data : null
  const ap = d?.application
  const adv = d?.advert
  const cand = d?.candidate

  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={u.panel} role="dialog" aria-modal="true" aria-labelledby="app-title" data-testid="app-panel">
        <div className={u.pHead}>
          {ap ? <Avatar r={ap} /> : <div className={c.av} aria-hidden="true" />}
          <div className={u.tx}>
            <h2 id="app-title">{ap ? candName(ap) : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p>{ap ? `applied for ${roleFromTitle(ap.title) || 'an untitled advert'} · ${ap.company || 'Unknown company'}` : ' '}</p>
            {ap && <div className={u.badges}><StatusBadge r={ap} long /><span className={cx(c.bdg, c.bdgNd)}>{SOURCE_LINE[ap.source]}</span>{ap.test && <span className={c.bdg}>Test account</span>}</div>}
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This application" onRetry={r.retry} />}
        {d && ap && (
          <>
            <div className={u.pBody}>
              <div className={u.blk}>
                <h4>Timeline</h4>
                <div className={a.tl} data-testid="timeline">
                  {d.timeline.map(l => (
                    <div key={l.key} className={cx(a.tlRow, l.amber && a.tlAmber, l.faint && a.tlFaint)}>
                      <b>{l.title}</b>
                      {(l.at || l.note) && <span>{l.at ? when(l.at) : l.note}</span>}
                    </div>
                  ))}
                </div>
              </div>
              {!ap.erased && (
                <div className={u.blk} data-testid="cover-letter">
                  <h4>Their cover letter</h4>
                  {d.coverLetter
                    ? <p className={a.letter}>{d.coverLetter}</p>
                    : <p className={c.note} style={{ margin: 0 }}>No cover letter with this application</p>}
                </div>
              )}
              {cand && (
                <div className={u.blk}>
                  <h4>The candidate</h4>
                  <div className={u.kvRow}><span>Profile</span><span>{cand.completeness === null ? <span className={c.faint}>No profile</span> : `${cand.completeness}%`} · {cand.hasCv ? 'CV' : 'no CV'} · {cand.hasPhoto ? 'photo' : 'no photo'}</span></div>
                  <div className={u.kvRow}><span>Applied in total</span><span>{plural(cand.applied, 'job')}</span></div>
                  <div className={u.kvRow}><span>Heard back</span><span className={cand.heardBack === 0 ? c.amberTx : undefined}>{cand.heardBack} of {cand.applied}</span></div>
                </div>
              )}
              {adv && (
                <div className={u.blk}>
                  <h4>The advert</h4>
                  <div className={u.kvRow}><span>Status</span><span>{adv.state === 'live' ? 'Live' : adv.state === 'filled' ? 'Filled' : `Archived${adv.reason ? ` · ${adv.reason}` : ''}`}</span></div>
                  <div className={u.kvRow}><span>Applications</span><span data-testid="advert-apps">
                    {adv.test ? <span className={c.faint}>Test account advert</span> : <>
                      {adv.applications}
                      {adv.notOpenedSinceOct > 0 && <> · <span className={c.amberTx}>{adv.notOpenedSinceOct} not opened since 1 Oct</span></>}
                      {adv.notOpenedBeforeOct > 0 && <> · {adv.notOpenedBeforeOct} not opened, before 1 Oct</>}
                      {adv.applications > 0 && !adv.notOpenedSinceOct && !adv.notOpenedBeforeOct && ' · all opened'}
                    </>}
                  </span></div>
                  <div className={u.kvRow}><span>Last opened an application</span>{adv.lastOpened ? <span>{shortDate(adv.lastOpened)}</span> : <span className={c.faint}>Never</span>}</div>
                </div>
              )}
            </div>
            <div className={u.pFoot}>
              <button type="button" className={cx(c.b, c.bO)} disabled={!ap.candidateId} onClick={() => ap.candidateId && router.push(`/admin/users/${ap.candidateId}`)} data-testid="panel-candidate"><UsersIcon size={15} /> Open candidate</button>
              <button type="button" className={cx(c.b, c.bO)} onClick={() => router.push(`/admin/jobs/${ap.jobId}`)} data-testid="panel-advert"><Briefcase size={15} /> Open advert</button>
              <span className={u.sp} />
              {d.cvSignedUrl
                ? <a className={cx(c.b, c.bP)} href={d.cvSignedUrl} target="_blank" rel="noopener noreferrer" data-testid="panel-cv"><FileText size={15} /> View CV</a>
                : <button type="button" className={cx(c.b, c.bP)} disabled data-testid="panel-cv">{ap.cvUrl ? 'CV couldn’t be opened' : ap.hasCv ? 'CV built on Thrive' : 'No CV'}</button>}
            </div>
          </>
        )}
      </aside>
    </>
  )
}
