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
// Pure: no network, no database. Runs everywhere, so it sits in verify.

import {
  buildOverview, overviewWindow, localMidnight,
  type Overview, type OverviewApplication, type OverviewJob, type OverviewView, type OverviewRange,
} from '../lib/insightsOverview'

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
    bad.length ? bad.join('; ') : `views ${ov.views} · applications ${ov.applications} · not opened ${ov.notOpened} · ${ov.rows.length} rows · ${ov.days.length} days`)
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

// CONTROL A: break the table the way the row filter prevents — drop adverts
// that are not live — and the agreement check must notice.
{
  const ov = buildOverview(data, overviewWindow('90d', NOW, data), NOW)
  const broken: Overview = { ...ov, rows: ov.rows.filter(r => r.status === 'active') }
  const bad = disagreements(broken)
  check('control A: a table missing the filled advert FAILS the sums check', bad.length > 0, bad.join('; ') || 'NOT DETECTED')
}

let failed = 0
for (const r of results) {
  if (!r.ok) failed++
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
}
console.log(failed ? `\n${failed} of ${results.length} FAILED` : `\nall ${results.length} passed`)
process.exitCode = failed ? 1 : 0
