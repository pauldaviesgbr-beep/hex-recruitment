// insights:prove — THE OVERVIEW'S NUMBERS MUST AGREE WITH EACH OTHER, AND
// WITH THE DATES THE PAGE NAMES.
//
// Phase 1 of Insights round 1 (7 Dec 2026) found the old Overview reading
// some numbers inside the selected range and others all-time: Views fell back
// to an all-time counter, the "top performer" line and Recent Activity
// ignored the range. lib/insightsOverview.ts now computes every number from
// one window. This proves that, on a fixture where the answer is known:
//
//   1. the tiles equal the column sums of the table, for every range;
//   2. the chart's days add up to the tiles, and there is one bar per day;
//   3. the attention strip's adverts add up to the "not opened" tile;
//   4. each range counts exactly the CALENDAR days it names — an event at
//      00:00 on the first day is in, one at 23:59 the day before is out;
//   5. a withdrawn application is never "waiting";
//   6. a custom range that ends in the future stops at now.
//
// And two controls, because a check that has never failed proves nothing:
//   A. a table that drops filled adverts (the fault the row filter exists to
//      prevent) must make the sums check FAIL;
//   B. a rolling 30×24h window must give a DIFFERENT answer from the calendar
//      window on the boundary fixture — so check 4 can tell the two apart.
//
// CHART GROUPING (Claude Design tweaks, 7 Dec): day / week / month by range,
// weeks Monday to Sunday, every day in exactly one bucket, and the BUCKET
// totals equal the tiles for every range. Plus the six-dot cap.
//
// PAGING (lib/fetchAllRows, Paul's go 7 Dec): the server caps a response at
// 1,000 rows without an error. Proved on fake pages with that cap: 2,500 rows
// come back as 2,500; an exact 2,000 still ends; an error on page 2 is
// returned, not swallowed. Control C: ONE request, which is what the page did
// before, returns 1,000 of the 2,500.
//
// Pure: no network, no database. Runs everywhere, so it sits in verify.

import {
  buildOverview, overviewWindow, localMidnight, chartGrouping, dotStack, fitDots, dotStackHeight, DOT_PLUS_H,
  type Overview, type OverviewApplication, type OverviewJob, type OverviewView, type OverviewRange, type OverviewWindow,
} from '../lib/insightsOverview'
import { fetchAllRows, PAGE_SIZE } from '../lib/fetchAllRows'

const results: { name: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => results.push({ name, ok, detail })

// A fixed local "now": 7 Dec 2026, 15:00.
const NOW = new Date(2026, 11, 7, 15, 0, 0)
const at = (daysAgo: number, h = 12, m = 0) =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - daysAgo, h, m, 0).toISOString()

const jobs: OverviewJob[] = [
  { id: 'A', title: 'Head Chef', location: 'Bath', status: 'active', posted_at: at(120) },
  { id: 'B', title: 'Sous Chef', location: 'Bristol', status: 'active', posted_at: at(3) },
  { id: 'C', title: 'Bar Manager', location: 'Bath', status: 'filled', posted_at: at(500) },
  { id: 'D', title: 'Porter', location: 'Bath', status: 'archived', posted_at: at(700) }, // nothing ever happens to it
]

// Each application: [id, job, daysAgo, opened?, status]
const appSpec: [string, string, number, boolean, string][] = [
  ['a1', 'A', 0, false, 'pending'],
  ['a2', 'A', 2, true, 'reviewing'],
  ['a3', 'B', 1, false, 'pending'],
  ['a4', 'B', 6, false, 'pending'],
  ['a5', 'A', 6, false, 'withdrawn'],   // unopened but withdrawn: never waiting
  ['a6', 'A', 20, false, 'pending'],
  ['a7', 'C', 25, true, 'hired'],
  ['a8', 'C', 50, false, 'pending'],    // filled advert, unopened, outside 30d
  ['a9', 'A', 200, true, 'rejected'],
  ['a10', 'C', 400, false, 'pending'],  // outside 12 months
]
const applications: OverviewApplication[] = appSpec.map(([id, job_id, d, opened, status]) => ({
  id, job_id, applied_at: at(d), viewed_at: opened ? at(Math.max(0, d - 1), 18) : null, status,
}))

// Views: [job, daysAgo, count]
const viewSpec: [string, number, number][] = [
  ['A', 0, 3], ['A', 4, 5], ['B', 1, 7], ['B', 2, 2], ['A', 15, 4], ['C', 29, 6],
  ['C', 45, 9], ['A', 89, 1], ['A', 300, 11], ['C', 450, 8],
]
const views: OverviewView[] = viewSpec.flatMap(([job_id, d, n]) =>
  Array.from({ length: n }, (_, i) => ({ job_id, viewed_at: at(d, 9 + (i % 10)) })))

const data = { jobs, applications, views }

// THE INDEPENDENT ANSWER, from the spec's day counts rather than from the
// function: a calendar window of N days holds daysAgo 0..N-1.
const lastN: Record<Exclude<OverviewRange, 'custom'>, number> = {
  '7d': 7, '30d': 30, '90d': 90, '12m': 365, all: Infinity,
}
function expected(range: Exclude<OverviewRange, 'custom'>) {
  const n = lastN[range]
  const apps = appSpec.filter(([, , d]) => d < n)
  return {
    applications: apps.length,
    notOpened: apps.filter(([, , , opened, status]) => !opened && status !== 'withdrawn').length,
    views: viewSpec.filter(([, d]) => d < n).reduce((s, [, , c]) => s + c, 0),
  }
}

/** The agreement checks. Returns the failures, so a control can prove it fails. */
function disagreements(ov: Overview): string[] {
  const out: string[] = []
  const sum = (k: 'views' | 'applications' | 'notOpened') => ov.rows.reduce((s, r) => s + r[k], 0)
  if (sum('views') !== ov.views) out.push(`table views ${sum('views')} ≠ tile ${ov.views}`)
  if (sum('applications') !== ov.applications) out.push(`table applications ${sum('applications')} ≠ tile ${ov.applications}`)
  if (sum('notOpened') !== ov.notOpened) out.push(`table not-opened ${sum('notOpened')} ≠ tile ${ov.notOpened}`)
  const dv = ov.days.reduce((s, d) => s + d.views, 0)
  const da = ov.days.reduce((s, d) => s + d.applications, 0)
  if (dv !== ov.views) out.push(`chart views ${dv} ≠ tile ${ov.views}`)
  if (da !== ov.applications) out.push(`chart applications ${da} ≠ tile ${ov.applications}`)
  if (ov.days.length !== ov.window.days) out.push(`chart has ${ov.days.length} bars for ${ov.window.days} days`)
  const bv = ov.buckets.reduce((s, b) => s + b.views, 0)
  const ba = ov.buckets.reduce((s, b) => s + b.applications, 0)
  const bd = ov.buckets.reduce((s, b) => s + b.dayCount, 0)
  if (bv !== ov.views) out.push(`bucket views ${bv} ≠ tile ${ov.views}`)
  if (ba !== ov.applications) out.push(`bucket applications ${ba} ≠ tile ${ov.applications}`)
  if (bd !== ov.window.days) out.push(`buckets cover ${bd} days of ${ov.window.days}`)
  const strip = ov.advertsWaiting.reduce((s, r) => s + r.notOpened, 0)
  if (strip !== ov.notOpened) out.push(`strip adverts ${strip} ≠ tile ${ov.notOpened}`)
  return out
}

let nonZeroRanges = 0
for (const range of ['7d', '30d', '90d', '12m', 'all'] as const) {
  const win = overviewWindow(range, NOW, data)
  const ov = buildOverview(data, win, NOW)
  const bad = disagreements(ov)
  check(`${range}: tiles, table, chart and strip agree`, bad.length === 0,
    bad.length ? bad.join('; ') : `views ${ov.views} · applications ${ov.applications} · not opened ${ov.notOpened} · ${ov.rows.length} rows · ${ov.days.length} days in ${ov.buckets.length} ${ov.grouping} bars`)
  const e = expected(range)
  check(`${range}: counts match the dates it names`,
    ov.views === e.views && ov.applications === e.applications && ov.notOpened === e.notOpened,
    `got ${ov.views}/${ov.applications}/${ov.notOpened}, want ${e.views}/${e.applications}/${e.notOpened}`)
  if (ov.views > 0 && ov.applications > 0 && ov.notOpened > 0) nonZeroRanges++
}
// ZERO-GUARD: sums that agree at zero prove nothing.
check('zero-guard: every range has views, applications AND waiting applicants', nonZeroRanges === 5, `${nonZeroRanges} of 5`)

// The window, by name.
{
  const w30 = overviewWindow('30d', NOW, data)
  check('30d starts at local midnight 29 days back', w30.start.getTime() === new Date(2026, 10, 8).getTime() && w30.days === 30,
    `${w30.start.toString()} · ${w30.days} days`)
  const o30 = buildOverview(data, w30, NOW)
  const oAll = buildOverview(data, overviewWindow('all', NOW, data), NOW)
  const has = (o: Overview, id: string) => o.rows.some(r => r.jobId === id && r.applications > 0)
  check('an application 50 days ago is OUT at 30 days and IN at all time',
    o30.applications === 7 && oAll.applications === 10 && !o30.rows.some(r => r.jobId === 'C' && r.notOpened > 0) && has(oAll, 'C'),
    `30d ${o30.applications}, all ${oAll.applications}`)
  check('all time starts on the first day anything happened',
    oAll.window.start.getTime() === localMidnight(new Date(at(700))).getTime(), oAll.window.start.toString())
  check('a filled advert with activity in the dates stays in the table',
    o30.rows.some(r => r.jobId === 'C' && r.status === 'filled'), o30.rows.map(r => r.jobId).join(','))
  check('an archived advert with nothing in the dates is left out',
    !oAll.rows.some(r => r.jobId === 'D'), oAll.rows.map(r => r.jobId).join(','))
  check('a withdrawn application is never waiting',
    buildOverview(data, overviewWindow('7d', NOW, data), NOW).notOpened === 3, '')
}

// Boundary: calendar days, not rolling hours.
const boundary = {
  jobs: [{ id: 'X', title: 'Chef', status: 'active', posted_at: at(100) }] as OverviewJob[],
  applications: [
    { id: 'in', job_id: 'X', applied_at: at(29, 0, 0), viewed_at: null, status: 'pending' },     // 00:00 on day 1 of 30
    { id: 'out', job_id: 'X', applied_at: at(30, 23, 59), viewed_at: null, status: 'pending' },  // 23:59 the day before
  ] as OverviewApplication[],
  views: [] as OverviewView[],
}
{
  const ov = buildOverview(boundary, overviewWindow('30d', NOW, boundary), NOW)
  check('boundary: 00:00 on the first day is in, 23:59 the day before is out',
    ov.applications === 1 && ov.rows[0]?.applications === 1, `counted ${ov.applications}`)

  // CONTROL B: a rolling 30×24h window (what the other tabs use) gives a
  // different answer here, so the check above can distinguish the two.
  const rolling = { range: '30d' as const, start: new Date(NOW.getTime() - 30 * 86400000), end: NOW, days: 31 }
  const r = buildOverview(boundary, rolling, NOW)
  check('control B: a rolling 30×24h window counts differently on the boundary', r.applications !== ov.applications,
    `rolling ${r.applications} vs calendar ${ov.applications}`)
}

// Custom range ending in the future stops at now.
{
  const w = overviewWindow('custom', NOW, data, { start: '2026-12-01', end: '2026-12-31' })
  check('custom: a future end date stops at now', w.end.getTime() === NOW.getTime() && w.days === 7, `${w.end.toString()} · ${w.days} days`)
}

// ---- Chart grouping ----
{
  const want: Record<string, string> = { '7d': 'day', '30d': 'day', '90d': 'week', '12m': 'month', all: 'month' }
  const got = (['7d', '30d', '90d', '12m', 'all'] as const).map(r => `${r}:${buildOverview(data, overviewWindow(r, NOW, data), NOW).grouping}`)
  check('grouping by range: 7d/30d day, 90d week, 12m month, all (701 days) month',
    got.join(' ') === Object.entries(want).map(([k, v]) => `${k}:${v}`).join(' '), got.join(' '))
  const w = (range: OverviewRange, days: number): OverviewWindow => ({ range, start: NOW, end: NOW, days })
  const edge = [
    ['all', 182, 'week'], ['all', 183, 'month'], ['custom', 31, 'day'], ['custom', 32, 'week'],
    ['custom', 182, 'week'], ['custom', 183, 'month'],
  ] as const
  const bad = edge.filter(([r, d, g]) => chartGrouping(w(r, d)) !== g).map(([r, d, g]) => `${r} ${d}d gave ${chartGrouping(w(r, d))}, want ${g}`)
  check('grouping edges: 26 weeks (182 days) is the last week, 31 days the last custom day', bad.length === 0, bad.join('; ') || '6 edges right')

  const o90 = buildOverview(data, overviewWindow('90d', NOW, data), NOW)
  const notMonday = o90.buckets.filter(b => b.start.getDay() !== 1)
  check('90d: every week starts on a Monday', notMonday.length === 0 && o90.buckets.length > 0, `${o90.buckets.length} weeks, first ${o90.buckets[0]?.label}`)
  check('90d: a partial first week counts only the window\'s days', o90.buckets[0].dayCount <= 7 && o90.buckets.slice(1, -1).every(b => b.dayCount === 7),
    `first ${o90.buckets[0].dayCount} days, last ${o90.buckets[o90.buckets.length - 1].dayCount}`)
  check('week labels read "w/c 6 Oct"', o90.buckets.every(b => /^w\/c \d{1,2} [A-Z][a-z]{2,3}$/.test(b.label)), o90.buckets.slice(0, 2).map(b => b.label).join(', '))
  const o12 = buildOverview(data, overviewWindow('12m', NOW, data), NOW)
  check('month buckets start on the 1st and read "Oct 2026"',
    o12.buckets.every(b => b.start.getDate() === 1 && /^[A-Z][a-z]{2,3} \d{4}$/.test(b.label)), `${o12.buckets.length} months, ${o12.buckets[0].label} to ${o12.buckets[o12.buckets.length - 1].label}`)
  const o7 = buildOverview(data, overviewWindow('7d', NOW, data), NOW)
  check('day labels read "1 Aug"', o7.buckets.length === 7 && o7.buckets.every(b => /^\d{1,2} [A-Z][a-z]{2,3}$/.test(b.label)), o7.buckets.map(b => b.label).join(', '))
  const ds = [dotStack(0), dotStack(6), dotStack(9)]
  check('dots: six at most, the rest as +n', ds[0].shown === 0 && ds[1].shown === 6 && ds[1].extra === 0 && ds[2].shown === 6 && ds[2].extra === 3,
    ds.map(d => `${d.shown}+${d.extra}`).join(' '))
  // The label band: a stack never draws taller than the room it is given,
  // and whatever it cannot draw is counted in "+n", so nothing is lost.
  const r = 4.5, step = 11
  const cases: [number, number][] = [[3, 999], [9, 999], [6, 30], [9, 30], [4, 14], [9, 14], [2, 0]]
  const fits = cases.map(([n, room]) => ({ n, room, ...fitDots(n, room, r, step) }))
  check('dots: a stack never draws taller than its room, and nothing is lost',
    fits.every(f => f.shown + f.extra === f.n && dotStackHeight(f.shown, f.extra, r, step) <= Math.max(f.room, DOT_PLUS_H)),
    fits.map(f => `${f.n}@${f.room}px→${f.shown}+${f.extra}`).join(' '))
  check('dots: with room to spare, fitDots is the six-dot rule unchanged',
    [0, 1, 6, 9].every(n => { const a = fitDots(n, 999, r, step), b = dotStack(n); return a.shown === b.shown && a.extra === b.extra }))
}

// ---- Paging ----
const paging = (async () => {
  // A fake table behind a server that caps every response at 1,000 rows.
  const table = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }))
  const server = (rows: { id: number }[], failOnPage?: number) => {
    let calls = 0
    const page = async (from: number, to: number) => {
      calls++
      if (failOnPage && calls === failOnPage) return { data: null, error: new Error('page failed') }
      return { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }
    }
    return { page, calls: () => calls }
  }
  const s1 = server(table(2500)); const r1 = await fetchAllRows(s1.page)
  check('paging: 2,500 rows behind a 1,000 cap come back as 2,500', r1.data.length === 2500 && !r1.error && new Set(r1.data.map(r => r.id)).size === 2500, `${r1.data.length} rows, ${s1.calls()} requests`)
  const s2 = server(table(2000)); const r2 = await fetchAllRows(s2.page)
  check('paging: exactly 2,000 rows ends cleanly', r2.data.length === 2000 && !r2.error && s2.calls() === 3, `${r2.data.length} rows, ${s2.calls()} requests`)
  const s3 = server(table(2500), 2); const r3 = await fetchAllRows(s3.page)
  check('paging: an error on page 2 is returned, not swallowed', !!r3.error, `error: ${r3.error ? 'returned' : 'NONE'}, rows so far ${r3.data.length}`)
  // CONTROL C: one request — what the page did before — stops at the cap.
  const one = await server(table(2500)).page(0, 100000)
  check('control C: a single request returns 1,000 of 2,500', one.data!.length === 1000 && PAGE_SIZE === 1000, `${one.data!.length}`)
})()

// CONTROL A: break the table the way the row filter prevents — drop adverts
// that are not live — and the agreement check must notice.
{
  const ov = buildOverview(data, overviewWindow('90d', NOW, data), NOW)
  const broken: Overview = { ...ov, rows: ov.rows.filter(r => r.status === 'active') }
  const bad = disagreements(broken)
  check('control A: a table missing the filled advert FAILS the sums check', bad.length > 0, bad.join('; ') || 'NOT DETECTED')
}

paging.then(() => {
let failed = 0
for (const r of results) {
  if (!r.ok) failed++
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
}
console.log(failed ? `\n${failed} of ${results.length} FAILED` : `\nall ${results.length} passed`)
process.exitCode = failed ? 1 : 0
})
