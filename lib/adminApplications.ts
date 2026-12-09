// ADMIN APPLICATIONS (admin round 3, 8 Dec 2026): WHAT EACH APPLICATION IS,
// AS PURE RULES.
//
// No database here: app/api/admin/applications loads the rows, these decide
// what they mean, and scripts/prove-admin-applications.ts feeds them rows and
// asserts each rule.
//
// ONE FUNCTION FOR A VIEW'S LIST AND ITS COUNT, as on Jobs: `inView` decides
// membership, and the saved-view counts and the list both call it.
// "Not opened since 1 Oct" IS the Overview's unopenedSinceOct(realApplications)
// — not a restatement of it — so it equals the 34 by construction.
//
// Paul's answers of 8 Dec 2026:
//   Q2  All includes the erased-candidate applications, so All + Test = every one.
//   Q3  An erased candidate's application reads "Account erased" and is in
//       neither Not opened view: nobody can be waiting on it.
//   Q4  The badge comes from status AND opened, never the stored status alone
//       (5 "pending" applications have been opened).
//   Q5  The candidate's own words are the cover letter; the automatic
//       "I've applied" message is never shown as theirs.
//   Q7  No erase date is recorded anywhere, and the panel says so.

import { applicationIsWaiting } from './insightsOverview'
import { realApplications, unopenedSinceOct, QUEUE_SINCE, type AppRow, type JobRow } from './adminMetrics'

export const APP_VIEWS = ['all', 'not-opened', 'not-opened-since-oct', 'opened', 'withdrawn', 'erased', 'test'] as const
export type AppView = typeof APP_VIEWS[number]
export const APP_VIEW_LABEL: Record<AppView, string> = {
  all: 'All',
  'not-opened': 'Not opened',
  'not-opened-since-oct': 'Not opened since 1 Oct',
  opened: 'Opened',
  withdrawn: 'Withdrawn',
  erased: 'Erased candidates',
  test: 'Test accounts',
}
/** The address the Overview used before round 3. Still answered. */
export const LEGACY_FILTER: Record<string, AppView> = { 'unopened-since-oct': 'not-opened-since-oct' }

/** Status history (application_status_events) starts here. Older applications say so. */
export const STATUS_EVENTS_SINCE = '2026-08-15T12:10:00Z'

export type Badge = 'waiting' | 'opened' | 'reviewing' | 'withdrawn' | 'erased' | 'other'
export const BADGE_LABEL: Record<Exclude<Badge, 'other'>, string> = {
  waiting: 'Waiting',
  opened: 'Opened',
  reviewing: 'Reviewing',
  withdrawn: 'Withdrawn',
  erased: 'Account erased',
}
/** The Status filter offers only the badges that exist outside test accounts. */
export const STATUS_FILTER: Exclude<Badge, 'other' | 'erased'>[] = ['waiting', 'opened', 'reviewing', 'withdrawn']

/** Q4: the badge, worked out from status and opened together. */
export function appBadge(a: Pick<AppRow, 'candidate_id' | 'status' | 'viewed_at'>): Badge {
  if (!a.candidate_id) return 'erased'
  if (a.status === 'withdrawn') return 'withdrawn'
  if (a.status === 'reviewing') return 'reviewing'
  if (a.status === 'pending' || a.status === null) return a.viewed_at ? 'opened' : 'waiting'
  return 'other' // shortlisted, interview: only ever test accounts; shown as the plain word
}
export function badgeText(a: Pick<AppRow, 'candidate_id' | 'status' | 'viewed_at'>): string {
  const b = appBadge(a)
  if (b !== 'other') return BADGE_LABEL[b]
  const s = a.status || 'unknown'
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export interface AppCtx {
  isTest: (id: string | null | undefined) => boolean
  jobsById: Map<string, JobRow>
  /** Ids of realApplications(...): a real candidate on a real employer's advert. */
  realIds: Set<string>
  /** Ids of unopenedSinceOct(realApplications(...)): the Overview's queue. */
  queueIds: Set<string>
}

export function buildCtx(apps: AppRow[], jobsById: Map<string, JobRow>, isTest: AppCtx['isTest']): AppCtx {
  const real = realApplications(apps, jobsById, isTest)
  return {
    isTest,
    jobsById,
    realIds: new Set(real.map(a => a.id)),
    queueIds: new Set(unopenedSinceOct(real).map(a => a.id)),
  }
}

/** A test account on either side: the candidate, or the advert's employer. */
export function isTestApp(a: AppRow, ctx: AppCtx): boolean {
  if (ctx.isTest(a.candidate_id)) return true
  return ctx.isTest(ctx.jobsById.get(a.job_id)?.employer_id)
}

/** THE rule for every saved view. Test accounts appear only under "Test accounts". */
export function inView(a: AppRow, v: AppView, ctx: AppCtx): boolean {
  if (v === 'test') return isTestApp(a, ctx)
  if (isTestApp(a, ctx)) return false
  switch (v) {
    case 'all': return true
    // Real applications only, so an erased candidate is never "waiting" (Q3).
    case 'not-opened': return ctx.realIds.has(a.id) && applicationIsWaiting(a)
    case 'not-opened-since-oct': return ctx.queueIds.has(a.id)
    case 'opened': return !!a.viewed_at
    case 'withdrawn': return a.status === 'withdrawn'
    case 'erased': return !a.candidate_id
  }
}

/** Whole days since an ISO time, never negative. */
export function daysSince(iso: string | null, now: Date): number {
  if (!iso) return 0
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86400000))
}

export const APPLIED_LABEL: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }

export interface AppFilters {
  q?: string | null
  employer?: string | null
  source?: string | null
  applied?: string | null
  status?: string | null
}
/** What the filters look at, prepared once per application by the route. */
export interface AppFacts {
  name: string | null
  title: string | null
  company: string | null
  source: string
}

export function matchesFilters(a: AppRow, f: AppFacts, flt: AppFilters, now: Date): boolean {
  const q = (flt.q || '').trim().toLowerCase()
  if (q && ![f.name, f.title, f.company].some(s => (s || '').toLowerCase().includes(q))) return false
  if (flt.employer && (f.company || '') !== flt.employer) return false
  if (flt.source && f.source !== flt.source) return false
  if (flt.status && appBadge(a) !== flt.status) return false
  if (flt.applied) {
    const t = Date.parse(a.applied_at)
    if (Number.isNaN(t)) return false
    const days = (now.getTime() - t) / 86400000
    if (flt.applied === 'older') { if (days <= 90) return false }
    else { const n = parseInt(flt.applied); if (!(n > 0) || days > n) return false }
  }
  return true
}

/** The Not opened views lead with the longest wait. */
export const isNotOpenedView = (v: AppView) => v === 'not-opened' || v === 'not-opened-since-oct'

// ── the panel's timeline ────────────────────────────────────────────────────

export interface StatusEvent { from_status: string | null; to_status: string | null; occurred_at: string }
/** `at` is an ISO time the client formats; `note` is plain text. Never both. */
export interface TimelineLine { key: string; title: string; at: string | null; note: string | null; amber?: boolean; faint?: boolean }

const STATUS_WORD = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'none')

/**
 * Only what can be shown truthfully (phase 1, section 5):
 *   applied · employer opened (with its date) · status changes (null→pending
 *   hidden, it repeats Applied) · withdrawn · erased (no date exists).
 * Older applications get "History starts 15 Aug"; a Reviewing application with
 * no logged move says the date is not recorded. The automatic "I've applied"
 * message is left out (Q5 allowed either; leaving it out cannot be misread).
 * Dates are ISO; the client formats them.
 */
export function timeline(a: AppRow, events: StatusEvent[], now: Date): TimelineLine[] {
  const out: TimelineLine[] = []
  if (a.applied_at < STATUS_EVENTS_SINCE) {
    out.push({ key: 'start', title: 'History starts 15 Aug', at: null, note: 'Status changes before then were not recorded.', faint: true })
  }
  out.push({ key: 'applied', title: 'Applied', at: a.applied_at, note: null })
  const timed: TimelineLine[] = []
  if (a.viewed_at) timed.push({ key: 'opened', title: 'Employer opened it', at: a.viewed_at, note: null })
  const moves = events.filter(e => !(e.from_status === null && e.to_status === 'pending'))
  moves.forEach((e, i) => {
    const title = e.to_status === 'withdrawn' ? 'Withdrawn by the candidate'
      : e.to_status === 'reviewing' ? 'Moved to Reviewing'
      : `Moved to ${STATUS_WORD(e.to_status)}`
    timed.push({ key: `ev${i}`, title, at: e.occurred_at, note: null })
  })
  timed.sort((x, y) => (x.at || '').localeCompare(y.at || ''))
  out.push(...timed)
  if (a.status === 'reviewing' && !moves.some(e => e.to_status === 'reviewing')) {
    out.push({ key: 'reviewing-undated', title: 'Moved to Reviewing (date not recorded)', at: null, note: null })
  }
  if (!a.candidate_id) out.push({ key: 'erased', title: "Account erased. The date isn't recorded.", at: null, note: null, faint: true })
  else if (applicationIsWaiting(a)) {
    const d = daysSince(a.applied_at, now)
    out.push({ key: 'waiting', title: "Employer hasn't opened it", at: null, note: `${d} ${d === 1 ? 'day' : 'days'}`, amber: true })
  }
  return out
}

export { QUEUE_SINCE }
