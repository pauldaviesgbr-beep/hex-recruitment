'use client'

// MESSAGES (admin round 5, 9 Dec 2026).
//
// One persistent console under app/admin/messages/layout.tsx, so opening the
// conversation panel (/admin/messages/<id>) never reloads the list. Built on
// the Users, Jobs and Applications pieces.
//
// IT ANSWERS "HAS THE EMPLOYER REPLIED?" FIRST: the default view is No reply
// from employer, longest wait first.
//
// THE AUTOMATIC "I'VE APPLIED" MESSAGE IS THRIVE'S, NEVER THE CANDIDATE'S: it
// is never quoted in the list and never counted as a real message
// (lib/adminMessages classifyThread).
//
// READ-ONLY. Admin never sends, edits or deletes a message, and opening a
// conversation writes nothing: the panel has no reply box, and the API it reads
// exports GET only. No bulk actions; Export CSV carries no message text (Q6).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  SlidersHorizontal, ArrowUpDown, Link2, MessageSquare, Users as UsersIcon, Briefcase, FileText,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, useDismiss, consoleStyles as c } from './ui'
import u from './users.module.css'
import j from './jobs.module.css'
import a from './applications.module.css'
import m from './messages.module.css'
import { roleFromTitle } from '@/lib/jobTitle'

type View = 'all' | 'no-reply' | 'replied' | 'real' | 'test'
type AutoKind = 'apply' | 'shift-available' | 'shift-withdrawn'
type Last =
  | { kind: 'automatic'; auto: AutoKind; at: string | null }
  | { kind: 'candidate' | 'employer'; preview: string; at: string | null }
  | { kind: 'deleted'; at: string | null }
  | { kind: 'none' }
interface Row {
  id: string; candidateId: string | null; erased: boolean; candidate: string | null; employer: string | null
  title: string | null; fullTitle: boolean; jobId: string | null; shift: boolean; test: boolean
  automatic: number; realCandidate: number; realEmployer: number; deleted: number; messages: number
  startedAt: string | null; lastActiveAt: string | null; repliedAt: string | null; waitDays: number | null; last: Last
}
interface ListRes {
  view: View; rows: Row[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<View, number>; everyConversation: number
  options: { employers: string[] }
}
interface Bubble { id: string; kind: 'automatic' | 'candidate' | 'employer' | 'deleted' | 'other'; text: string | null; sender: string | null; at: string | null }
interface Detail { conversation: Row; applicationId: string | null; thread: Bubble[] }

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'no-reply', label: 'No reply from employer' },
  { key: 'replied', label: 'Employer replied' },
  { key: 'real', label: 'Real messages' },
  { key: 'test', label: 'Test accounts' },
]
const DEFAULT_VIEW: View = 'no-reply'
const FILTER_KEYS = ['q', 'employer', 'started', 'active'] as const
const WHEN: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
const FOOTER_NOTE = '“Automatic” is the message Thrive posts for the candidate when they apply. It doesn’t count as a real message.'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dayWord = (n: number) => plural(n, 'day')

const candName = (r: Pick<Row, 'erased' | 'candidate'>) => (r.erased ? 'Erased candidate' : r.candidate || 'No name given')
const advertTitle = (r: Pick<Row, 'title' | 'fullTitle'>) => (r.fullTitle ? r.title : roleFromTitle(r.title)) || 'Untitled advert'
const countsLine = (r: Row) => (r.realCandidate + r.realEmployer > 0 ? `Candidate ${r.realCandidate} · Employer ${r.realEmployer}` : 'Automatic only')
const autoText = (r: Pick<Row, 'title'>, auto: AutoKind) =>
  auto === 'apply' ? `Automatic · applied for ${roleFromTitle(r.title) || 'an untitled advert'}`
  : auto === 'shift-available' ? `Automatic · available for ${r.title || 'a shift'}`
  : `Automatic · no longer available for ${r.title || 'a shift'}`

function Avatar({ r, big }: { r: Pick<Row, 'erased' | 'candidate'>; big?: boolean }) {
  if (r.erased) return <div className={cx(c.av, a.avErased)} aria-hidden="true">—</div>
  return <div className={c.av} aria-hidden="true" style={big ? undefined : undefined}>{initials(r.candidate)}</div>
}

function ReplyStatus({ r, short }: { r: Pick<Row, 'repliedAt' | 'waitDays'>; short?: boolean }) {
  if (r.repliedAt) return <span className={m.replied} data-testid="reply-status" data-replied="yes"><i aria-hidden="true" />Replied {shortDate(r.repliedAt)}</span>
  return <span className={c.amberTx} data-testid="reply-status" data-replied="no">{short ? 'no reply' : 'No reply'} · {dayWord(r.waitDays ?? 0)}</span>
}

function LastCell({ r }: { r: Row }) {
  const L = r.last
  if (L.kind === 'automatic') return (
    <div className={m.last} data-testid="last" data-kind="automatic">
      <b className={m.auto}>{autoText(r, L.auto)}</b>
      <span>{shortDate(L.at)} · Thrive, {L.auto === 'apply' ? 'on applying' : 'for the candidate'}</span>
    </div>
  )
  if (L.kind === 'candidate' || L.kind === 'employer') return (
    <div className={m.last} data-testid="last" data-kind={L.kind}>
      <b className={m.quote} title={L.preview}>&ldquo;{L.preview}&rdquo;</b>
      <span>{shortDate(L.at)} · {L.kind === 'candidate' ? 'Candidate' : 'Employer'}</span>
    </div>
  )
  if (L.kind === 'deleted') return (
    <div className={m.last} data-testid="last" data-kind="deleted"><b className={m.auto}>Message deleted</b><span>{shortDate(L.at)}</span></div>
  )
  return <div className={m.last} data-testid="last" data-kind="none"><b className={m.auto}>No message saved</b><span>Started {shortDate(r.startedAt)}</span></div>
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
/** Q6: names, employer, advert, dates, counts and reply status. NO message text. */
function downloadCsv(rows: Row[], name: string) {
  const head = ['Candidate', 'Employer', 'Advert', 'Started', 'Last active', 'Automatic messages', 'Candidate messages', 'Employer messages', 'Employer replied', 'Replied on', 'Days waiting', 'Test account', 'Conversation id']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(r => [
    candName(r), r.employer, r.title, (r.startedAt || '').slice(0, 10), (r.lastActiveAt || '').slice(0, 10),
    r.automatic, r.realCandidate, r.realEmployer, r.repliedAt ? 'yes' : 'no', (r.repliedAt || '').slice(0, 10),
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

export default function MessagesConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/messages'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/messages\/([0-9a-f-]{36})/) || [])[1] || null

  const view = (VIEWS.some(v => v.key === sp.get('view')) ? sp.get('view') : DEFAULT_VIEW) as View
  const qsString = sp.toString()
  const [tick] = useState(0)
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    if (!p.get('view')) p.set('view', view)
    p.set('t', String(tick))
    return `/api/admin/messages?${p.toString()}`
  }, [qsString, tick, view])
  const list = useAdminFetch<ListRes>(listUrl)
  const [lastGood, setLastGood] = useState<ListRes | null>(null)
  useEffect(() => { if (list.state === 'ok') setLastGood(list.data) }, [list])
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    const base = openId ? `/admin/messages/${openId}` : '/admin/messages'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openConv = (id: string) => router.push(`/admin/messages/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeConv = useCallback(() => router.push(`/admin/messages${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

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

  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 8000)
    return () => clearTimeout(t)
  }, [toast])
  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`/api/admin/messages?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { setToast({ text: 'The export didn’t run. Nothing was downloaded.', id: Date.now() }); return }
    downloadCsv(res.rows, `thrive-messages-${view}.csv`)
  }

  // ── keys: J/K move, Enter opens, Esc closes ───────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (openId) { if (e.key === 'Escape') closeConv(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openConv(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('employer')) chips.push({ key: 'employer', label: `Employer: ${sp.get('employer')}` })
  if (sp.get('started')) chips.push({ key: 'started', label: `Started: ${WHEN[sp.get('started') as string] || sp.get('started')}` })
  if (sp.get('active')) chips.push({ key: 'active', label: `Last active: ${WHEN[sp.get('active') as string] || sp.get('active')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, employer: null, started: null, active: null }) }
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.length ? items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)
        : <button type="button" disabled>Nothing to choose in this view</button>}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('employer', 'Employer', (data?.options.employers || []).map(x => [x, x]))}
      {menu('started', 'Started', Object.entries(WHEN))}
      {menu('active', 'Last active', Object.entries(WHEN))}
    </>
  )

  const defaultSort = view === 'no-reply' ? 'wait' : 'active'
  const sortBy = (key: string) => {
    const cur = sp.get('sort') || defaultSort
    const dir = cur === key && sp.get('dir') !== 'asc' ? 'asc' : 'desc'
    go({ sort: key, dir })
  }
  const thSort = (key: string, label: string) => (
    <th aria-sort={(sp.get('sort') || defaultSort) === key ? (sp.get('dir') === 'asc' ? 'ascending' : 'descending') : 'none'}>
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
      {r.jobId
        ? <button type="button" onClick={() => { close(); router.push(`/admin/jobs/${r.jobId}`) }}>Open advert</button>
        : <button type="button" disabled>Open advert · {r.shift ? 'a shift, not an advert' : 'advert gone'}</button>}
      <button type="button" onClick={() => { close(); openConv(r.id) }}>Open conversation</button>
    </>)}</Dropdown>
  )
  const sortLabel = (sp.get('sort') || defaultSort) === 'wait' ? 'longest wait first' : (sp.get('sort') || defaultSort) === 'candidate' ? 'by name' : 'latest activity first'

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Messages</h1>
          <p data-testid="msg-sub">{counts ? `${plural(counts.all, 'conversation')} · test accounts left out · read-only` : list.state === 'error' ? 'The count didn’t load' : ' '}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO)} onClick={exportAll} disabled={list.state !== 'ok'} data-testid="export"><Download size={15} strokeWidth={1.8} /> Export CSV</button>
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
            <input type="search" placeholder="Search candidate or employer" value={q} onChange={e => setQ(e.target.value)} aria-label="Search candidate or employer" data-testid="msg-search" />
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
        <div className={cx(u.addr, j.addr)} data-testid="msg-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/messages<b>{listQs ? `?${listQs}` : ''}</b></code></div>

        {list.state === 'error' && <Failed what="The conversations" onRetry={list.retry} body="Nothing was read, so no conversations and no counts are shown. That doesn’t mean there are none." />}
        {list.state === 'loading' && !lastGood && <Skeleton lines={8} height={16} />}
        {data && list.state !== 'error' && (data.total === 0
          ? (anyFilter
            ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title="No conversations match these filters"
                body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters}>Reset filters</button>} />
            : <EmptyView view={view} />)
          : (
            <>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, m.mt)} data-testid="msg-table">
                  <thead><tr>
                    {thSort('candidate', 'Candidate')}
                    <th>Employer · advert</th>
                    {thSort('active', 'Last message')}
                    {thSort('wait', 'Employer')}
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className={cx(u.row, hi === i && u.rowHi)} onClick={() => openConv(r.id)} data-testid="msg-row" data-conv-id={r.id}>
                        <td>
                          <div className={c.who}>
                            <Avatar r={r} />
                            <div className={m.cand}>
                              <b className={r.erased ? c.faint : undefined}>{candName(r)}{r.test && <span className={c.prop}>TEST</span>}</b>
                              <span data-testid="counts-line">{countsLine(r)}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className={m.emp} title={`${r.employer || ''} · ${r.title || ''}`}>
                            <b>{r.employer || 'Unknown employer'}</b>
                            <span data-testid="advert-title">{advertTitle(r)}</span>
                          </div>
                        </td>
                        <td><LastCell r={r} /></td>
                        <td><ReplyStatus r={r} /></td>
                        <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="msg-cards">
                <div className={j.cardHead}>
                  <span>{plural(data.total, 'conversation')}, {sortLabel}</span>
                </div>
                {rows.map(r => (
                  <div key={r.id} className={cx(u.card, m.card)} onClick={() => openConv(r.id)} data-testid="msg-card" data-conv-id={r.id}>
                    <Avatar r={r} />
                    <div className={u.tx}>
                      <b className={r.erased ? c.faint : undefined}>{candName(r)} <span className={m.arrow}>&rarr;</span> {r.employer || 'Unknown employer'}{r.test && <span className={c.prop}>TEST</span>}</b>
                      <span className={u.l} data-testid="advert-title">{advertTitle(r)}</span>
                      <span className={u.l}><span className={c.faint} data-testid="counts-line">{countsLine(r)}</span> · <ReplyStatus r={r} short /></span>
                    </div>
                    <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                  </div>
                ))}
              </div>
              <div className={c.tf}>
                <span className={m.footNote} data-testid="foot-note">{FOOTER_NOTE}</span>
                <div className={c.r}>
                  <span>Page <b data-testid="msg-page">{data.page}</b> of <b>{data.totalPages}</b></span>
                  <span className={u.pager}>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                    <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page" data-testid="next-page"><ChevronRight size={16} /></button>
                  </span>
                </div>
              </div>
            </>
          ))}
      </section>

      {toast && !openId && <div className={c.toast} role="status" data-testid="toast"><span>{toast.text}</span></div>}

      {openId && <ConvPanel id={openId} onClose={closeConv} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const text: Record<View, [string, string]> = {
    all: ['No conversations yet', 'A conversation starts when a candidate applies to an advert or shows interest in a shift.'],
    'no-reply': ['Every conversation has an employer reply', 'A conversation appears here while the employer hasn’t sent a message in it. Their decline, interview, offer and hire messages count as replies.'],
    replied: ['No employer has replied yet', 'A conversation appears here once the employer sends a message in it.'],
    real: ['No real messages yet', 'A conversation appears here once either side writes something themselves. Thrive’s automatic “I’ve applied” message doesn’t count.'],
    test: ['No test-account conversations', 'Conversations with an account flagged as ours appear here.'],
  }
  return <Empty icon={<MessageSquare size={20} strokeWidth={1.8} />} title={text[view][0]} body={text[view][1]} />
}

// ── the conversation panel ──────────────────────────────────────────────────

const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

function ConvPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter()
  const r = useAdminFetch<Detail>(`/api/admin/messages?conversationId=${id}`)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [id])
  const d = r.state === 'ok' ? r.data : null
  const cv = d?.conversation

  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={cx(u.panel, m.panel)} role="dialog" aria-modal="true" aria-labelledby="conv-title" data-testid="conv-panel">
        <div className={u.pHead}>
          {cv ? <Avatar r={cv} big /> : <div className={c.av} aria-hidden="true" />}
          <div className={u.tx}>
            <h2 id="conv-title">{cv ? <>{candName(cv)} <span className={m.arrow}>&rarr;</span> {cv.employer || 'Unknown employer'}</> : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p>{cv ? `About ${cv.title || 'an untitled advert'} · started ${shortDate(cv.startedAt)}` : ' '}</p>
            {cv && (
              <div className={u.badges}>
                {cv.repliedAt
                  ? <span className={cx(c.pill, c.pillDot, m.pillBlue)} data-testid="panel-reply">Replied {shortDate(cv.repliedAt)}</span>
                  : <span className={cx(c.pill, c.pillDot, c.pillWarn)} data-testid="panel-reply">No reply · {dayWord(cv.waitDays ?? 0)}</span>}
                <span className={c.pill}>Read-only</span>
                {cv.test && <span className={c.pill}>Test account</span>}
              </div>
            )}
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This conversation" onRetry={r.retry} />}
        {d && cv && (
          <>
            <div className={cx(u.pBody, m.thread)} data-testid="thread">
              {d.thread.length === 0 && <p className={c.note} style={{ margin: 0, textAlign: 'center' }}>No message was saved in this conversation.</p>}
              {d.thread.map(b => (
                <div key={b.id} className={cx(m.msg, b.kind === 'employer' ? m.left : m.right)} data-testid="bubble" data-kind={b.kind}>
                  <span className={m.meta}>{b.sender ? `${b.sender} · ` : ''}{when(b.at)}</span>
                  {b.kind === 'automatic' && <div className={cx(m.bub, m.bAuto)}><em>Automatic</em>{b.text}</div>}
                  {b.kind === 'candidate' && <div className={cx(m.bub, m.bCand)}>{b.text}</div>}
                  {b.kind === 'employer' && <div className={cx(m.bub, m.bEmp)}>{b.text}</div>}
                  {(b.kind === 'deleted' || b.kind === 'other') && <div className={cx(m.bub, m.bDel)}>Message deleted</div>}
                </div>
              ))}
              {!cv.repliedAt && <div className={m.noReply} data-testid="no-reply-note">No reply from {cv.employer || 'the employer'} yet · {dayWord(cv.waitDays ?? 0)}</div>}
            </div>
            <div className={cx(u.pFoot, m.foot)}>
              {!cv.erased && <button type="button" className={cx(c.b, c.bO)} disabled={!cv.candidateId} onClick={() => cv.candidateId && router.push(`/admin/users/${cv.candidateId}`)} data-testid="panel-candidate"><UsersIcon size={15} /> Open candidate</button>}
              <button type="button" className={cx(c.b, c.bO)} disabled={!cv.jobId} onClick={() => cv.jobId && router.push(`/admin/jobs/${cv.jobId}`)} data-testid="panel-advert"><Briefcase size={15} /> Open advert</button>
              <span className={u.sp} />
              <button type="button" className={cx(c.b, c.bP)} disabled={!d.applicationId} onClick={() => d.applicationId && router.push(`/admin/applications/${d.applicationId}`)} data-testid="panel-application">
                <FileText size={15} /> {d.applicationId ? 'Open application' : 'No application found'}
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  )
}
