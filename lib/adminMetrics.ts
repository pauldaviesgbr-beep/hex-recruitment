// THE ADMIN OVERVIEW'S NUMBERS, AS PURE FUNCTIONS.
//
// No database here: lib/adminData.ts loads the rows, these decide what they
// mean. Kept pure so scripts/prove-admin-metrics.ts can feed them rows and
// assert each rule, including the two bugs the old health route carried:
//
//   1. Erased candidates. Erasure nulls job_applications.candidate_id. The old
//      code put every null into a Set, where they became ONE extra "candidate"
//      (applied read 64, not 63). An erased person isn't a candidate.
//   2. Withdrawn. The old "got a response" was any status but pending, which
//      counted a candidate withdrawing as an employer responding.
//
// A count and the list it opens come from the same function here: the queue's
// "34" is unopenedSinceOct(...).length, and the Applications filter lists
// exactly those rows.

import { applicationIsWaiting } from './insightsOverview'

/** The queue looks at applications from this date. Paul's brief, 5 Dec 2026. */
export const QUEUE_SINCE = '2026-10-01T00:00:00.000Z'

/**
 * THE SIGNUPS TARGET IS PROPOSED, NOT AGREED. Paul hasn't confirmed 300 by
 * 5 March 2027. The PROPOSED tag shows while `proposed` is true; flip it here
 * and nowhere else when he does.
 */
export const SIGNUP_TARGET = { count: 300, by: '2027-03-05', proposed: true } as const

export interface AppRow {
  id: string
  job_id: string
  candidate_id: string | null
  status: string | null
  viewed_at: string | null
  applied_at: string
}
export interface JobRow {
  id: string
  employer_id: string | null
  is_recruiter_posting: boolean | null
  status: string | null
  /** The application hired through Thrive, recorded when the advert was filled (admin round 2). */
  filled_application_id: string | null
}
export interface CandRow {
  user_id: string
  created_at: string
  hasCv: boolean
  signup_source?: string | null
}
export interface EmployerRow {
  user_id: string
  company_name: string | null
  is_recruiter: boolean | null
  approval_status: string | null
}

/** Did an EMPLOYER respond? Opened the list, or moved it on. A withdrawal is the candidate's act. */
export function isResponse(a: Pick<AppRow, 'viewed_at' | 'status'>): boolean {
  return !!a.viewed_at || (a.status !== 'pending' && a.status !== 'withdrawn' && a.status !== null)
}

/**
 * Applications that count: a real candidate (not erased, not a test account)
 * applying to a real employer's advert.
 */
export function realApplications(
  apps: AppRow[], jobsById: Map<string, JobRow>, isTest: (id: string | null | undefined) => boolean,
): AppRow[] {
  return apps.filter(a => {
    if (!a.candidate_id || isTest(a.candidate_id)) return false
    const job = jobsById.get(a.job_id)
    if (!job) return false
    return !isTest(job.employer_id)
  })
}

// ── Weekly signups ───────────────────────────────────────────────────────────

const DAY = 86400000
/** Monday 00:00 UTC of the week holding `d`. */
export function weekStart(d: Date): Date {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const dow = (new Date(t).getUTCDay() + 6) % 7 // Monday = 0
  return new Date(t - dow * DAY)
}

export interface WeekPoint { weekStart: string; count: number; partial: boolean }

/** Every week from the first signup's week to now, zeros included. The last week is partial. */
export function weeklySignups(createdAts: string[], now: Date): WeekPoint[] {
  if (!createdAts.length) return []
  const times = createdAts.map(s => new Date(s).getTime()).sort((a, b) => a - b)
  const first = weekStart(new Date(times[0])).getTime()
  const last = weekStart(now).getTime()
  const counts = new Map<number, number>()
  for (const t of times) {
    const w = weekStart(new Date(t)).getTime()
    counts.set(w, (counts.get(w) || 0) + 1)
  }
  const out: WeekPoint[] = []
  for (let w = first; w <= last; w += 7 * DAY) {
    out.push({ weekStart: new Date(w).toISOString().slice(0, 10), count: counts.get(w) || 0, partial: w === last })
  }
  return out
}

export interface Pace {
  now: number
  recentAvg: number   // last 8 complete weeks
  priorAvg: number    // the 8 before those
  slowing: boolean
  projected: number   // on this pace by the target date
  neededPerWeek: number
  weeksLeft: number
}

export function pace(total: number, weeks: WeekPoint[], now: Date, target = SIGNUP_TARGET): Pace {
  const complete = weeks.filter(w => !w.partial)
  const avg = (xs: WeekPoint[]) => (xs.length ? xs.reduce((s, w) => s + w.count, 0) / xs.length : 0)
  const recent = complete.slice(-8)
  const prior = complete.slice(-16, -8)
  const recentAvg = avg(recent)
  const priorAvg = avg(prior)
  const weeksLeft = Math.max(0, (new Date(target.by + 'T00:00:00Z').getTime() - now.getTime()) / (7 * DAY))
  return {
    now: total,
    recentAvg,
    priorAvg,
    // Only once there are 16 complete weeks to compare; earlier, "slowing" would be a guess.
    slowing: prior.length === 8 && recentAvg < priorAvg,
    projected: Math.round(total + recentAvg * weeksLeft),
    neededPerWeek: weeksLeft > 0 ? Math.ceil(Math.max(0, target.count - total) / weeksLeft) : 0,
    weeksLeft,
  }
}

// ── The funnel ───────────────────────────────────────────────────────────────

export interface Funnel { signups: number; withCv: number; applied: number; gotResponse: number; hired: number }

/**
 * THE PLACEMENTS: applications recorded as hired through Thrive, on a real
 * advert that is filled. "Filled" means a hire through Thrive and nothing else
 * (Paul, 24 Aug 2026), so the hire is recorded on the ADVERT
 * (jobs.filled_application_id), written by the admin's Mark filled, the
 * employer's Confirm Hire and the employer's own hired status change.
 *
 * Until 8 Dec 2026 "Hired" read application status 'hired' instead. The
 * admin's Mark filled deliberately does NOT set that status: the candidate
 * would see "Hired" and the database would accept their open offer.
 */
export function placements(jobs: JobRow[], isTest: (id: string | null | undefined) => boolean): Set<string> {
  const ids = new Set<string>()
  for (const j of jobs) {
    if (j.status === 'filled' && j.filled_application_id && !isTest(j.employer_id)) ids.add(j.filled_application_id)
  }
  return ids
}

/**
 * `hiredIds` is placements(...): an application counts as hired only when it
 * is the recorded hire on a real filled advert. `since` narrows to candidates
 * who signed up on or after it.
 */
export function funnel(cands: CandRow[], realApps: AppRow[], hiredIds: Set<string>, since?: string): Funnel {
  const pool = since ? cands.filter(c => c.created_at >= since) : cands
  const ids = new Set(pool.map(c => c.user_id))
  const apps = realApps.filter(a => a.candidate_id && ids.has(a.candidate_id))
  const people = (xs: AppRow[]) => new Set(xs.map(a => a.candidate_id as string)).size
  return {
    signups: pool.length,
    withCv: pool.filter(c => c.hasCv).length,
    applied: people(apps),
    gotResponse: people(apps.filter(isResponse)),
    hired: people(apps.filter(a => hiredIds.has(a.id))),
  }
}

// ── The queue ────────────────────────────────────────────────────────────────

/** THE list behind "applications no employer has opened". Its length IS the number. */
export function unopenedSinceOct(realApps: AppRow[], since = QUEUE_SINCE): AppRow[] {
  return realApps
    .filter(a => a.applied_at >= since && applicationIsWaiting(a))
    .sort((a, b) => a.applied_at.localeCompare(b.applied_at))
}

/** The last time any employer opened a real application, or null. */
export function lastOpened(realApps: AppRow[]): string | null {
  let best: string | null = null
  for (const a of realApps) if (a.viewed_at && (!best || a.viewed_at > best)) best = a.viewed_at
  return best
}

/**
 * Direct employers who never posted. "Posted" means a job advert OR a shift
 * (CLAUDE.md, 15 Sept 2026). Test accounts and employers marked not hiring are
 * left out. Agencies are left out: their adverts are imported by Thrive.
 */
export function neverPostedDirect(
  employers: EmployerRow[],
  postedBy: Set<string>,
  notHiring: Set<string>,
  isTest: (id: string | null | undefined) => boolean,
): EmployerRow[] {
  return employers.filter(e =>
    !isTest(e.user_id) && !e.is_recruiter && e.approval_status !== 'rejected' &&
    !postedBy.has(e.user_id) && !notHiring.has(e.user_id),
  )
}

/**
 * "No sign-in since signup": never signed in, or only within the hour of
 * signing up. NOT "never came back": last_sign_in_at moves only on a fresh
 * sign-in, not on use (Sauce Hospitality reads 8 Aug and acted on 26 Aug),
 * so the column cannot say whether somebody returned.
 */
export function noSignInSinceSignup(u: { created_at: string; last_sign_in_at?: string | null }): boolean {
  if (!u.last_sign_in_at) return true
  return new Date(u.last_sign_in_at).getTime() <= new Date(u.created_at).getTime() + 3600000
}

export function medianHours(lags: number[]): number | null {
  if (!lags.length) return null
  const s = [...lags].sort((a, b) => a - b)
  return Math.round(s[Math.floor((s.length - 1) / 2)] * 10) / 10
}
