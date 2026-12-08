// ADMIN JOBS (admin round 2): THE RULES, PROVEN ON ROWS, AND THE SWITCHES
// THAT MUST STAY OFF, PROVEN ON THE FILES. No database, no network.
//
// Each rule check asks a question with different answers in the two states it
// separates. The file checks strip comments first: this codebase's comments
// quote the very code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  importOwners, jobSource, jobState, archiveReasonText, appStatsByJob, appSubText, inView,
  matchesFilters, payText, EXPIRED_REASON, JOB_VIEWS, type AdminJobRow, type ViewCtx,
} from '../lib/adminJobs'
import { realApplications, unopenedSinceOct, type AppRow, type JobRow } from '../lib/adminMetrics'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

const GK = 'emp-gk', HOST = 'emp-host', CK = 'emp-ck', TEST = 'emp-test'
const isTest = (id: string | null | undefined) => id === TEST || id === 'cand-test'
const job = (id: string, over: Partial<AdminJobRow>): AdminJobRow => ({
  id, title: id, company: 'Co', location: 'Bath', status: 'active', posted_at: '2026-11-20T10:00:00Z', created_at: '2026-11-20T10:00:00Z',
  views: 0, category: 'hospitality', employer_id: GK, is_recruiter_posting: true, source_url: null,
  archive_reason: null, archive_note: null, filled_application_id: null, ...over,
})
const jobs: AdminJobRow[] = [
  job('gk-live', { source_url: 'https://www.goldenkeys.co.uk/vacancy/1' }),
  job('gk-old', { status: 'archived', source_url: null }),                         // hand-seeded, no link
  job('host-live', { employer_id: HOST, source_url: 'https://www.caterer.com/job/2' }),
  job('host-old', { employer_id: HOST, status: 'archived', source_url: null }),
  job('ck-own', { employer_id: CK, is_recruiter_posting: false, status: 'expired' }), // an agency posting its own advert
  job('other-imp', { employer_id: 'emp-unknown', source_url: null }),
  job('test-filled', { employer_id: TEST, is_recruiter_posting: false, status: 'filled' }),
  job('gk-arch-wait', { status: 'archived', source_url: 'https://goldenkeys.co.uk/v/3', archive_reason: 'other', archive_note: 'Duplicate of another advert' }),
]

// 1. Where it came from follows the ADVERT.
const owners = importOwners(jobs)
const src = (id: string) => jobSource(jobs.find(j => j.id === id)!, owners)
check(src('gk-live') === 'goldenkeys' && src('host-live') === 'host', 'a goldenkeys.co.uk link is Goldenkeys, a caterer.com link is Host')
check(src('gk-old') === 'goldenkeys' && src('host-old') === 'host', 'an imported advert with no link takes its owner\'s source (read from the owner\'s linked adverts)')
check(src('ck-own') === 'employer', 'an agency\'s own form-posted advert is "Posted by employer" (the label follows the advert, not the company)')
check(src('other-imp') === 'imported', 'an imported advert nobody can place is "Imported by Thrive", not guessed')

// 2. Three states on screen; the expired row is Archived, with its reason.
check(jobState('expired') === 'archived' && jobState('active') === 'live' && jobState('filled') === 'filled', 'expired shows as Archived; active is Live; filled is Filled')
check(archiveReasonText(jobs.find(j => j.id === 'ck-own')!) === EXPIRED_REASON, `the expired row's reason reads "${EXPIRED_REASON}"`)
check(archiveReasonText(jobs.find(j => j.id === 'gk-arch-wait')!) === 'Other: Duplicate of another advert', 'an "Other" reason shows its note')
check(archiveReasonText(jobs.find(j => j.id === 'gk-old')!) === null, 'an archive with no recorded reason says nothing rather than inventing one')

// 3. Not opened: the Overview's rule, archived adverts included, sums to the queue.
const app = (id: string, jobId: string, cand: string | null, over: Partial<AppRow> = {}): AppRow =>
  ({ id, job_id: jobId, candidate_id: cand, status: 'pending', viewed_at: null, applied_at: '2026-10-20T10:00:00Z', ...over })
const apps: AppRow[] = [
  app('a1', 'gk-live', 'c1'), app('a2', 'gk-live', 'c2'),
  app('a3', 'gk-arch-wait', 'c3'),                                  // archived advert, still waiting
  app('a4', 'host-live', 'c4', { viewed_at: '2026-10-21T00:00:00Z' }),
  app('a5', 'host-old', 'c5', { applied_at: '2026-09-10T00:00:00Z' }), // waiting, but before 1 Oct
  app('a6', 'test-filled', 'c6'),                                   // test employer
  app('a7', 'gk-live', null),                                       // erased
  app('a8', 'host-live', 'c8', { status: 'withdrawn' }),
]
const jobsById = new Map<string, JobRow>(jobs.map(j => [j.id, j as unknown as JobRow]))
const real = realApplications(apps, jobsById, isTest)
const stats = appStatsByJob(apps, real)
const ctx: ViewCtx = { isTest, owners, stats }
const inV = (v: typeof JOB_VIEWS[number]) => jobs.filter(j => inView(j, v, ctx)).map(j => j.id)
const notOpenedTotal = inV('notopened').reduce((n, id) => n + (stats.get(id)?.notOpened || 0), 0)
check(notOpenedTotal === unopenedSinceOct(real).length && notOpenedTotal === 3, `the Not opened view's applications sum to the Overview's queue (got ${notOpenedTotal}, queue ${unopenedSinceOct(real).length}, want 3)`)
check(inV('notopened').includes('gk-arch-wait'), 'Not opened includes an ARCHIVED advert whose candidate is still waiting (Paul, Q3)')
check(!inV('notopened').includes('host-old'), 'an application from before 1 Oct is not in Not opened (the Overview\'s window)')
check(stats.get('gk-live')?.total === 3, 'the Applications count includes an erased person\'s application (it happened)')

// 4. The cell never says "all opened" over a waiting application.
check(appSubText(stats.get('host-old')).text !== 'all opened' && /before 1 Oct/.test(appSubText(stats.get('host-old')).text), `pre-October waiting reads "${appSubText(stats.get('host-old')).text}", not "all opened"`)
check(appSubText(stats.get('host-live')).text === 'all opened', 'opened and withdrawn only: "all opened"')
check(appSubText(stats.get('gk-live')).amber && appSubText(stats.get('gk-live')).text === '2 not opened', 'unopened since 1 Oct is amber, "2 not opened"')
check(appSubText(undefined).text === 'none yet', 'no applications: "none yet"')

// 5. Views: test accounts only under Test accounts; no Featured view exists.
check(inV('test').join() === 'test-filled' && !inV('all').includes('test-filled') && !inV('filled').includes('test-filled'), 'a test employer\'s advert is in Test accounts and in no other view')
check(inV('employers').join() === 'ck-own' && inV('imported').length === 6, 'From employers and Imported by Thrive split by the advert\'s own flag')
check(inV('archived').includes('ck-own'), 'the expired row is in Archived')
check(!(JOB_VIEWS as readonly string[]).includes('featured'), 'there is no Featured view (Paul, Q4)')

// 6. Filters and pay.
const now = new Date('2026-12-08T12:00:00Z')
check(matchesFilters(jobs[0], { posted: '30d' }, ctx, now) && !matchesFilters(jobs[0], { posted: '7d' }, ctx, now), 'Posted: last 30 days includes an advert from 20 Nov, last 7 days does not')
check(matchesFilters(jobs[0], { source: 'goldenkeys', q: 'gk-l' }, ctx, now) && !matchesFilters(jobs[0], { source: 'host' }, ctx, now), 'source and search filters')
check(payText(0, 0, 'annual') === 'Not stated' && payText(null, null, null) === 'Not stated', 'pay with no figures reads "Not stated", never £0')
check(payText(38000, 42000, 'annual') === '£38,000–£42,000' && payText(14.5, 14.5, 'hourly') === '£14.50 an hour', 'pay ranges and hourly rates')

// 7. THE SWITCHES THAT MUST STAY OFF, read from the files (comments stripped).
const ROOT = join(__dirname, '..')
const code = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'))
check(Array.isArray(vercel.crons) && vercel.crons.length > 0 && !vercel.crons.some((c: any) => c.path === '/api/cron/job-expiry'),
  `no job-expiry cron in vercel.json (${vercel.crons?.length} crons read)`)
const expiry = code('app/api/cron/job-expiry/route.ts')
check(!/\.(from|update|insert|delete|rpc)\(/.test(expiry) && !/fetch\(/.test(expiry), 'the job-expiry route reads nothing and writes nothing')
const ld = code('lib/jobExpiry.ts')
check(/return null/.test(ld) && !/\d+\s*\*\s*86_?400_?000/.test(ld), 'validThrough is never published (no advert expires)')
const api = code('app/api/admin/jobs/route.ts'), ui = code('components/admin/console/JobsConsole.tsx')
check(!/urgent/.test(api) && !/urgent/i.test(ui), 'the admin jobs code never reads or sets urgent (it is the employer\'s own tag)')
check(!/Feature/.test(ui) && !/featured/i.test(ui), 'no Feature action, view or badge on the Jobs console')
check(!/status:\s*'hired'/.test(api), 'Mark filled never sets an application to hired')
check(/inView\(j, v, ctx\)/.test(api) && /inView\(j, view, ctx\)/.test(api), 'the counts and the list both come from inView()')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
