'use client'

// WAITLIST (admin round 8, 13 Dec 2026).
//
// One persistent console under app/admin/waitlist/layout.tsx, so opening a
// row (/admin/waitlist/<id>) never reloads the list. Built on the Users, Jobs
// and Delivery pieces. Three views in the address: Founding seats (default),
// Waiting (?view=waiting) and Test accounts (?view=test).
//
// READ-ONLY. Nothing here approves, moves, emails or deletes. The panel opens
// the employer in Users and copies their email; that is all.
//
// THE SEAT COUNT IS THE HOMEPAGE'S, from the same function. The API refuses
// to answer if the Founding seats list doesn't add up to it, and a failed load
// shows no count, no bar and no zeros.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  SlidersHorizontal, ArrowUpDown, Link2, Copy, Users as UsersIcon,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, useDismiss, consoleStyles as c } from './ui'
import { advertWords, JOINED, ADVERTS } from '@/lib/adminWaitlist'
import u from './users.module.css'
import j from './jobs.module.css'
import d from './delivery.module.css'
import w from './waitlist.module.css'

type View = 'seats' | 'waiting' | 'test'
type Source = 'seat' | 'form' | 'cap' | 'test'
interface Row {
  id: string; source: Source; seat: number | null; place: number | null
  company: string | null; contact: string | null; email: string | null
  joinedAt: string; adverts: { live: number; other: number } | null; house: boolean; type: string | null
}
interface List {
  view: View; rows: Row[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<View, number>
  summary: { taken: number; cap: number; left: number; waiting: number }
}
interface Detail {
  detail: {
    id: string; kind: 'seat' | 'test' | 'cap' | 'form' | 'other'; seat: number | null; seatAt: string | null; place: number | null
    company: string | null; contact: string | null; email: string | null; approval: string | null; house: boolean
    signedUpAt: string; live: number; other: number; applications: number; lastSignInAt: string | null; type?: string | null
  }
  cap: number
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'seats', label: 'Founding seats' }, { key: 'waiting', label: 'Waiting' }, { key: 'test', label: 'Test accounts' },
]
const fmt = (n: number) => n.toLocaleString('en-GB')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const longDate = (iso: string) => { const x = new Date(iso); return `${x.getDate()} ${MONTHS[x.getMonth()]} ${x.getFullYear()}` }
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString()
const show = (s: string | null | undefined, empty: string) => (s && s.trim() ? s : empty)

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
/** The current view only, metadata only. */
function downloadCsv(view: View, rows: Row[]) {
  const head = view === 'seats' ? ['Seat', 'Company', 'Contact', 'Email', 'Joined', 'Live adverts', 'Other adverts']
    : view === 'waiting' ? ['Place', 'Company', 'Contact', 'Email', 'Joined the list', 'How']
    : ['Company', 'Contact', 'Email', 'Joined', 'House', 'Live adverts', 'Other adverts']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(r => (view === 'seats'
    ? [r.seat, r.company, r.contact, r.email, longDate(r.joinedAt), r.adverts?.live ?? '', r.adverts?.other ?? '']
    : view === 'waiting'
      ? [r.place, r.company, r.contact, r.email, longDate(r.joinedAt), r.source === 'form' ? 'Waitlist form' : 'Approved after cap']
      : [r.company, r.contact, r.email, longDate(r.joinedAt), r.house ? 'House' : '', r.adverts?.live ?? '', r.adverts?.other ?? '']
  ).map(csvCell).join(',')))
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const el = document.createElement('a')
  el.href = URL.createObjectURL(blob)
  el.download = `thrive-waitlist-${view}.csv`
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

function Adverts({ a }: { a: Row['adverts'] }) {
  if (!a) return <span className={c.faint}>Not an account</span>
  if (a.live > 0) return <span className={cx(c.bdg, c.bdgOk)} data-testid="adverts">{advertWords(a)}</span>
  return <span className={w.muted} data-testid="adverts">{advertWords(a)}</span>
}
const Tag = ({ r }: { r: Row }) => r.source === 'form' || r.source === 'cap'
  ? <span className={cx(c.bdg, c.bdgNd, w.tag)} data-testid="tag">{r.source === 'form' ? 'Waitlist form' : 'Approved after cap'}</span>
  : r.house ? <span className={cx(c.bdg, c.bdgNd, w.tag)} data-testid="house">House</span> : null

export default function WaitlistConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/waitlist'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/waitlist\/([0-9a-f-]{36})/) || [])[1] || null
  const view: View = VIEWS.some(v => v.key === sp.get('view')) ? (sp.get('view') as View) : 'seats'

  const qsString = sp.toString()
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    if (!p.get('view')) p.set('view', view)
    return `/api/admin/waitlist?${p.toString()}`
  }, [qsString, view])
  const list = useAdminFetch<List>(listUrl)
  const [lastGood, setLastGood] = useState<List | null>(null)
  // Hand back the same state when nothing changed: useAdminFetch returns a new
  // object every render, and a fresh wrapper each time is an endless render loop
  // (round 7's lesson).
  useEffect(() => {
    if (list.state !== 'ok') return
    setLastGood(prev => (prev === list.data ? prev : list.data))
  }, [list.state, list.data])
  // A failed load shows nothing it read before: no stale rows, no counts.
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null

  const go = useCallback((changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    const base = openId ? `/admin/waitlist/${openId}` : '/admin/waitlist'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openRow = (id: string) => router.push(`/admin/waitlist/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeRow = useCallback(() => router.push(`/admin/waitlist${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

  // The search box writes the address 300ms after TYPING, and only then. Reset
  // and the address itself set the box without arming that write: a delayed
  // write built from the old address put a cleared filter straight back (found
  // by the round 8 drive: Reset on ?q=…&joined=7d landed on ?joined=7d).
  const [q, setQ] = useState(sp.get('q') || '')
  const typed = useRef(false)
  useEffect(() => { if (!typed.current) setQ(sp.get('q') || '') }, [sp])
  useEffect(() => {
    if (!typed.current) return
    const t = setTimeout(() => { typed.current = false; go({ q: q || null }) }, 300)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  const [hi, setHi] = useState(-1)
  useEffect(() => { setHi(-1) }, [qsString])
  const [phoneFilters, setPhoneFilters] = useState(false)
  const rows = data?.rows || []

  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t) }, [toast])
  const copyEmail = async (email: string | null) => {
    if (!email) { setToast('There is no email to copy.'); return }
    try { await navigator.clipboard.writeText(email); setToast('Email copied.') } catch { setToast('Couldn’t copy. Select the email in the panel instead.') }
  }

  const exportView = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1'); p.delete('page')
    const r = await fetch(`/api/admin/waitlist?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { setToast('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(view, res.rows)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (openId) { if (e.key === 'Escape') closeRow(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openRow(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const hasAdverts = view !== 'waiting'
  const chips: { key: string; label: string }[] = []
  if (sp.get('joined')) chips.push({ key: 'joined', label: `Joined: ${JOINED[sp.get('joined') as string] || sp.get('joined')}` })
  if (hasAdverts && sp.get('adverts')) chips.push({ key: 'adverts', label: `Adverts: ${(ADVERTS as Record<string, string>)[sp.get('adverts') as string] || sp.get('adverts')}` })
  const anyFilter = !!sp.get('q') || chips.length > 0
  const resetFilters = () => { typed.current = false; setQ(''); go({ q: null, joined: null, adverts: null }) }
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('joined', 'Joined', Object.entries(JOINED))}
      {hasAdverts && menu('adverts', 'Adverts', Object.entries(ADVERTS))}
    </>
  )

  const counts = list.state === 'error' ? null : data?.counts || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[0]
  const s = list.state === 'error' ? null : data?.summary || null
  const waitWords = s ? (s.waiting === 0 ? 'nobody waiting' : `${fmt(s.waiting)} waiting`) : ''

  const rowMenu = (r: Row) => (
    <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />} testid="row-menu">{close => (<>
      {r.source !== 'form' && <button type="button" onClick={() => { close(); router.push(`/admin/users/${r.id}`) }} data-testid="menu-users">Open in Users</button>}
      <button type="button" onClick={() => { close(); copyEmail(r.email) }} data-testid="menu-copy">Copy email</button>
    </>)}</Dropdown>
  )

  const footer = view === 'seats'
    ? 'Business email signups get a seat straight away; personal-email signups wait for Paul’s approval.'
    : view === 'waiting' ? 'In the order they joined. Read-only.'
    : 'Accounts that are ours. They never take a seat or count in any number.'

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Waitlist</h1>
          <p data-testid="wl-sub">{list.state === 'error' ? 'The seat count didn’t load' : s
            ? <>{fmt(s.taken)} of {fmt(s.cap)} founding seats taken · {fmt(s.left)} left · {waitWords}</> : ' '}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO, u.tbWide)} onClick={exportView} disabled={list.state !== 'ok'} data-testid="export"><Download size={15} strokeWidth={1.8} /> Export CSV</button>
        </div>
      </div>

      {s && (
        <section className={cx(c.cd, w.seats)} data-testid="seats-card">
          <b className={w.seatsTitle}>Founding seats</b>
          <div className={w.barRow}>
            <div className={w.bar} role="img" aria-label={`${s.taken} of ${s.cap} founding seats taken`}>
              <i style={{ width: `${Math.min(100, (s.taken / s.cap) * 100)}%` }} />
            </div>
            <span className={w.barText} data-testid="seats-of">{fmt(s.taken)} of {fmt(s.cap)}</span>
          </div>
          <span className={w.seatsNote}>The same count the homepage shows. When all {fmt(s.cap)} are taken, new employers are sent to the waitlist instead.</span>
        </section>
      )}

      {counts && (
        <div className={u.views} style={{ marginTop: 14 }}>
          <div className={cx(c.seg, u.segDesk)} role="tablist" aria-label="Views">
            {VIEWS.map(v => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={cx(c.segBtn, view === v.key && c.segOn)}
                onClick={() => go({ view: v.key === 'seats' ? null : v.key, adverts: null })} data-testid={`view-${v.key}`}>
                {v.label}<b data-testid={`count-${v.key}`}>{fmt(counts[v.key] ?? 0)}</b>
              </button>
            ))}
          </div>
          <div className={u.viewMenu}>
            <Dropdown label={<>{curView.label} · {fmt(counts[view] ?? 0)} <ChevronDown size={14} /></>} buttonClass={cx(c.b, c.bO)} testid="view-menu">{close => (<>
              {VIEWS.map(v => <button type="button" key={v.key} aria-checked={view === v.key} role="menuitemradio" onClick={() => { close(); go({ view: v.key === 'seats' ? null : v.key, adverts: null }) }}>{v.label} · {fmt(counts[v.key] ?? 0)}</button>)}
            </>)}</Dropdown>
          </div>
        </div>
      )}

      <section className={c.cd} style={{ marginTop: 14 }}>
        {list.state === 'error' && <Failed what="The waitlist" onRetry={list.retry} body="Nothing was read, so the seat count and lists are hidden. It doesn’t mean no seats are taken." />}
        {list.state === 'loading' && !data && <Skeleton lines={6} height={16} />}
        {data && list.state !== 'error' && (<>
          <div className={u.tb}>
            <label className={u.search}>
              <Search size={15} strokeWidth={1.8} />
              <input type="search" placeholder="Search company, name or email" value={q} onChange={e => { typed.current = true; setQ(e.target.value) }}
                aria-label="Search company, name or email" data-testid="wl-search" />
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
            {anyFilter && <button type="button" className={cx(c.b, c.bGh)} onClick={resetFilters} data-testid="reset">Reset</button>}
            {phoneFilters && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>{filterMenus}</div>}
          </div>
          <div className={cx(u.addr, j.addr)} data-testid="wl-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/waitlist<b>{listQs ? `?${listQs}` : ''}</b></code></div>

          {data.total === 0
            ? (anyFilter
              ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title={view === 'seats' ? 'No seat holders match these filters' : view === 'waiting' ? 'Nobody waiting matches these filters' : 'No test accounts match these filters'}
                  body={`Nothing matches ${[sp.get('q') ? `“${sp.get('q')}”` : null, ...chips.map(ch => `“${ch.label}”`)].filter(Boolean).join(' and ')}.`}
                  action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters} data-testid="reset-empty">Reset filters</button>} />
              : <EmptyView view={view} />)
            : (<>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, d.dt)} data-testid="wl-table">
                  <thead><tr>
                    {view === 'seats' && <th className={c.n}>Seat</th>}
                    {view === 'waiting' && <th className={c.n}>Place</th>}
                    <th>Company</th>
                    <th>Contact</th>
                    <th>{view === 'waiting' ? 'Joined the list' : 'Joined'}</th>
                    {view !== 'waiting' && <th>Adverts</th>}
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className={cx(u.row, hi === i && u.rowHi)} onClick={() => openRow(r.id)} data-testid="wl-row" data-id={r.id}>
                        {view === 'seats' && <td className={c.n}><b className={w.num} data-testid="seat">{r.seat}</b></td>}
                        {view === 'waiting' && <td className={c.n}><b className={w.num} data-testid="place">{r.place}</b></td>}
                        <td>
                          <div className={c.who}>
                            <span className={cx(c.av, w.tile)} aria-hidden="true">{initials(r.company)}</span>
                            <div className={w.co}><b data-testid="company">{show(r.company, 'No company name')}</b><Tag r={r} /></div>
                          </div>
                        </td>
                        <td><div className={d.to}><b className={w.contact} data-testid="contact">{show(r.contact, 'No name')}</b><span data-testid="email">{r.email || 'No email'}</span></div></td>
                        <td className={d.when} data-testid="joined">{shortDate(r.joinedAt)}</td>
                        {view !== 'waiting' && <td><Adverts a={r.adverts} /></td>}
                        <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="wl-cards">
                <div className={j.cardHead}><span>{view === 'seats' ? 'Seat holders, in the order they joined' : view === 'waiting' ? 'Waiting, oldest first' : 'Test accounts, oldest first'}</span></div>
                {rows.map(r => (
                  <div key={r.id} className={u.card} onClick={() => openRow(r.id)} data-testid="wl-card" data-id={r.id}>
                    <span className={cx(c.av, w.tile)} aria-hidden="true">{initials(r.company)}</span>
                    <div className={u.tx}>
                      <b data-testid="card-title">{show(r.company, 'No company name')}</b>
                      <span className={u.l}>{view === 'seats' ? `Seat ${r.seat} · joined ${shortDate(r.joinedAt)}` : view === 'waiting' ? `Place ${r.place} · joined the list ${shortDate(r.joinedAt)}` : `Joined ${shortDate(r.joinedAt)}`}</span>
                      <span className={u.l}>{show(r.contact, 'No name')}{r.adverts ? ` · adverts: ${advertWords(r.adverts)}` : ''}</span>
                      {(r.source === 'form' || r.source === 'cap' || r.house) && <span className={w.cardTag}><Tag r={r} /></span>}
                    </div>
                    <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                  </div>
                ))}
              </div>
            </>)}
          <div className={c.tf}>
            <span className={d.footNote} data-testid="foot-note"><span>{footer}</span></span>
            {data.total > 0 && (
              <div className={c.r}>
                <span>Page <b data-testid="wl-page">{data.page}</b> of <b>{data.totalPages}</b></span>
                <span className={u.pager}>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page"><ChevronRight size={16} /></button>
                </span>
              </div>
            )}
          </div>
        </>)}
      </section>

      {toast && <div className={c.toast} role="status" data-testid="toast"><span>{toast}</span></div>}

      {openId && <Panel id={openId} onClose={closeRow} onCopy={copyEmail} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const t: Record<View, [string, string]> = {
    seats: ['No founding seats taken yet', 'Employers appear here once they hold a founding seat.'],
    waiting: ['Nobody is waiting', 'Employers are sent here once all 100 founding seats are taken.'],
    test: ['No test accounts', 'Employer accounts that are ours appear here.'],
  }
  return <div data-testid="wl-empty"><Empty icon={<UsersIcon size={20} strokeWidth={1.8} />} title={t[view][0]} body={t[view][1]} /></div>
}

// ── the panel ───────────────────────────────────────────────────────────────

function Panel({ id, onClose, onCopy }: { id: string; onClose: () => void; onCopy: (email: string | null) => void }) {
  const router = useRouter()
  const r = useAdminFetch<Detail>(`/api/admin/waitlist?id=${id}`)
  const p = r.state === 'ok' ? r.data.detail : null
  const cap = r.state === 'ok' ? r.data.cap : 100
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [])
  const sub = !p ? ' '
    : p.kind === 'seat' ? `Founding seat ${p.seat} of ${cap} · joined ${longDate(p.signedUpAt)}`
    : p.kind === 'form' ? `Place ${p.place} on the waitlist · joined the list ${longDate(p.signedUpAt)}`
    : p.kind === 'cap' ? `Place ${p.place} on the waitlist · joined ${longDate(p.signedUpAt)}`
    : `Joined ${longDate(p.signedUpAt)}`
  const badge = !p ? null
    : p.kind === 'seat' ? 'Founding seat' : p.kind === 'form' ? 'Waitlist form' : p.kind === 'cap' ? 'Approved after cap' : p.house ? 'House' : p.kind === 'test' ? 'Test account' : null
  const isAccount = !!p && p.kind !== 'form'
  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={cx(u.panel, d.panel)} role="dialog" aria-modal="true" aria-labelledby="wl-title" data-testid="wl-panel">
        <div className={u.pHead}>
          <span className={cx(c.av, w.tileLg)} aria-hidden="true">{p ? initials(p.company) : ''}</span>
          <div className={u.tx}>
            <h2 id="wl-title" className={d.title} data-testid="panel-title">{p ? show(p.company, 'No company name') : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p data-testid="panel-sub">{sub}</p>
            <div className={u.badges}>{p && <>{badge && <span className={cx(c.bdg, c.bdgNd)}>{badge}</span>}<span className={cx(c.bdg, c.bdgNd)}>Read-only</span></>}</div>
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close" data-testid="panel-close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This entry" onRetry={r.retry} />}
        {p && (<>
          <div className={u.pBody}>
            <div className={u.blk}>
              <h4>Contact</h4>
              <div className={u.kvRow}><span>Name</span><span data-testid="kv-name">{show(p.contact, 'No name')}</span></div>
              <div className={u.kvRow}><span>Email</span>
                {p.email
                  ? <span className={d.idRow}><span style={{ overflowWrap: 'anywhere' }} data-testid="kv-email">{p.email}</span><button type="button" className={cx(c.ib, c.ibBd)} onClick={() => onCopy(p.email)} aria-label="Copy email" data-testid="copy-email"><Copy size={14} /></button></span>
                  : <span className={c.faint}>No email</span>}
              </div>
              <div className={u.kvRow}><span>Account</span><span data-testid="kv-account">{isAccount ? 'Employer' : 'No account (waitlist form only)'}</span></div>
            </div>
            {isAccount && (
              <div className={u.blk}>
                <h4>On Thrive</h4>
                <div className={u.kvRow}><span>Live adverts</span><span data-testid="kv-live">{fmt(p.live)}</span></div>
                <div className={u.kvRow}><span>Other adverts</span><span data-testid="kv-other">{fmt(p.other)}</span></div>
                <div className={u.kvRow}><span>Applications received</span><span data-testid="kv-apps">{fmt(p.applications)}</span></div>
                <div className={u.kvRow}><span>Last signed in</span>
                  <span><span data-testid="kv-signin">{p.lastSignInAt ? longDate(p.lastSignInAt) : 'Never'}</span><small className={w.note}>only changes on a fresh sign-in</small></span>
                </div>
              </div>
            )}
            <div className={u.blk}>
              <h4>History</h4>
              {p.kind === 'seat' && p.seatAt && sameDay(p.seatAt, p.signedUpAt)
                ? <div className={u.kvRow}><span>{longDate(p.signedUpAt)}</span><span data-testid="hist">Signed up, seat {p.seat} given</span></div>
                : <>
                    <div className={u.kvRow}><span>{longDate(p.signedUpAt)}</span><span data-testid="hist">{p.kind === 'form' ? 'Joined the waitlist' : 'Signed up'}</span></div>
                    {p.kind === 'seat' && p.seatAt && <div className={u.kvRow}><span>{longDate(p.seatAt)}</span><span>Approved, seat {p.seat} given</span></div>}
                  </>}
            </div>
          </div>
          <div className={cx(u.pFoot, d.foot)}>
            <button type="button" className={cx(c.b, c.bO)} onClick={() => onCopy(p.email)} disabled={!p.email} data-testid="panel-copy"><Copy size={15} /> Copy email</button>
            <span className={u.sp} />
            {isAccount && <button type="button" className={cx(c.b, c.bP)} onClick={() => router.push(`/admin/users/${p.id}`)} data-testid="panel-users"><UsersIcon size={15} /> Open in Users</button>}
          </div>
        </>)}
      </aside>
    </>
  )
}
