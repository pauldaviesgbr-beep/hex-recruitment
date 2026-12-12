// ADMIN DELIVERY (admin round 7): THE RULES, PROVEN ON ROWS, AND THE
// "READ-ONLY, EVERY ROW, PLAIN WORDS" PROMISES, PROVEN ON THE FILES.
// No database, no network.
//
// Each rule check asks a question with different answers in the states it
// separates. File checks strip comments first: this codebase's comments quote
// the very code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  EMAIL_TYPES, EMAIL_VIEWS, emailLabel, emailFacts, inEmailView, isStaffType, providerReason, retryLine,
  PUSH_VIEWS, pushResult, inPushView, pushLabel, pushReason, ukDateTime, withinSent, matchesText,
  type EmailView, type PushView,
} from '../lib/adminDelivery'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }
const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const SNAKE = /^[a-z0-9]+(_[a-z0-9]+)+$/

// 1. Plain words. Every label is words, and anything unknown is "Other email".
for (const [t, v] of Object.entries(EMAIL_TYPES)) {
  if (SNAKE.test(v.label) || v.label === t) check(false, `label for ${t} is not words: ${v.label}`)
}
check(Object.values(EMAIL_TYPES).every(v => !SNAKE.test(v.label)), `all ${Object.keys(EMAIL_TYPES).length} email labels are words`)
check(emailLabel('raw') === 'Other notice', 'Q6: raw reads "Other notice"')
check(emailLabel('unknown') === 'Other email' && emailLabel('brand_new_type') === 'Other email' && emailLabel(null) === 'Other email', 'Q6: unknown, a new type and none all read "Other email", never the stored string')
check(emailLabel('constructor') === 'Other email' && emailLabel('__proto__') === 'Other email', 'an object-prototype name is not mistaken for a label')
check(pushLabel('new_application') === 'New application' && pushLabel('unknown') === 'Other notification' && pushLabel('x_y') === 'Other notification', 'push labels: known in words, anything else "Other notification"')

// 2. Every email type the CODE can write has its own label (so the day one fires, it is not "Other email").
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(ROOT, dir))) {
    if (n === 'node_modules' || n.startsWith('.')) continue
    const p = join(dir, n)
    if (statSync(join(ROOT, p)).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(n)) out.push(p)
  }
  return out
}
const written = new Set<string>()
for (const f of [...walk('app'), ...walk('lib'), ...walk('components')]) {
  const src = strip(read(f))
  for (const m of Array.from(src.matchAll(/emailType:\s*'([a-z0-9_]+)'/g))) written.add(m[1])
  if (/activation_day\$\{/.test(src)) [1, 3, 7, 14, 30].forEach(d => written.add(`activation_day${d}`))
}
const sendRoute = strip(read('app/api/email/send/route.ts'))
for (const m of Array.from(sendRoute.matchAll(/case '([a-z0-9_]+)':/g))) written.add(m[1])
check(written.size >= 30, `found the types the code writes (zero-guard): ${written.size}`)
const unlabelled = Array.from(written).filter(t => !Object.prototype.hasOwnProperty.call(EMAIL_TYPES, t))
check(unlabelled.length === 0, `every type the code can write has a label${unlabelled.length ? `: missing ${unlabelled.join(', ')}` : ''}`)

// 3. Where an email belongs (Q1, Q2, Q3).
type R = { id: string; email_type: string; success: boolean; kind: 'candidate' | 'employer' | null; test: boolean }
const rows: R[] = [
  { id: 'cand', email_type: 'roundup', success: true, kind: 'candidate', test: false },
  { id: 'emp', email_type: 'application_to_employer', success: true, kind: 'employer', test: false },
  { id: 'refused', email_type: 'founding_approved', success: false, kind: 'employer', test: false },
  { id: 'unmatched-cand', email_type: 'candidate_welcome', success: true, kind: null, test: false },
  { id: 'unmatched-emp', email_type: 'team_invite_code', success: true, kind: null, test: false },
  { id: 'unmatched-either', email_type: 'new_message', success: true, kind: null, test: false },
  { id: 'staff-on-test', email_type: 'report_alert', success: true, kind: 'employer', test: true },
  { id: 'staff-no-account', email_type: 'deletion_request', success: true, kind: null, test: false },
  { id: 'test-account', email_type: 'roundup', success: true, kind: 'candidate', test: true },
  { id: 'test-type', email_type: 'discoverability_notice_test', success: false, kind: null, test: false },
]
const F = (r: R) => emailFacts(r, r.kind, r.test)
const inV = (v: EmailView) => rows.filter(r => inEmailView(F(r), v)).map(r => r.id).sort()
check(F(rows[6]).bucket === 'thrive', 'Q2: a staff notice to a TEST account is To Thrive, not Test (type decides first)')
check(F(rows[7]).bucket === 'thrive', 'Q2: a staff notice to an address with no account is To Thrive')
check(F(rows[9]).bucket === 'test', 'Q3: a _test type with no account is a test send')
check(F(rows[8]).bucket === 'test', 'a helper test account is Test')
check(F(rows[3]).kind === 'candidate' && F(rows[4]).kind === 'employer', 'Q1: no account, so the type places it')
check(F(rows[5]).kind === 'unknown', 'Q1: no account and a type for either side: Unknown, not guessed')
check(emailFacts({ email_type: 'application_confirmation', success: true }, 'employer', false).kind === 'employer', 'an account kind beats the type (the account is the fact)')
check(JSON.stringify(inV('thrive')) === JSON.stringify(['staff-no-account', 'staff-on-test']), `To Thrive: ${inV('thrive')}`)
check(JSON.stringify(inV('test')) === JSON.stringify(['test-account', 'test-type']), `Test accounts: ${inV('test')}`)
check(inV('all').length + inV('thrive').length + inV('test').length === rows.length, 'All + To Thrive + Test accounts = every row')
const unknownInAll = rows.filter(r => inEmailView(F(r), 'all') && F(r).kind === 'unknown').length
check(inV('candidates').length + inV('employers').length + unknownInAll === inV('all').length, 'candidates + employers + Unknown = All')
check(JSON.stringify(inV('refused')) === JSON.stringify(['refused']), 'Refused: refused rows in All only (the refused test send is under Test)')
check(EMAIL_VIEWS.length === 6, 'six email views')
check(['report_alert', 'founding_signup', 'deletion_request', 'feedback_received'].every(isStaffType) && !isStaffType('roundup'), 'the four staff types, and only those')

// 4. What the provider said: the message, never the JSON.
const p1 = providerReason('{"name":"validation_error","message":"Invalid `to` field.","statusCode":422}')
check(!!p1 && p1.message === 'Invalid `to` field.' && p1.name === 'validation_error' && p1.status === 422, 'Resend JSON: message, name and status apart')
const p2 = providerReason('{"name":"application_error","message":"Unable to fetch data.","statusCode":null}')
check(!!p2 && p2.status === null && p2.name === 'application_error', 'a null status stays null, not 0')
check(providerReason(null) === null && providerReason('  ') === null, 'no stored error: null (the page says "No reason recorded")')
check(providerReason('Resend not configured')?.message === 'Resend not configured', 'our own text is shown as it is')
check(providerReason('{"name":"x"}') === null, 'JSON without a message: no reason, not brace soup')

// 5. Q5: the closing line, from what the code does.
check(/daily job tries again/.test(retryLine('activation_day7')) && !/didn/.test(retryLine('activation_day7')), 'activation_day*: the daily job tries again')
check(/next time they sign in/.test(retryLine('candidate_welcome')), 'candidate_welcome: the next sign-in tries again (the welcome guard skips only accepted ones)')
check(/didn.t try again/.test(retryLine('founding_approved')) && /didn.t try again/.test(retryLine('roundup')), 'everything else: Thrive didn\'t try again')

// 6. Push.
const P = [
  { id: 'd', outcome: 'sent', success: true, test: false },
  { id: 'n', outcome: 'no_tokens', success: false, test: false },
  { id: 'r1', outcome: 'provider_error', success: false, test: false },
  { id: 'r2', outcome: 'not_found', success: false, test: false },
  { id: 'r3', outcome: 'opted_out', success: false, test: false },
  { id: 'r4', outcome: 'something_new', success: false, test: false },
  { id: 't', outcome: 'no_tokens', success: false, test: true },
]
const PF = (x: typeof P[number]) => ({ test: x.test, result: pushResult(x.outcome, x.success) })
const inP = (v: PushView) => P.filter(x => inPushView(PF(x), v)).map(x => x.id).sort()
check(JSON.stringify(inP('delivered')) === '["d"]' && JSON.stringify(inP('nodevice')) === '["n"]', 'sent = Delivered, no_tokens = No device')
check(JSON.stringify(inP('refused')) === JSON.stringify(['r1', 'r2', 'r3', 'r4']), 'provider_error + not_found + opted_out (and anything unrecognised) = Refused')
check(inP('delivered').length + inP('nodevice').length + inP('refused').length === inP('all').length, 'Delivered + No device + Refused = All')
check(inP('all').length + inP('test').length === P.length, 'All + Test accounts = every push row')
check(pushResult('sent', false) === 'refused', '"sent" without success is not counted as delivered')
check(pushReason('provider_error') === 'The push service refused it' && pushReason('opted_out') === 'They’d turned this kind off', 'push reasons in plain words')
check(PUSH_VIEWS.length === 5, 'five push views')

// 7. UK time.
const now = new Date('2026-12-11T14:00:00Z')
check(ukDateTime('2026-12-03T15:57:00Z', { now }) === '3 Dec, 15:57', `winter is UTC: ${ukDateTime('2026-12-03T15:57:00Z', { now })}`)
check(ukDateTime('2026-08-11T10:07:09Z', { now }) === '11 Aug, 11:07', `summer is UTC+1: ${ukDateTime('2026-08-11T10:07:09Z', { now })}`)
check(ukDateTime('2026-09-18T18:55:22Z', { now, seconds: true }) === '18 Sept, 19:55:22', `seconds, and Sept: ${ukDateTime('2026-09-18T18:55:22Z', { now, seconds: true })}`)
check(ukDateTime('2026-12-03T15:57:00Z', { now: new Date('2027-01-05T10:00:00Z') }) === '3 Dec 2026, 15:57', 'the year appears once it isn\'t this year')
check(ukDateTime(null) === '' && ukDateTime('nonsense') === '', 'no date: empty, not "Invalid Date"')
check(withinSent('2026-12-08T00:00:00Z', '7d', now) && !withinSent('2026-11-01T00:00:00Z', '7d', now) && withinSent('2026-08-01T00:00:00Z', 'older', now), 'Sent buckets')
check(matchesText(['Dario Avenca', 'dario@me.com'], 'AVENCA') && !matchesText(['x'], 'y') && matchesText(['x'], ''), 'search is case-blind, empty matches all')

// 8. The files: every row (no cap), and read-only.
for (const f of ['app/api/admin/emails/route.ts', 'app/api/admin/push/route.ts']) {
  const src = strip(read(f))
  check(/fetchAll<[^>]+>\(db, '(email_log|push_log)'/.test(src), `${f}: reads the log through fetchAll (pages past the 1,000-row cap)`)
  check(!/\.limit\(/.test(src), `${f}: no .limit( anywhere (the old 10,000 that the API silently cut to 1,000)`)
  for (const w of ['.insert(', '.update(', '.delete(', '.upsert(', '.rpc(', 'sendEmail', 'api.resend.com', 'resend.emails']) {
    check(!src.includes(w), `${f}: never ${w}`)
  }
  check(/verifyAdmin\(req\)[\s\S]{0,80}status: 403/.test(src), `${f}: gated by verifyAdmin, 403 otherwise`)
}
const consoleSrc = strip(read('components/admin/console/DeliveryConsole.tsx'))
check(!/method:\s*'(POST|PATCH|PUT|DELETE)'/.test(consoleSrc), 'the console sends no POST, PATCH, PUT or DELETE')
check(/Open in Resend/.test(consoleSrc) && !/>\s*Resend\s*</.test(consoleSrc), 'the Resend button reads "Open in Resend", never just "Resend"')
check(!/>\s*(Application|Advert)\s*</.test(consoleSrc), 'no Application or Advert button (Q7: nothing stored to link to)')
check(!/About</.test(consoleSrc), 'no About row (Q7)')
// useAdminFetch returns a new object every render. An effect keyed on the whole
// `list` that stores a freshly built object loops for ever and starves every
// navigation (the panel would not open or close). Key on state and data.
check(!/\},\s*\[list\]\)/.test(consoleSrc), 'no effect depends on the whole `list` object (it is new every render: an endless loop)')
check(/setLastGood\(prev\s*=>/.test(consoleSrc), 'lastGood is set through a function that hands back the same state when nothing changed')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exitCode = failed ? 1 : 0
