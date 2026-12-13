// ADMIN WAITLIST (admin round 8): THE RULES, PROVEN ON ROWS, AND THE
// "READ-ONLY, THE HOMEPAGE'S COUNT" PROMISES, PROVEN ON THE FILES.
// No database, no network. The drive (scripts/drive-admin-waitlist.ts) checks
// the same rules against the live rows and the function.
//
// File checks strip comments first: this codebase's comments quote the very
// code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  seatHolders, seatAt, waiting, testAccounts, isSeatHolder, advertState, advertWords, withinJoined, matchesText,
  WAITLIST_VIEWS, type EmployerFacts, type FormEntry,
} from '../lib/adminWaitlist'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }
const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const E = (o: Partial<EmployerFacts> & { userId: string; signedUpAt: string }): EmployerFacts => ({
  company: o.userId, contact: null, email: null, approval: 'approved', test: false, house: false,
  subscriptionAt: null, lastSignInAt: null, live: 0, other: 0, applications: 0, ...o,
})
const rows: EmployerFacts[] = [
  E({ userId: 'b-business', signedUpAt: '2026-06-18T15:14:12Z', subscriptionAt: '2026-06-18T15:14:12.2Z', live: 96, other: 212 }),
  E({ userId: 'a-business', signedUpAt: '2026-06-18T14:13:32Z', subscriptionAt: '2026-06-18T14:13:32.3Z' }),
  // A personal-email signup approved the next morning: its seat is the approval, not the signup.
  E({ userId: 'c-freemail', signedUpAt: '2026-06-18T13:00:00Z', subscriptionAt: '2026-06-19T09:00:00Z' }),
  // A subscription written a few seconds before the profile (Collins King): the signup still decides.
  E({ userId: 'd-early-sub', signedUpAt: '2026-06-20T09:06:27Z', subscriptionAt: '2026-06-20T09:06:10Z', other: 1 }),
  E({ userId: 'pending', signedUpAt: '2026-06-01T00:00:00Z', approval: 'pending' }),
  E({ userId: 'waitlisted', signedUpAt: '2026-06-02T00:00:00Z', approval: 'waitlisted' }),
  E({ userId: 'fixture', signedUpAt: '2026-06-03T00:00:00Z', test: true }),
  E({ userId: 'house', signedUpAt: '2026-06-04T00:00:00Z', test: true, house: true }),
]

// 1. Who holds a seat: approved and not a test account, which is what count_founding_spots_claimed() counts.
const seats = seatHolders(rows)
check(JSON.stringify(seats.map(s => s.userId)) === JSON.stringify(['a-business', 'b-business', 'c-freemail', 'd-early-sub']),
  `seat order by the time the seat was given: ${seats.map(s => s.userId).join(', ')}`)
check(seats.map(s => s.seat).join(',') === '1,2,3,4', 'seats are numbered 1..n with no gaps')
check(!isSeatHolder(rows.find(r => r.userId === 'pending')!) && !isSeatHolder(rows.find(r => r.userId === 'waitlisted')!), 'pending and waitlisted hold no seat')
check(!seats.some(s => s.test), 'no test account (fixture or house) ever holds a seat')
check(seatAt(rows[2]) === '2026-06-19T09:00:00Z', 'a personal-email seat is given at approval (the subscription row), not at signup')
check(seatAt(rows[3]) === '2026-06-20T09:06:27Z', 'a subscription written before the profile does not move the seat earlier than the signup')
// Ties: the same instant falls back to the id, so the order is stable.
const tie = seatHolders([E({ userId: 'z', signedUpAt: '2026-07-01T00:00:00Z' }), E({ userId: 'y', signedUpAt: '2026-07-01T00:00:00Z' })])
check(tie.map(t => t.userId).join() === 'y,z', 'two seats at the same instant are ordered by id, the same every time')

// 2. Waiting = the waitlist form AND profiles held after the cap, oldest first (Paul's Q4).
const forms: FormEntry[] = [
  { id: 'f2', name: 'Late', company: 'Late Co', email: 'late@x.co', type: 'employer', created_at: '2026-06-05T00:00:00Z' },
  { id: 'f1', name: 'Early', company: 'Early Co', email: 'early@x.co', type: 'employer', created_at: '2026-06-01T12:00:00Z' },
]
const W = waiting(rows, forms)
check(JSON.stringify(W.map(w => w.id)) === JSON.stringify(['f1', 'waitlisted', 'f2']), `one combined list, oldest first: ${W.map(w => w.id).join(', ')}`)
check(W.map(w => w.source).join() === 'form,cap,form', 'each row knows where it came from (Waitlist form / Approved after cap)')
check(W.map(w => w.place).join() === '1,2,3', 'places are numbered 1..n')
check(waiting(rows.map(r => ({ ...r, approval: r.userId === 'waitlisted' ? 'waitlisted' : r.approval, test: r.userId === 'waitlisted' })), []).length === 0, 'a test account held after the cap is not "waiting"')
check(waiting([], []).length === 0, 'an empty waitlist is empty, not an error')

// 3. Test accounts: the fixture and the house account, and nothing else.
check(testAccounts(rows).map(t => t.userId).join() === 'fixture,house', 'Test accounts = every test account, the house account among them')
// The three views partition the approved-or-waiting employers with no overlap.
const ids = (xs: { userId?: string; id?: string }[]) => xs.map(x => x.userId || x.id)
const all = [...ids(seats), ...ids(W.filter(w => w.source === 'cap')), ...ids(testAccounts(rows))]
check(new Set(all).size === all.length, 'no employer appears in two views')

// 4. Adverts in words.
check(advertWords({ live: 3, other: 9 }) === '3 live' && advertState({ live: 3, other: 9 }) === 'live', 'live adverts: "3 live"')
check(advertWords({ live: 0, other: 1 }) === 'No live adverts' && advertState({ live: 0, other: 1 }) === 'nolive', 'only expired or archived: "No live adverts"')
check(advertWords({ live: 0, other: 0 }) === 'None yet' && advertState({ live: 0, other: 0 }) === 'none', 'never posted: "None yet"')

// 5. Filters.
const now = Date.parse('2026-12-13T12:00:00Z')
check(withinJoined('2026-12-10T00:00:00Z', '7d', now) && !withinJoined('2026-11-01T00:00:00Z', '7d', now), 'Joined: last 7 days')
check(withinJoined('2026-06-18T00:00:00Z', 'older', now) && !withinJoined('2026-12-10T00:00:00Z', 'older', now), 'Joined: over 90 days ago')
check(withinJoined('2026-01-01T00:00:00Z', null, now) && withinJoined('2026-01-01T00:00:00Z', 'nonsense', now), 'no filter, or an unknown one, keeps the row')
check(matchesText('GOLDEN', 'Goldenkeys Recruitment', 'Toby') && matchesText('toby@', null, 'toby@x.co') && !matchesText('zz', 'a', 'b') && matchesText('', 'a'), 'search: company, name or email, case-blind; empty matches all')
check(WAITLIST_VIEWS.join() === 'seats,waiting,test', 'three views: Founding seats, Waiting, Test accounts')

// 6. The files: read-only, the homepage's count, and refusing to disagree with it.
const route = strip(read('app/api/admin/waitlist/route.ts'))
for (const w of ['.insert(', '.update(', '.delete(', '.upsert(', 'sendEmail', 'resend']) check(!route.includes(w), `route: never ${w}`)
const rpcs = Array.from(route.matchAll(/\.rpc\('([a-z_]+)'/g)).map(m => m[1])
check(rpcs.length === 1 && rpcs[0] === 'count_founding_spots_claimed', `route: the only database function it calls is the homepage's seat count (${rpcs.join(', ') || 'none'})`)
check(/seats\.length !== count\.data[\s\S]{0,40}throw/.test(route), 'route: refuses to answer if the Founding seats list disagrees with the seat count')
check(/verifyAdmin\(req\)[\s\S]{0,80}status: 403/.test(route), 'route: gated by verifyAdmin, 403 otherwise')
check(/fetchAll<[^>]+>\(db, 'employer_profiles'/.test(route) && /fetchAll<[^>]+>\(db, 'job_applications'/.test(route), 'route: reads through fetchAll (pages past the 1,000-row cap)')
check(/loadTestAccounts\(db\)/.test(route), 'route: test accounts come from the one shared helper')
check(/catch\s*\{\s*\n?\s*(\/\/[^\n]*\n\s*)*return NextResponse\.json\(\{ error:/.test(read('app/api/admin/waitlist/route.ts')), 'route: a failure answers with an error, never an empty list or a zero')
const homepage = strip(read('lib/foundingSpots.ts'))
check(/count_founding_spots_claimed/.test(homepage), 'the homepage counter reads the same function (lib/foundingSpots.ts)')

const consoleSrc = strip(read('components/admin/console/WaitlistConsole.tsx'))
check(!/method:\s*'(POST|PATCH|PUT|DELETE)'/.test(consoleSrc), 'the console sends no POST, PATCH, PUT or DELETE')
check(!/>\s*(Approve|Move|Remove|Delete|Promote|Give seat)\s*</.test(consoleSrc), 'no button that changes a seat')
check(!/%/.test(consoleSrc.replace(/width:\s*(`[^`]*`|'[^']*')/g, '')), 'no percentage figure anywhere (style widths aside: the bar and a full-width row)')
check(/The same count the homepage shows\. When all/.test(consoleSrc) && !/test employer/i.test(consoleSrc), 'Q1: the seats line says it is the homepage count, with no test-employer sentence')
check(/Nobody is waiting/.test(consoleSrc) && /Employers are sent here once all 100 founding seats are taken\./.test(consoleSrc), 'Q3: the true empty wording')
check(/Waitlist form/.test(consoleSrc) && /Approved after cap/.test(consoleSrc), 'Q4: each waiting row carries its tag')
check(/House/.test(consoleSrc), 'Q2: the house account is badged House')
check(/only changes on a fresh sign-in/.test(consoleSrc), 'the last sign-in carries its note')
check(/Business email signups get a seat straight away; personal-email signups wait for Paul’s approval\./.test(consoleSrc), 'the Founding seats footer')
check(/list\.state === 'error' \? null/.test(consoleSrc), 'a failed load shows no counts and no seat card (never 0)')
check(!/\},\s*\[list\]\)/.test(consoleSrc), 'no effect depends on the whole `list` object (it is new every render: an endless loop)')
check(/setLastGood\(prev\s*=>/.test(consoleSrc), 'lastGood is set through a function that hands back the same state when nothing changed')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exitCode = failed ? 1 : 0
