// THE ADMIN OVERVIEW'S RULES, PROVEN ON ROWS (no database).
//
// Each check asks a question with two different answers in the two states it
// separates — e.g. a withdrawn application must NOT count as a response, and a
// viewed one must — so a rule that quietly changed would go red here.
import {
  isResponse, realApplications, funnel, placements, unopenedSinceOct, lastOpened,
  neverPostedDirect, weeklySignups, pace, weekStart, noSignInSinceSignup,
  type AppRow, type JobRow, type CandRow, type EmployerRow,
} from '../lib/adminMetrics'
import { applicationIsWaiting } from '../lib/insightsOverview'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

const TEST_CAND = 'c-test', TEST_EMP = 'e-test'
const isTest = (id: string | null | undefined) => id === TEST_CAND || id === TEST_EMP
const jobs: JobRow[] = [
  { id: 'j1', employer_id: 'e1', is_recruiter_posting: true, status: 'active', filled_application_id: null },
  { id: 'j2', employer_id: TEST_EMP, is_recruiter_posting: false, status: 'filled', filled_application_id: 'a7' },
]
const jobsById = new Map(jobs.map(j => [j.id, j]))
const app = (id: string, cand: string | null, over: Partial<AppRow> = {}): AppRow =>
  ({ id, job_id: 'j1', candidate_id: cand, status: 'pending', viewed_at: null, applied_at: '2026-10-05T10:00:00Z', ...over })

// 1. A withdrawal is the candidate's act, not an employer's response.
check(isResponse({ viewed_at: null, status: 'withdrawn' }) === false, 'withdrawn is NOT a response')
check(isResponse({ viewed_at: null, status: 'reviewing' }) === true, 'reviewing IS a response')
check(isResponse({ viewed_at: '2026-10-06T00:00:00Z', status: 'pending' }) === true, 'an opened list IS a response')
check(isResponse({ viewed_at: null, status: 'pending' }) === false, 'pending and unopened is not a response')

// 2. Erased candidates (null) and test accounts are not real applications.
const apps = [
  app('a1', 'c1'), app('a2', 'c1', { status: 'reviewing' }), app('a3', 'c2', { status: 'withdrawn' }),
  app('a4', null), app('a5', null, { viewed_at: '2026-10-07T00:00:00Z' }), // erased
  app('a6', TEST_CAND), app('a7', 'c3', { job_id: 'j2' }),                  // test cand, test employer
  app('a8', 'c3', { applied_at: '2026-09-20T00:00:00Z' }),
]
const real = realApplications(apps, jobsById, isTest)
check(real.map(a => a.id).join(',') === 'a1,a2,a3,a8', `real applications drop erased, test candidates and test employers (got ${real.map(a => a.id)})`)

const cands: CandRow[] = [
  { user_id: 'c1', created_at: '2026-09-01T00:00:00Z', hasCv: true },
  { user_id: 'c2', created_at: '2026-10-10T00:00:00Z', hasCv: false },
  { user_id: 'c3', created_at: '2026-10-11T00:00:00Z', hasCv: true },
]
const f = funnel(cands, real, placements(jobs, isTest))
check(f.applied === 3, `applied counts people, and an erased application is no extra person (got ${f.applied}, want 3)`)
check(f.gotResponse === 1, `got a response: only c1 (reviewing); c2 withdrew (got ${f.gotResponse}, want 1)`)
check(f.withCv === 2 && f.signups === 3, 'signups and CV counts')
const fo = funnel(cands, real, placements(jobs, isTest), '2026-10-01T00:00:00Z')

// 2b. HIRED IS THE RECORDED HIRE ON A REAL FILLED ADVERT (admin round 2).
// Two states with different answers: an application marked status 'hired'
// with no record on the advert does NOT count (the old rule counted it), and
// the recorded hire on a real filled advert DOES, whatever its status says.
{
  const hJobs: JobRow[] = [
    { id: 'h1', employer_id: 'e1', is_recruiter_posting: false, status: 'filled', filled_application_id: 'ha1' },
    { id: 'h2', employer_id: 'e1', is_recruiter_posting: false, status: 'active', filled_application_id: 'ha2' },  // not filled: no placement
    { id: 'h3', employer_id: TEST_EMP, is_recruiter_posting: false, status: 'filled', filled_application_id: 'ha3' }, // test employer
    { id: 'h4', employer_id: 'e1', is_recruiter_posting: false, status: 'active', filled_application_id: null },
  ]
  const hById = new Map(hJobs.map(j => [j.id, j]))
  const hApps = [
    app('ha1', 'c1', { job_id: 'h1', status: 'pending' }),  // recorded hire, status untouched
    app('ha2', 'c2', { job_id: 'h2' }),
    app('ha3', 'c3', { job_id: 'h3' }),
    app('ha4', 'c3', { job_id: 'h4', status: 'hired' }),    // old rule would count this
  ]
  const p = placements(hJobs, isTest)
  check(Array.from(p).join(',') === 'ha1', `placements: only the recorded hire on a REAL, FILLED advert (got ${Array.from(p)})`)
  const hf = funnel(cands, realApplications(hApps, hById, isTest), p)
  check(hf.hired === 1, `hired counts the recorded hire (c1), not an application whose status says hired (got ${hf.hired}, want 1)`)
}
check(fo.signups === 2 && fo.applied === 2 && fo.gotResponse === 0, 'since 1 Oct narrows to people who signed up since')

// 3. The queue's number IS its list's length, and uses the Insights rule.
const q = unopenedSinceOct(real)
// The Insights rule is about OPENING: a2 had its status moved but its list was
// never opened, so it still counts as not opened. a3 is withdrawn, a8 predates 1 Oct.
check(q.map(a => a.id).join(',') === 'a1,a2', `unopened since 1 Oct: a1 and a2, not withdrawn a3 or pre-October a8 (got ${q.map(a => a.id)})`)
check(q.every(applicationIsWaiting), 'every queued application satisfies the Insights "waiting" rule (imported, not restated)')
check(lastOpened(real) === null && lastOpened(apps) === '2026-10-07T00:00:00Z', 'last opened reads only real applications (the erased one opened 7 Oct is not counted)')

// 4. Never posted: job OR shift; agencies, test accounts and not-hiring left out.
const emps: EmployerRow[] = [
  { user_id: 'd1', company_name: 'Never', is_recruiter: false, approval_status: 'approved' },
  { user_id: 'd2', company_name: 'Shift poster', is_recruiter: false, approval_status: 'approved' },
  { user_id: 'd3', company_name: 'Friend', is_recruiter: false, approval_status: 'approved' },
  { user_id: 'ag', company_name: 'Agency', is_recruiter: true, approval_status: 'approved' },
  { user_id: TEST_EMP, company_name: 'Test', is_recruiter: false, approval_status: 'approved' },
]
const never = neverPostedDirect(emps, new Set(['d2']), new Set(['d3']), isTest)
check(never.map(e => e.user_id).join(',') === 'd1', `never posted leaves out shift posters, friends, agencies, test (got ${never.map(e => e.user_id)})`)

// 5. Weeks and pace.
const now = new Date('2026-12-07T15:00:00Z') // a Monday
check(weekStart(now).toISOString().slice(0, 10) === '2026-12-07', 'weeks start on Monday')
const stamps: string[] = []
for (let w = 0; w < 16; w++) {
  const n = w < 8 ? 6 : 3 // 6 a week for the older 8, 3 a week for the recent 8
  for (let i = 0; i < n; i++) stamps.push(new Date(Date.UTC(2026, 7, 17) + w * 7 * 86400000 + i * 3600000).toISOString())
}
const weeks = weeklySignups(stamps, now)
check(weeks[weeks.length - 1].partial === true && weeks.filter(w => w.partial).length === 1, 'only the current week is partial')
const p = pace(stamps.length, weeks, now)
check(p.slowing === true && p.recentAvg === 3 && p.priorAvg === 6, `slowing when the last 8 weeks average below the 8 before (recent ${p.recentAvg}, prior ${p.priorAvg})`)
const flat = pace(stamps.length, weeklySignups(stamps.slice(48), now), now)
check(flat.slowing === false, 'no "slowing" without 16 complete weeks to compare')
check(p.neededPerWeek > 0 && p.projected > stamps.length, 'pace projects forward and states the weekly need')

// 6. "No sign-in since signup" — the name says only what the column can say.
check(noSignInSinceSignup({ created_at: '2026-10-01T10:00:00Z', last_sign_in_at: null }) === true, 'never signed in')
check(noSignInSinceSignup({ created_at: '2026-10-01T10:00:00Z', last_sign_in_at: '2026-10-01T10:20:00Z' }) === true, 'signed in only during signup')
check(noSignInSinceSignup({ created_at: '2026-10-01T10:00:00Z', last_sign_in_at: '2026-10-03T09:00:00Z' }) === false, 'signed in again later')

if (failed) { console.log(`\n${failed} failed`); process.exitCode = 1 } else console.log('\nall passed')
