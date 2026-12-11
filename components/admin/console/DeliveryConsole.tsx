'use client'

// DELIVERY (admin round 7, 11 Dec 2026).
//
// One persistent console under app/admin/delivery/layout.tsx, so opening a
// send (/admin/delivery/<id>) never reloads the list. Built on the Users, Jobs
// and Reviews pieces. Two channels in the address: Email (default) and Push
// (?channel=push).
//
// READ-ONLY. Nothing here sends, re-sends or deletes. "Open in Resend" opens
// Resend's own record of the message in a new tab; it is labelled so it can't
// be read as "re-send".
//
// TRUE COUNTS: the header and every view count come from the server's one
// uncapped pass over the log. A failed load shows no counts and no zeros.
// Rows are in plain words: the server sends labels, never stored type strings.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal,
  SlidersHorizontal, ArrowUpDown, Link2, Mail, Bell, Info, Users as UsersIcon, ExternalLink, Copy, Inbox,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, useDismiss, consoleStyles as c } from './ui'
import { ukDateTime } from '@/lib/adminDelivery'
import u from './users.module.css'
import j from './jobs.module.css'
import d from './delivery.module.css'

type Channel = 'email' | 'push'
type EmailView = 'all' | 'refused' | 'candidates' | 'employers' | 'thrive' | 'test'
type PushView = 'all' | 'delivered' | 'nodevice' | 'refused' | 'test'
type Kind = 'candidate' | 'employer' | 'thrive' | 'test' | 'unknown'

interface EmailRow {
  id: string; personId: string | null; name: string | null; matched: boolean; address: string; kind: Kind; test: boolean
  label: string; subject: string; sentAt: string; accepted: boolean; reason: string | null; messageId: string | null
}
interface PushRow {
  id: string; personId: string | null; name: string | null; matched: boolean; kind: Kind; test: boolean
  title: string; label: string; sentAt: string; result: 'delivered' | 'nodevice' | 'refused'; reason: string | null
}
interface EmailList {
  view: EmailView; rows: EmailRow[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<EmailView, number>
  summary: { emails: number; accepted: number; refused: number; people: number; firstAt: string | null; everyRow: number }
  options: { types: string[] }
}
interface PushList {
  view: PushView; rows: PushRow[]; total: number; page: number; totalPages: number; perPage: number
  counts: Record<PushView, number>
  summary: { pushes: number; delivered: number; people: number; everyRow: number; unlogged: number | null }
  options: { types: string[] }
}

const EMAIL_VIEWS: { key: EmailView; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'refused', label: 'Refused' }, { key: 'candidates', label: 'To candidates' },
  { key: 'employers', label: 'To employers' }, { key: 'thrive', label: 'To Thrive' }, { key: 'test', label: 'Test accounts' },
]
const PUSH_VIEWS: { key: PushView; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'delivered', label: 'Delivered' }, { key: 'nodevice', label: 'No device' },
  { key: 'refused', label: 'Refused' }, { key: 'test', label: 'Test accounts' },
]
const FILTER_KEYS = ['q', 'type', 'sent'] as const
const SENT: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
const KIND_WORD: Record<Kind, string | null> = { candidate: 'Candidate', employer: 'Employer', thrive: 'Thrive', test: 'Test', unknown: null }
const LOG_START = '11 Aug'
const resendUrl = (id: string) => `https://resend.com/emails/${encodeURIComponent(id)}`
const fmt = (n: number) => n.toLocaleString('en-GB')
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`

function nameOf(r: { name: string | null; matched: boolean }) {
  if (!r.matched) return { text: 'Unknown', muted: true }
  if (!r.name) return { text: 'No name on the account', muted: true }
  return { text: r.name, muted: false }
}
const kindLine = (address: string | null, kind: Kind) => [address, KIND_WORD[kind]].filter(Boolean).join(' · ')

function EmailResult({ r }: { r: EmailRow }) {
  if (r.accepted) return <span className={cx(c.bdg, c.bdgOk)} data-testid="result" data-result="accepted">Accepted</span>
  return (
    <div className={d.result}>
      <span className={cx(c.bdg, c.bdgW)} data-testid="result" data-result="refused">Refused</span>
      <span className={d.why} data-testid="why" title={r.reason || undefined}>{r.reason || 'No reason recorded'}</span>
    </div>
  )
}
function PushResultCell({ r }: { r: PushRow }) {
  if (r.result === 'delivered') return <span className={cx(c.bdg, c.bdgOk)} data-testid="result" data-result="delivered">Delivered</span>
  if (r.result === 'nodevice') return <span className={d.nodevice} data-testid="result" data-result="nodevice">No device</span>
  return (
    <div className={d.result}>
      <span className={cx(c.bdg, c.bdgW)} data-testid="result" data-result="refused">Refused</span>
      <span className={d.why} data-testid="why">{r.reason}</span>
    </div>
  )
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
/** Metadata only: there are no bodies to export, and none are stored. */
function downloadCsv(channel: Channel, rows: (EmailRow | PushRow)[], name: string) {
  const head = channel === 'email'
    ? ['Sent (UK time)', 'To', 'Address', 'Kind', 'Email', 'Subject', 'Result', 'Reason', 'Message ID', 'Log id']
    : ['Sent (UK time)', 'To', 'Kind', 'Notification', 'Title', 'Result', 'Reason', 'Log id']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(x => (channel === 'email'
    ? (() => { const r = x as EmailRow; return [ukDateTime(r.sentAt), nameOf(r).text, r.address, KIND_WORD[r.kind] || '', r.label, r.subject, r.accepted ? 'Accepted' : 'Refused', r.accepted ? '' : r.reason || 'No reason recorded', r.messageId || '', r.id] })()
    : (() => { const r = x as PushRow; return [ukDateTime(r.sentAt), nameOf(r).text, KIND_WORD[r.kind] || '', r.label, r.title, r.result === 'delivered' ? 'Delivered' : r.result === 'nodevice' ? 'No device' : 'Refused', r.reason || '', r.id] })()
  ).map(csvCell).join(',')))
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

export default function DeliveryConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/delivery'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/delivery\/([0-9a-f-]{36})/) || [])[1] || null
  const channel: Channel = sp.get('channel') === 'push' ? 'push' : 'email'
  const VIEWS = (channel === 'email' ? EMAIL_VIEWS : PUSH_VIEWS) as { key: string; label: string }[]
  const view = VIEWS.some(v => v.key === sp.get('view')) ? (sp.get('view') as string) : 'all'

  const qsString = sp.toString()
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    p.delete('channel')
    if (!p.get('view')) p.set('view', view)
    return `/api/admin/${channel === 'email' ? 'emails' : 'push'}?${p.toString()}`
  }, [qsString, view, channel])
  const list = useAdminFetch<EmailList | PushList>(listUrl)
  const [lastGood, setLastGood] = useState<{ channel: Channel; data: EmailList | PushList } | null>(null)
  // useAdminFetch returns a NEW object every render, so this effect must not
  // depend on `list` itself, and must hand back the same state when nothing
  // changed. Wrapping the data in a fresh {channel, data} on every render was
  // an endless render loop that starved every navigation: the panel could not
  // open from a row or close with Esc (found by the round 7 drive).
  useEffect(() => {
    if (list.state !== 'ok') return
    setLastGood(prev => (prev && prev.channel === channel && prev.data === list.data ? prev : { channel, data: list.data }))
  }, [list.state, list.data, channel])
  // A failed load shows nothing it read before: no stale rows, no counts.
  const data = list.state === 'ok' ? list.data : list.state === 'loading' && lastGood?.channel === channel ? lastGood.data : null

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    const base = openId ? `/admin/delivery/${openId}` : '/admin/delivery'
    router.replace(p.toString() ? `${base}?${p.toString()}` : base, { scroll: false })
  }, [sp, openId, router])
  const listQs = qsString
  const openSend = (id: string) => router.push(`/admin/delivery/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closeSend = useCallback(() => router.push(`/admin/delivery${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])
  const switchChannel = (ch: Channel) => router.replace(ch === 'push' ? '/admin/delivery?channel=push' : '/admin/delivery', { scroll: false })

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
  const rows = (data?.rows || []) as (EmailRow | PushRow)[]

  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t) }, [toast])
  const copyId = async (id: string) => {
    try { await navigator.clipboard.writeText(id); setToast('Message ID copied.') } catch { setToast('Couldn’t copy. Select the ID in the panel instead.') }
  }

  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`${listUrl.split('?')[0]}?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const res = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !res || res.error) { setToast('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(channel, res.rows, `thrive-${channel === 'email' ? 'emails' : 'push'}-${view}.csv`)
  }

  // ── keys: J/K move, Enter opens, Esc closes ───────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (openId) { if (e.key === 'Escape') closeSend(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openSend(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── filters ──────────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('type')) chips.push({ key: 'type', label: `Type: ${sp.get('type')}` })
  if (sp.get('sent')) chips.push({ key: 'sent', label: `Sent: ${SENT[sp.get('sent') as string] || sp.get('sent')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, type: null, sent: null }) }
  const menu = (key: string, label: string, items: [string, string][]) => !sp.get(key) && (
    <Dropdown label={<><Plus size={13} /> {label}</>} testid={`add-${key}`}>{close => (<>
      {items.length ? items.map(([v, l]) => <button type="button" key={v} onClick={() => { close(); go({ [key]: v }) }}>{l}</button>)
        : <button type="button" disabled>Nothing to choose in this view</button>}
    </>)}</Dropdown>
  )
  const filterMenus = (
    <>
      {menu('type', 'Type', (data?.options.types || []).map(x => [x, x]))}
      {menu('sent', 'Sent', Object.entries(SENT))}
    </>
  )
  const asc = sp.get('dir') === 'asc'

  const counts = list.state === 'error' ? null : (data?.counts as Record<string, number> | undefined) || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[0]

  const sub = (() => {
    if (list.state === 'error') return { long: 'The counts didn’t load', short: 'The counts didn’t load' }
    if (!data) return { long: ' ', short: ' ' }
    if (channel === 'email') {
      const s = (data as EmailList).summary
      return {
        long: `${plural(s.emails, 'email')} since ${LOG_START} · ${fmt(s.accepted)} accepted · ${fmt(s.refused)} refused · to ${plural(s.people, 'person', 'people')} · test accounts and emails to Thrive left out`,
        short: `${plural(s.emails, 'email')} since ${LOG_START} · ${fmt(s.refused)} refused`,
      }
    }
    const s = (data as PushList).summary
    return {
      long: `${plural(s.pushes, 'push', 'pushes')} tried since ${LOG_START} · ${fmt(s.delivered)} delivered · to ${plural(s.people, 'person', 'people')} · test accounts left out`,
      short: `${plural(s.pushes, 'push', 'pushes')} tried since ${LOG_START} · ${fmt(s.delivered)} delivered`,
    }
  })()

  const rowMenu = (r: EmailRow | PushRow) => (
    <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />} testid="row-menu">{close => (<>
      <button type="button" onClick={() => { close(); openSend(r.id) }}>Open {channel === 'email' ? 'email' : 'push'}</button>
      {r.personId && <button type="button" onClick={() => { close(); router.push(`/admin/users/${r.personId}`) }} data-testid="menu-person">Open person</button>}
      {channel === 'email' && (r as EmailRow).messageId && <button type="button" onClick={() => { close(); copyId((r as EmailRow).messageId!) }} data-testid="menu-copy">Copy message ID</button>}
    </>)}</Dropdown>
  )

  const isEmail = channel === 'email'
  const what = isEmail ? 'The send log' : 'The push log'

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Delivery</h1>
          <p data-testid="del-sub"><span className={d.subLong}>{sub.long}</span><span className={d.subShort}>{sub.short}</span></p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO, u.tbWide)} onClick={exportAll} disabled={list.state !== 'ok'} data-testid="export"><Download size={15} strokeWidth={1.8} /> Export CSV</button>
        </div>
      </div>

      <div className={cx(c.seg, d.channel)} role="tablist" aria-label="Channel">
        <button type="button" role="tab" aria-selected={isEmail} className={cx(c.segBtn, isEmail && c.segOn)} onClick={() => switchChannel('email')} data-testid="channel-email"><Mail size={14} strokeWidth={1.8} /> Email</button>
        <button type="button" role="tab" aria-selected={!isEmail} className={cx(c.segBtn, !isEmail && c.segOn)} onClick={() => switchChannel('push')} data-testid="channel-push"><Bell size={14} strokeWidth={1.8} /> Push</button>
      </div>

      {counts && (
        <div className={u.views} style={{ marginTop: 14 }}>
          <div className={cx(c.seg, u.segDesk)} role="tablist" aria-label="Saved views">
            {VIEWS.map(v => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={cx(c.segBtn, view === v.key && c.segOn)}
                onClick={() => go({ view: v.key, dir: null })} data-testid={`view-${v.key}`}>
                {v.label}<b data-testid={`count-${v.key}`}>{fmt(counts[v.key] ?? 0)}</b>
              </button>
            ))}
          </div>
          <div className={u.viewMenu}>
            <Dropdown label={<>{curView.label} · {fmt(counts[view] ?? 0)} <ChevronDown size={14} /></>} buttonClass={cx(c.b, c.bO)} testid="view-menu">{close => (<>
              {VIEWS.map(v => <button type="button" key={v.key} aria-checked={view === v.key} role="menuitemradio" onClick={() => { close(); go({ view: v.key, dir: null }) }}>{v.label} · {fmt(counts[v.key] ?? 0)}</button>)}
            </>)}</Dropdown>
          </div>
        </div>
      )}

      <p className={d.info} data-testid="info-line"><Info size={13} strokeWidth={1.8} />
        {isEmail
          ? <span><b>Accepted</b> means the email provider took it. Thrive doesn&rsquo;t record delivery, opens or bounces. Sign-in and password emails aren&rsquo;t in this log. The log starts 11 Aug 2026.</span>
          : <span>Pushes go only to people who turned on notifications in a browser. The iOS app doesn&rsquo;t use push yet. &lsquo;No device&rsquo; is normal, not a fault.</span>}
      </p>

      <section className={c.cd}>
        {list.state === 'error' && <Failed what={what} onRetry={list.retry} body="Nothing was read, so no sends and no counts are shown. That doesn’t mean there are none." />}
        {list.state === 'loading' && !data && <Skeleton lines={6} height={16} />}
        {data && list.state !== 'error' && (<>
          <div className={u.tb}>
            <label className={u.search}>
              <Search size={15} strokeWidth={1.8} />
              <input type="search" placeholder={isEmail ? 'Search person, address or subject' : 'Search person or notification'} value={q} onChange={e => setQ(e.target.value)}
                aria-label={isEmail ? 'Search person, address or subject' : 'Search person or notification'} data-testid="del-search" />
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
          <div className={cx(u.addr, j.addr)} data-testid="del-address"><Link2 size={13} /> Filters are saved in the address: <code>/admin/delivery<b>{listQs ? `?${listQs}` : ''}</b></code></div>

          {data.total === 0
            ? (anyFilter
              ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title={isEmail ? 'No emails match these filters' : 'No pushes match these filters'}
                  body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                  action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters} data-testid="reset-empty">Reset filters</button>} />
              : <EmptyView channel={channel} view={view} />)
            : (<>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut, d.dt)} data-testid="del-table">
                  <thead><tr>
                    <th>To</th>
                    <th>{isEmail ? 'Email' : 'Notification'}</th>
                    <th aria-sort={asc ? 'ascending' : 'descending'}><button type="button" className={u.thBtn} onClick={() => go({ dir: asc ? null : 'asc' })}>Sent<ArrowUpDown size={11} /></button></th>
                    <th>Result</th>
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const n = nameOf(r)
                      return (
                        <tr key={r.id} className={cx(u.row, hi === i && u.rowHi)} onClick={() => openSend(r.id)} data-testid="del-row" data-id={r.id}>
                          <td>
                            <div className={c.who}>
                              <span className={c.av} aria-hidden="true">{r.matched && r.name ? initials(r.name) : '?'}</span>
                              <div className={d.to}>
                                <b className={cx(n.muted && d.unknown)} data-testid="to-name">{n.text}</b>
                                <span data-testid="to-line">{isEmail ? kindLine((r as EmailRow).address, r.kind) : (KIND_WORD[r.kind] || 'No account')}</span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className={d.what}>
                              <b data-testid="label">{isEmail ? (r as EmailRow).label : ((r as PushRow).title || (r as PushRow).label)}</b>
                              <span data-testid="subject" title={isEmail ? (r as EmailRow).subject : (r as PushRow).label}>{isEmail ? (r as EmailRow).subject : (r as PushRow).label}</span>
                            </div>
                          </td>
                          <td className={d.when} data-testid="sent">{ukDateTime(r.sentAt)}</td>
                          <td>{isEmail ? <EmailResult r={r as EmailRow} /> : <PushResultCell r={r as PushRow} />}</td>
                          <td className={c.n} onClick={e => e.stopPropagation()}>{rowMenu(r)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="del-cards">
                <div className={j.cardHead}><span>{plural(data.total, isEmail ? 'email' : 'push', isEmail ? 'emails' : 'pushes')}, {asc ? 'oldest first' : 'newest first'}</span></div>
                {rows.map(r => {
                  const n = nameOf(r)
                  const kw = KIND_WORD[r.kind]
                  const em = r as EmailRow, pu = r as PushRow
                  return (
                    <div key={r.id} className={u.card} onClick={() => openSend(r.id)} data-testid="del-card" data-id={r.id}>
                      <span className={c.av} aria-hidden="true">{r.matched && r.name ? initials(r.name) : '?'}</span>
                      <div className={u.tx}>
                        <b data-testid="card-title">{isEmail ? em.label : pu.label} &rarr; {n.text}</b>
                        <span className={u.l}>{[kw, ukDateTime(r.sentAt)].filter(Boolean).join(' · ')}</span>
                        {isEmail
                          ? (em.accepted ? <span className={u.l}>Accepted</span> : <span className={cx(u.l, d.cardWhy)}>Refused · {em.reason || 'no reason recorded'}</span>)
                          : (pu.result === 'delivered' ? <span className={u.l}>Delivered</span>
                            : pu.result === 'nodevice' ? <span className={u.l}>No device</span>
                            : <span className={cx(u.l, d.cardWhy)}>Refused · {pu.reason}</span>)}
                      </div>
                      <span onClick={e => e.stopPropagation()}>{rowMenu(r)}</span>
                    </div>
                  )
                })}
              </div>
            </>)}
          <div className={c.tf}>
            <span className={d.footNote} data-testid="foot-note">
              {isEmail
                ? <span>&ldquo;Accepted&rdquo; means the email provider took it, not that it arrived.</span>
                : <>
                    <span>&lsquo;No device&rsquo; means the person never turned on notifications.</span>
                    {(data as PushList).summary.unlogged ? <span data-testid="unlogged">{plural((data as PushList).summary.unlogged!, 'push was', 'pushes were')} triggered but never logged.</span> : null}
                  </>}
            </span>
            {data.total > 0 && (
              <div className={c.r}>
                <span>Page <b data-testid="del-page">{data.page}</b> of <b>{data.totalPages}</b></span>
                <span className={u.pager}>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page <= 1} onClick={() => go({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>
                  <button type="button" className={cx(c.ib, c.ibBd)} disabled={data.page >= data.totalPages} onClick={() => go({ page: String(data.page + 1) })} aria-label="Next page" data-testid="next-page"><ChevronRight size={16} /></button>
                </span>
              </div>
            )}
          </div>
        </>)}
      </section>

      {toast && <div className={c.toast} role="status" data-testid="toast"><span>{toast}</span></div>}

      {openId && (isEmail
        ? <EmailPanel id={openId} onClose={closeSend} onCopy={copyId} />
        : <PushPanel id={openId} onClose={closeSend} />)}
    </div>
  )
}

function EmptyView({ channel, view }: { channel: Channel; view: string }) {
  const email: Record<string, [string, string]> = {
    all: ['No emails yet', 'Every email Thrive sends to a candidate or an employer appears here.'],
    refused: ['Nothing refused', 'Every email since 11 Aug was accepted by the provider. That doesn’t prove it arrived, only that it was taken.'],
    candidates: ['No emails to candidates', 'Emails to candidate accounts appear here.'],
    employers: ['No emails to employers', 'Emails to employer accounts and their team members appear here.'],
    thrive: ['No emails to Thrive', 'Notices Thrive sends itself (content reports, founding signups, deletion requests, feedback) appear here.'],
    test: ['No test-account emails', 'Emails to accounts flagged as ours, and test sends, appear here.'],
  }
  const push: Record<string, [string, string]> = {
    all: ['No pushes yet', 'Every push Thrive tries to send appears here.'],
    delivered: ['Nothing delivered', 'A push appears here once the push service accepts it for someone with notifications turned on.'],
    nodevice: ['No “no device” pushes', 'A push appears here when the person never turned on notifications.'],
    refused: ['Nothing refused', 'Every push since 11 Aug was delivered or had no device to go to.'],
    test: ['No test-account pushes', 'Pushes to accounts flagged as ours appear here.'],
  }
  const t = (channel === 'email' ? email : push)[view] || (channel === 'email' ? email.all : push.all)
  return <div data-testid="del-empty"><Empty icon={<Inbox size={20} strokeWidth={1.8} />} title={t[0]} body={t[1]} /></div>
}

// ── the panels ──────────────────────────────────────────────────────────────

interface EmailDetail { email: EmailRow & { reasonName: string | null; reasonStatus: number | null; retry: string | null } }
interface PushDetail { push: PushRow & { error: string | null } }

function PanelHead({ title, sent, badges, onClose, icon }: { title: string; sent: string; badges: React.ReactNode; onClose: () => void; icon: React.ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [])
  return (
    <div className={u.pHead}>
      <div className={d.mailIco} aria-hidden="true">{icon}</div>
      <div className={u.tx}>
        <h2 id="del-title" className={d.title} data-testid="panel-title">{title}</h2>
        <p>{sent}</p>
        <div className={u.badges}>{badges}</div>
      </div>
      <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
    </div>
  )
}

function EmailPanel({ id, onClose, onCopy }: { id: string; onClose: () => void; onCopy: (id: string) => void }) {
  const router = useRouter()
  const r = useAdminFetch<EmailDetail>(`/api/admin/emails?id=${id}`)
  const e = r.state === 'ok' ? r.data.email : null
  const n = e ? nameOf(e) : null
  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={cx(u.panel, d.panel)} role="dialog" aria-modal="true" aria-labelledby="del-title" data-testid="del-panel">
        <PanelHead icon={<Mail size={20} strokeWidth={1.8} />} onClose={onClose}
          title={e ? `${e.label} → ${n!.text}` : r.state === 'error' ? 'Couldn’t load' : ' '}
          sent={e ? `Sent ${ukDateTime(e.sentAt)} (UK time)` : ' '}
          badges={e && <>{e.accepted ? <span className={cx(c.bdg, c.bdgOk)}>Accepted</span> : <span className={cx(c.bdg, c.bdgW)}>Refused</span>}<span className={cx(c.bdg, c.bdgNd)}>Read-only</span></>} />
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This email" onRetry={r.retry} />}
        {e && (<>
          <div className={u.pBody}>
            {!e.accepted && (
              <div className={u.blk} data-testid="provider-said">
                <h4>What the provider said</h4>
                <div className={d.said}>
                  <p data-testid="said-message">{e.reason || 'No reason recorded.'}</p>
                  {(e.reasonName || e.reasonStatus !== null) && <small data-testid="said-small">{[e.reasonName, e.reasonStatus !== null ? `status ${e.reasonStatus}` : null].filter(Boolean).join(' · ')}</small>}
                </div>
                {e.retry && <p className={d.retry} data-testid="retry-line">{e.retry}</p>}
              </div>
            )}
            <div className={u.blk}>
              <h4>The email</h4>
              <div className={u.kvRow}><span>To</span><span data-testid="kv-to" style={{ overflowWrap: 'anywhere' }}>{kindLine(e.address, e.kind)}</span></div>
              <div className={u.kvRow}><span>Kind</span><span data-testid="kv-kind">{e.label}</span></div>
              <div className={u.kvRow}><span>Subject</span><span data-testid="kv-subject" style={{ overflowWrap: 'anywhere' }}>{e.subject}</span></div>
            </div>
            <div className={u.blk}>
              <h4>Provider record</h4>
              <div className={u.kvRow}><span>Message ID</span>
                {e.messageId
                  ? <span className={d.idRow}><span className={d.mono} data-testid="kv-id">{e.messageId}</span><button type="button" className={cx(c.ib, c.ibBd)} onClick={() => onCopy(e.messageId!)} aria-label="Copy message ID" data-testid="copy-id"><Copy size={14} /></button></span>
                  : <span className={d.mono} data-testid="kv-id">None (refused)</span>}
              </div>
              <div className={u.kvRow}><span>Logged</span><span data-testid="kv-logged">{ukDateTime(e.sentAt, { seconds: true })}</span></div>
            </div>
          </div>
          <div className={cx(u.pFoot, d.foot)}>
            {e.personId && <button type="button" className={cx(c.b, c.bO)} onClick={() => router.push(`/admin/users/${e.personId}`)} data-testid="panel-person"><UsersIcon size={15} /> Person</button>}
            <span className={u.sp} />
            <button type="button" className={cx(c.b, c.bP)} disabled={!e.messageId}
              onClick={() => e.messageId && window.open(resendUrl(e.messageId), '_blank', 'noopener,noreferrer')} data-testid="panel-resend">
              <ExternalLink size={15} /> Open in Resend
            </button>
          </div>
        </>)}
      </aside>
    </>
  )
}

function PushPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter()
  const r = useAdminFetch<PushDetail>(`/api/admin/push?id=${id}`)
  const p = r.state === 'ok' ? r.data.push : null
  const n = p ? nameOf(p) : null
  const result = p ? (p.result === 'delivered' ? 'Delivered to the push service' : p.result === 'nodevice' ? 'No device: they never turned on notifications' : p.reason || 'Refused') : ''
  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={cx(u.panel, d.panel)} role="dialog" aria-modal="true" aria-labelledby="del-title" data-testid="del-panel">
        <PanelHead icon={<Bell size={20} strokeWidth={1.8} />} onClose={onClose}
          title={p ? `${p.label} → ${n!.text}` : r.state === 'error' ? 'Couldn’t load' : ' '}
          sent={p ? `Sent ${ukDateTime(p.sentAt)} (UK time)` : ' '}
          badges={p && <>{p.result === 'delivered' ? <span className={cx(c.bdg, c.bdgOk)}>Delivered</span> : p.result === 'refused' ? <span className={cx(c.bdg, c.bdgW)}>Refused</span> : <span className={cx(c.bdg, c.bdgNd)}>No device</span>}<span className={cx(c.bdg, c.bdgNd)}>Read-only</span></>} />
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This push" onRetry={r.retry} />}
        {p && (<>
          <div className={u.pBody}>
            <div className={u.blk}>
              <h4>The push</h4>
              <div className={u.kvRow}><span>To</span><span data-testid="kv-to">{[n!.text, KIND_WORD[p.kind]].filter(Boolean).join(' · ')}</span></div>
              <div className={u.kvRow}><span>Kind</span><span data-testid="kv-kind">{p.label}</span></div>
              <div className={u.kvRow}><span>Title</span>{p.title ? <span style={{ overflowWrap: 'anywhere' }}>{p.title}</span> : <span className={c.faint}>No title recorded</span>}</div>
              <div className={u.kvRow}><span>Result</span><span data-testid="kv-result">{result}</span></div>
              {p.error && <div className={u.kvRow}><span>Error</span><span className={d.mono} data-testid="kv-error">{p.error}</span></div>}
              <div className={u.kvRow}><span>Logged</span><span data-testid="kv-logged">{ukDateTime(p.sentAt, { seconds: true })}</span></div>
            </div>
          </div>
          <div className={cx(u.pFoot, d.foot)}>
            {p.personId && <button type="button" className={cx(c.b, c.bO)} onClick={() => router.push(`/admin/users/${p.personId}`)} data-testid="panel-person"><UsersIcon size={15} /> Person</button>}
            <span className={u.sp} />
          </div>
        </>)}
      </aside>
    </>
  )
}
