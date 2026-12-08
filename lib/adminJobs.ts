// ADMIN JOBS (admin round 2, 8 Dec 2026): WHAT EACH ADVERT IS, AS PURE RULES.
//
// No database here: app/api/admin/jobs loads the rows, these decide what they
// mean, and scripts/prove-admin-jobs.ts feeds them rows and asserts each rule.
//
// ONE FUNCTION FOR A VIEW'S LIST AND ITS COUNT. `inView` decides membership
// and both the saved-view counts and the list call it, so "Live 121" and the
// rows Live shows cannot disagree. Not opened uses the Overview's own
// unopenedSinceOct(), so its total is the Overview's number.

import { unopenedSinceOct, QUEUE_SINCE, type AppRow } from './adminMetrics'
import { applicationIsWaiting } from './insightsOverview'

export const JOB_VIEWS = ['all', 'live', 'employers', 'imported', 'notopened', 'archived', 'filled', 'test'] as const
export type JobView = typeof JOB_VIEWS[number]

export type JobSource = 'goldenkeys' | 'host' | 'employer' | 'imported'
export type JobState = 'live' | 'archived' | 'filled'

export const ARCHIVE_REASONS = ['gone_at_source', 'employer_closed', 'hired_elsewhere', 'other'] as const
export type ArchiveReason = typeof ARCHIVE_REASONS[number]
export const ARCHIVE_REASON_LABEL: Record<ArchiveReason, string> = {
  gone_at_source: 'Listing gone at source',
  employer_closed: 'Employer closed it',
  hired_elsewhere: 'Hired elsewhere',
  other: 'Other',
}
/** The one 'expired' row: the 60-day timer closed it before the timer was switched off. */
export const EXPIRED_REASON = 'Expired (old 60-day timer)'

/** History is recorded from the migration that created job_events. Older adverts say so. */
export const JOB_EVENTS_SINCE = '2026-12-08T12:46:28Z'

export interface AdminJobRow {
  id: string
  title: string | null
  company: string | null
  location: string | null
  status: string | null
  posted_at: string | null
  created_at: string | null
  views: number | null
  category: string | null
  employer_id: string | null
  is_recruiter_posting: boolean | null
  source_url: string | null
  archive_reason: string | null
  archive_note: string | null
  filled_application_id: string | null
}

const hostOf = (url: string | null) => ((url || '').match(/^https?:\/\/([^/]+)/i)?.[1] || '').toLowerCase()
const URL_SOURCE: [RegExp, JobSource][] = [[/(^|\.)goldenkeys\.co\.uk$/, 'goldenkeys'], [/(^|\.)caterer\.com$/, 'host']]

/**
 * Who owns which import, read from the data: the employer whose imported
 * adverts carry goldenkeys.co.uk links IS the Goldenkeys account. Used for the
 * imported rows that have no link (55 archived rows keyed by hand).
 */
export function importOwners(jobs: AdminJobRow[]): Map<string, JobSource> {
  const owners = new Map<string, JobSource>()
  for (const j of jobs) {
    if (!j.is_recruiter_posting || !j.employer_id) continue
    const h = hostOf(j.source_url)
    const hit = URL_SOURCE.find(([re]) => re.test(h))
    if (hit && !owners.has(j.employer_id)) owners.set(j.employer_id, hit[1])
  }
  return owners
}

/**
 * WHERE AN ADVERT CAME FROM. The label follows the ADVERT, not the company:
 * only the two importers write is_recruiter_posting = true, and the post-job
 * form always writes false. So an agency posting its own advert through the
 * form (Collins King) is "Posted by employer", which is what happened.
 */
export function jobSource(j: AdminJobRow, owners: Map<string, JobSource>): JobSource {
  if (!j.is_recruiter_posting) return 'employer'
  const h = hostOf(j.source_url)
  const hit = URL_SOURCE.find(([re]) => re.test(h))
  if (hit) return hit[1]
  return (j.employer_id && owners.get(j.employer_id)) || 'imported'
}

export const SOURCE_LINE: Record<JobSource, string> = {
  goldenkeys: 'Imported · Goldenkeys',
  host: 'Imported · Host',
  employer: 'Posted by employer',
  imported: 'Imported by Thrive',
}
export const SOURCE_LONG: Record<JobSource, string> = {
  goldenkeys: 'Goldenkeys weekly feed',
  host: 'Host import (by hand)',
  employer: 'Posted by the employer',
  imported: 'Imported by Thrive',
}

/** Three states on screen. 'expired' (one row, the old timer) shows as Archived. */
export function jobState(status: string | null): JobState {
  if (status === 'active') return 'live'
  if (status === 'filled') return 'filled'
  return 'archived'
}

/** The reason shown for an archived advert, or null when none was recorded. */
export function archiveReasonText(j: Pick<AdminJobRow, 'status' | 'archive_reason' | 'archive_note'>): string | null {
  if (j.status === 'expired') return EXPIRED_REASON
  if (j.status !== 'archived' || !j.archive_reason) return null
  const label = ARCHIVE_REASON_LABEL[j.archive_reason as ArchiveReason] || j.archive_reason
  return j.archive_reason === 'other' && j.archive_note ? `Other: ${j.archive_note}` : label
}

export interface AppStats {
  total: number
  notOpened: number          // since 1 Oct, the Overview's rule
  oldestUnopened: string | null
  lastApplied: string | null
  /**
   * Waiting applications from BEFORE 1 Oct. Not in the Overview's number, but
   * without it an advert whose only unopened applications are older would
   * read "all opened", which would be false.
   */
  waitingBeforeOct: number
}

/** What the Applications cell says under the count. */
export function appSubText(s: AppStats | undefined): { text: string; amber: boolean } {
  if (!s || s.total === 0) return { text: 'none yet', amber: false }
  if (s.notOpened > 0) return { text: `${s.notOpened} not opened`, amber: true }
  if (s.waitingBeforeOct > 0) return { text: `${s.waitingBeforeOct} not opened, before 1 Oct`, amber: false }
  return { text: 'all opened', amber: false }
}

/**
 * Per-advert application numbers. `allApps` counts every application to the
 * advert (an erased person's application still happened); `realApps` is
 * realApplications(...) and feeds Not opened through unopenedSinceOct, so the
 * per-advert numbers add up to the Overview's queue.
 */
export function appStatsByJob(allApps: AppRow[], realApps: AppRow[]): Map<string, AppStats> {
  const m = new Map<string, AppStats>()
  const get = (id: string) => {
    let s = m.get(id)
    if (!s) { s = { total: 0, notOpened: 0, oldestUnopened: null, lastApplied: null, waitingBeforeOct: 0 }; m.set(id, s) }
    return s
  }
  for (const a of allApps) {
    const s = get(a.job_id)
    s.total++
    if (!s.lastApplied || a.applied_at > s.lastApplied) s.lastApplied = a.applied_at
  }
  for (const a of realApps) {
    if (a.applied_at < QUEUE_SINCE && applicationIsWaiting(a)) get(a.job_id).waitingBeforeOct++
  }
  for (const a of unopenedSinceOct(realApps)) {
    const s = get(a.job_id)
    s.notOpened++
    if (!s.oldestUnopened || a.applied_at < s.oldestUnopened) s.oldestUnopened = a.applied_at
  }
  return m
}

export interface ViewCtx {
  isTest: (id: string | null | undefined) => boolean
  owners: Map<string, JobSource>
  stats: Map<string, AppStats>
}

/** THE rule for every saved view. Test accounts appear only under "Test accounts". */
export function inView(j: AdminJobRow, v: JobView, ctx: ViewCtx): boolean {
  if (v === 'test') return ctx.isTest(j.employer_id)
  if (ctx.isTest(j.employer_id)) return false
  switch (v) {
    case 'all': return true
    case 'live': return j.status === 'active'
    case 'employers': return jobSource(j, ctx.owners) === 'employer'
    case 'imported': return jobSource(j, ctx.owners) !== 'employer'
    // Every status, archived included: the candidates are still waiting even
    // when the advert has gone (Paul, Q3). Each row shows its status badge.
    case 'notopened': return (ctx.stats.get(j.id)?.notOpened || 0) > 0
    case 'archived': return jobState(j.status) === 'archived'
    case 'filled': return j.status === 'filled'
  }
}

export interface JobFilters {
  q?: string | null
  company?: string | null
  source?: string | null
  location?: string | null
  posted?: string | null   // 7d | 30d | 90d | older
  sector?: string | null
}
export const POSTED_LABEL: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }

export function matchesFilters(j: AdminJobRow, f: JobFilters, ctx: ViewCtx, now: Date): boolean {
  const q = (f.q || '').trim().toLowerCase()
  if (q && !((j.title || '').toLowerCase().includes(q) || (j.company || '').toLowerCase().includes(q))) return false
  if (f.company && (j.company || '') !== f.company) return false
  if (f.source && jobSource(j, ctx.owners) !== f.source) return false
  if (f.location && (j.location || '') !== f.location) return false
  if (f.sector && (j.category || '') !== f.sector) return false
  if (f.posted) {
    const t = j.posted_at ? Date.parse(j.posted_at) : NaN
    if (Number.isNaN(t)) return false
    const days = (now.getTime() - t) / 86400000
    if (f.posted === 'older') { if (days <= 90) return false }
    else { const n = parseInt(f.posted); if (!(n > 0) || days > n) return false }
  }
  return true
}

/** Worst first: most unopened applications, then the oldest waiting. */
export function worstFirst(a: AdminJobRow, b: AdminJobRow, stats: Map<string, AppStats>): number {
  const sa = stats.get(a.id), sb = stats.get(b.id)
  const d = (sb?.notOpened || 0) - (sa?.notOpened || 0)
  if (d) return d
  return (sa?.oldestUnopened || '9').localeCompare(sb?.oldestUnopened || '9')
}

/** "£38,000–£42,000", "£14.50 an hour". Zero or missing reads "Not stated", never £0. */
export function payText(min: number | null, max: number | null, type: string | null): string {
  const lo = Number(min) > 0 ? Number(min) : null
  const hi = Number(max) > 0 ? Number(max) : null
  if (!lo && !hi) return 'Not stated'
  const fmt = (n: number) => `£${n.toLocaleString('en-GB', { maximumFractionDigits: n % 1 ? 2 : 0, minimumFractionDigits: n % 1 ? 2 : 0 })}`
  const range = lo && hi && lo !== hi ? `${fmt(lo)}–${fmt(hi)}` : fmt((hi || lo) as number)
  const per = type === 'hourly' ? ' an hour' : type === 'daily' ? ' a day' : type === 'weekly' ? ' a week' : type === 'monthly' ? ' a month' : ''
  return range + per
}
