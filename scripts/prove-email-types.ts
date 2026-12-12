// EVERY EMAIL TYPE THE PRODUCT ASKS FOR HAS A TEMPLATE — AND THE SELF-SCHEDULE
// INVITE NEVER GOES THROUGH THE BROWSER-FACING SEND ROUTE. (12 Dec 2026)
//
//   npx tsx scripts/prove-email-types.ts      (npm run emailtypes:prove)
//
// WHY IT EXISTS. The interview self-schedule feature landed on 19 Apr 2026
// asking /api/email/send for 'interview_self_schedule_invite', a type that
// route never had. It answered 400 "Unknown email type" on every invite for
// eight months, and nothing anywhere could see it: tsc cannot check a string
// against a switch, and the 400 happens before email_log records anything.
//
// WHAT IT ASKS, and each question has a different answer in the broken state:
//   1. Every call to /api/email/send — a fetch naming that route, or
//      notifyByEmail(), the browser helper that posts to it — names a type the
//      route has a `case` for. A call whose type this check cannot READ is a
//      failure, not a pass: a check that skips what it cannot parse passes on
//      exactly the call that breaks.
//   2. 'interview_self_schedule_invite' is requested by NO browser path and has
//      NO case in /api/email/send (that route takes unsigned calls, and takes
//      the address and link from the request). It is sent only by
//      /api/notifications/notify, which checks the caller and takes both from
//      the interview row.
//   3. The template itself still does the thing everyone is pointed at: the
//      heading, the one button, the link it was given, escaping, and no claim
//      that a time is booked. A check that enforces "call this helper" must
//      also assert the helper still works (CLAUDE.md, 15 Sept 2026).
// Comments are stripped before matching: this codebase's comments quote the
// very code they warn against.
//
// No database, no network.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { interviewSelfScheduleInviteEmail } from '../emails/interview-self-schedule-invite'

let failed = 0
const check = (ok: boolean, label: string, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? '   ' + detail : ''}`); if (!ok) failed++ }
const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
const SELF = 'interview_self_schedule_invite'

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const rel = join(dir, name)
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(rel.replace(/\\/g, '/'))
  }
  return out
}
const files = ['app', 'components', 'lib', 'hooks'].flatMap(d => walk(d))

// The text of one call, from its opening parenthesis to the matching close.
function callSpan(src: string, openParen: number): string | null {
  let depth = 0
  for (let i = openParen; i < src.length; i++) {
    const c = src[i]
    if (c === '(') depth++
    else if (c === ')') { depth--; if (depth === 0) return src.slice(openParen, i + 1) }
  }
  return null
}
const lineOf = (src: string, i: number) => src.slice(0, i).split('\n').length

// ── 1. what the send route handles ──────────────────────────────────────────
const SEND = 'app/api/email/send/route.ts'
const sendSrc = strip(read(SEND))
const cases = new Set(Array.from(sendSrc.matchAll(/case\s+'([a-z0-9_]+)'\s*:/g)).map(m => m[1]))
check(cases.size >= 10, `the send route's cases were read`, `${cases.size}: ${Array.from(cases).sort().join(', ')}`)
check(/default:\s*\n?\s*return NextResponse\.json\(\{ error: `Unknown email type/.test(sendSrc), 'an unknown type still gets the 400 (so a missing case is a refusal, which is what this check exists to catch)')

// ── 2. every call that asks it for something ────────────────────────────────
// The two wrappers: notifyByEmail passes its caller's type through (its callers
// are read below), and sendWelcomeEmail builds its body before the fetch.
const WRAPPERS = new Set(['lib/notifyByEmail.ts', 'lib/sendWelcomeEmail.ts'])
const requested = new Map<string, string[]>()   // type -> where
const unreadable: string[] = []
let calls = 0
for (const f of files) {
  const src = strip(read(f))
  if (f === 'lib/sendWelcomeEmail.ts') {
    for (const m of Array.from(src.matchAll(/type:\s*'([a-z0-9_]+)'/g))) requested.set(m[1], [...(requested.get(m[1]) || []), `${f}:${lineOf(src, m.index!)}`])
    continue
  }
  const sites: number[] = []
  for (const m of Array.from(src.matchAll(/fetch\(/g))) {
    const span = callSpan(src, m.index! + 'fetch'.length)
    if (span && /\/api\/email\/send/.test(span.slice(0, 120))) sites.push(m.index! + 'fetch'.length)
  }
  for (const m of Array.from(src.matchAll(/notifyByEmail\(/g))) {
    if (/function\s+$/.test(src.slice(Math.max(0, m.index! - 20), m.index!))) continue   // its own definition
    sites.push(m.index! + 'notifyByEmail'.length)
  }
  for (const at of sites) {
    if (WRAPPERS.has(f)) continue
    calls++
    const span = callSpan(src, at) || ''
    const types = Array.from(span.matchAll(/type:\s*'([a-z0-9_]+)'/g)).map(m => m[1])
    if (types.length !== 1) { unreadable.push(`${f}:${lineOf(src, at)} (${types.length} literal types)`); continue }
    requested.set(types[0], [...(requested.get(types[0]) || []), `${f}:${lineOf(src, at)}`])
  }
}
check(calls >= 25, 'calls to the send route were found (the search is not looking at nothing)', `${calls} calls`)
check(unreadable.length === 0, 'every call names exactly one literal type this check can read', unreadable.join('; '))
const missing = Array.from(requested.keys()).filter(t => !cases.has(t))
check(missing.length === 0, 'every type the product asks for has a case (a template) in the send route',
  missing.length ? missing.map(t => `${t} at ${requested.get(t)!.join(', ')}`).join('; ') : `${requested.size} types: ${Array.from(requested.keys()).sort().join(', ')}`)

// ── 3. the self-schedule invite: server-only ────────────────────────────────
check(!cases.has(SELF), `the send route has NO case for ${SELF}`)
check(!requested.has(SELF), `no call to the send route asks for ${SELF}`, (requested.get(SELF) || []).join(', '))
const allowed = new Set(['app/api/notifications/notify/route.ts', 'lib/adminDelivery.ts'])
const mentions = files.filter(f => !allowed.has(f) && strip(read(f)).includes(SELF))
check(mentions.length === 0, `${SELF} appears in code only in the notify route and the Delivery label`, mentions.join(', '))
const notifySrc = strip(read('app/api/notifications/notify/route.ts'))
check(/emailType:\s*'interview_self_schedule_invite'/.test(notifySrc), 'the notify route sends it, logged under its own type')
check(/eventKey === 'interview_self_schedule'\)\s*\{\s*email = await sendSelfScheduleInvite\(admin, app\.candidate_id, ctx, interviewRow\?\.scheduling_token/.test(notifySrc),
  'it is sent inside the self-schedule event, to the application\'s candidate, with the interview row\'s own token')
check(/getUserById\(candidateId\)/.test(notifySrc) && /\/interview\/schedule\/\$\{encodeURIComponent\(schedulingToken\)\}/.test(notifySrc),
  'the address comes from the candidate\'s account and the link from the token, not from the request')
const notifyHandler = notifySrc.slice(notifySrc.indexOf('async function sendSelfScheduleInvite'))
check(!/body\./.test(notifyHandler.slice(0, notifyHandler.indexOf('\n}') + 2)), 'the sender reads nothing from the request body')
const modal = strip(read('components/ScheduleInterviewModal.tsx'))
check(/const invite = await notify\('interview_self_schedule'/.test(modal) && /const inviteEmail: EmailOutcome = invite\?\.email \?\? 'failed'/.test(modal),
  "the screen reads whether the email went from the notify route's answer (no answer = failed, never sent)")

// ── 4. the template still does its job ──────────────────────────────────────
const t = interviewSelfScheduleInviteEmail({ firstName: 'Ada', companyName: 'Fish & <Chips>', jobTitle: 'Sous Chef', bookingUrl: 'https://thrivecareer.co.uk/interview/schedule/abc123' })
const body = t.html.replace(/<head[\s\S]*?<\/head>/i, '')
check(t.html.includes('Pick a time for your interview</h1>'), 'heading: "Pick a time for your interview"')
check((t.html.match(/>\s*Choose a time\s*<\/a>/g) || []).length === 1 && (t.html.match(/background-color:#FFE500/g) || []).length === 1, 'exactly one button, "Choose a time"')
check(t.html.includes('href="https://thrivecareer.co.uk/interview/schedule/abc123"'), 'the button goes to the link it was given')
check(!t.html.includes('<Chips>') && t.html.includes('Fish &amp; &lt;Chips&gt;'), 'the company name is escaped everywhere, including the title and preheader')
check(t.html.includes('Sous Chef') && t.html.includes('Hi Ada,'), 'role and first name are in it')
check(interviewSelfScheduleInviteEmail({ firstName: null, companyName: 'X', jobTitle: 'Y', bookingUrl: 'u' }).html.includes('>Hi,</p>'), 'no name: "Hi," — never an invented one')
const claims = body.replace('Nothing is booked until you choose a time', '').match(/\b(confirmed|is booked|booked for|scheduled for|see you)\b/gi)
check(!claims, 'nothing says or implies a time is booked', (claims || []).join(', '))
check(t.html.includes('Manage email preferences') && t.html.includes('The Thrive Team'), "Thrive's usual layout and footer")

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exitCode = failed ? 1 : 0
