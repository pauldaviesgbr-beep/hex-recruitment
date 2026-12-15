'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

/**
 * THE ADDRESS OF AN ADMIN LIST: its search box, its filters and Reset, once.
 * Every admin page with a toolbar uses this (15 Dec 2026); each had its own copy.
 *
 * WHAT THE COPIES GOT WRONG. The search box wrote the address 300ms after its
 * VALUE changed, from the address as it was at that moment. Reset emptied the
 * box, which armed that write, so 300ms after Reset cleared everything the old
 * chips came back. The same write also dropped a chip picked while a search was
 * still being typed.
 *
 * SO, THREE RULES:
 *  · only TYPING arms the delayed write; Reset cancels it;
 *  · every change builds on the last address ASKED FOR (`asked`), not the last
 *    one that arrived: Next commits an address a moment after router.replace, and
 *    a second change in that moment must not lose the first;
 *  · Reset is a new entry in the history, so Back returns to the filtered list.
 *    Other changes replace the entry, as they always have.
 *
 * scripts/prove-admin-reset.mjs presses Reset on every page that has one.
 */
export function useListAddress({ path, view, defaultView, keep = [], drop = [] }: {
  /** The list's address, with the open panel's id when there is one. */
  path: string
  view: string
  defaultView: string
  /** Parameters Reset leaves alone beside ?view= (Delivery's Email/Push switch). */
  keep?: readonly string[]
  /** Parameters no address should carry on (Applications' old ?filter=). */
  drop?: readonly string[]
}) {
  const router = useRouter()
  const sp = useSearchParams()
  const current = sp.toString()

  const asked = useRef(current)
  useEffect(() => { asked.current = current }, [current])

  const go = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(asked.current)
    drop.forEach(k => p.delete(k))
    Object.entries(changes).forEach(([k, v]) => (v === null || v === '' ? p.delete(k) : p.set(k, v)))
    if (!('page' in changes)) p.delete('page')
    asked.current = p.toString()
    router.replace(asked.current ? `${path}?${asked.current}` : path, { scroll: false })
  }
  // The delayed write runs after later renders, so it must reach the latest go.
  const latestGo = useRef(go)
  latestGo.current = go

  const [q, setQ] = useState(sp.get('q') || '')
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopTyping = () => { if (typing.current) clearTimeout(typing.current); typing.current = null }
  useEffect(() => stopTyping, [])
  useEffect(() => { if (!typing.current) setQ(sp.get('q') || '') }, [sp])
  const type = (value: string) => {
    setQ(value)
    stopTyping()
    typing.current = setTimeout(() => { typing.current = null; latestGo.current({ q: value || null }) }, 300)
  }

  /** The search, every chip, the sort and the page, in one step. */
  const reset = () => {
    stopTyping()
    setQ('')
    const was = new URLSearchParams(asked.current), p = new URLSearchParams()
    keep.forEach(k => { const v = was.get(k); if (v) p.set(k, v) })
    if (view !== defaultView) p.set('view', view)
    asked.current = p.toString()
    router.push(asked.current ? `${path}?${asked.current}` : path, { scroll: false })
  }

  return { go: useCallback((changes: Record<string, string | null>) => latestGo.current(changes), []), q, type, reset }
}
