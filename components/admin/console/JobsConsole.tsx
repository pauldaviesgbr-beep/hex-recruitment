'use client'

// JOBS (admin round 2, 8 Dec 2026).
//
// One persistent console under app/admin/jobs/layout.tsx, so opening the
// advert panel (/admin/jobs/<id>) never reloads the list behind it. Built on
// round 1's pieces (the Users console is the template).
//
// THE ADDRESS IS THE STATE: view, filters, sort and page are query parameters.
// THE COUNTS COME FROM THE LIST'S OWN PASS (api/admin/jobs, lib/adminJobs).
//
// THE ACTIONS ARE FEW ON PURPOSE (Paul, 8 Dec 2026):
//   · Archive, with a reason, singly or in bulk, then a 10-second Undo that
//     writes each advert's previous state back exactly;
//   · Mark filled, one advert at a time, recording WHO was hired through
//     Thrive. It never changes the application and notifies nobody;
//   · Restore, on an archived advert.
// No Feature (it was the employer's own "Urgent" tag), no bulk Mark filled,
// and no expiry: adverts never expire.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, Columns3, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  Briefcase, SlidersHorizontal, ArrowUpDown, Command, Archive, ExternalLink, RotateCcw, Link2,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, useDismiss, consoleStyles as c } from './ui'
import u from './users.module.css'
import j from './jobs.module.css'
import { roleFromTitle } from '@/lib/jobTitle'

type View = 'all' | 'live' | 'employers' | 'imported' | 'notopened' | 'archived' | 'filled' | 'test'
type Source = 'goldenkeys' | 'host' | 'employer' | 'imported'
type State = 'live' | 'archived' | 'filled'
interface Row {
  id: string; title: string | null; company: string | null; location: string | null; postedAt: string | null
  source: Source; state: State; status: string | null; reason: string | null; views: number
  applications: number; notOpened: number; oldestUnopened: string | null; sub: { text: string; amber: boolean }
  sector: string | null; test: boolean
}
interface ListRes {
  rows: Row[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<View, number>; unopened: { inList: number; all: number }
  options: { companies: string[]; sources: Source[]; locations: string[]; sectors: string[] }
}
interface Applicant { id: string; candidateId: string | null; name: string | null; erased: boolean; appliedAt: string; openedAt: string | null; status: string | null; hasCv: boolean; test: boolean }
interface JobEvent { id: string; from_status: string | null; to_status: string | null; archive_reason: string | null; archive_note: string | null; occurred_at: string; hiredName: string | null }
interface Detail {
  job: Row & { pay: string; type: string | null; onBoardSince: string | null; lastApplied: string | null; hiredName: string | null; historyStarts: string | null }
  applications: Applicant[]
  events: JobEvent[]
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'employers', label: 'From employers' },
  { key: 'imported', label: 'Imported by Thrive' },
  { key: 'notopened', label: 'Not opened since 1 Oct' },
  { key: 'archived', label: 'Archived' },
  { key: 'filled', label: 'Filled' },
  { key: 'test', label: 'Test accounts' },
]
const FILTER_KEYS = ['q', 'company', 'source', 'location', 'posted', 'sector'] as const
const POSTED: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
const SOURCE_LINE: Record<Source, string> = { goldenkeys: 'Imported · Goldenkeys', host: 'Imported · Host', employer: 'Posted by employer', imported: 'Imported by Thrive' }
const SOURCE_NAME: Record<Source, string> = { goldenkeys: 'Goldenkeys', host: 'Host', employer: 'Posted by employer', imported: 'Imported, other' }
const SOURCE_LONG: Record<Source, string> = { goldenkeys: 'Goldenkeys weekly feed', host: 'Host import (by hand)', employer: 'Posted by the employer', imported: 'Imported by Thrive' }
const REASONS: { key: string; label: string; hint?: string }[] = [
  { key: 'gone_at_source', label: 'Listing gone at source', hint: 'Goldenkeys or Host no longer list it' },
  { key: 'employer_closed', label: 'Employer closed it' },
  { key: 'hired_elsewhere', label: 'Hired elsewhere', hint: 'Filled, but not through Thrive' },
  { key: 'other', label: 'Other', hint: 'Add a short note' },
]
const REASON_LABEL: Record<string, string> = Object.fromEntries(REASONS.map(r => [r.key, r.label]))
const OPTIONAL_COLS = ['location', 'posted', 'applications', 'views', 'status'] as const
type Col = typeof OPTIONAL_COLS[number]
const COL_LABEL: Record<Col, string> = { location: 'Location', posted: 'Posted', applications: 'Applications', views: 'Views', status: 'Status' }
const FOOTER_NOTE = 'Adverts never expire. They leave the board when the source drops them or you archive them.'

/** "6 days ago", "2 weeks ago", "4 months ago". */
function ago(iso: string | null): string {
  if (!iso) return ''
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000)
  if (d <= 0) return 'today'
  if (d === 1) return 'yesterday'
  if (d < 14) return `${d} days ago`
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`
  if (d < 730) return `${Math.floor(d / 30.4)} months ago`
  return `${Math.floor(d / 365)} years ago`
}
const days = (iso: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000)) : 0)

function StateBadge({ state }: { state: State }) {
  if (state === 'live') return <span className={cx(c.bdg, c.bdgOk)}>Live</span>
  if (state === 'filled') return <span className={cx(c.bdg, j.bdgFilled)}>Filled</span>
  return <span className={c.bdg}>Archived</span>
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
function downloadCsv(rows: Row[], name: string) {
  const head = ['Title', 'Company', 'Source', 'Location', 'Posted', 'Status', 'Archive reason', 'Applications', 'Not opened since 1 Oct', 'Views', 'Sector', 'Test account', 'Advert id']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(r => [
    r.title, r.company, SOURCE_LINE[r.source], r.location, r.postedAt ? r.postedAt.slice(0, 10) : '',
    r.state === 'live' ? 'Live' : r.state === 'filled' ? 'Filled' : 'Archived', r.reason || '',
    r.applications, r.notOpened, r.views, r.sector || '', r.test ? 'yes' : 'no', r.id,
  ].map(csvCell).join(',')))
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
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

interface Toast { text: string; undo?: () => Promise<void>; id: number }
type Dialog =
  | { kind: 'archive'; jobs: { id: string; title: string | null }[] }
  | { kind: 'fill'; job: { id: string; title: string | null } }
  | { kind: 'restore'; job: { id: string; title: string | null; reason: string | null } }
  | null

export default function JobsConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/jobs'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/jobs\/([0-9a-f-]{36})/) || [])[1] || null

  const view = (VIEWS.some(v => v.key === sp.get('view')) ? sp.get('view') : 'live') as View
  const qsString = sp.toString()
  const [tick, setTick] = useState(0)
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    if (!p.get('view')) p.set('view', 'live')
    p.set('t', String(tick))
    return `/api/admin/jobs?${p.toString()}`
  }, [qsString, tick])
  const list = useAdminFetch<ListRes>(listUrl)
  const [lastGood, setLastGood] = useState<ListRes | null>(null)
  useEffect(() => { if (list.state === 'ok') setLastGood(list.data) }, [list])
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null
  const reload = useCallback(() => setTick(t => t + 1), [])

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>, opts?: { keepPage?: boolean }) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!opts?.keepPage && !('page' in changes)) p.delete('page')
    const base = openId ? `/admin/jobs/${openId}` : '/admin/jobs'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openJob = (id: string) => router.push(`/admin/jobs/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeJob = useCallback(() => router.push(`/admin/jobs${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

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
  const [cols, setCols] = useState<Record<Col, boolean>>({ location: true, posted: true, applications: true, views: true, status: true })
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

  // ── toast and actions ────────────────────────────────────────────────────
  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 10000)
    return () => clearTimeout(t)
  }, [toast])
  const say = useCallback((text: string, undo?: () => Promise<void>) => setToast({ text, undo, id: Date.now() }), [])
  const post = useCallback(async (body: object) => {
    const r = await fetch('/api/admin/jobs', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) throw new Error(res?.error || 'The action failed. Nothing was confirmed as changed.')
    return res
  }, [token])
  const [detailTick, setDetailTick] = useState(0)
  const changed = useCallback(() => { reload(); setDetailTick(t => t + 1) }, [reload])
  const [dialog, setDialog] = useState<Dialog>(null)

  const archive = async (ids: string[], reason: string, note: string) => {
    const res = await post({ action: 'archive', jobIds: ids, reason, note })
    setDialog(null); setSelected(new Map()); changed()
    const label = reason === 'other' ? `Other: ${note}` : REASON_LABEL[reason]
    const skipped = res.skipped ? ` · ${res.skipped} skipped, already off the board` : ''
    if (!res.archived) { say(`Nothing archived: ${plural(res.skipped, 'advert')} already off the board.`); return }
    say(`${plural(res.archived, 'advert')} archived · ${label}${skipped}`, async () => {
      const u2 = await post({ action: 'undo_archive', previous: res.previous })
      changed()
      say(u2.restored === u2.of ? 'Undone. Each advert is back on the board as it was.' : `Undone for ${u2.restored} of ${u2.of}. The rest had changed since.`)
    })
  }
  const fill = async (jobId: string, app: Applicant) => {
    await post({ action: 'fill', jobId, applicationId: app.id })
    setDialog(null); changed()
    say(`Filled · hired ${app.name || 'the applicant'} through Thrive`, async () => {
      await post({ action: 'undo_fill', jobId, applicationId: app.id })
      changed(); say('Undone. The advert is live again and no hire is recorded.')
    })
  }
  const restore = async (jobId: string) => {
    await post({ action: 'restore', jobId })
    setDialog(null); changed()
    say('Restored · it is back on the board')
  }

  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`/api/admin/jobs?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { say('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(res.rows, `thrive-jobs-${view}.csv`)
  }

  // ── keys: J/K move, X ticks, Enter opens, Esc closes ─────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (dialog) { if (e.key === 'Escape') setDialog(null); return }
      if (openId) { if (e.key === 'Escape') closeJob(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (k === 'x' && hi >= 0) { e.preventDefault(); toggle(rows[hi]) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openJob(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('company')) chips.push({ key: 'company', label: `Company: ${sp.get('company')}` })
  if (sp.get('source')) chips.push({ key: 'source', label: `Source: ${SOURCE_NAME[sp.get('source') as Source] || sp.get('source')}` })
  if (sp.get('location')) chips.push({ key: 'location', label: `Location: ${sp.get('location')}` })
  if (sp.get('posted')) chips.push({ key: 'posted', label: `Posted: ${POSTED[sp.get('posted') as string] || sp.get('posted')}` })
  if (sp.get('sector')) chips.push({ key: 'sector', label: `Sector: ${sp.get('sector')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, company: null, source: null, location: null, posted: null, sector: null }) }
  const opts = data?.options
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.length ? items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)
        : <button type="button" disabled>Nothing to choose in this view</button>}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('company', 'Company', (opts?.companies || []).map(x => [x, x]))}
      {menu('source', 'Source', (opts?.sources || []).map(x => [x, SOURCE_NAME[x]]))}
      {menu('location', 'Location', (opts?.locations || []).map(x => [x, x]))}
      {menu('posted', 'Posted', Object.entries(POSTED))}
      {menu('sector', 'Sector', (opts?.sectors || []).map(x => [x, x.charAt(0).toUpperCase() + x.slice(1)]))}
    </>
  )

  const sortBy = (key: string) => {
    const cur = sp.get('sort') || 'posted'
    const dir = cur === key && sp.get('dir') !== 'asc' ? 'asc' : 'desc'
    go({ sort: key, dir })
  }
  const thSort = (key: string, label: string, right?: boolean) => (
    <th className={right ? c.n : undefined} aria-sort={(sp.get('sort') || 'posted') === key ? (sp.get('dir') === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={u.thBtn} onClick={() => sortBy(key)}>{label}<ArrowUpDown size={11} /></button>
    </th>
  )

  const counts = list.state === 'error' ? null : data?.counts || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[1]
  const rowMenu = (r: Row) => (
    <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />} testid="row-menu">{close => (<>
      <a role="menuitem" className={j.menuA} href={`/job/${r.id}`} target="_blank" rel="noreferrer" onClick={close}>View advert</a>
      {r.state === 'live' && <button type="button" onClick={() => { close(); setDialog({ kind: 'archive', jobs: [{ id: r.id, title: r.title }] }) }}>Archive…</button>}
      {r.state === 'live' && <button type="button" onClick={() => { close(); setDialog({ kind: 'fill', job: { id: r.id, title: r.title } }) }}>Mark filled…</button>}
      {r.state === 'archived' && <button type="button" onClick={() => { close(); setDialog({ kind: 'restore', job: { id: r.id, title: r.title, reason: r.reason } }) }}>Restore</button>}
    </>)}</Dropdown>
  )
  const appCell = (r: Row) => (
    <div className={cx(c.two, j.apps)}><b>{r.applications}</b><span className={r.sub.amber ? c.amberTx : c.faint}>{r.sub.text}</span></div>
  )
  const sourceLine = (s: Source) => <span className={s === 'employer' ? j.srcEmp : j.srcImp}>{SOURCE_LINE[s]}</span>

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Jobs</h1>
          <p data-testid="jobs-sub">{counts ? `${counts.live} live · test accounts left out` : list.state === 'error' ? 'The count didn’t load' : ' '}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO)} onClick={exportAll} disabled={list.state !== 'ok'}><Download size={15} strokeWidth={1.8} /> Export CSV</button>
          <button type="button" className={cx(c.b, c.bP)} onClick={() => window.dispatchEvent(new CustomEvent('thrive-admin-search'))}>
            <Search size={15} strokeWidth={1.8} /> Find an advert <span className={c.kbdIn}><Command size={10} style={{ verticalAlign: -1 }} />K</span>
          </button>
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
      {view === 'notopened' && data && list.state !== 'error' && (
        <p className={j.viewNote} data-testid="notopened-note">
          <b>{plural(data.unopened.inList, 'application')}</b> not opened since 1 Oct, across {plural(data.total, 'advert')}, worst first. Archived adverts are included: the candidates are still waiting.
        </p>
      )}

      <section className={c.cd}>
        <div className={u.tb}>
          <label className={u.search}>
            <Search size={15} strokeWidth={1.8} />
            <input type="search" placeholder="Search title or company" value={q} onChange={e => setQ(e.target.value)} aria-label="Search title or company" data-testid="jobs-search" />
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
        <div className={cx(u.addr, j.addr)} data-testid="jobs-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/jobs<b>{listQs ? `?${listQs}` : ''}</b></code></div>

        {list.state === 'error' && <Failed what="The adverts" onRetry={list.retry} body="Nothing was read, so no adverts and no counts are shown. That doesn’t mean there are none." />}
        {list.state === 'loading' && !lastGood && <Skeleton lines={8} height={16} />}
        {data && list.state !== 'error' && (data.total === 0
          ? (anyFilter
            ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title="No adverts match these filters"
                body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters}>Reset filters</button>} />
            : <EmptyView view={view} />)
          : (
            <>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, j.jt)} data-testid="jobs-table">
                  <thead><tr>
                    <th className={u.cbCell}><input type="checkbox" className={u.cb} checked={allOnPage} ref={el => { if (el) el.indeterminate = someOnPage }} onChange={togglePage} aria-label="Select every advert on this page" /></th>
                    {thSort('title', 'Advert')}
                    {cols.location && <th>Location</th>}
                    {cols.posted && thSort('posted', 'Posted')}
                    {cols.applications && thSort(view === 'notopened' ? 'notopened' : 'applications', 'Applications', true)}
                    {cols.views && thSort('views', 'Views', true)}
                    {cols.status && <th>Status</th>}
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className={cx(u.row, selected.has(r.id) && u.rowOn, hi === i && u.rowHi)} onClick={() => openJob(r.id)} data-testid="job-row" data-job-id={r.id}>
                        <td className={u.cbCell} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(r.id)} onChange={() => toggle(r)} aria-label={`Select ${r.title || 'advert'}`} /></td>
                        <td>
                          <div className={c.who}>
                            <div className={j.sq} aria-hidden="true">{initials(r.company)}</div>
                            <div className={j.advert} title={`${r.title || ''} · ${r.company || ''}`}>
                              <b>{roleFromTitle(r.title) || <span className={c.faint}>Untitled advert</span>}{r.test && <span className={c.prop}>TEST</span>}</b>
                              <span>{r.company || 'Unknown company'}</span>
                              {sourceLine(r.source)}
                            </div>
                          </div>
                        </td>
                        {cols.location && <td><div className={j.loc} title={r.location || undefined}>{r.location || <span className={c.faint}>Not given</span>}</div></td>}
                        {cols.posted && <td><div className={c.two}><b>{shortDate(r.postedAt)}</b><span>{ago(r.postedAt)}</span></div></td>}
                        {cols.applications && <td className={c.n}>{appCell(r)}</td>}
                        {cols.views && <td className={c.n}>{r.views}</td>}
                        {cols.status && <td><StateBadge state={r.state} /></td>}
                        <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="jobs-cards">
                <div className={j.cardHead}>
                  <label className={u.cardCb}><input type="checkbox" className={u.cb} checked={allOnPage} ref={el => { if (el) el.indeterminate = someOnPage }} onChange={togglePage} aria-label="Select every advert on this page" /></label>
                  <span>{plural(data.total, 'advert')}</span>
                  <Dropdown right buttonClass={cx(c.b, c.bGh)} label={<>{(sp.get('sort') || 'posted') === 'posted' ? (sp.get('dir') === 'asc' ? 'Oldest' : 'Newest') : sp.get('sort') === 'applications' ? 'Most applications' : sp.get('sort') === 'notopened' ? 'Worst first' : 'Sorted'} <ChevronDown size={14} /></>}>{close => (<>
                    <button type="button" onClick={() => { close(); go({ sort: 'posted', dir: 'desc' }) }}>Newest</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'posted', dir: 'asc' }) }}>Oldest</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'applications', dir: 'desc' }) }}>Most applications</button>
                    <button type="button" onClick={() => { close(); go({ sort: 'notopened', dir: null }) }}>Most not opened</button>
                  </>)}</Dropdown>
                </div>
                {rows.map(r => (
                  <div key={r.id} className={cx(u.card, selected.has(r.id) && u.rowOn)} onClick={() => openJob(r.id)} data-testid="job-card">
                    <label className={u.cardCb} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(r.id)} onChange={() => toggle(r)} aria-label={`Select ${r.title || 'advert'}`} /></label>
                    <div className={u.tx}>
                      <b title={r.title || undefined}>{roleFromTitle(r.title) || 'Untitled advert'}{r.test && <span className={c.prop}>TEST</span>}</b>
                      <span className={u.l}>{r.company || 'Unknown company'}{r.location ? ` · ${r.location}` : ''}</span>
                      <span className={u.l}>{sourceLine(r.source)} · posted {shortDate(r.postedAt)}{r.state !== 'live' ? ` · ${r.state === 'filled' ? 'Filled' : 'Archived'}` : ''}</span>
                      <span className={u.l}>{plural(r.applications, 'application')}{r.notOpened > 0 && <> · <span className={c.amberTx}>{r.notOpened} not opened</span></>} · {plural(r.views, 'view')}</span>
                    </div>
                    <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                  </div>
                ))}
              </div>
              <div className={c.tf}>
                <span data-testid="jobs-selected"><b>{selected.size}</b> of <b data-testid="jobs-total">{data.total}</b> selected<span className={j.footNote}><span className={j.sep}> · </span>{FOOTER_NOTE}</span></span>
                <div className={c.r}>
                  <span>Page <b>{data.page}</b> of <b>{data.totalPages}</b></span>
                  <span className={u.pager}>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page" data-testid="next-page"><ChevronRight size={16} /></button>
                  </span>
                </div>
              </div>
            </>
          ))}
      </section>

      <div className={c.keys}>
        <span><kbd className={c.kbd}>J</kbd><kbd className={c.kbd}>K</kbd> move</span>
        <span><kbd className={c.kbd}>X</kbd> tick</span>
        <span><kbd className={c.kbd}>Enter</kbd> open</span>
        <span><kbd className={c.kbd}>Esc</kbd> close</span>
      </div>

      {selected.size > 0 && (
        <div className={u.bulk} role="toolbar" aria-label="Selected adverts" data-testid="bulk-bar">
          <span className={u.bulkN}>{selected.size}</span>
          <span className={u.bulkTx}>selected</span>
          <button type="button" onClick={() => downloadCsv(Array.from(selected.values()), 'thrive-jobs-selected.csv')}><Download size={15} /> <span className={u.bulkLong}>Export CSV</span><span className={u.bulkShort}>CSV</span></button>
          <button type="button" onClick={() => setDialog({ kind: 'archive', jobs: Array.from(selected.values()).map(r => ({ id: r.id, title: r.title })) })} data-testid="bulk-archive"><Archive size={15} /> Archive…</button>
          <button type="button" className={u.bulkX} onClick={() => setSelected(new Map())} aria-label="Clear selection"><X size={16} /></button>
        </div>
      )}

      {toast && (
        <div className={c.toast} role="status" style={selected.size > 0 ? { bottom: 'calc(84px + var(--consent-h, 0px))' } : undefined} data-testid="toast">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" data-testid="toast-undo" onClick={() => { const f = toast.undo!; setToast(null); f().catch(e => say(e.message || 'Undo failed. Check the advert before trying again.')) }}>Undo</button>}
        </div>
      )}

      {openId && <JobPanel id={openId} tick={detailTick} onClose={closeJob} setDialog={setDialog} />}

      {dialog?.kind === 'archive' && <ArchiveDialog jobs={dialog.jobs} onCancel={() => setDialog(null)} onArchive={archive} />}
      {dialog?.kind === 'fill' && <FillDialog job={dialog.job} onCancel={() => setDialog(null)} onFill={fill}
        onArchiveInstead={() => setDialog({ kind: 'archive', jobs: [dialog.job] })} />}
      {dialog?.kind === 'restore' && <RestoreDialog job={dialog.job} onCancel={() => setDialog(null)} onRestore={restore} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const text: Record<View, [string, string]> = {
    all: ['No adverts yet', 'Adverts appear here when an employer posts one or Thrive imports one.'],
    live: ['Nothing is live', 'Adverts appear here while they are on the public board.'],
    employers: ['No adverts posted by employers', 'Adverts appear here when an employer posts one through the post-job form.'],
    imported: ['No imported adverts', 'Adverts appear here when Thrive imports them from Goldenkeys or Host.'],
    notopened: ['Every application since 1 Oct has been opened', 'Adverts appear here when an application to them has waited unopened.'],
    archived: ['Nothing archived', 'Adverts appear here when their source drops them or you archive them.'],
    filled: ['No adverts filled through Thrive yet', 'An advert lands here when an employer confirms a hire, or when you Mark filled… and pick the Thrive applicant who got the job. A hire made outside Thrive is archived as “Hired elsewhere” instead.'],
    test: ['No test-account adverts', 'Adverts owned by accounts flagged as ours appear here.'],
  }
  return <Empty icon={<Briefcase size={20} strokeWidth={1.8} />} title={text[view][0]} body={text[view][1]} />
}

// ── the advert panel ────────────────────────────────────────────────────────

function JobPanel({ id, tick, onClose, setDialog }: { id: string; tick: number; onClose: () => void; setDialog: (d: Dialog) => void }) {
  const router = useRouter()
  const r = useAdminFetch<Detail>(`/api/admin/jobs?jobId=${id}&t=${tick}`)
  const [tab, setTab] = useState<'details' | 'apps' | 'history'>('details')
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [id])
  useEffect(() => { setTab('details') }, [id])
  const d = r.state === 'ok' ? r.data : null
  const jb = d?.job
  const sub = jb ? [jb.company, jb.location, jb.postedAt ? `posted ${shortDate(jb.postedAt)}` : null].filter(Boolean).join(' · ') : ''

  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={u.panel} role="dialog" aria-modal="true" aria-labelledby="job-title" data-testid="job-panel">
        <div className={u.pHead}>
          <div className={cx(j.sq, j.sqLg)} aria-hidden="true">{initials(jb?.company, '')}</div>
          <div className={u.tx}>
            <h2 id="job-title">{jb ? jb.title || 'Untitled advert' : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p>{sub || ' '}</p>
            {jb && <div className={u.badges}><StateBadge state={jb.state} /><span className={cx(c.bdg, c.bdgNd)}>{SOURCE_LINE[jb.source]}</span>{jb.test && <span className={c.bdg}>Test account</span>}</div>}
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This advert" onRetry={r.retry} />}
        {d && jb && (
          <>
            <div className={u.tabs} role="tablist">
              {([['details', 'Details'], ['apps', `Applications · ${d.applications.length}`], ['history', 'History']] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={cx(u.tab, tab === k && u.tabOn)} onClick={() => setTab(k)}>{l}</button>
              ))}
            </div>
            <div className={u.pBody}>
              {tab === 'details' && (
                <>
                  <div className={u.blk}>
                    <h4>Where it came from</h4>
                    <div className={u.kvRow}><span>Source</span><span>{SOURCE_LONG[jb.source]}</span></div>
                    <div className={u.kvRow}><span>On the board since</span><span>{shortDate(jb.onBoardSince) || <span className={c.faint}>Not recorded</span>}</span></div>
                    {jb.state === 'archived' && <div className={u.kvRow}><span>Why it came down</span>{jb.reason ? <span>{jb.reason}</span> : <span className={c.faint}>No reason recorded</span>}</div>}
                    {jb.state === 'filled' && <div className={u.kvRow}><span>Hired through Thrive</span>{jb.hiredName ? <span>{jb.hiredName}</span> : <span className={c.faint}>Not recorded</span>}</div>}
                  </div>
                  <div className={u.blk}>
                    <h4>The advert</h4>
                    <div className={u.kvRow}><span>Pay</span>{jb.pay === 'Not stated' ? <span className={c.faint}>Not stated</span> : <span>{jb.pay}</span>}</div>
                    <div className={u.kvRow}><span>Type</span>{jb.type ? <span>{jb.type}</span> : <span className={c.faint}>Not stated</span>}</div>
                    <div className={u.kvRow}><span>Sector</span>{jb.sector ? <span>{jb.sector.charAt(0).toUpperCase() + jb.sector.slice(1)}</span> : <span className={c.faint}>Not stated</span>}</div>
                  </div>
                  <div className={u.blk}>
                    <h4>Activity</h4>
                    <div className={u.kvRow}><span>Views</span><span>{jb.views}</span></div>
                    <div className={u.kvRow}><span>Applications</span><span>{jb.applications}</span></div>
                    <div className={u.kvRow}><span>Not opened since 1 Oct</span>{jb.notOpened > 0
                      ? <span className={c.amberTx}>{jb.notOpened} · oldest {plural(days(jb.oldestUnopened), 'day')}</span>
                      : <span>{jb.sub.amber ? jb.sub.text : jb.applications ? 'None' : 'None yet'}</span>}</div>
                    <div className={u.kvRow}><span>Last application</span>{jb.lastApplied ? <span>{shortDate(jb.lastApplied)}</span> : <span className={c.faint}>None yet</span>}</div>
                  </div>
                </>
              )}
              {tab === 'apps' && (d.applications.length
                ? <div>{d.applications.map(a => (
                    <button type="button" key={a.id} className={j.appRow} disabled={!a.candidateId}
                      onClick={() => a.candidateId && router.push(`/admin/users/${a.candidateId}`)} data-testid="applicant-row">
                      <b>{a.erased ? 'An erased applicant' : a.name || 'No name given'}{a.test && <span className={c.prop}>TEST</span>}</b>
                      <span>Applied {shortDate(a.appliedAt)}{a.hasCv ? ' · CV' : ''} · {a.openedAt ? `opened by employer ${shortDate(a.openedAt)}` : <span className={c.amberTx}>not opened</span>}{a.status === 'withdrawn' ? ' · withdrawn' : ''}</span>
                    </button>
                  ))}</div>
                : <p className={c.note}>No applications yet.</p>)}
              {tab === 'history' && <History d={d} />}
            </div>
            <div className={u.pFoot}>
              {jb.state === 'live' && <>
                <button type="button" className={cx(c.b, c.bO)} onClick={() => setDialog({ kind: 'archive', jobs: [{ id: jb.id, title: jb.title }] })} data-testid="panel-archive">Archive…</button>
                <button type="button" className={cx(c.b, c.bO)} onClick={() => setDialog({ kind: 'fill', job: { id: jb.id, title: jb.title } })} data-testid="panel-fill">Mark filled…</button>
              </>}
              {jb.state === 'archived' && <button type="button" className={cx(c.b, c.bO)} onClick={() => setDialog({ kind: 'restore', job: { id: jb.id, title: jb.title, reason: jb.reason } })} data-testid="panel-restore"><RotateCcw size={15} /> Restore</button>}
              <span className={u.sp} />
              <a className={cx(c.b, c.bP)} href={`/job/${jb.id}`} target="_blank" rel="noreferrer"><ExternalLink size={15} /> View advert</a>
            </div>
          </>
        )}
      </aside>
    </>
  )
}

function History({ d }: { d: Detail }) {
  const jb = d.job
  const lines: { title: string; when: string | null; key: string }[] = []
  if (jb.historyStarts) lines.push({ key: 'start', title: `History starts ${shortDate(jb.historyStarts)}`, when: 'Changes before then were not recorded.' })
  if (jb.postedAt) lines.push({ key: 'posted', title: 'Posted', when: shortDate(jb.postedAt) })
  if (jb.status === 'expired') lines.push({ key: 'expired', title: 'Archived · Expired (old 60-day timer)', when: '60 days after it was posted, before the timer was switched off' })
  for (const e of d.events) {
    const when = shortDate(e.occurred_at)
    let title: string
    if (e.to_status === 'archived') title = `Archived · ${e.archive_reason ? (e.archive_reason === 'other' && e.archive_note ? `Other: ${e.archive_note}` : REASON_LABEL[e.archive_reason] || e.archive_reason) : 'no reason recorded'}`
    else if (e.to_status === 'filled') title = `Filled · hired ${e.hiredName || 'an applicant'} through Thrive`
    else if (e.to_status === 'active' && e.from_status && e.from_status !== 'active') title = 'Restored · back on the board'
    else title = `Status: ${e.from_status || 'none'} → ${e.to_status || 'none'}`
    lines.push({ key: e.id, title, when })
  }
  return <div>{lines.map(l => <div className={u.li} key={l.key}><b>{l.title}</b>{l.when && <span>{l.when}</span>}</div>)}</div>
}

// ── dialogs ─────────────────────────────────────────────────────────────────

export function DialogShell({ title, body, children, foot, onCancel, labelId }: { title: string; body: React.ReactNode; children?: React.ReactNode; foot: React.ReactNode; onCancel: () => void; labelId: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>('input, button')?.focus() }, [])
  return (
    <div className={j.dlgScrim} onClick={onCancel}>
      <div className={j.dlg} role="dialog" aria-modal="true" aria-labelledby={labelId} onClick={e => e.stopPropagation()} ref={ref} data-testid="job-dialog">
        <div className={j.dlgBody}>
          <h2 id={labelId}>{title}</h2>
          <p className={j.dlgLead}>{body}</p>
          {children}
        </div>
        <div className={j.dlgFoot}>{foot}</div>
      </div>
    </div>
  )
}

function ArchiveDialog({ jobs, onCancel, onArchive }: { jobs: { id: string; title: string | null }[]; onCancel: () => void; onArchive: (ids: string[], reason: string, note: string) => Promise<void> }) {
  const [reason, setReason] = useState('gone_at_source')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const title = jobs.length === 1 ? `Archive "${jobs[0].title || 'this advert'}"?` : `Archive ${jobs.length} adverts?`
  const go = async () => {
    if (reason === 'other' && !note.trim()) { setErr('Add a short note for “Other”.'); return }
    setBusy(true); setErr(null)
    try { await onArchive(jobs.map(x => x.id), reason, note.trim()) } catch (e: any) { setErr(e.message); setBusy(false) }
  }
  return (
    <DialogShell labelId="archive-title" title={title} onCancel={onCancel}
      body={`${jobs.length === 1 ? 'It leaves' : 'They leave'} the board straight away. Applications stay, and you can restore ${jobs.length === 1 ? 'it' : 'them'} from Archived.`}
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy} data-testid="confirm-archive">{busy ? 'Archiving…' : 'Archive'}</button>
      </>}>
      <p className={j.dlgQ}>Why is it coming down?</p>
      <div className={j.opts} role="radiogroup" aria-label="Reason">
        {REASONS.map(r => (
          <label key={r.key} className={cx(j.opt, reason === r.key && j.optOn)}>
            <input type="radio" name="reason" value={r.key} checked={reason === r.key} onChange={() => setReason(r.key)} />
            <span><b>{r.label}</b>{r.hint && <small>{r.hint}</small>}</span>
          </label>
        ))}
      </div>
      {reason === 'other' && <input className={j.note} maxLength={200} placeholder="A short note" value={note} onChange={e => setNote(e.target.value)} aria-label="A short note" data-testid="archive-note" />}
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}

function FillDialog({ job, onCancel, onFill, onArchiveInstead }: { job: { id: string; title: string | null }; onCancel: () => void; onFill: (jobId: string, a: Applicant) => Promise<void>; onArchiveInstead: () => void }) {
  const r = useAdminFetch<Detail>(`/api/admin/jobs?jobId=${job.id}&fill=1`)
  const apps = r.state === 'ok' ? r.data.applications.filter(a => !a.erased) : []
  const [pick, setPick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (!pick && apps.length) setPick(apps[0].id) }, [apps, pick])
  const chosen = apps.find(a => a.id === pick) || null
  const go = async () => {
    if (!chosen) return
    setBusy(true); setErr(null)
    try { await onFill(job.id, chosen) } catch (e: any) { setErr(e.message); setBusy(false) }
  }
  if (r.state === 'loading') return <DialogShell labelId="fill-title" title="Who was hired through Thrive?" onCancel={onCancel} body="Reading the applicants…" foot={<button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>} />
  if (r.state === 'error') return <DialogShell labelId="fill-title" title="Who was hired through Thrive?" onCancel={onCancel} body="The applicants didn’t load, so nothing can be recorded. Nothing was changed." foot={<><button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button><button type="button" className={cx(c.b, c.bP)} onClick={r.retry}>Try again</button></>} />
  if (!apps.length) {
    return (
      <DialogShell labelId="fill-title" title="This advert can’t be marked filled" onCancel={onCancel}
        body="Filled is only for a hire through Thrive, and nobody has applied to this advert through Thrive. If the role was filled another way, archive it as “Hired elsewhere”."
        foot={<>
          <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
          <button type="button" className={cx(c.b, c.bP)} onClick={onArchiveInstead} data-testid="fill-archive-instead">Archive…</button>
        </>} />
    )
  }
  return (
    <DialogShell labelId="fill-title" title="Who was hired through Thrive?" onCancel={onCancel}
      body="Filled is only for a hire through Thrive. Pick the applicant. It counts as a placement on the Overview."
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy || !chosen} data-testid="confirm-fill">{busy ? 'Saving…' : 'Mark filled'}</button>
      </>}>
      <div className={j.opts} role="radiogroup" aria-label="Who was hired">
        {apps.map(a => (
          <label key={a.id} className={cx(j.opt, pick === a.id && j.optOn)}>
            <input type="radio" name="hired" value={a.id} checked={pick === a.id} onChange={() => setPick(a.id)} />
            <span>
              <b>{a.name || 'No name given'}{a.test && <span className={c.prop}>TEST</span>}</b>
              <small>Applied {shortDate(a.appliedAt)}{a.hasCv ? ' · CV' : ''} · {a.openedAt ? `opened by employer ${shortDate(a.openedAt)}` : 'not opened'}{a.status === 'withdrawn' ? ' · withdrawn' : ''}</small>
            </span>
          </label>
        ))}
      </div>
      <p className={j.dlgSmall}>Hired someone from outside Thrive? <button type="button" className={c.linkBtn} onClick={onArchiveInstead}>Archive it as &ldquo;Hired elsewhere&rdquo;</button> instead. The applicant is not told anything by this.</p>
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}

function RestoreDialog({ job, onCancel, onRestore }: { job: { id: string; title: string | null; reason: string | null }; onCancel: () => void; onRestore: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { setBusy(true); setErr(null); try { await onRestore(job.id) } catch (e: any) { setErr(e.message); setBusy(false) } }
  return (
    <DialogShell labelId="restore-title" title={`Restore "${job.title || 'this advert'}"?`} onCancel={onCancel}
      body={`It goes back on the public board straight away, and candidates can apply again.${job.reason ? ` It came down as: ${job.reason}.` : ''} The reason is cleared.`}
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy} data-testid="confirm-restore">{busy ? 'Restoring…' : 'Restore'}</button>
      </>}>
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}
