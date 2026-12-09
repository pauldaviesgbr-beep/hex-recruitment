// ADMIN APPLICATIONS (admin round 3): THE RULES, PROVEN ON ROWS, AND THE
// SWITCHES THAT MUST STAY OFF, PROVEN ON THE FILES. No database, no network.
//
// Each rule check asks a question with different answers in the two states it
// separates. The file checks strip comments first: this codebase's comments
// quote the very code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  APP_VIEWS, buildCtx, inView, appBadge, badgeText, matchesFilters, timeline, isTestApp, LEGACY_FILTER,
  type AppView,
} from '../lib/adminApplications'
import { realApplications, unopenedSinceOct, type AppRow, type JobRow } from '../lib/adminMetrics'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

const isTest = (id: string | null | undefined) => id === 'emp-test' || id === 'cand-test'
const jobs: JobRow[] = [
  { id: 'j-real', employer_id: 'emp-gk', is_recruiter_posting: true, status: 'active', filled_application_id: null },
  { id: 'j-arch', employer_id: 'emp-gk', is_recruiter_posting: true, status: 'archived', filled_application_id: null },
  { id: 'j-test', employer_id: 'emp-test', is_recruiter_posting: false, status: 'filled', filled_application_id: null },
]
const jobsById = new Map(jobs.map(j => [j.id, j]))
const app = (id: string, over: Partial<AppRow>): AppRow => ({ id, job_id: 'j-real', candidate_id: 'cand-' + id, status: 'pending', viewed_at: null, applied_at: '2026-11-10T09:00:00Z', ...over })
const apps: AppRow[] = [
  app('wait-nov', {}),                                                                 // waiting, since Oct
  app('wait-sep', { applied_at: '2026-09-10T09:00:00Z' }),                            // waiting, before Oct
  app('wait-arch', { job_id: 'j-arch', applied_at: '2026-10-20T09:00:00Z' }),         // waiting on an archived advert
  app('opened-pending', { viewed_at: '2026-11-11T10:00:00Z' }),                       // stored pending, but opened
  app('reviewing', { status: 'reviewing', applied_at: '2026-08-01T09:00:00Z' }),
  app('withdrawn', { status: 'withdrawn' }),
  app('erased', { candidate_id: null, applied_at: '2026-10-05T09:00:00Z' }),          // erased, would read "waiting"
  app('erased-opened', { candidate_id: null, viewed_at: '2026-10-06T09:00:00Z' }),
  app('test-cand', { candidate_id: 'cand-test' }),
  app('test-emp', { job_id: 'j-test' }),
  app('test-emp-erased', { job_id: 'j-test', candidate_id: null }),
]
const ctx = buildCtx(apps, jobsById, isTest)
const ids = (v: AppView) => apps.filter(a => inView(a, v, ctx)).map(a => a.id).sort()
const has = (v: AppView, id: string) => ids(v).includes(id)

// 1. The badge comes from status AND opened (Q4).
const b = (id: string) => appBadge(apps.find(a => a.id === id)!)
check(b('wait-nov') === 'waiting' && b('opened-pending') === 'opened', 'stored "pending": Waiting until opened, Opened after (Q4)')
check(b('reviewing') === 'reviewing' && b('withdrawn') === 'withdrawn', 'reviewing and withdrawn keep their own badges')
check(b('erased') === 'erased' && b('erased-opened') === 'erased', 'an erased candidate reads "Account erased", opened or not (Q3)')
check(badgeText(apps.find(a => a.id === 'erased')!) === 'Account erased', 'the erased badge says "Account erased"')
check(badgeText({ candidate_id: 'x', status: 'interview', viewed_at: null }) === 'Interview', 'a test-only status shows as the plain word')

// 2. Views. Test accounts appear ONLY under Test accounts.
check(has('test', 'test-cand') && has('test', 'test-emp') && has('test', 'test-emp-erased'), 'a test candidate, a test employer\'s advert and an erased row on a test advert are all Test accounts')
check(!APP_VIEWS.filter(v => v !== 'test').some(v => has(v, 'test-cand') || has(v, 'test-emp') || has(v, 'test-emp-erased')), 'no test-account application appears in any other view')
check(has('all', 'erased') && has('all', 'erased-opened'), 'All includes erased candidates (Q2)')
check(ids('all').length + ids('test').length === apps.length, 'All + Test accounts = every application (Q2)')
check(!has('not-opened', 'erased') && !has('not-opened-since-oct', 'erased'), 'an erased candidate is in neither Not opened view (Q3)')
check(has('not-opened', 'wait-sep') && !has('not-opened-since-oct', 'wait-sep'), 'Not opened is all time; since 1 Oct leaves out September')
check(has('not-opened-since-oct', 'wait-arch'), 'an archived advert\'s waiting application is still not opened')
check(!has('not-opened', 'opened-pending') && !has('not-opened', 'withdrawn'), 'opened and withdrawn applications are not "not opened"')
check(has('opened', 'opened-pending') && has('opened', 'erased-opened') && !has('opened', 'wait-nov'), 'Opened is "the employer loaded it": a viewed date, whoever the candidate')
check(ids('withdrawn').join() === 'withdrawn' && ids('erased').join() === 'erased,erased-opened', 'Withdrawn and Erased hold exactly theirs')

// 3. "Not opened since 1 Oct" IS the Overview's number, by construction.
const overview = unopenedSinceOct(realApplications(apps, jobsById, isTest)).map(a => a.id).sort()
check(ids('not-opened-since-oct').join() === overview.join() && overview.length === 2, `Not opened since 1 Oct = the Overview's unopenedSinceOct (${overview.join(', ')})`)

// 4. Filters.
const now = new Date('2026-12-08T12:00:00Z')
const f = { name: 'Catherine Morgan', title: 'Pastry Chef de Partie – Luxury', company: 'Goldenkeys', source: 'goldenkeys' }
const w = apps.find(a => a.id === 'wait-nov')!
check(matchesFilters(w, f, { q: 'catherine' }, now) && matchesFilters(w, f, { q: 'pastry' }, now) && !matchesFilters(w, f, { q: 'sommelier' }, now), 'search finds the candidate or the advert, and nothing else')
check(matchesFilters(w, f, { status: 'waiting' }, now) && !matchesFilters(w, f, { status: 'opened' }, now), 'the Status filter reads the badge, not the stored status')
check(matchesFilters(w, f, { applied: '30d' }, now) && !matchesFilters(w, f, { applied: '7d' }, now), 'Applied: 28 days ago is within 30 days and not within 7')

// 5. The timeline says only what is recorded.
const t = (a: AppRow, ev: { from_status: string | null; to_status: string | null; occurred_at: string }[] = []) => timeline(a, ev, now).map(l => l.title)
const fresh = t(w, [{ from_status: null, to_status: 'pending', occurred_at: w.applied_at }])
check(fresh.join('|') === "Applied|Employer hasn't opened it", 'null → pending is hidden (it repeats Applied); an unopened one ends amber')
check(!t(w).some(x => /message/i.test(x)), 'the automatic "I\'ve applied" message is never shown as the candidate\'s (Q5)')
const rev = t(apps.find(a => a.id === 'reviewing')!)
check(rev[0] === 'History starts 15 Aug' && rev.includes('Moved to Reviewing (date not recorded)'), 'before 15 Aug: "History starts 15 Aug", and a Reviewing with no logged move says the date is not recorded')
const er = t(apps.find(a => a.id === 'erased')!)
check(er.includes("Account erased. The date isn't recorded.") && !er.includes("Employer hasn't opened it"), 'erased: "date isn\'t recorded" (Q7), and nobody is "waiting" on it')
const op = timeline(apps.find(a => a.id === 'opened-pending')!, [], now)
check(op.some(l => l.title === 'Employer opened it' && l.at === '2026-11-11T10:00:00Z'), 'Employer opened carries its date')
const wd = t(apps.find(a => a.id === 'withdrawn')!, [{ from_status: 'pending', to_status: 'withdrawn', occurred_at: '2026-11-30T10:00:00Z' }])
check(wd.includes('Withdrawn by the candidate') && !wd.includes("Employer hasn't opened it"), 'a withdrawal is on the timeline, and a withdrawn one is not "waiting"')
check(LEGACY_FILTER['unopened-since-oct'] === 'not-opened-since-oct', 'the Overview\'s old ?filter=unopened-since-oct still means Not opened since 1 Oct')
check(isTestApp(apps.find(a => a.id === 'test-emp-erased')!, ctx), 'an erased row on a test advert is a test account (it would otherwise inflate All)')

// 6. Files: admin never changes an application, and the badge goes to the view.
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const ROOT = join(__dirname, '..')
const route = strip(readFileSync(join(ROOT, 'app/api/admin/applications/route.ts'), 'utf8'))
const consoleSrc = strip(readFileSync(join(ROOT, 'components/admin/console/ApplicationsConsole.tsx'), 'utf8'))
check(!/export\s+async\s+function\s+(POST|PATCH|PUT|DELETE)/.test(route), 'the applications API has no write method')
check(!/\.(update|insert|upsert|delete)\(/.test(route), 'the applications API never writes a row')
check(!/method:\s*'(POST|PATCH|PUT|DELETE)'/.test(consoleSrc), 'the console sends no write request')
check(!/status/i.test((consoleSrc.match(/role="toolbar"[\s\S]*?<\/div>/) || [''])[0].replace(/aria-label="[^"]*"/g, '')), 'the bulk bar has no status action')
const shell = strip(readFileSync(join(ROOT, 'components/admin/console/AdminShell.tsx'), 'utf8'))
check(/\/admin\/applications\?view=not-opened-since-oct/.test(shell), 'the menu badge opens ?view=not-opened-since-oct')
const css = strip(readFileSync(join(ROOT, 'components/admin/console/console.module.css'), 'utf8'))
check(/@media\s*\(max-width:\s*1279px\)\s*\{[^}]*\.keys\s*\{\s*display:\s*none/.test(css), 'the keyboard row is hidden below 1280 (the shared .keys rule: Jobs, Users, Applications)')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
