'use client'

// THE ADMIN SHELL (admin round 1, 7 Dec 2026). Every admin page renders inside
// it: a light side menu grouped Today / People / Content / System, a 56px top
// bar with the breadcrumb, a drawer on phones, ⌘K search and G-then-letter
// page jumps.
//
// THE MENU COUNTS ARE THE OVERVIEW'S NUMBERS. Applications shows
// unopenedSinceOct().length, the same function behind the Overview's queue
// and the Applications filter's list. A count that failed to load is not
// shown at all, never as 0.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutGrid, Users, Copy, MessageSquare, Briefcase, FileText, Star, Mail, ListChecks,
  SlidersHorizontal, Search, PanelLeft, ExternalLink, Bell, ArrowLeft, Menu, X, ChevronRight,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { cx, initials } from './ui'
import c from './console.module.css'
import s from './shell.module.css'

type BadgeKey = 'applications' | 'duplicates'
interface NavItem { href: string; label: string; icon: typeof Users; badge?: BadgeKey }
const GROUPS: { label: string; items: NavItem[] }[] = [
  { label: 'Today', items: [{ href: '/admin', label: 'Overview', icon: LayoutGrid }] },
  { label: 'People', items: [
    { href: '/admin/users', label: 'Users', icon: Users },
    { href: '/admin/duplicates', label: 'Duplicates', icon: Copy, badge: 'duplicates' },
    { href: '/admin/messages', label: 'Messages', icon: MessageSquare },
  ] },
  { label: 'Content', items: [
    { href: '/admin/jobs', label: 'Jobs', icon: Briefcase },
    { href: '/admin/applications', label: 'Applications', icon: FileText, badge: 'applications' },
    { href: '/admin/reviews', label: 'Reviews', icon: Star },
  ] },
  // Subscriptions left the menu (Paul, 7 Dec 2026): billing is off until at
  // least Nov 2027. The route stays, linked from a card on Settings.
  { label: 'System', items: [
    { href: '/admin/delivery', label: 'Delivery', icon: Mail },
    { href: '/admin/waitlist', label: 'Waitlist', icon: ListChecks },
    { href: '/admin/settings', label: 'Settings', icon: SlidersHorizontal },
  ] },
]
const ALL_ITEMS = GROUPS.flatMap(g => g.items)
const EXTRA_CRUMBS: Record<string, string> = { '/admin/subscriptions': 'Subscriptions' }

const isActive = (pathname: string, href: string) =>
  href === '/admin' ? pathname === '/admin' : pathname === href || pathname.startsWith(href + '/')

/** Typing in a field must never trigger a page jump. */
const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

export default function AdminShell({ name, email, children }: { name: string | null; email: string; children: ReactNode }) {
  const pathname = usePathname() || '/admin'
  const router = useRouter()
  const token = useAdminToken()
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [palette, setPalette] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [badges, setBadges] = useState<Partial<Record<BadgeKey, number>>>({})

  useEffect(() => { setDrawer(false) }, [pathname])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    fetch('/api/admin/overview?section=badges', { headers: { authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (cancelled || !j || j.error) return
        setBadges({ applications: j.applicationsUnopened, duplicates: j.duplicateGroups + (j.lookupFailures || 0) })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [token, pathname])

  // ⌘K anywhere; G then O/U/… and ? only when not typing.
  const gAt = useRef(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p); return }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (palette || keysOpen) return
      const k = e.key.toLowerCase()
      if (e.key === '?') { e.preventDefault(); setKeysOpen(true); return }
      if (k === 'g') { gAt.current = Date.now(); return }
      if (Date.now() - gAt.current < 1200) {
        const dest: Record<string, string> = { o: '/admin', u: '/admin/users', a: '/admin/applications', j: '/admin/jobs', d: '/admin/duplicates', s: '/admin/settings' }
        if (dest[k]) { e.preventDefault(); gAt.current = 0; router.push(dest[k]) }
      }
    }
    window.addEventListener('keydown', onKey)
    // Pages can open the search too (Users' "Find anyone" button).
    const onOpen = () => setPalette(true)
    window.addEventListener('thrive-admin-search', onOpen)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('thrive-admin-search', onOpen) }
  }, [router, palette, keysOpen])

  const crumb = useMemo(() => {
    const item = [...ALL_ITEMS].sort((a, b) => b.href.length - a.href.length).find(i => isActive(pathname, i.href))
    const label = item?.label || EXTRA_CRUMBS[pathname] || 'Admin'
    const person = /^\/admin\/users\/[^/]+$/.test(pathname)
    return { label, href: item?.href || '/admin', person }
  }, [pathname])

  const who = initials(name || email.split('@')[0], 'A')
  const nav = (
    <>
      <Link href="/admin" className={s.logo} aria-label="Thrive admin console, Overview">
        <span className={s.mark}>T</span>
        <span><b>THRIVE</b><span>Admin console</span></span>
      </Link>
      <button type="button" className={s.qbtn} onClick={() => setPalette(true)}>
        <Search size={16} strokeWidth={1.8} /> Search <i>⌘K</i>
      </button>
      <nav aria-label="Admin">
        {GROUPS.map(g => (
          <div key={g.label}>
            <p className={s.grp}>{g.label}</p>
            {g.items.map(item => {
              const on = isActive(pathname, item.href)
              const Icon = item.icon
              const n = item.badge ? badges[item.badge] : undefined
              return (
                // The Applications badge counts Not opened since 1 Oct, so with a
                // badge showing, the item opens that view (admin round 3).
                <Link key={item.href} href={item.badge === 'applications' && typeof n === 'number' && n > 0 ? '/admin/applications?view=not-opened-since-oct' : item.href} className={cx(s.ni, on && s.niOn)} aria-current={on ? 'page' : undefined}>
                  <Icon size={17} strokeWidth={1.8} />
                  <span>{item.label}</span>
                  {typeof n === 'number' && n > 0 && (
                    <span className={s.ct} data-testid={`menu-badge-${item.badge}`} aria-label={`${n} waiting`}>{n}</span>
                  )}
                </Link>
              )
            })}
          </div>
        ))}
      </nav>
      <div className={s.sbf}>
        <span className={c.av}>{who}</span>
        <span className={s.who}><b>{name || 'Admin'}</b><span>{email}</span></span>
        <Link href="/" className={c.ib} aria-label="Back to the site" title="Back to the site"><ArrowLeft size={16} strokeWidth={1.8} /></Link>
      </div>
    </>
  )

  return (
    <div className={cx(c.root, s.app)}>
      <aside className={cx(s.sb, collapsed && s.sbHidden, drawer && s.sbOpen)} aria-label="Admin menu" data-testid="admin-menu">
        {drawer && (
          <button type="button" className={cx(c.ib, s.phoneOnly)} style={{ position: 'absolute', right: 10, top: 'calc(14px + env(safe-area-inset-top, 0px))' }} onClick={() => setDrawer(false)} aria-label="Close menu">
            <X size={18} strokeWidth={1.8} />
          </button>
        )}
        {nav}
      </aside>
      {drawer && <div className={s.scrim} onClick={() => setDrawer(false)} aria-hidden="true" />}

      <div className={s.mn}>
        <header className={s.tb}>
          <button type="button" className={cx(c.ib, s.desktopOnly)} onClick={() => setCollapsed(v => !v)} aria-label={collapsed ? 'Show the menu' : 'Hide the menu'} aria-pressed={collapsed}>
            <PanelLeft size={17} strokeWidth={1.8} />
          </button>
          <button type="button" className={cx(c.ib, s.phoneOnly)} onClick={() => setDrawer(true)} aria-label="Open the admin menu" aria-expanded={drawer}>
            <Menu size={19} strokeWidth={1.8} />
          </button>
          <span className={cx(s.vsep, s.desktopOnly)} />
          <nav className={cx(s.crumb, s.desktopOnly)} aria-label="Breadcrumb">
            <Link href="/admin">Admin</Link>
            <ChevronRight size={14} strokeWidth={1.8} />
            {crumb.person ? (
              <><Link href={crumb.href}>{crumb.label}</Link><ChevronRight size={14} strokeWidth={1.8} /><b>Person</b></>
            ) : <b>{crumb.label}</b>}
          </nav>
          <Link href="/admin" className={cx(s.phoneOnly)} style={{ alignItems: 'center', textDecoration: 'none' }} aria-label="Overview">
            <span className={s.mark}>T</span><span className={s.lw}>THRIVE</span>
          </Link>
          <div className={s.tbr}>
            <Link href="/" className={cx(c.b, c.bGh, s.desktopOnly)}><ExternalLink size={16} strokeWidth={1.8} /> View site</Link>
            {/* No notifications are built yet (round 1). Shown, inert, and says so. */}
            <button type="button" className={cx(c.ib, c.ibBd, s.desktopOnly)} disabled aria-label="Notifications (not built yet)" title="Notifications aren't built yet">
              <Bell size={16} strokeWidth={1.8} />
            </button>
            <button type="button" className={cx(c.ib, s.phoneOnly)} onClick={() => setPalette(true)} aria-label="Search">
              <Search size={18} strokeWidth={1.8} />
            </button>
            <span className={cx(c.av)} title={email}>{who}</span>
          </div>
        </header>
        <main className={s.content}>{children}</main>
      </div>

      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {keysOpen && <ShortcutsDialog onClose={() => setKeysOpen(false)} />}
    </div>
  )
}

// ── ⌘K ─────────────────────────────────────────────────────────────────────

interface Hit { key: string; group: string; label: string; detail?: string; go: () => void }

function CommandPalette({ onClose }: { onClose: () => void }) {
  const token = useAdminToken()
  const router = useRouter()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<{ state: 'idle' | 'loading' | 'ok' | 'error'; data?: any }>({ state: 'idle' })
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2 || !token) { setRes({ state: 'idle' }); return }
    let cancelled = false
    setRes({ state: 'loading' })
    const t = setTimeout(() => {
      fetch(`/api/admin/search?q=${encodeURIComponent(term)}`, { headers: { authorization: `Bearer ${token}` } })
        .then(async r => { const j = await r.json().catch(() => null); if (!cancelled) setRes(r.ok && j && !j.error ? { state: 'ok', data: j } : { state: 'error' }) })
        .catch(() => { if (!cancelled) setRes({ state: 'error' }) })
    }, 180)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, token])

  const go = useCallback((href: string) => { onClose(); router.push(href) }, [onClose, router])
  const hits: Hit[] = useMemo(() => {
    const term = q.trim().toLowerCase()
    const pages: Hit[] = ALL_ITEMS.concat([{ href: '/admin/subscriptions', label: 'Subscriptions', icon: Users }])
      .filter(i => !term || i.label.toLowerCase().includes(term))
      .map(i => ({ key: 'p' + i.href, group: 'Pages', label: i.label, go: () => go(i.href) }))
    if (res.state !== 'ok') return pages
    const d = res.data
    return [
      ...(d.people || []).map((p: any) => ({ key: 'u' + p.id, group: 'People', label: p.name || p.email, detail: [p.test && 'test account', p.detail || p.email].filter(Boolean).join(' · '), go: () => go(`/admin/users/${p.id}`) })),
      ...(d.employers || []).map((e: any) => ({ key: 'e' + e.id, group: 'Employers', label: e.name || e.email, detail: e.test ? 'test account' : e.email, go: () => go(`/admin/users/${e.id}`) })),
      // Opens the advert panel (admin round 2); the panel's footer has View advert.
      ...(d.jobs || []).map((j: any) => ({ key: 'j' + j.id, group: 'Jobs', label: j.title, detail: [j.company, j.status === 'active' ? 'live' : j.status === 'expired' ? 'archived' : j.status].filter(Boolean).join(' · '), go: () => go(`/admin/jobs/${j.id}`) })),
      ...pages,
    ]
  }, [q, res, go, onClose])
  useEffect(() => { setSel(0) }, [hits.length])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel(i => Math.min(hits.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); hits[sel].go() }
  }

  let lastGroup = ''
  return (
    <div className={s.dlgScrim} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={s.dlg} role="dialog" aria-modal="true" aria-labelledby="admin-search-label" onKeyDown={onKey} data-testid="admin-search">
        <div className={s.dlgIn}>
          <Search size={17} strokeWidth={1.8} />
          <label id="admin-search-label" htmlFor="admin-search-input" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Find a person, employer, job or page</label>
          <input id="admin-search-input" ref={inputRef} value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person, employer, job or page" autoComplete="off" />
          <kbd className={c.kbd}>Esc</kbd>
        </div>
        <div className={s.dlgBody}>
          {res.state === 'loading' && <p className={s.dlgMsg}>Searching…</p>}
          {res.state === 'error' && <p className={s.dlgMsg}>Search didn&rsquo;t load. Nothing was read; try again.</p>}
          {res.state === 'ok' && hits.filter(h => h.group !== 'Pages').length === 0 && <p className={s.dlgMsg}>No person, employer or job matches &ldquo;{q.trim()}&rdquo;.</p>}
          {hits.map((h, i) => {
            const head = h.group !== lastGroup ? (lastGroup = h.group, <p key={'g' + h.group} className={s.dlgGrp}>{h.group}</p>) : null
            return (
              <div key={h.key}>
                {head}
                <button type="button" className={cx(s.dlgRow, i === sel && s.dlgRowOn)} onMouseEnter={() => setSel(i)} onClick={h.go}>
                  <span>{h.label}</span>{h.detail && <small>{h.detail}</small>}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const K = ({ k }: { k: string }) => <kbd className={c.kbd}>{k}</kbd>
  return (
    <div className={s.dlgScrim} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={s.dlg} role="dialog" aria-modal="true" aria-labelledby="admin-keys-title" data-testid="admin-shortcuts">
        <div className={s.dlgIn}><b id="admin-keys-title" style={{ color: 'var(--ink)', fontSize: 14.5 }}>Keyboard shortcuts</b>
          <button type="button" className={c.ib} style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><X size={17} strokeWidth={1.8} /></button></div>
        <div className={s.keysList}>
          <span><K k="⌘" /><K k="K" /></span><span>Search people, employers, jobs and pages</span>
          <span><K k="G" /><K k="O" /></span><span>Overview</span>
          <span><K k="G" /><K k="U" /></span><span>Users</span>
          <span><K k="G" /><K k="A" /></span><span>Applications</span>
          <span><K k="G" /><K k="J" /></span><span>Jobs</span>
          <span><K k="J" /><K k="K" /></span><span>Users: move the highlight</span>
          <span><K k="X" /></span><span>Users: tick the highlighted person</span>
          <span><K k="Enter" /></span><span>Users: open the person</span>
          <span><K k="?" /></span><span>This list</span>
        </div>
      </div>
    </div>
  )
}
