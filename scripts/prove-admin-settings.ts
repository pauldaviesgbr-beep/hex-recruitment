// ADMIN SETTINGS (admin round 9): THE RULES, PROVEN ON ROWS, AND THE
// "NO TYPED LIST, READ-ONLY" PROMISES, PROVEN ON THE FILES.
// No database, no network. The drive checks the same numbers against the
// live rows and against Delivery's own API.
//
// File checks strip comments first: this codebase's comments quote the very
// code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { EMAIL_TYPES, emailFacts, isTestType, type EmailFacts } from '../lib/adminDelivery'
import {
  settingsKinds, settingsEmailRows, countPills, notSentText, deliveryHref,
  NOT_SENT_BY_CODE, CANNOT_FIRE, SIGN_IN_ROW, TAGS_SHOWN,
} from '../lib/adminSettings'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }
const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

// ── 1. The kinds: Delivery's table, one row per label ───────────────────────
const kinds = settingsKinds()
const labels = Array.from(kinds.keys())
const deliveryLabels = new Set(Object.values(EMAIL_TYPES).map(t => t.label))
check(labels.every(l => deliveryLabels.has(l)), 'every row label is a Delivery label (no second set of names)')
check(new Set(labels).size === labels.length, 'one row per label, none twice')
check(labels.every(l => !/·\s*test send$/.test(l)), 'no test-send label is a row')
for (const t of NOT_SENT_BY_CODE) check(!Array.from(kinds.values()).some(ts => ts.includes(t)), `${t} (nothing in the code sends it) makes no row of its own`)
check(!kinds.has('Password reset') && !kinds.has('Confirm your email'), 'the Supabase Auth emails are not rows (they are the one sign-in row)')
check(kinds.get('New application')?.join() === 'application_to_employer', '"New application" is application_to_employer only')
check(kinds.get('Welcome')?.slice().sort().join() === 'candidate_welcome,welcome', '"Welcome" carries both welcome types')
check(['1', '3', '7', '14', '30'].every(d => kinds.has(`Getting started · day ${d}`)), 'Getting started is five rows: day 1, 3, 7, 14 and 30 (Paul, Q3)')
check(kinds.has('Other notice'), '"Other notice" stays a row (Paul, Q7)')
check(!labels.some(l => /trial/i.test(l)), 'no "Trial ending" row (it never existed in the code)')
// Every type the code can write is accounted for exactly once: a row, a test send, or not sent by the code.
const placed = Object.keys(EMAIL_TYPES).map(t =>
  (isTestType(t) || EMAIL_TYPES[t].to === 'test' ? 1 : 0) + ((NOT_SENT_BY_CODE as readonly string[]).includes(t) ? 1 : 0) +
  Array.from(kinds.values()).filter(ts => ts.includes(t)).length)
check(placed.every(n => n === 1), `every one of the ${placed.length} types in EMAIL_TYPES is a row, a test send or not sent by the code, exactly once`)
check(Object.keys(CANNOT_FIRE).every(t => t in EMAIL_TYPES), 'every can\'t-fire reason names a real type')
check(CANNOT_FIRE.job_digest === 'the daily run only checks' && CANNOT_FIRE.job_post_reminder === 'not scheduled'
  && CANNOT_FIRE.discoverability_notice === 'one-off, not scheduled' && CANNOT_FIRE.discoverability_correction === 'one-off, not scheduled',
  'the can\'t-fire reasons are the words Paul approved (Q4)')

// ── 2. The rows: counted with Delivery's rule, in Paul's order ──────────────
const NOW = new Date('2026-12-14T12:00:00Z')
const ago = (days: number) => new Date(NOW.getTime() - days * 86400000).toISOString()
// A fixture log. accountKind/accountTest as Delivery's people lookup would give them.
const L: { email_type: string; created_at: string; success?: boolean; kind?: 'candidate' | 'employer' | null; test?: boolean }[] = [
  { email_type: 'roundup', created_at: ago(1) }, { email_type: 'roundup', created_at: ago(2) }, { email_type: 'roundup', created_at: ago(29.9) },
  { email_type: 'roundup', created_at: ago(31) },                                   // outside 30 days: counts in total only
  { email_type: 'roundup_test', created_at: ago(1) }, { email_type: 'roundup_test', created_at: ago(1) }, // test sends: left out
  { email_type: 'roundup', created_at: ago(1), test: true },                          // a test account: left out
  { email_type: 'welcome', created_at: ago(3), kind: 'employer' }, { email_type: 'candidate_welcome', created_at: ago(4), kind: 'candidate' },
  { email_type: 'application_to_employer', created_at: ago(5), kind: 'employer' },
  { email_type: 'application_confirmation', created_at: ago(6), success: false },    // refused: Delivery's All still counts it
  { email_type: 'application_confirmation', created_at: ago(7) },
  { email_type: 'report_alert', created_at: ago(60) },                                // To Thrive, sent before
  { email_type: 'new_message', created_at: ago(100) },                                // sent before, longer ago
  { email_type: 'decline_notice', created_at: ago(2), test: true },                   // only ever to a test account
]
const log = L.map(r => ({
  email_type: r.email_type, created_at: r.created_at,
  facts: emailFacts({ email_type: r.email_type, success: r.success ?? true }, r.kind ?? null, !!r.test) as EmailFacts,
}))
const rows = settingsEmailRows(log, NOW)
const row = (l: string) => rows.find(r => r.label === l)!
check(rows.length === kinds.size, `one row per kind (${rows.length})`)
check(row('Weekly roles roundup').last30 === 3 && row('Weekly roles roundup').total === 4, 'roundup: 3 in 30 days, 4 ever; test sends and test accounts left out')
check(row('Welcome').last30 === 2 && row('Welcome').audience === 'both', 'Welcome: both types counted, "To both"')
check(row('Application confirmed').last30 === 2, 'a refused send counts, as on Delivery\'s All')
check(row('Content reported').view === 'thrive' && row('Content reported').audience === 'Thrive' && row('Content reported').href === '/admin/delivery?view=thrive&type=Content+reported',
  'a To Thrive kind links to Delivery\'s To Thrive view')
check(row('Weekly roles roundup').href === deliveryHref('all', 'Weekly roles roundup') && deliveryHref('all', 'Getting started · day 1') === '/admin/delivery?view=all&type=Getting+started+%C2%B7+day+1',
  'links are /admin/delivery?view=…&type=<Label>, encoded')
check(row('Content reported').state === 'before' && row('Content reported').last30 === 0 && !!row('Content reported').href, 'sent before but not in 30 days: "0 / 30 days", still linked')
check(row('Not taken forward').state === 'never' && row('Not taken forward').href === null && row('Not taken forward').cannotFire === null,
  'sent only to a test account: "Not sent yet", no link, can fire')
check(row('Job digest').state === 'never' && notSentText(row('Job digest')) === 'Not sent yet · the daily run only checks', 'the job digest: "Not sent yet · the daily run only checks"')
check(notSentText(row('Not taken forward')) === 'Not sent yet', 'a kind that can fire reads plain "Not sent yet"')
check(row('Visibility notice').audience === 'candidates' && notSentText(row('Visibility notice')) === 'Not sent yet · one-off, not scheduled', 'the visibility notice: "Not sent yet · one-off, not scheduled"')
check(row('Other notice').audience === 'both', '"Other notice" is "To both"')
const order = rows.map(r => r.label)
const idx = (l: string) => order.indexOf(l)
const recent = rows.filter(r => r.state === 'recent')
check(recent.length === 4 && recent[0].label === 'Weekly roles roundup' && recent.every((r, i) => i === 0 || recent[i - 1].last30 >= r.last30), 'sent in 30 days, most first')
const rank = rows.map(r => r.state === 'recent' ? 0 : r.state === 'before' ? 1 : r.cannotFire ? 3 : 2)
check(rank.every((v, i) => i === 0 || rank[i - 1] <= v), 'order: sent in 30 days, then sent before, then not sent yet (can fire), then can\'t fire')
check(idx('Content reported') < idx('New message'), 'sent before: most recent last send first')
check(SIGN_IN_ROW.label === 'Password reset · Email confirmation' && SIGN_IN_ROW.note === 'Sent by the sign-in system, not logged', 'the one sign-in row')

// ── 3. Sectors and tags ─────────────────────────────────────────────────────
const pills = countPills([['Kitchen', 'Michelin'], ['Kitchen'], ['Kitchen', 'Kitchen'], [null, ' '], []])
check(JSON.stringify(pills) === JSON.stringify([{ name: 'Kitchen', count: 3 }, { name: 'Michelin', count: 1 }]), 'pills: most used first, one per advert, blanks skipped')
check(TAGS_SHOWN.wide === 16 && TAGS_SHOWN.phone === 8, 'tags: top 16, top 8 on a phone')

// ── 4. The files: no typed list, read-only, featured query gone ─────────────
const ui = ['components/admin/console/SettingsConsole.tsx', 'app/admin/settings/page.tsx', 'app/api/admin/settings/route.ts']
const OLD_NAMES = ['Email Templates', 'Welcome Email', 'Trial Ending', 'Trial ending', 'Interview Scheduled', 'Application Status', 'Email Verification', 'Password Reset', 'New Application', 'New Message']
/** Does this source carry its own email names? Any Delivery label written as a literal, or any name from the old typed list. */
function typedEmailNames(src: string): string[] {
  const s = strip(src)
  const found = new Set<string>()
  for (const l of Array.from(deliveryLabels)) {
    const esc = l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(['"\`])${esc}\\1`).test(s) || new RegExp(`>\\s*${esc}\\s*<`).test(s)) found.add(l)
  }
  for (const n of OLD_NAMES) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(['"\`])${esc}\\1`, 'i').test(s) || new RegExp(`>\\s*${esc}\\s*<`, 'i').test(s)) found.add(n)
  }
  return Array.from(found)
}
// Positive control, from inline literals the change can't reach: the old page's list, and a new list in Delivery's names.
check(typedEmailNames(`{[{ name: 'Welcome Email', desc: 'Sent to new employers on signup' }, { name: 'Trial Ending' }].map(t => <b>{t.name}</b>)}`).length >= 2, 'control: the detector flags the old typed list')
check(typedEmailNames(`const KINDS = ['Weekly roles roundup', "Account approved"]`).length === 2, 'control: the detector flags a typed list in Delivery\'s names')
check(typedEmailNames(`<b>Job digest</b>`).length === 1, 'control: the detector flags a name typed as JSX text')
check(typedEmailNames(`// 'Weekly roles roundup' in a comment`).length === 0, 'control: a name inside a comment is not a list')
check(typedEmailNames(`label: 'Password reset · Email confirmation'`).length === 0, 'control: the one sign-in row is not a typed list')
check(typedEmailNames(`{ name: 'password reset' }`).length === 1, 'control: an old name in any case is flagged')
for (const f of ui) {
  const hits = typedEmailNames(read(f))
  check(hits.length === 0, hits.length ? `${f} CARRIES ITS OWN EMAIL NAMES: ${hits.join(', ')} — derive them from lib/adminDelivery EMAIL_TYPES` : `${f} carries no email names of its own`)
}
const libHits = typedEmailNames(read('lib/adminSettings.ts'))
check(libHits.length === 0, libHits.length ? `lib/adminSettings.ts CARRIES EMAIL NAMES: ${libHits.join(', ')}` : 'lib/adminSettings.ts carries no email names (types only, and the one sign-in row)')

const route = strip(read('app/api/admin/settings/route.ts'))
check(!/\.(insert|update|upsert|delete)\s*\(/.test(route) && !/sendEmail|resend|\.rpc\s*\(/i.test(route), 'the settings route writes nothing and sends nothing')
check(!/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/.test(route), 'the settings route has no write handler')
check(/from '@\/lib\/adminDelivery'/.test(route) && /emailFacts\(/.test(route) && /settingsEmailRows\(/.test(route), 'the emails card is counted with Delivery\'s own functions')
check(/inJobView\([^)]*'live'/.test(route) && /loadTestAccounts\(/.test(route), 'sectors and tags read live, non-test adverts through the Jobs page\'s rule and the one test helper')
check(!/'urgent'/.test(route) && !/featured/i.test(route), 'the Featured Jobs query is gone from the route')
check(/status:\s*500/.test(route) && !/sectors:\s*\[\]|tags:\s*\[\]/.test(route), 'a failed card answers 500, never an empty list')
check(/verifyAdmin\(req\)/.test(route) && /status:\s*403/.test(route), 'the route is gated: 403 unless verifyAdmin accepts')
const consoleSrc = strip(read('components/admin/console/SettingsConsole.tsx'))
check(!/ADMIN_EMAILS list in|lib\/admin-client/.test(consoleSrc), 'the ADMIN_EMAILS file-path sentence is gone')
check(!/Featured/i.test(consoleSrc), 'the Featured Jobs card is gone')
check(/card=admins/.test(consoleSrc) && /card=emails/.test(consoleSrc) && /card=sectors/.test(consoleSrc) && /card=tags/.test(consoleSrc), 'each card is its own request, so each fails on its own')

// Removing the card removed nothing else: the Urgent badges still read the column.
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) continue
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(tsx?|jsx?)$/.test(n)) out.push(p)
  }
  return out
}
const urgentReaders = [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'components')), ...walk(join(ROOT, 'lib'))]
  .filter(f => !/settings/i.test(relative(ROOT, f)) && /\burgent\b/.test(strip(readFileSync(f, 'utf8'))))
check(urgentReaders.length > 0, `the urgent flag is still read elsewhere (${urgentReaders.length} files), so only the card went`)

if (failed) { console.log(`\n${failed} failed`); process.exitCode = 1 }
else console.log('\nall passed')
