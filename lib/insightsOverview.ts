// THE INSIGHTS OVERVIEW, WORKED OUT IN ONE PLACE FROM ONE WINDOW.
//
// Design: THRIVE-design_handoff_insights_round_1 (6 Dec 2026), with Claude
// Design's answers of 7 Dec. The rule this file exists for is the handoff's
// "one query, one window": the tiles, the chart, the attention strip and the
// table are all computed HERE, from the same rows filtered by the same dates,
// so "7" in the strip, "7" in the tile and the 5 + 2 in the table cannot
// disagree. The page before this read some numbers in the selected range and
// others all-time (Phase 1 report, 7 Dec 2026): Views fell back to an
// all-time counter when the range was empty, the "top performer" line and
// Recent Activity ignored the range entirely.
//
// Deliberately NOT shared with the other four tabs. They still use the
// rolling-hours filters in AnalyticsContent; changing those would change
// their numbers, which is outside this job.
//
// Views are job_views ROWS — an advert opened, a reload counts again — never
// jobs.views or jobs.view_count, which disagree with the rows.
//
// "Opened" is job_applications.viewed_at, stamped when the employer loads
// that advert's applicants list. A withdrawn application is not "waiting"
// for anyone, so it never counts as not opened.

export type OverviewRange = '7d' | '30d' | '90d' | '12m' | 'all' | 'custom'

export interface OverviewJob {
  id: string
  title: string | null
  location?: string | null
  status: string | null
  posted_at?: string | null
  created_at?: string | null
}

export interface OverviewApplication {
  id: string
  job_id: string
  applied_at: string
  viewed_at: string | null
  status: string | null
}

/**
 * WAITING = NOT OPENED. The one definition of "an application no employer has
 * opened": viewed_at is unset and the candidate hasn't withdrawn it. Exported
 * so the admin Overview's queue counts with this rule, not a copy of it.
 */
export function applicationIsWaiting(a: { viewed_at: string | null; status: string | null }): boolean {
  return !a.viewed_at && a.status !== 'withdrawn'
}

export interface OverviewView {
  job_id: string
  viewed_at: string
}

export interface OverviewWindow {
  range: OverviewRange
  /** Local midnight of the first day counted. */
  start: Date
  /** The last instant counted (now, or the end of a custom range). */
  end: Date
  /** Calendar days covered, start and end days included. */
  days: number
}

export interface OverviewRow {
  jobId: string
  title: string
  place: string
  status: string
  liveSince: Date | null
  views: number
  applications: number
  notOpened: number
}

export interface OverviewDay {
  /** Local date, YYYY-MM-DD. */
  key: string
  date: Date
  views: number
  applications: number
}

/** How the chart groups days (Claude Design tweaks, 7 Dec 2026). */
export type ChartGrouping = 'day' | 'week' | 'month'

export interface OverviewBucket {
  /** day: YYYY-MM-DD · week: the Monday's YYYY-MM-DD · month: YYYY-MM */
  key: string
  /** The bucket's own first day — a Monday or the 1st, which can fall
   *  before the window (a partial first bucket is drawn like a full one). */
  start: Date
  label: string
  views: number
  applications: number
  /** Days of the window inside this bucket. */
  dayCount: number
}

export interface Overview {
  window: OverviewWindow
  grouping: ChartGrouping
  /** The days, grouped. Every day of the window is in exactly one bucket. */
  buckets: OverviewBucket[]
  liveJobs: OverviewJob[]
  views: number
  applications: number
  notOpened: number
  rows: OverviewRow[]
  days: OverviewDay[]
  /** Earliest posted_at across ALL the employer's adverts, any status. */
  firstLive: Date | null
  /** The oldest unopened application in the window. */
  oldestUnopened: { appliedAt: Date; jobTitle: string; daysAgo: number } | null
  /** Adverts that have at least one unopened application in the window. */
  advertsWaiting: OverviewRow[]
}

const DAY = 86400000

export function localMidnight(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function calendarDaysBetween(a: Date, b: Date): number {
  // Whole local days from a's midnight to b's midnight, both counted.
  const ms = localMidnight(b).getTime() - localMidnight(a).getTime()
  return Math.round(ms / DAY) + 1
}

function jobLiveDate(j: OverviewJob): Date | null {
  const s = j.posted_at || j.created_at
  return s ? new Date(s) : null
}

/**
 * The window in CALENDAR days, so the dates the page names are exactly the
 * days it counts: "Last 30 days · 6 Nov to 5 Dec" is thirty bars, 6 Nov
 * 00:00 to now. All time starts on the first day anything happened.
 */
export function overviewWindow(
  range: OverviewRange,
  now: Date,
  data: { jobs: OverviewJob[]; applications: OverviewApplication[]; views: OverviewView[] },
  custom?: { start?: string; end?: string },
): OverviewWindow {
  const today = localMidnight(now)
  const back = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1))
  let start: Date
  let end = now
  switch (range) {
    case '7d': start = back(7); break
    case '30d': start = back(30); break
    case '90d': start = back(90); break
    case '12m': start = back(365); break
    case 'custom': {
      start = custom?.start ? new Date(custom.start + 'T00:00:00') : today
      if (custom?.end) {
        const e = new Date(custom.end + 'T23:59:59.999')
        end = e.getTime() < now.getTime() ? e : now
      }
      break
    }
    default: {
      const stamps: number[] = []
      data.jobs.forEach(j => { const d = jobLiveDate(j); if (d) stamps.push(d.getTime()) })
      data.applications.forEach(a => stamps.push(new Date(a.applied_at).getTime()))
      data.views.forEach(v => stamps.push(new Date(v.viewed_at).getTime()))
      start = stamps.length ? localMidnight(new Date(Math.min(...stamps))) : today
    }
  }
  if (start.getTime() > end.getTime()) start = localMidnight(end)
  return { range, start, end, days: calendarDaysBetween(start, end) }
}

export function buildOverview(
  input: { jobs: OverviewJob[]; applications: OverviewApplication[]; views: OverviewView[] },
  window: OverviewWindow,
  now: Date,
): Overview {
  const s = window.start.getTime()
  const e = window.end.getTime()
  const inWindow = (iso: string) => { const t = new Date(iso).getTime(); return t >= s && t <= e }

  const jobIds = new Set(input.jobs.map(j => j.id))
  const apps = input.applications.filter(a => jobIds.has(a.job_id) && inWindow(a.applied_at))
  const views = input.views.filter(v => jobIds.has(v.job_id) && inWindow(v.viewed_at))
  const isWaiting = applicationIsWaiting

  const rows: OverviewRow[] = input.jobs.map(j => {
    const jobApps = apps.filter(a => a.job_id === j.id)
    return {
      jobId: j.id,
      title: (j.title || 'Untitled advert').trim(),
      place: (j.location || '').trim(),
      status: j.status || '',
      liveSince: jobLiveDate(j),
      views: views.filter(v => v.job_id === j.id).length,
      applications: jobApps.length,
      notOpened: jobApps.filter(isWaiting).length,
    }
  })
    // An advert belongs in the table if it is live now OR anything happened
    // to it in these dates. Without the second half, applications to an
    // advert filled since would count in the tiles and be missing from the
    // table, and the columns would not add up to the tiles.
    .filter(r => r.status === 'active' || r.views > 0 || r.applications > 0)
    .sort((a, b) =>
      b.notOpened - a.notOpened ||
      b.applications - a.applications ||
      b.views - a.views ||
      (b.status === 'active' ? 1 : 0) - (a.status === 'active' ? 1 : 0))

  // Days, oldest first, every day in the window present even when empty.
  const days: OverviewDay[] = []
  for (let i = 0; i < window.days; i++) {
    const d = new Date(window.start.getFullYear(), window.start.getMonth(), window.start.getDate() + i)
    days.push({ key: dayKey(d), date: d, views: 0, applications: 0 })
  }
  const byKey = new Map(days.map(d => [d.key, d]))
  views.forEach(v => { const d = byKey.get(dayKey(new Date(v.viewed_at))); if (d) d.views++ })
  apps.forEach(a => { const d = byKey.get(dayKey(new Date(a.applied_at))); if (d) d.applications++ })

  const firstLiveStamps = input.jobs.map(jobLiveDate).filter((d): d is Date => !!d).map(d => d.getTime())
  const firstLive = firstLiveStamps.length ? new Date(Math.min(...firstLiveStamps)) : null

  const waiting = apps.filter(isWaiting).sort((a, b) => new Date(a.applied_at).getTime() - new Date(b.applied_at).getTime())
  const oldest = waiting[0]
  const oldestUnopened = oldest ? {
    appliedAt: new Date(oldest.applied_at),
    jobTitle: (input.jobs.find(j => j.id === oldest.job_id)?.title || 'an advert').trim(),
    daysAgo: Math.max(0, Math.floor((localMidnight(now).getTime() - localMidnight(new Date(oldest.applied_at)).getTime()) / DAY)),
  } : null

  const grouping = chartGrouping(window)

  return {
    window,
    grouping,
    buckets: bucketDays(days, grouping),
    liveJobs: input.jobs.filter(j => j.status === 'active'),
    views: views.length,
    applications: apps.length,
    notOpened: waiting.length,
    rows,
    days,
    firstLive,
    oldestUnopened,
    advertsWaiting: rows.filter(r => r.notOpened > 0),
  }
}

// ---- Chart grouping ------------------------------------------------------
//
// Claude Design's tweaks of 7 Dec 2026: at long ranges one bar per day is a
// few hairlines in an empty box.
//   7 / 30 days            -> day
//   90 days                -> week (Monday to Sunday)
//   12 months, All time    -> week if 26 weeks (182 days) or less, else month
//   Custom                 -> day up to 31 days, week up to 26 weeks, else month

const WEEKS_26 = 182

export function chartGrouping(w: OverviewWindow): ChartGrouping {
  switch (w.range) {
    case '7d':
    case '30d': return 'day'
    case '90d': return 'week'
    case 'custom': return w.days <= 31 ? 'day' : w.days <= WEEKS_26 ? 'week' : 'month'
    default: return w.days <= WEEKS_26 ? 'week' : 'month'
  }
}

/** Monday on or before d, at local midnight. */
export function mondayOf(d: Date): Date {
  const back = (d.getDay() + 6) % 7
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back)
}

export function bucketStart(d: Date, g: ChartGrouping): Date {
  if (g === 'week') return mondayOf(d)
  if (g === 'month') return new Date(d.getFullYear(), d.getMonth(), 1)
  return localMidnight(d)
}

export function bucketKey(d: Date, g: ChartGrouping): string {
  const s = bucketStart(d, g)
  return g === 'month' ? dayKey(s).slice(0, 7) : dayKey(s)
}

/** "1 Aug" · "w/c 6 Oct" · "Oct 2026" */
export function bucketLabel(start: Date, g: ChartGrouping): string {
  if (g === 'month') return start.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
  const dm = start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return g === 'week' ? `w/c ${dm}` : dm
}

export function bucketDays(days: OverviewDay[], g: ChartGrouping): OverviewBucket[] {
  const out: OverviewBucket[] = []
  const byKey = new Map<string, OverviewBucket>()
  for (const d of days) {
    const key = bucketKey(d.date, g)
    let b = byKey.get(key)
    if (!b) {
      const start = bucketStart(d.date, g)
      b = { key, start, label: bucketLabel(start, g), views: 0, applications: 0, dayCount: 0 }
      byKey.set(key, b)
      out.push(b)
    }
    b.views += d.views
    b.applications += d.applications
    b.dayCount++
  }
  return out
}

/** Application dots: one each, at most 6, the rest as "+n". */
export const DOT_CAP = 6
export function dotStack(n: number): { shown: number; extra: number } {
  const shown = Math.min(Math.max(0, n), DOT_CAP)
  return { shown, extra: Math.max(0, n - shown) }
}

// Height a stack draws above its bar's top: a 4px gap, then dots of radius r
// every `step`, then a "+n" line (DOT_PLUS_H) when some are not drawn. With
// no dots drawn, "+n" alone sits just above the bar.
// DOT_PLUS_H was 14 and the drive measured the "+n" box reaching 0.3–1px into
// the label band: its baseline is 4px above the top dot and an 11px glyph box
// rises ~11.6px from there, so ~15.6px. 18 leaves 2px clear.
export const DOT_PLUS_H = 18
export function dotStackHeight(shown: number, extra: number, r: number, step: number): number {
  if (shown === 0) return extra ? DOT_PLUS_H : 0
  return 4 + 2 * r + (shown - 1) * step + (extra ? DOT_PLUS_H : 0)
}

// The six-dot rule, plus room: draw as many dots as fit in `room` px above the
// bar, and count the rest in "+n". Nothing is lost, only moved into the count.
// The chart grows to fit six dots, so this only caps when that sum is wrong —
// it is the guarantee that a stack never reaches the label band above the plot.
export function fitDots(n: number, room: number, r: number, step: number): { shown: number; extra: number } {
  let { shown, extra } = dotStack(n)
  while (shown > 0 && dotStackHeight(shown, extra, r, step) > room) { shown--; extra++ }
  return { shown, extra }
}

// ---- Words ---------------------------------------------------------------

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

export function countWord(n: number): string {
  return n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n)
}

export function shortDate(d: Date, now: Date): string {
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric'
  return d.toLocaleDateString('en-GB', opts)
}

export function longDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function rangeLabel(range: OverviewRange): string {
  switch (range) {
    case '7d': return 'Last 7 days'
    case '30d': return 'Last 30 days'
    case '90d': return 'Last 90 days'
    case '12m': return 'Last 12 months'
    case 'custom': return 'Custom dates'
    default: return 'All time'
  }
}

/** "6 Nov to 5 Dec 2026"; the year shows once unless the dates span years. */
export function windowDates(w: OverviewWindow): string {
  const a = w.start, b = w.end
  if (a.getFullYear() === b.getFullYear()) {
    const left = a.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    return `${left} to ${longDate(b)}`
  }
  return `${longDate(a)} to ${longDate(b)}`
}

export function plural(n: number, one: string, many: string): string {
  // en-GB grouping: "2,500 views", never "2500 views" (seen on a 12-month shot).
  return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
}
