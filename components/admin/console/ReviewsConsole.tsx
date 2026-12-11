'use client'

// REVIEWS (admin round 6, 11 Dec 2026).
//
// One persistent console under app/admin/reviews/layout.tsx, so opening the
// review panel (/admin/reviews/<id>) never reloads the list. Built on the
// Users, Jobs and Messages pieces.
//
// HONEST WHILE EMPTY: no average with no reviews, never "0.0". A failed load
// shows no counts and no zeros.
//
// ADMIN NEVER EDITS OR DELETES A REVIEW'S WORDS (Paul, Q2). The actions are:
//   · Hide…, with a reason, then a 10-second Undo that puts back exactly the
//     hide it followed; Restore from Hidden.
//   · Flag… (Thrive's own "look at this later", optional note) and Keep
//     published (clears the flag). Nothing here says a candidate or employer
//     reported anything (Q3).
// Hiding notifies nobody.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  SlidersHorizontal, ArrowUpDown, Link2, Star, Users as UsersIcon, EyeOff, RotateCcw, Flag, ExternalLink,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, useDismiss, consoleStyles as c } from './ui'
import { DialogShell } from './JobsConsole'
import u from './users.module.css'
import j from './jobs.module.css'
import rv from './reviews.module.css'

type View = 'all' | 'flagged' | 'published' | 'hidden' | 'test'
type Status = 'hidden' | 'flagged' | 'published'
type Reason = 'personal_details' | 'abusive' | 'not_about_employer' | 'spam' | 'other'
interface Row {
  id: string; company: string; rating: number; title: string | null; preview: string; status: Status; test: boolean
  flagNote: string | null; hiddenReason: Reason | null; hiddenNote: string | null; hiddenAt: string | null
  postedAt: string; reviewerId: string | null
}
interface ListRes {
  view: View; rows: Row[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<View, number>; everyReview: number
  average: { value: number | null; from: number }
  options: { employers: string[] }
}
interface HistoryLine { id: string; action: 'flag' | 'keep' | 'hide' | 'restore'; reason: string | null; note: string | null; at: string; by: string | null }
interface Detail {
  review: Row & { pros: string | null; cons: string | null; description: string | null; hiddenBy: string | null; employerAccountId: string | null }
  flag: { note: string | null; at: string; by: string | null } | null
  history: HistoryLine[]
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'flagged', label: 'Flagged' },
  { key: 'published', label: 'Published' },
  { key: 'hidden', label: 'Hidden' },
  { key: 'test', label: 'Test accounts' },
]
const DEFAULT_VIEW: View = 'all'
const FILTER_KEYS = ['q', 'employer', 'rating', 'posted'] as const
const POSTED: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
const REASONS: { key: Reason; label: string }[] = [
  { key: 'personal_details', label: 'Personal details (names a person)' },
  { key: 'abusive', label: 'Abusive or threatening' },
  { key: 'not_about_employer', label: 'Not about the employer' },
  { key: 'spam', label: 'Spam' },
  { key: 'other', label: 'Other (add a note)' },
]
const REASON_SHORT: Record<Reason, string> = {
  personal_details: 'personal details', abusive: 'abusive or threatening', not_about_employer: 'not about the employer', spam: 'spam', other: 'other',
}
const FOOTER_NOTE = 'Admin can hide or restore a review. Reviews are never edited or deleted from admin.'
const EMPTY_BODY = 'Candidates can review a company that has a live advert on Thrive. Nothing has been reviewed so far, so there’s no average rating to show.'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** One decimal at most, no trailing ".0" (lib/adminReviews formatAverage). */
const fmtAvg = (x: number) => { const r = Math.round(x * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1) }
const hiddenLine = (r: Pick<Row, 'hiddenReason' | 'hiddenNote'>) =>
  `Hidden · ${r.hiddenReason === 'other' && r.hiddenNote ? r.hiddenNote : r.hiddenReason ? REASON_SHORT[r.hiddenReason] : 'no reason recorded'}`
const flagLine = (note: string | null) => (note ? `Flagged by Thrive · ${note}` : 'Flagged by Thrive')

function Rating({ n }: { n: number }) {
  return <span className={rv.rating} data-testid="rating"><b>{n}</b> / 5</span>
}

function StatusBadge({ s }: { s: Status }) {
  if (s === 'flagged') return <span className={cx(c.bdg, c.bdgW)} data-testid="status" data-status="flagged">Flagged</span>
  if (s === 'published') return <span className={cx(c.bdg, c.bdgOk)} data-testid="status" data-status="published">Published</span>
  return <span className={cx(c.bdg, c.bdgNd)} data-testid="status" data-status="hidden">Hidden</span>
}

function SubLine({ r }: { r: Row }) {
  if (r.status === 'flagged') return <span className={rv.flag} data-testid="sub-line">{flagLine(r.flagNote)}</span>
  if (r.status === 'hidden') return <span data-testid="sub-line">{hiddenLine(r)}</span>
  return null
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
/** Employer, rating, status, dates and reasons. NO review words: they stay in the panel. */
function downloadCsv(rows: Row[], name: string) {
  const head = ['Employer', 'Rating', 'Status', 'Posted', 'Hidden on', 'Hide reason', 'Test account', 'Review id']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(r => [
    r.company, `${r.rating} / 5`, r.status, (r.postedAt || '').slice(0, 10), (r.hiddenAt || '').slice(0, 10),
    r.hiddenReason ? (r.hiddenReason === 'other' && r.hiddenNote ? `Other: ${r.hiddenNote}` : REASON_SHORT[r.hiddenReason]) : '',
    r.test ? 'yes' : 'no', r.id,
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

interface Toast { text: string; undo?: () => Promise<void>; id: number }
type Dialog =
  | { kind: 'hide'; review: Pick<Row, 'id' | 'company'> }
  | { kind: 'flag'; review: Pick<Row, 'id' | 'company'> }
  | { kind: 'restore'; review: Pick<Row, 'id' | 'company' | 'hiddenReason' | 'hiddenNote'> }
  | null

export default function ReviewsConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/reviews'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/reviews\/([0-9a-f-]{36})/) || [])[1] || null

  const view = (VIEWS.some(v => v.key === sp.get('view')) ? sp.get('view') : DEFAULT_VIEW) as View
  const qsString = sp.toString()
  const [tick, setTick] = useState(0)
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    if (!p.get('view')) p.set('view', view)
    p.set('t', String(tick))
    return `/api/admin/reviews?${p.toString()}`
  }, [qsString, tick, view])
  const list = useAdminFetch<ListRes>(listUrl)
  const [lastGood, setLastGood] = useState<ListRes | null>(null)
  useEffect(() => { if (list.state === 'ok') setLastGood(list.data) }, [list])
  // A failed load shows nothing it read before: no stale rows, no counts.
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    const base = openId ? `/admin/reviews/${openId}` : '/admin/reviews'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openReview = (id: string) => router.push(`/admin/reviews/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeReview = useCallback(() => router.push(`/admin/reviews${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

  const [q, setQ] = useState(sp.get('q') || '')
  useEffect(() => { setQ(sp.get('q') || '') }, [sp])
  useEffect(() => {
    const cur = sp.get('q') || ''
    if (q === cur) return
    const t = setTimeout(() => go({ q: q || null }), 300)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  const [hi, setHi] = useState(-1)
  useEffect(() => { setHi(-1) }, [qsString])
  const [phoneFilters, setPhoneFilters] = useState(false)
  const rows = data?.rows || []

  // ── toast and actions ────────────────────────────────────────────────────
  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 10000)
    return () => clearTimeout(t)
  }, [toast])
  const say = useCallback((text: string, undo?: () => Promise<void>) => setToast({ text, undo, id: Date.now() }), [])
  const post = useCallback(async (body: object) => {
    const r = await fetch('/api/admin/reviews', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) throw new Error(res?.error || 'The action failed. Nothing was confirmed as changed.')
    return res
  }, [token])
  const [detailTick, setDetailTick] = useState(0)
  const changed = useCallback(() => { setTick(t => t + 1); setDetailTick(t => t + 1) }, [])
  const [dialog, setDialog] = useState<Dialog>(null)

  const hide = async (id: string, reason: Reason, note: string) => {
    const res = await post({ action: 'hide', reviewId: id, reason, note })
    setDialog(null); changed()
    const label = reason === 'other' ? `Other: ${note}` : REASON_SHORT[reason]
    say(`Hidden · ${label}. It’s off the employer’s page.`, async () => {
      await post({ action: 'undo_hide', reviewId: id, hiddenAt: res.hiddenAt })
      changed(); say('Undone. The review is back on the employer’s page, exactly as it was.')
    })
  }
  const flag = async (id: string, note: string) => {
    await post({ action: 'flag', reviewId: id, note })
    setDialog(null); changed(); say('Flagged. It stays on the employer’s page.')
  }
  const keep = async (id: string) => {
    try { await post({ action: 'keep', reviewId: id }); changed(); say('Kept published. The flag is cleared.') }
    catch (e: any) { say(e.message) }
  }
  const restore = async (id: string) => {
    await post({ action: 'restore', reviewId: id })
    setDialog(null); changed(); say('Restored. It’s back on the employer’s page.')
  }

  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`/api/admin/reviews?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { say('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(res.rows, `thrive-reviews-${view}.csv`)
  }

  // ── keys: J/K move, Enter opens, Esc closes ───────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey || dialog) return
      if (openId) { if (e.key === 'Escape') closeReview(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openReview(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('employer')) chips.push({ key: 'employer', label: `Employer: ${sp.get('employer')}` })
  if (sp.get('rating')) chips.push({ key: 'rating', label: `Rating: ${sp.get('rating')} / 5` })
  if (sp.get('posted')) chips.push({ key: 'posted', label: `Posted: ${POSTED[sp.get('posted') as string] || sp.get('posted')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, employer: null, rating: null, posted: null }) }
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.length ? items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)
        : <button type="button" disabled>Nothing to choose in this view</button>}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('employer', 'Employer', (data?.options.employers || []).map(x => [x, x]))}
      {menu('rating', 'Rating', ['5', '4', '3', '2', '1'].map(n => [n, `${n} / 5`]))}
      {menu('posted', 'Posted', Object.entries(POSTED))}
    </>
  )

  const sortBy = (key: string) => {
    const cur = sp.get('sort') || 'posted'
    const dir = cur === key && sp.get('dir') !== 'asc' ? 'asc' : 'desc'
    go({ sort: key, dir })
  }
  const thSort = (key: string, label: string, className?: string) => (
    <th className={className} aria-sort={(sp.get('sort') || 'posted') === key ? (sp.get('dir') === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={u.thBtn} onClick={() => sortBy(key)}>{label}<ArrowUpDown size={11} /></button>
    </th>
  )

  const counts = list.state === 'error' ? null : data?.counts || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[0]
  // Nothing in the table at all (test reviews included) and nothing narrowed: the one honest card.
  const nothingAtAll = !!data && data.everyReview === 0 && !anyFilter

  const subline = (() => {
    if (list.state === 'error') return 'The count didn’t load'
    if (!data) return ' '
    const n = data.counts.all
    if (n === 0) return 'No reviews yet · test accounts left out'
    const avg = data.average.value === null
      ? 'no average: every one is hidden'
      : `average ${fmtAvg(data.average.value)} out of 5 from ${plural(data.average.from, 'review')}`
    return `${plural(n, 'review')} · ${avg} · test accounts left out`
  })()

  const rowMenu = (r: Row) => (
    <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />} testid="row-menu">{close => (<>
      <button type="button" onClick={() => { close(); openReview(r.id) }}>Open review</button>
      <button type="button" onClick={() => { close(); window.open(`/reviews/${encodeURIComponent(r.company)}`, '_blank', 'noopener') }}>Open employer’s reviews page</button>
      {r.reviewerId
        ? <button type="button" onClick={() => { close(); router.push(`/admin/users/${r.reviewerId}`) }}>Open reviewer</button>
        : <button type="button" disabled>Open reviewer · not recorded</button>}
      {r.status === 'published' && <button type="button" onClick={() => { close(); setDialog({ kind: 'flag', review: r }) }} data-testid="menu-flag">Flag…</button>}
      {r.status === 'flagged' && <button type="button" onClick={() => { close(); keep(r.id) }} data-testid="menu-keep">Keep published</button>}
      {r.status === 'hidden'
        ? <button type="button" onClick={() => { close(); setDialog({ kind: 'restore', review: r }) }} data-testid="menu-restore">Restore</button>
        : <button type="button" onClick={() => { close(); setDialog({ kind: 'hide', review: r }) }} data-testid="menu-hide">Hide…</button>}
    </>)}</Dropdown>
  )
  const sortLabel = (sp.get('sort') || 'posted') === 'rating' ? 'by rating' : (sp.get('sort') || 'posted') === 'employer' ? 'by employer' : 'newest first'

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Reviews</h1>
          <p data-testid="rev-sub">{subline}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO, u.tbWide)} onClick={exportAll} disabled={list.state !== 'ok'} data-testid="export"><Download size={15} strokeWidth={1.8} /> Export CSV</button>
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
        {list.state === 'error' && <Failed what="The reviews" onRetry={list.retry} body="Nothing was read, so no reviews and no counts are shown. That doesn’t mean there are none." />}
        {list.state === 'loading' && !lastGood && <Skeleton lines={6} height={16} />}
        {data && list.state !== 'error' && nothingAtAll && (
          <div data-testid="rev-empty"><Empty icon={<Star size={20} strokeWidth={1.8} />} title="No reviews yet" body={EMPTY_BODY} /></div>
        )}
        {data && list.state !== 'error' && !nothingAtAll && (<>
          <div className={u.tb}>
            <label className={u.search}>
              <Search size={15} strokeWidth={1.8} />
              <input type="search" placeholder="Search employer or review" value={q} onChange={e => setQ(e.target.value)} aria-label="Search employer or review" data-testid="rev-search" />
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
          <div className={cx(u.addr, j.addr)} data-testid="rev-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/reviews<b>{listQs ? `?${listQs}` : ''}</b></code></div>

          {data.total === 0
            ? (anyFilter
              ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title="No reviews match these filters"
                  body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                  action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters} data-testid="reset-empty">Reset filters</button>} />
              : <EmptyView view={view} />)
            : (<>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, rv.rt)} data-testid="rev-table">
                  <thead><tr>
                    {thSort('employer', 'Employer')}
                    {thSort('rating', 'Rating', rv.rate)}
                    <th>Review</th>
                    {thSort('posted', 'Posted')}
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className={cx(u.row, hi === i && u.rowHi)} onClick={() => openReview(r.id)} data-testid="rev-row" data-review-id={r.id}>
                        <td>
                          <div className={c.who}>
                            <span className={j.sq} aria-hidden="true">{initials(r.company)}</span>
                            <div className={rv.emp}>
                              <b>{r.company}{r.test && <span className={c.prop}>TEST</span>}</b>
                              <span>by a candidate</span>
                            </div>
                          </div>
                        </td>
                        <td className={rv.rate}><Rating n={r.rating} /></td>
                        <td>
                          <div className={rv.rev}>
                            <b data-testid="preview" title={r.preview}>&ldquo;{r.preview}&rdquo;</b>
                            <SubLine r={r} />
                          </div>
                        </td>
                        <td>{shortDate(r.postedAt)}</td>
                        <td><StatusBadge s={r.status} /></td>
                        <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="rev-cards">
                <div className={j.cardHead}><span>{plural(data.total, 'review')}, {sortLabel}</span></div>
                {rows.map(r => (
                  <div key={r.id} className={u.card} onClick={() => openReview(r.id)} data-testid="rev-card" data-review-id={r.id}>
                    <span className={j.sq} aria-hidden="true">{initials(r.company)}</span>
                    <div className={u.tx}>
                      <b>{r.company}<span className={rv.cardRate}><Rating n={r.rating} /></span>{r.test && <span className={c.prop}>TEST</span>}</b>
                      <span className={u.l} data-testid="preview">&ldquo;{r.preview}&rdquo;</span>
                      {r.status !== 'published' && <span className={cx(u.l, r.status === 'flagged' && c.amberTx)}>{r.status === 'flagged' ? flagLine(r.flagNote) : hiddenLine(r)}</span>}
                      <span className={u.l}><StatusBadge s={r.status} /> · {shortDate(r.postedAt)}</span>
                    </div>
                    <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                  </div>
                ))}
              </div>
            </>)}
          <div className={c.tf}>
            <span className={rv.footNote} data-testid="foot-note">{FOOTER_NOTE}</span>
            {data.total > 0 && (
              <div className={c.r}>
                <span>Page <b data-testid="rev-page">{data.page}</b> of <b>{data.totalPages}</b></span>
                <span className={u.pager}>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page" data-testid="next-page"><ChevronRight size={16} /></button>
                </span>
              </div>
            )}
          </div>
        </>)}
      </section>

      {toast && (
        <div className={c.toast} role="status" data-testid="toast">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" data-testid="toast-undo" onClick={() => { const f = toast.undo!; setToast(null); f().catch(e => say(e.message || 'Undo failed. Check the review before trying again.')) }}>Undo</button>}
        </div>
      )}

      {openId && <ReviewPanel id={openId} tick={detailTick} onClose={closeReview}
        onHide={rw => setDialog({ kind: 'hide', review: rw })}
        onFlag={rw => setDialog({ kind: 'flag', review: rw })}
        onKeep={keep}
        onRestore={rw => setDialog({ kind: 'restore', review: rw })} />}

      {dialog?.kind === 'hide' && <HideDialog onCancel={() => setDialog(null)} onHide={(reason, note) => hide(dialog.review.id, reason, note)} />}
      {dialog?.kind === 'flag' && <FlagDialog onCancel={() => setDialog(null)} onFlag={note => flag(dialog.review.id, note)} />}
      {dialog?.kind === 'restore' && <RestoreDialog review={dialog.review} onCancel={() => setDialog(null)} onRestore={() => restore(dialog.review.id)} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const text: Record<View, [string, string]> = {
    all: ['No reviews yet', EMPTY_BODY],
    flagged: ['Nothing flagged', 'A review appears here when you flag it to look at later. Flagging doesn’t take it off the employer’s page.'],
    published: ['No published reviews', 'Every review is flagged or hidden.'],
    hidden: ['Nothing hidden', 'A review you hide appears here, with its reason, and can be restored.'],
    test: ['No test-account reviews', 'Reviews written by an account flagged as ours, or about one of our test employers, appear here.'],
  }
  return <Empty icon={<Star size={20} strokeWidth={1.8} />} title={text[view][0]} body={text[view][1]} />
}

// ── the review panel ────────────────────────────────────────────────────────

function HistoryList({ d }: { d: Detail }) {
  const lines: { key: string; when: string; title: string }[] = [{ key: 'posted', when: shortDate(d.review.postedAt), title: 'Posted' }]
  for (const e of d.history) {
    const by = e.by ? ` (${e.by})` : ''
    let title: string
    if (e.action === 'flag') title = `Flagged by Thrive${by}${e.note ? ` · ${e.note}` : ''}`
    else if (e.action === 'keep') title = `Kept published by Thrive${by} · flag cleared`
    else if (e.action === 'hide') title = `Hidden by Thrive${by} · ${e.reason === 'other' && e.note ? e.note : REASON_SHORT[e.reason as Reason] || 'no reason recorded'}`
    else title = e.reason === 'undo' ? `Hide undone by Thrive${by}` : `Restored by Thrive${by}`
    lines.push({ key: e.id, when: shortDate(e.at), title })
  }
  return <div data-testid="history">{lines.map(l => <div className={u.kvRow} key={l.key}><span>{l.when}</span><span>{l.title}</span></div>)}</div>
}

function ReviewPanel({ id, tick, onClose, onHide, onFlag, onKeep, onRestore }: {
  id: string; tick: number; onClose: () => void
  onHide: (r: Row) => void; onFlag: (r: Row) => void; onKeep: (id: string) => void; onRestore: (r: Row) => void
}) {
  const router = useRouter()
  const r = useAdminFetch<Detail>(`/api/admin/reviews?reviewId=${id}&t=${tick}`)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [id])
  const d = r.state === 'ok' ? r.data : null
  const rw = d?.review

  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={cx(u.panel, rv.panel)} role="dialog" aria-modal="true" aria-labelledby="rev-title" data-testid="rev-panel">
        <div className={u.pHead}>
          <div className={cx(j.sq, j.sqLg)} aria-hidden="true">{initials(rw?.company, '')}</div>
          <div className={u.tx}>
            <h2 id="rev-title">{rw ? `${rw.company} · ${rw.rating} / 5` : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p className={rv.byline} data-testid="byline">{rw ? `Posted ${shortDate(rw.postedAt)} by a candidate${rw.description ? ` · their description: ${rw.description}` : ''}` : ' '}</p>
            {rw && <div className={u.badges}><StatusBadge s={rw.status} />{rw.test && <span className={c.bdg}>Test account</span>}</div>}
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This review" onRetry={r.retry} />}
        {d && rw && (
          <>
            <div className={u.pBody}>
              <div className={u.blk}>
                <h4>The review</h4>
                <div className={rv.words} data-testid="words">
                  {rw.title && <h5 data-testid="words-title">&ldquo;{rw.title}&rdquo;</h5>}
                  {rw.pros && <><small>Pros</small><p data-testid="words-pros">{rw.pros}</p></>}
                  {rw.cons && <><small>Cons</small><p data-testid="words-cons">{rw.cons}</p></>}
                </div>
              </div>
              {rw.status === 'flagged' && (
                <div className={u.blk} data-testid="why-flagged">
                  <h4>Why it&rsquo;s flagged</h4>
                  <div className={u.kvRow}><span>Flagged by</span><span>Thrive{d.flag?.by ? ` (${d.flag.by})` : ''}</span></div>
                  <div className={u.kvRow}><span>Note</span>{d.flag?.note ? <span>{d.flag.note}</span> : <span className={c.faint}>No note</span>}</div>
                  <div className={u.kvRow}><span>When</span>{d.flag ? <span>{shortDate(d.flag.at)}</span> : <span className={c.faint}>Not recorded</span>}</div>
                </div>
              )}
              {rw.status === 'hidden' && (
                <div className={u.blk} data-testid="why-hidden">
                  <h4>Why it&rsquo;s hidden</h4>
                  <div className={u.kvRow}><span>Reason</span><span>{rw.hiddenReason ? REASONS.find(x => x.key === rw.hiddenReason)?.label.replace(' (add a note)', '') : 'Not recorded'}</span></div>
                  {rw.hiddenNote && <div className={u.kvRow}><span>Note</span><span>{rw.hiddenNote}</span></div>}
                  <div className={u.kvRow}><span>Hidden by</span><span>Thrive{rw.hiddenBy ? ` (${rw.hiddenBy})` : ''}</span></div>
                  <div className={u.kvRow}><span>When</span><span>{shortDate(rw.hiddenAt)}</span></div>
                </div>
              )}
              <div className={u.blk}>
                <h4>History</h4>
                <HistoryList d={d} />
              </div>
            </div>
            <div className={cx(u.pFoot, rv.foot)}>
              <button type="button" className={cx(c.b, c.bO)} disabled={!rw.reviewerId} onClick={() => rw.reviewerId && router.push(`/admin/users/${rw.reviewerId}`)} data-testid="panel-reviewer"><UsersIcon size={15} /> Open reviewer</button>
              <a className={cx(c.b, c.bGh)} href={`/reviews/${encodeURIComponent(rw.company)}`} target="_blank" rel="noreferrer" data-testid="panel-public"><ExternalLink size={15} /> Employer&rsquo;s page</a>
              <span className={u.sp} />
              {rw.status === 'published' && <button type="button" className={cx(c.b, c.bO)} onClick={() => onFlag(rw)} data-testid="panel-flag"><Flag size={15} /> Flag…</button>}
              {rw.status === 'flagged' && <button type="button" className={cx(c.b, c.bO)} onClick={() => onKeep(rw.id)} data-testid="panel-keep">Keep published</button>}
              {rw.status === 'hidden'
                ? <button type="button" className={cx(c.b, c.bP)} onClick={() => onRestore(rw)} data-testid="panel-restore"><RotateCcw size={15} /> Restore</button>
                : <button type="button" className={cx(c.b, c.bP)} onClick={() => onHide(rw)} data-testid="panel-hide"><EyeOff size={15} /> Hide…</button>}
            </div>
          </>
        )}
      </aside>
    </>
  )
}

// ── dialogs ─────────────────────────────────────────────────────────────────

function HideDialog({ onCancel, onHide }: { onCancel: () => void; onHide: (reason: Reason, note: string) => Promise<void> }) {
  const [reason, setReason] = useState<Reason>('personal_details')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (reason === 'other' && !note.trim()) { setErr('Add a short note for “Other”.'); return }
    setBusy(true); setErr(null)
    try { await onHide(reason, note.trim()) } catch (e: any) { setErr(e.message); setBusy(false) }
  }
  return (
    <DialogShell labelId="hide-title" title="Hide this review?" onCancel={onCancel}
      body="It disappears from the employer’s page. The words are kept, unchanged, and you can restore it from Hidden."
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy} data-testid="confirm-hide">{busy ? 'Hiding…' : 'Hide review'}</button>
      </>}>
      <div className={j.opts} role="radiogroup" aria-label="Reason">
        {REASONS.map(x => (
          <label key={x.key} className={cx(j.opt, reason === x.key && j.optOn)}>
            <input type="radio" name="reason" value={x.key} checked={reason === x.key} onChange={() => setReason(x.key)} data-testid={`reason-${x.key}`} />
            <span><b>{x.label}</b></span>
          </label>
        ))}
      </div>
      {reason === 'other' && <input className={j.note} maxLength={200} placeholder="A short note" value={note} onChange={e => setNote(e.target.value)} aria-label="A short note" data-testid="hide-note" />}
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}

function FlagDialog({ onCancel, onFlag }: { onCancel: () => void; onFlag: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { setBusy(true); setErr(null); try { await onFlag(note.trim()) } catch (e: any) { setErr(e.message); setBusy(false) } }
  return (
    <DialogShell labelId="flag-title" title="Flag this review?" onCancel={onCancel}
      body="A note for Thrive to look at it later. It stays on the employer’s page, and nobody is told."
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy} data-testid="confirm-flag">{busy ? 'Flagging…' : 'Flag'}</button>
      </>}>
      <input className={j.note} maxLength={200} placeholder="A short note (optional)" value={note} onChange={e => setNote(e.target.value)} aria-label="A short note (optional)" data-testid="flag-note" />
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}

function RestoreDialog({ review, onCancel, onRestore }: { review: Pick<Row, 'company' | 'hiddenReason' | 'hiddenNote'>; onCancel: () => void; onRestore: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { setBusy(true); setErr(null); try { await onRestore() } catch (e: any) { setErr(e.message); setBusy(false) } }
  const why = review.hiddenReason ? ` It was hidden as: ${review.hiddenReason === 'other' && review.hiddenNote ? review.hiddenNote : REASON_SHORT[review.hiddenReason]}.` : ''
  return (
    <DialogShell labelId="restore-title" title="Restore this review?" onCancel={onCancel}
      body={`It goes back on ${review.company}’s page straight away, with its words unchanged.${why} The reason is cleared.`}
      foot={<>
        <button type="button" className={cx(c.b, c.bO)} onClick={onCancel}>Cancel</button>
        <button type="button" className={cx(c.b, c.bP)} onClick={go} disabled={busy} data-testid="confirm-restore">{busy ? 'Restoring…' : 'Restore'}</button>
      </>}>
      {err && <p className={j.err} role="alert">{err}</p>}
    </DialogShell>
  )
}
