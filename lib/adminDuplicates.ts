// ADMIN DUPLICATES (admin round 4, 9 Dec 2026): WHAT EACH GROUP AND PROFILE
// IS, AS PURE RULES.
//
// No database here. app/api/admin/duplicates loads the rows; these decide what
// they mean; scripts/prove-admin-duplicates.ts feeds them rows and asserts each
// rule. The Overview's "duplicate groups waiting" count IMPORTS waitingGroups
// from here, so the page's Waiting view and the Overview's number cannot drift
// — they are one function.
//
// Paul's answers of 9 Dec 2026 (round 4, Q1 to Q10) are what this encodes:
//   Q2  "Different people" makes visible only profiles the check itself hid.
//   Q3  A half-decided group closes with 'kept' on the remaining profile.
//   Q6  Decided lists only groups with nothing left waiting.
//   Q7  Released-with-nobody-deciding groups go into Decided, buttons kept.
//   Q8  A profile hidden for a reason nothing records reads "Hidden from
//       employers", with no cause claimed.

import { findDuplicateGroups, parseHold, holdState, holdBlocksVisibility, HOLD_WINDOW_DAYS, type DuplicateHold } from './duplicateHold'

const DAY_MS = 86_400_000
/** The release cron runs at 12:00 UTC (vercel.json: "0 12 * * *"). */
export const RELEASE_HOUR_UTC = 12

export interface DupRow { user_id: string; full_name: string | null; duplicate_hold: unknown; is_discoverable: boolean | null; created_at: string }

/** A group is WAITING when any profile in it is held or flagged — the Overview's rule, unchanged. */
export function isWaiting(rows: { duplicate_hold: unknown }[]): boolean {
  return rows.some(r => { const s = holdState(parseHold(r.duplicate_hold), true); return s === 'held' || s === 'flagged' })
}

/**
 * Groups, with test accounts and real people grouped SEPARATELY — test rows
 * are removed BEFORE grouping for the real side (the Overview's rule), and the
 * test side is grouped among test rows only. So a real candidate who shares a
 * name with a fixture never lands in a test group, and the reverse.
 */
type Groupable = { user_id: string; full_name: string | null; duplicate_hold: unknown }
export function splitGroups<T extends Groupable>(rows: T[], isTest: (id: string) => boolean) {
  const group = (rs: T[]) => {
    const byId = new Map(rs.map(r => [r.user_id, r]))
    return findDuplicateGroups(rs.map(r => ({ user_id: r.user_id, full_name: r.full_name })))
      .map(g => ({ key: g.key, rows: g.rows.map(x => byId.get(x.user_id)!) }))
  }
  return { real: group(rows.filter(r => !isTest(r.user_id))), test: group(rows.filter(r => isTest(r.user_id))) }
}

/** THE count the Overview and the menu badge show. */
export function waitingGroups<T extends Groupable>(rows: T[], isTest: (id: string) => boolean): number {
  return splitGroups(rows, isTest).real.filter(g => isWaiting(g.rows)).length
}

export type GroupStatus = 'waiting' | 'half' | 'decided' | 'released'
/**
 *   waiting   someone is held or flagged, and nobody in it has been decided
 *   half      someone is held or flagged, and someone else already decided
 *   decided   nothing waiting, and at least one decision
 *   released  nothing waiting and no decision: the hold ran out, nobody looked (Q7)
 */
export function groupStatus(rows: { duplicate_hold: unknown }[]): GroupStatus {
  const holds = rows.map(r => parseHold(r.duplicate_hold))
  const anyDecided = holds.some(h => !!h.reviewedAt)
  if (isWaiting(rows)) return holds.some(h => h.reviewedAt && h.verdict === 'same') ? 'half' : 'waiting'
  return anyDecided ? 'decided' : 'released'
}

/** "Flagged {date}" = the date the group FORMED: the newest profile's join date. */
export function formedAt(rows: { created_at: string }[]): string {
  return rows.map(r => r.created_at).sort().pop() || ''
}

/** Stable letters: by email, then id. They must not move when a decision changes visibility. */
export function letterOrder<T extends { email: string | null; user_id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.email || '').localeCompare(b.email || '') || a.user_id.localeCompare(b.user_id))
}
export const LETTERS = 'ABCDEFGH'

/** The first 12:00 UTC at or after heldAt + 7 days: when the cron will actually release it. */
export function releaseAt(heldAt: string): Date {
  const due = new Date(Date.parse(heldAt) + HOLD_WINDOW_DAYS * DAY_MS)
  const r = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate(), RELEASE_HOUR_UTC))
  if (r.getTime() < due.getTime()) r.setUTCDate(r.getUTCDate() + 1)
  return r
}

export function heldLabel(heldAt: string, now: Date): string {
  const r = releaseAt(heldAt)
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const diff = Math.round((day(r) - day(now)) / DAY_MS)
  if (diff <= 0) return 'Held · becomes visible today at 12:00'
  if (diff === 1) return 'Held · becomes visible tomorrow at 12:00'
  return `Held · becomes visible in ${diff} days`
}

export type VisKind = 'visible' | 'held' | 'decided-same' | 'hidden'
/**
 * The badge comes from is_discoverable — the column the employer directory
 * filters on — and never from the hold record alone. The hold only supplies
 * the CAUSE, and only when it really is the cause.
 */
export function visibility(row: { is_discoverable: boolean | null; duplicate_hold: unknown }, now: Date, fmt: (iso: string) => string): { kind: VisKind; label: string } {
  const h = parseHold(row.duplicate_hold)
  const st = holdState(h, true)
  if (row.is_discoverable) {
    return h.reviewedAt && h.verdict === 'same'
      ? { kind: 'visible', label: `Visible to employers · decided same person on ${fmt(h.reviewedAt)}` }
      : { kind: 'visible', label: 'Visible to employers' }
  }
  if (st === 'held' && h.heldAt) return { kind: 'held', label: heldLabel(h.heldAt, now) }
  if (h.reviewedAt && h.verdict === 'same') return { kind: 'decided-same', label: `Hidden · decided same person on ${fmt(h.reviewedAt)}` }
  return { kind: 'hidden', label: 'Hidden from employers' }
}

/**
 * Q2: what "Different people" may do to this profile's visibility. Only the
 * duplicate check's OWN hiding is undone — a hold, or a 'same' verdict. A
 * profile hidden for any other reason keeps its visibility.
 */
export function differentMakesVisible(hold: DuplicateHold): boolean {
  return holdBlocksVisibility(hold)
}

// ── the suggestion ──────────────────────────────────────────────────────────

export interface Facts {
  user_id: string; letter: string; email: string | null; joined: string
  pct: number; hasCv: boolean; applications: number; messaged: boolean
  visible: boolean; verdict: DuplicateHold['verdict']; reviewedAt: string | null
}

const pl = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/**
 * Keep: never suggest hiding a profile an employer has messaged unless the
 * others were messaged too; then higher completeness, more applications,
 * older. Profiles already hidden as "same person" are not candidates.
 * Returns null when there is nothing left to choose between.
 */
export function suggestion(profiles: Facts[], fmt: (iso: string) => string): { keep: string; letter: string; line: string } | null {
  const open = profiles.filter(p => !(p.reviewedAt && p.verdict === 'same'))
  const pool = open.length ? open : profiles
  if (pool.length === 0) return null
  const anyMsg = pool.some(p => p.messaged), allMsg = pool.every(p => p.messaged)
  const ranked = [...pool].sort((a, b) =>
    (anyMsg && !allMsg ? Number(b.messaged) - Number(a.messaged) : 0)
    || b.pct - a.pct || b.applications - a.applications || a.joined.localeCompare(b.joined))
  const k = ranked[0]
  // The CHOICE is made among undecided profiles; the REASON compares against
  // every other profile in the group, decided ones included — "60% vs 20%"
  // on Rodrigue compares with the profile already hidden as the same person.
  const others = profiles.filter(p => p.user_id !== k.user_id)
  const rest = others
  const parts: string[] = []
  const runner = rest[0] ? [...rest].sort((a, b) => b.pct - a.pct)[0] : null

  if (anyMsg && !allMsg && k.messaged) parts.push('An employer has messaged it')
  let lead = ''
  if (runner && k.pct !== runner.pct) lead = `More complete (${k.pct}% vs ${runner.pct}%)`
  else if (runner && k.applications !== Math.max(...rest.map(r => r.applications))) lead = `More applications (${k.applications} vs ${Math.max(...rest.map(r => r.applications))})`
  else if (runner) lead = `Older (joined ${fmt(k.joined)})`
  if (lead) {
    const cvExtra = k.hasCv && rest.every(r => !r.hasCv)
    const appsExtra = !lead.startsWith('More applications') && k.applications > 0 && k.applications > Math.max(0, ...rest.map(r => r.applications))
    if (cvExtra && appsExtra) lead += `, has a CV and ${pl(k.applications, 'application')}`
    else if (cvExtra) lead += ', has a CV'
    else if (appsExtra) lead += `, with ${pl(k.applications, 'application')}`
    parts.push(lead)
  }
  let line = parts.length ? parts.join('. ') + '.' : ''

  const decidedSame = others.filter(p => p.reviewedAt && p.verdict === 'same')
  if (decidedSame.length) {
    const when = decidedSame.map(p => p.reviewedAt!).sort().pop()!
    line += ` ${decidedSame.length === 1 ? 'The other was' : 'The others were'} hidden as the same person on ${fmt(when)}.`
  } else if (!k.visible && others.some(r => r.visible)) {
    const visibleOthers = others.filter(r => r.visible)
    const names = visibleOthers.map(r => r.letter).join(' and ')
    line += ` ${k.letter} is hidden from employers today, so hiding ${names} would leave no visible profile.`
  }
  return { keep: k.user_id, letter: k.letter, line: line.trim() }
}
