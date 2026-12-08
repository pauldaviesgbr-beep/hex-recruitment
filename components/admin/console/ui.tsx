'use client'

// SHARED ADMIN BUILDING BLOCKS (admin round 1). Later rounds reuse these on
// Jobs, Applications and the rest, so every page fails, loads and empties the
// same way.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import s from './console.module.css'

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ')

export type Loadable<T> =
  | { state: 'loading'; data: null; retry: () => void }
  | { state: 'ok'; data: T; retry: () => void }
  | { state: 'error'; data: null; retry: () => void }

/**
 * Fetch one admin endpoint. A failed read is 'error', never an empty or zero
 * value: a card that couldn't read must say so.
 */
export function useAdminFetch<T>(url: string | null): Loadable<T> {
  const token = useAdminToken()
  const [tick, setTick] = useState(0)
  const [res, setRes] = useState<{ state: 'loading' | 'ok' | 'error'; data: T | null }>({ state: 'loading', data: null })
  const retry = useCallback(() => setTick(t => t + 1), [])
  useEffect(() => {
    if (!token || !url) return
    let cancelled = false
    setRes({ state: 'loading', data: null })
    fetch(url, { headers: { authorization: `Bearer ${token}` } })
      .then(async r => {
        const j = await r.json().catch(() => null)
        if (cancelled) return
        if (!r.ok || !j || j.error) setRes({ state: 'error', data: null })
        else setRes({ state: 'ok', data: j as T })
      })
      .catch(() => { if (!cancelled) setRes({ state: 'error', data: null }) })
    return () => { cancelled = true }
  }, [token, url, tick])
  return { ...(res as any), retry }
}

export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return <section className={cx(s.cd, className)} {...rest}>{children}</section>
}

export function CardHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className={s.ch}>
      <div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
      {right}
    </div>
  )
}

/** Grey shapes in place of content. A skeleton never reads as a number. */
export function Skeleton({ lines = 3, height = 12 }: { lines?: number; height?: number }) {
  return (
    <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '16px 18px 18px' }}>
      <span className={s.skl} style={{ height: 14, width: '40%' }} />
      {Array.from({ length: lines }).map((_, i) => (
        <span key={i} className={s.skl} style={{ height, width: `${90 - i * 12}%` }} />
      ))}
    </div>
  )
}

/** A card that didn't load. Says what, says nothing was read, offers a real retry. */
export function Failed({ what, onRetry, body }: { what: string; onRetry: () => void; body?: string }) {
  return (
    <div className={s.fail} role="alert">
      <span className={s.ico}><AlertTriangle size={17} strokeWidth={1.8} /></span>
      <div>
        <b>{what} didn&rsquo;t load</b>
        <span>{body || 'Nothing was read, so nothing is shown. That doesn’t mean there is nothing here.'}</span>
        <button type="button" className={cx(s.b, s.bO)} onClick={onRetry}><RotateCw size={15} strokeWidth={1.8} /> Try again</button>
      </div>
    </div>
  )
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className={s.empty}>
      <span className={s.ico}>{icon}</span>
      <b>{title}</b>
      <span>{body}</span>
      {action}
    </div>
  )
}

export function initials(name: string | null | undefined, fallback = '?'): string {
  const words = (name || '').replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return fallback
  return ((words[0][0] || '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase()
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
/** "3 Aug" (with the year when it isn't this year). */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`
}
export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso), now = new Date()
  if (d.toDateString() === now.toDateString()) return 'today'
  const y = new Date(now.getTime() - 86400000)
  if (d.toDateString() === y.toDateString()) return 'yesterday'
  return shortDate(iso)
}

/** Close a popover when the user clicks elsewhere or presses Escape. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close])
  return ref
}

export { s as consoleStyles }
