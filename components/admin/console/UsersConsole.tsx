'use client'

// USERS (admin round 1, 7 Dec 2026).
//
// One persistent console under app/admin/users/layout.tsx, so opening the
// person panel (/admin/users/<id>) never reloads the list behind it.
//
// THE ADDRESS IS THE STATE. Every view, filter, sort and page is a query
// parameter, so a reload or a bookmark puts back the same list. The view
// counts come from the same server pass as the list (api/admin/users), so a
// count and the list it opens cannot disagree.
//
// BULK ACTIONS ARE DELIBERATELY FEW: copy emails, export CSV, hide from
// employers. No bulk ban, no bulk email, no bulk delete. Hide records each
// person's previous value and Undo writes exactly that back.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Search, X, Plus, Download, Columns3, ChevronDown, ChevronLeft, ChevronRight, Copy, EyeOff, Eye,
  Mail, Ban, MoreHorizontal, Users as UsersIcon, SlidersHorizontal, ArrowUpDown, FileText, Command,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import SignedLink from '@/components/SignedLink'
import { useAdminFetch, Failed, Empty, Skeleton, cx, initials, shortDate, dayLabel, useDismiss, consoleStyles as c } from './ui'
import u from './users.module.css'

type View = 'all' | 'candidates' | 'employers' | 'nosignin' | 'nocv' | 'hidden' | 'banned' | 'test'
interface Person {
  id: string; role: 'candidate' | 'employer'; name: string | null; email: string
  jobTitle: string | null; location: string | null; completeness: number; hasCv: boolean; hasPhoto: boolean
  applied: number; signupMethod: string; cameFrom: string | null; joined: string; lastSignIn: string | null
  noSignInSinceSignup: boolean; discoverable: boolean | null; banned: boolean; test: boolean
}
interface ListRes { rows: Person[]; total: number; page: number; totalPages: number; perPage: number; counts: Record<View, number>; sources: string[] }
interface Detail extends Person {
  phone: string | null; missing: string[]; cvUrl: string | null; heardBack: number | null; messagesSent: number
  applications: { id: string; title: string | null; company: string | null; status: string | null; appliedAt: string; heardBack: boolean }[]
  jobs: { id: string; title: string | null; status: string | null; postedAt: string | null }[]
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'candidates', label: 'Candidates' },
  { key: 'employers', label: 'Employers' },
  { key: 'nosignin', label: 'No sign-in since signup' },
  { key: 'nocv', label: 'No CV' },
  { key: 'hidden', label: 'Hidden' },
  { key: 'banned', label: 'Banned' },
  { key: 'test', label: 'Test accounts' },
]
const FILTER_KEYS = ['q', 'cv', 'source', 'joined', 'status'] as const
const JOINED: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' }
const STATUS: Record<string, string> = { active: 'Active', hidden: 'Hidden', banned: 'Banned' }
const OPTIONAL_COLS = ['role', 'profile', 'applied', 'came', 'joined', 'status'] as const
type Col = typeof OPTIONAL_COLS[number]
const COL_LABEL: Record<Col, string> = { role: 'Role', profile: 'Profile', applied: 'Applied', came: 'Came from', joined: 'Joined', status: 'Status' }

// A non-breaking hyphen, so "sign-in" never splits across two lines on a phone.
const NO_SIGN_IN = 'No sign‑in since signup'
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1)
const sourceLabel = (x: string | null) => (x ? `${cap(x)} link` : null)

function profileWords(p: Person): string {
  if (p.role === 'employer') return 'Employer'
  return `${p.hasCv ? 'CV' : 'No CV'} · ${p.hasPhoto ? 'photo' : 'no photo'}`
}

function statusBadge(p: { banned: boolean; discoverable: boolean | null }) {
  if (p.banned) return <span className={cx(c.bdg, c.bdgRed)}>Banned</span>
  if (p.discoverable === false) return <span className={cx(c.bdg, c.bdgW)}>Hidden</span>
  return <span className={cx(c.bdg, c.bdgOk)}>Active</span>
}

/** A CSV cell. Quotes doubled, and a leading = + - @ neutralised so a name can't run as a formula. */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
function downloadCsv(rows: Person[], name: string) {
  const head = ['Name', 'Email', 'Role', 'Job title', 'Location', 'Profile %', 'CV', 'Photo', 'Applied', 'Signed up with', 'Came from', 'Joined', 'Last sign-in', 'Hidden from employers', 'Banned', 'Test account']
  const lines = [head.map(csvCell).join(',')].concat(rows.map(p => [
    p.name, p.email, p.role, p.jobTitle, p.location, p.role === 'candidate' ? p.completeness : '', p.hasCv ? 'yes' : 'no', p.hasPhoto ? 'yes' : 'no',
    p.applied, p.signupMethod, p.cameFrom || 'not recorded', p.joined, p.lastSignIn || '', p.discoverable === false ? 'yes' : 'no', p.banned ? 'yes' : 'no', p.test ? 'yes' : 'no',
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

export default function UsersConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/users'
  const sp = useSearchParams()
  const token = useAdminToken()
  const openId = (pathname.match(/^\/admin\/users\/([0-9a-f-]{36})/) || [])[1] || null

  const view = (VIEWS.some(v => v.key === sp.get('view')) ? sp.get('view') : 'candidates') as View
  const qsString = sp.toString()
  const listUrl = useMemo(() => {
    const p = new URLSearchParams(qsString)
    if (!p.get('view')) p.set('view', 'candidates')
    return `/api/admin/users?${p.toString()}`
  }, [qsString])
  const list = useAdminFetch<ListRes>(listUrl)
  const [lastGood, setLastGood] = useState<ListRes | null>(null)
  useEffect(() => { if (list.state === 'ok') setLastGood(list.data) }, [list])
  const data = list.state === 'ok' ? list.data : list.state === 'loading' ? lastGood : null

  // ── the address ───────────────────────────────────────────────────────────
  const go = useCallback((changes: Record<string, string | null>, opts?: { keepPage?: boolean; base?: string; push?: boolean }) => {
    const p = new URLSearchParams(sp.toString())
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!opts?.keepPage && !('page' in changes)) p.delete('page')
    const base = opts?.base ?? (openId ? `/admin/users/${openId}` : '/admin/users')
    const url = p.toString() ? `${base}?${p.toString()}` : base
    if (opts?.push) router.push(url, { scroll: false })
    else router.replace(url, { scroll: false })
  }, [sp, openId, router])

  const listQs = useMemo(() => {
    const p = new URLSearchParams(qsString)
    return p.toString()
  }, [qsString])
  const openPerson = (id: string) => router.push(`/admin/users/${id}${listQs ? `?${listQs}` : ''}`, { scroll: false })
  const closePerson = useCallback(() => router.push(`/admin/users${listQs ? `?${listQs}` : ''}`, { scroll: false }), [router, listQs])

  // search box: typed locally, written to the address after a pause
  const [q, setQ] = useState(sp.get('q') || '')
  useEffect(() => { setQ(sp.get('q') || '') }, [sp])
  useEffect(() => {
    const cur = sp.get('q') || ''
    if (q === cur) return
    const t = setTimeout(() => go({ q: q || null }), 300)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── selection, highlight, columns ───────────────────────────────────────
  const [selected, setSelected] = useState<Map<string, Person>>(new Map())
  const filterKey = FILTER_KEYS.map(k => sp.get(k) || '').join('|') + view
  useEffect(() => { setSelected(new Map()) }, [filterKey])
  const [hi, setHi] = useState(-1)
  useEffect(() => { setHi(-1) }, [qsString])
  const [cols, setCols] = useState<Record<Col, boolean>>({ role: true, profile: true, applied: true, came: true, joined: true, status: true })
  const [phoneFilters, setPhoneFilters] = useState(false)

  const toggle = (p: Person) => setSelected(m => { const n = new Map(m); n.has(p.id) ? n.delete(p.id) : n.set(p.id, p); return n })
  const rows = data?.rows || []
  const allOnPage = rows.length > 0 && rows.every(r => selected.has(r.id))
  const togglePage = () => setSelected(m => {
    const n = new Map(m)
    if (allOnPage) rows.forEach(r => n.delete(r.id)); else rows.forEach(r => n.set(r.id, r))
    return n
  })

  // ── toast ────────────────────────────────────────────────────────────────
  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 10000)
    return () => clearTimeout(t)
  }, [toast])
  const say = (text: string, undo?: () => Promise<void>) => setToast({ text, undo, id: Date.now() })

  const post = useCallback(async (body: object) => {
    const r = await fetch('/api/admin/users', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    }).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !j || j.error) throw new Error(j?.error || 'The action failed. Nothing was confirmed as changed.')
    return j
  }, [token])

  const [detailTick, setDetailTick] = useState(0)
  const hide = async (people: { id: string; role: string }[]) => {
    const employers = people.filter(p => p.role === 'employer').length
    const ids = people.filter(p => p.role === 'candidate').map(p => p.id)
    if (!ids.length) { say(`Employers have no hide switch, so nothing was changed.`); return }
    try {
      const j = await post({ action: 'hide', userIds: ids })
      const previous: { id: string; was: boolean }[] = j.previous || []
      const changed = previous.filter(p => p.was).length
      list.retry(); setDetailTick(t => t + 1); setSelected(new Map())
      const skipNote = employers ? ` · ${employers} employer${employers === 1 ? '' : 's'} skipped (no hide switch)` : ''
      say(`${changed} ${changed === 1 ? 'person' : 'people'} hidden from employers${skipNote}`, async () => {
        await post({ action: 'restore_visibility', previous })
        list.retry(); setDetailTick(t => t + 1)
        say('Undone. Each person is back to how they were.')
      })
    } catch (e: any) { say(e.message) }
  }

  const copyEmails = async () => {
    const emails = Array.from(selected.values()).map(p => p.email).filter(Boolean)
    try { await navigator.clipboard.writeText(emails.join(', ')); say(`${emails.length} email${emails.length === 1 ? '' : 's'} copied`) }
    catch { say('Copying isn’t allowed here, so nothing was copied.') }
  }
  const exportAll = async () => {
    const p = new URLSearchParams(listUrl.split('?')[1]); p.set('all', '1')
    const r = await fetch(`/api/admin/users?${p.toString()}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !j || j.error) { say('The export didn’t run. Nothing was downloaded.'); return }
    downloadCsv(j.rows, `thrive-users-${view}.csv`)
  }

  // ── keys: J/K move, X ticks, Enter opens, Esc closes ─────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (openId) { if (e.key === 'Escape') closePerson(); return }
      if (!rows.length) return
      const k = e.key.toLowerCase()
      if (k === 'j') { e.preventDefault(); setHi(h => Math.min(rows.length - 1, h + 1)) }
      else if (k === 'k') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
      else if (k === 'x' && hi >= 0) { e.preventDefault(); toggle(rows[hi]) }
      else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); openPerson(rows[hi].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // re-bound each render so it sees the current rows

  // ── filter chips ─────────────────────────────────────────────────────────
  const chips: { key: string; label: string }[] = []
  if (sp.get('cv')) chips.push({ key: 'cv', label: `CV: ${sp.get('cv') === 'yes' ? 'Yes' : 'No'}` })
  if (sp.get('source')) chips.push({ key: 'source', label: `Came from: ${sp.get('source') === 'none' ? 'Link not recorded' : cap(sp.get('source') as string)}` })
  if (sp.get('joined')) chips.push({ key: 'joined', label: `Joined: ${JOINED[sp.get('joined') as string] || sp.get('joined')}` })
  if (sp.get('status')) chips.push({ key: 'status', label: `Status: ${STATUS[sp.get('status') as string] || sp.get('status')}` })
  const anyFilter = FILTER_KEYS.some(k => sp.get(k))
  const resetFilters = () => { setQ(''); go({ q: null, cv: null, source: null, joined: null, status: null }) }

  const sortBy = (key: string) => {
    const cur = sp.get('sort') || 'joined'
    const dir = cur === key && sp.get('dir') !== 'asc' ? 'asc' : 'desc'
    go({ sort: key, dir }, { keepPage: false })
  }

  const filterMenus = (
    <>
      {!sp.get('cv') && (
        <Dropdown label={<><Plus size={13} /> CV</>} testid="add-cv">{close => (<>
          <button type="button" onClick={() => { close(); go({ cv: 'yes' }) }}>Has a CV</button>
          <button type="button" onClick={() => { close(); go({ cv: 'no' }) }}>No CV</button>
        </>)}</Dropdown>
      )}
      {!sp.get('source') && (
        <Dropdown label={<><Plus size={13} /> Came from</>} testid="add-source">{close => (<>
          {(data?.sources || []).map(x => <button type="button" key={x} onClick={() => { close(); go({ source: x }) }}>{cap(x)}</button>)}
          <button type="button" onClick={() => { close(); go({ source: 'none' }) }}>Link not recorded</button>
        </>)}</Dropdown>
      )}
      {!sp.get('joined') && (
        <Dropdown label={<><Plus size={13} /> Joined</>} testid="add-joined">{close => (<>
          {Object.entries(JOINED).map(([k, l]) => <button type="button" key={k} onClick={() => { close(); go({ joined: k }) }}>{l}</button>)}
        </>)}</Dropdown>
      )}
      {!sp.get('status') && (
        <Dropdown label={<><Plus size={13} /> Status</>} testid="add-status">{close => (<>
          {Object.entries(STATUS).map(([k, l]) => <button type="button" key={k} onClick={() => { close(); go({ status: k }) }}>{l}</button>)}
        </>)}</Dropdown>
      )}
    </>
  )

  const counts = list.state === 'error' ? null : data?.counts || null
  const curView = VIEWS.find(v => v.key === view) || VIEWS[1]
  const thSort = (key: string, label: string, right?: boolean) => (
    <th className={right ? c.n : undefined} aria-sort={(sp.get('sort') || 'joined') === key ? (sp.get('dir') === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={u.thBtn} onClick={() => sortBy(key)}>{label}<ArrowUpDown size={11} /></button>
    </th>
  )

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Users</h1>
          <p data-testid="users-sub">{counts ? `${counts.all} people · test accounts left out` : list.state === 'error' ? 'The count didn’t load' : ' '}</p>
        </div>
        <div className={c.acts}>
          <button type="button" className={cx(c.b, c.bO)} onClick={exportAll} disabled={list.state !== 'ok'}><Download size={15} strokeWidth={1.8} /> Export CSV</button>
          <button type="button" className={cx(c.b, c.bP)} onClick={() => window.dispatchEvent(new CustomEvent('thrive-admin-search'))}>
            <Search size={15} strokeWidth={1.8} /> Find anyone <span className={c.kbdIn}><Command size={10} style={{ verticalAlign: -1 }} />K</span>
          </button>
        </div>
      </div>

      {counts && (
        <div className={u.views}>
          <div className={cx(c.seg, u.segDesk)} role="tablist" aria-label="Saved views">
            {VIEWS.map(v => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={cx(c.segBtn, view === v.key && c.segOn)}
                onClick={() => go({ view: v.key })} data-testid={`view-${v.key}`}>
                {v.label}<b data-testid={`count-${v.key}`}>{counts[v.key]}</b>
              </button>
            ))}
          </div>
          <div className={u.viewMenu}>
            <Dropdown label={<>{curView.label} · {counts[view]} <ChevronDown size={14} /></>} buttonClass={cx(c.b, c.bO)} testid="view-menu">{close => (<>
              {VIEWS.map(v => <button type="button" key={v.key} aria-checked={view === v.key} role="menuitemradio" onClick={() => { close(); go({ view: v.key }) }}>{v.label} · {counts[v.key]}</button>)}
            </>)}</Dropdown>
          </div>
        </div>
      )}

      <section className={c.cd}>
        <div className={u.tb}>
          <label className={u.search}>
            <Search size={15} strokeWidth={1.8} />
            <input type="search" placeholder="Search name or email" value={q} onChange={e => setQ(e.target.value)} aria-label="Search name or email" data-testid="users-search" />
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
        <div className={u.addr} data-testid="users-address">/admin/users<b>{listQs ? `?${listQs}` : ''}</b></div>

        {list.state === 'error' && <Failed what="The list" onRetry={list.retry} body="Nothing was read, so no people and no counts are shown. That doesn’t mean there is nobody here." />}
        {list.state === 'loading' && !lastGood && <Skeleton lines={8} height={16} />}
        {data && list.state !== 'error' && (data.total === 0
          ? (anyFilter
            ? <Empty icon={<Search size={20} strokeWidth={1.8} />} title="No one matches these filters"
                body={`${curView.label}${sp.get('q') ? `, searching “${sp.get('q')}”` : ''}${chips.length ? `, ${chips.map(ch => ch.label).join(', ')}` : ''}.`}
                action={<button type="button" className={cx(c.b, c.bO)} onClick={resetFilters}>Reset filters</button>} />
            : <EmptyView view={view} />)
          : (
            <>
              <div className={cx(c.tw, u.tableWrap)} style={{ opacity: list.state === 'loading' ? 0.6 : 1 }}>
                <table className={cx(c.t, u.ut)} data-testid="users-table">
                  <thead><tr>
                    <th className={u.cbCell}><input type="checkbox" className={u.cb} checked={allOnPage} onChange={togglePage} aria-label="Select everyone on this page" /></th>
                    {thSort('name', 'Person')}
                    {cols.role && <th>Role</th>}
                    {cols.profile && thSort('profile', 'Profile')}
                    {cols.applied && thSort('applied', 'Applied', true)}
                    {cols.came && <th>Came from</th>}
                    {cols.joined && thSort('joined', 'Joined')}
                    {cols.status && <th>Status</th>}
                    <th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map((p, i) => (
                      <tr key={p.id} className={cx(u.row, selected.has(p.id) && u.rowOn, hi === i && u.rowHi)} onClick={() => openPerson(p.id)} data-testid="user-row" data-user-id={p.id}>
                        <td className={u.cbCell} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(p.id)} onChange={() => toggle(p)} aria-label={`Select ${p.name || p.email}`} /></td>
                        <td><div className={c.who}><span className={cx(c.av, c.avSm)}>{initials(p.name, (p.email[0] || '?').toUpperCase())}</span><div className={u.clipPerson} title={`${p.name || ''} ${p.email}`.trim()}><b className={u.nameRow}><span className={u.nameTx}>{p.name || <span className={c.faint}>No name given</span>}</span>{p.test && <span className={cx(c.prop, u.propKeep)}>TEST</span>}</b><span>{p.email}</span></div></div></td>
                        {cols.role && <td><div className={cx(c.two, u.clipRole)} title={p.jobTitle || undefined}><b>{p.role === 'employer' ? 'Employer' : p.jobTitle || <span className={c.faint}>No job title</span>}</b><span className={!p.location ? c.faint : undefined}>{p.location || 'No location'}</span></div></td>}
                        {cols.profile && <td><div className={c.two}>{p.role === 'candidate'
                          ? <><span className={u.pbar}><i><span style={{ width: `${p.completeness}%` }} /></i><b>{p.completeness}%</b></span><span>{profileWords(p)}</span></>
                          : <span className={c.faint}>—</span>}</div></td>}
                        {cols.applied && <td className={c.n}>{p.role === 'candidate' ? p.applied : <span className={c.faint}>—</span>}</td>}
                        {cols.came && <td><div className={cx(c.two, u.clipCame)}><b>{p.signupMethod}</b><span className={!p.cameFrom ? c.faint : undefined}>{sourceLabel(p.cameFrom) || 'Link not recorded'}</span></div></td>}
                        {cols.joined && <td><div className={c.two}><b>{shortDate(p.joined)}</b>{p.noSignInSinceSignup
                          ? <span>{NO_SIGN_IN}</span>
                          : <span>Last in {dayLabel(p.lastSignIn)}</span>}</div></td>}
                        {cols.status && <td>{statusBadge(p)}</td>}
                        <td className={c.n} onClick={e => e.stopPropagation()}>
                          <Dropdown right buttonClass={c.dots} label={<MoreHorizontal size={16} />}>{close => (<>
                            <button type="button" onClick={() => { close(); openPerson(p.id) }}>Open</button>
                            <button type="button" onClick={() => { close(); navigator.clipboard?.writeText(p.email).then(() => say('Email copied'), () => say('Nothing was copied')) }}>Copy email</button>
                          </>)}</Dropdown>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={u.cards} data-testid="users-cards">
                {rows.map(p => (
                  <div key={p.id} className={cx(u.card, selected.has(p.id) && u.rowOn)} onClick={() => openPerson(p.id)} data-testid="user-card">
                    <label className={u.cardCb} onClick={e => e.stopPropagation()}><input type="checkbox" className={u.cb} checked={selected.has(p.id)} onChange={() => toggle(p)} aria-label={`Select ${p.name || p.email}`} /></label>
                    <span className={c.av}>{initials(p.name, (p.email[0] || '?').toUpperCase())}</span>
                    <div className={u.tx}>
                      <b>{p.name || 'No name given'}{p.test && <span className={c.prop}>TEST</span>}</b>
                      <span className={u.l}>{p.role === 'employer' ? 'Employer' : p.jobTitle || 'No job title'} · {p.location || 'No location'}</span>
                      <span className={u.l}>
                        {p.role === 'candidate' ? `${p.completeness}% · ${profileWords(p)} · applied ${p.applied}` : ''}
                        {!p.noSignInSinceSignup && `${p.role === 'candidate' ? ' · ' : ''}last in ${dayLabel(p.lastSignIn)}`}
                      </span>
                      {p.noSignInSinceSignup && <span className={u.l}>{NO_SIGN_IN}</span>}
                    </div>
                    {p.banned || p.discoverable === false ? statusBadge(p) : null}
                  </div>
                ))}
              </div>
              <div className={c.tf}>
                <span data-testid="users-selected"><b>{selected.size}</b> of <b data-testid="users-total">{data.total}</b> selected</span>
                <div className={c.r}>
                  <span>Rows per page <b>{data.perPage}</b></span>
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
        <span><kbd className={c.kbd}>?</kbd> all shortcuts</span>
      </div>

      {selected.size > 0 && (
        <div className={u.bulk} role="toolbar" aria-label="Selected people" data-testid="bulk-bar">
          <span className={u.bulkN}>{selected.size}</span>
          <span className={cx(u.bulkTx, u.bulkLong)}>selected</span>
          <button type="button" onClick={copyEmails}><Copy size={15} /> <span className={u.bulkLong}>Copy emails</span><span className={u.bulkShort}>Emails</span></button>
          <button type="button" onClick={() => downloadCsv(Array.from(selected.values()), 'thrive-users-selected.csv')}><Download size={15} /> <span className={u.bulkLong}>Export CSV</span><span className={u.bulkShort}>CSV</span></button>
          <button type="button" onClick={() => hide(Array.from(selected.values()))} data-testid="bulk-hide"><EyeOff size={15} /> <span className={u.bulkLong}>Hide from employers</span><span className={u.bulkShort}>Hide</span></button>
          <button type="button" className={u.bulkX} onClick={() => setSelected(new Map())} aria-label="Clear selection"><X size={16} /></button>
        </div>
      )}

      {toast && (
        <div className={c.toast} role="status" style={selected.size > 0 ? { bottom: 'calc(84px + var(--consent-h, 0px))' } : undefined} data-testid="toast">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" data-testid="toast-undo" onClick={() => { const f = toast.undo!; setToast(null); f().catch(e => say(e.message || 'Undo failed. Check the person before trying again.')) }}>Undo</button>}
        </div>
      )}

      {openId && <PersonPanel id={openId} tick={detailTick} onClose={closePerson} post={post} say={say} onHide={p => hide([p])}
        onChanged={() => { list.retry(); setDetailTick(t => t + 1) }} />}
    </div>
  )
}

function EmptyView({ view }: { view: View }) {
  const text: Record<View, [string, string]> = {
    all: ['Nobody here yet', 'People appear here when they sign up.'],
    candidates: ['No candidates yet', 'Candidates appear here when they sign up.'],
    employers: ['No employers yet', 'Employers appear here when they sign up.'],
    nosignin: ['Everyone has signed in since signing up', 'Candidates appear here when their only sign-in is the one at signup.'],
    nocv: ['Every candidate has a CV', 'Candidates appear here when they have neither uploaded nor built a CV.'],
    hidden: ['Nobody is hidden from employers', 'Candidates appear here when they switch their profile off, or when you hide them.'],
    banned: ['Nobody is banned', 'People appear here when you ban them from their panel. A ban stops sign-in and can be undone.'],
    test: ['No test accounts', 'Accounts flagged as ours appear here.'],
  }
  return <Empty icon={<UsersIcon size={20} strokeWidth={1.8} />} title={text[view][0]} body={text[view][1]} />
}

function PersonPanel({ id, tick, onClose, post, say, onHide, onChanged }: {
  id: string; tick: number; onClose: () => void
  post: (body: object) => Promise<any>; say: (t: string, undo?: () => Promise<void>) => void
  onHide: (p: { id: string; role: string }) => void; onChanged: () => void
}) {
  const r = useAdminFetch<{ person: Detail }>(`/api/admin/users?userId=${id}&t=${tick}`)
  const [tab, setTab] = useState<'profile' | 'apps' | 'msgs' | 'history'>('profile')
  const [confirmBan, setConfirmBan] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [id])
  useEffect(() => { setTab('profile'); setConfirmBan(false) }, [id])
  const p = r.state === 'ok' ? r.data.person : null

  const ban = async (doBan: boolean) => {
    if (!p) return
    try {
      await post({ action: doBan ? 'ban' : 'unban', userId: p.id })
      setConfirmBan(false); onChanged()
      say(doBan ? `${p.name || p.email} is banned` : `${p.name || p.email} is unbanned`, async () => {
        await post({ action: doBan ? 'unban' : 'ban', userId: p.id }); onChanged(); say('Undone.')
      })
    } catch (e: any) { say(e.message) }
  }
  const showAgain = async () => {
    if (!p) return
    try {
      await post({ action: 'restore_visibility', previous: [{ id: p.id, was: true }] }); onChanged()
      say(`${p.name || p.email} is visible to employers again`, async () => {
        await post({ action: 'restore_visibility', previous: [{ id: p.id, was: false }] }); onChanged(); say('Undone.')
      })
    } catch (e: any) { say(e.message) }
  }

  const sub = p ? [p.role === 'employer' ? 'Employer' : p.jobTitle, p.location, `joined ${shortDate(p.joined)}`, p.noSignInSinceSignup ? 'no sign-in since signup' : `last sign-in ${dayLabel(p.lastSignIn)}`].filter(Boolean).join(' · ') : ''
  const given = (v: string | null) => (v ? <span>{v}</span> : <span className={c.faint}>Not given</span>)

  return (
    <>
      <div className={u.scrim} onClick={onClose} />
      <aside className={u.panel} role="dialog" aria-modal="true" aria-labelledby="person-name" data-testid="person-panel">
        <div className={u.pHead}>
          <span className={c.av}>{initials(p?.name, p ? (p.email[0] || '?').toUpperCase() : '')}</span>
          <div className={u.tx}>
            <h2 id="person-name">{p ? p.name || 'No name given' : r.state === 'error' ? 'Couldn’t load' : ' '}</h2>
            <p>{sub || ' '}</p>
            {p && <div className={u.badges}>{statusBadge(p)}{p.test && <span className={c.bdg}>Test account</span>}<span className={cx(c.bdg, c.bdgNd)}>{p.role === 'employer' ? 'Employer' : 'Candidate'}</span></div>}
          </div>
          <button type="button" ref={closeRef} className={c.ib} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {r.state === 'loading' && <Skeleton lines={6} />}
        {r.state === 'error' && <Failed what="This person" onRetry={r.retry} />}
        {p && (
          <>
            <div className={u.tabs} role="tablist">
              {([['profile', 'Profile'], ['apps', p.role === 'employer' ? `Adverts · ${p.jobs.length}` : `Applications · ${p.applications.length}`], ['msgs', `Messages · ${p.messagesSent}`], ['history', 'History']] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={cx(u.tab, tab === k && u.tabOn)} onClick={() => setTab(k)}>{l}</button>
              ))}
            </div>
            <div className={u.pBody}>
              {confirmBan && (
                <div className={u.confirm} role="alert">
                  <b>Ban {p.name || p.email}?</b> They can&rsquo;t sign in until you unban them. Nothing is deleted and nobody is emailed.
                  <div className={u.acts2}>
                    <button type="button" className={cx(c.b, c.bDanger)} onClick={() => ban(true)} data-testid="confirm-ban">Ban</button>
                    <button type="button" className={cx(c.b, c.bO)} onClick={() => setConfirmBan(false)}>Cancel</button>
                  </div>
                </div>
              )}
              {tab === 'profile' && (
                <>
                  <div className={u.blk}>
                    <h4>Contact</h4>
                    <div className={u.kvRow}><span>Email</span>{given(p.email)}</div>
                    <div className={u.kvRow}><span>Phone</span>{given(p.phone)}</div>
                    <div className={u.kvRow}><span>Location</span>{given(p.location)}</div>
                  </div>
                  <div className={u.blk}>
                    <h4>Profile {p.completeness}%</h4>
                    <span className={u.pbar}><i style={{ width: 120 }}><span style={{ width: `${p.completeness}%` }} /></i></span>
                    {p.missing.length > 0
                      ? <div className={u.chips}>{p.missing.map(m => <span key={m} className={u.mchip}>{m}</span>)}</div>
                      : <p className={c.note}>Nothing missing.</p>}
                  </div>
                  <div className={u.blk}>
                    <h4>How they arrived</h4>
                    <div className={u.kvRow}><span>Signed up with</span><span>{p.signupMethod}</span></div>
                    <div className={u.kvRow}><span>Came from</span>{p.cameFrom ? <span>{sourceLabel(p.cameFrom)}</span> : <span className={c.faint}>not recorded</span>}</div>
                  </div>
                  {p.role === 'candidate' && (
                    <div className={u.blk}>
                      <h4>Activity</h4>
                      <div className={u.kvRow}><span>Applied</span><span>{p.applications.length}</span></div>
                      <div className={u.kvRow}><span>Heard back</span><span className={p.heardBack === 0 && p.applications.length > 0 ? c.amberTx : undefined}>{p.heardBack} of {p.applications.length}</span></div>
                      <div className={u.kvRow}><span>CV</span>{p.cvUrl
                        ? <SignedLink src={p.cvUrl} className={c.linkBtn}><FileText size={13} style={{ verticalAlign: -2 }} /> Open CV</SignedLink>
                        : p.hasCv ? <span>Built in Thrive</span> : <span className={c.faint}>None</span>}</div>
                    </div>
                  )}
                </>
              )}
              {tab === 'apps' && (p.role === 'candidate'
                ? (p.applications.length ? <div>{p.applications.map(a => (
                    <div className={u.li} key={a.id}><b>{a.title || 'Untitled role'}</b><span>{a.company || 'Unknown company'} · applied {shortDate(a.appliedAt)} · {a.heardBack ? 'heard back' : <span className={c.amberTx}>not heard back</span>}</span></div>
                  ))}</div> : <p className={c.note}>No applications yet.</p>)
                : (p.jobs.length ? <div>{p.jobs.map(j => (
                    <div className={u.li} key={j.id}><b>{j.title || 'Untitled advert'}</b><span>{j.status} · posted {shortDate(j.postedAt)}</span></div>
                  ))}</div> : <p className={c.note}>No adverts posted.</p>))}
              {tab === 'msgs' && <p className={c.note}>{p.messagesSent} message{p.messagesSent === 1 ? '' : 's'} sent. Threads open from Messages; reading them here is a later round.</p>}
              {tab === 'history' && (
                <div>
                  {p.lastSignIn && !p.noSignInSinceSignup && <div className={u.li}><b>Last sign-in</b><span>{dayLabel(p.lastSignIn)}. A sign-in, not a visit: a long session can last weeks.</span></div>}
                  {p.applications.slice(0, 10).map(a => <div className={u.li} key={a.id}><b>Applied: {a.title || 'Untitled role'}</b><span>{shortDate(a.appliedAt)}</span></div>)}
                  <div className={u.li}><b>Signed up</b><span>{shortDate(p.joined)} with {p.signupMethod}</span></div>
                </div>
              )}
            </div>
            <div className={u.pFoot}>
              {p.banned
                ? <button type="button" className={cx(c.b, c.bO)} onClick={() => ban(false)}>Unban</button>
                : <button type="button" className={cx(c.b, c.bDanger)} onClick={() => setConfirmBan(true)} data-testid="ban">
                    <Ban size={15} /> Ban…</button>}
              <span className={u.sp} />
              {p.role === 'candidate' && (p.discoverable === false
                ? <button type="button" className={cx(c.b, c.bO)} onClick={showAgain}><Eye size={15} /> Show to employers</button>
                : <button type="button" className={cx(c.b, c.bO)} onClick={() => onHide({ id: p.id, role: p.role })} data-testid="panel-hide"><EyeOff size={15} /> Hide from employers</button>)}
              <a className={cx(c.b, c.bP)} href={`mailto:${p.email}`}><Mail size={15} /> Email</a>
            </div>
          </>
        )}
      </aside>
    </>
  )
}
