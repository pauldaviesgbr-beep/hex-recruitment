// ADMIN MESSAGES (admin round 5): THE RULES, PROVEN ON ROWS, AND THE READ-ONLY
// PROMISE, PROVEN ON THE FILES. No database, no network.
//
// Each rule check asks a question with different answers in the two states it
// separates. File checks strip comments first: this codebase's comments quote
// the very code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MSG_VIEWS, convFacts, inView, lastLine, previewOf, applyTemplate, shiftAvailable, matchesFilters, pairKey,
  type ConvRow, type MsgRow, type MsgView,
} from '../lib/adminMessages'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

const TOMB = 'tomb'
const isTest = (id: string | null | undefined) => id === 'emp-test' || id === 'cand-test' || id === TOMB
const conv = (id: string, over: Partial<ConvRow> = {}): ConvRow => ({
  id, participant_1: 'cand-' + id, participant_2: 'emp-gk', participant_1_role: 'candidate', participant_2_role: 'employer',
  participant_1_name: 'Cand ' + id, participant_2_name: 'Toby', participant_1_company: null, participant_2_company: 'Goldenkeys',
  related_job_id: 'job-' + id, related_job_title: 'Head Chef – Iconic 5 Star Hotel', related_temp_post_id: null, created_at: '2026-11-01T09:00:00Z', ...over,
})
let n = 0
const msg = (c: ConvRow, sender: string, content: string, at: string, role = 'candidate'): MsgRow => ({ id: `m${++n}`, conversation_id: c.id, sender_id: sender, sender_role: role, content, created_at: at })
const auto = (c: ConvRow, at = '2026-11-01T09:00:03Z') => msg(c, c.participant_1, applyTemplate(c.related_job_title, c.participant_2_company), at)

const cases: { c: ConvRow; ms: MsgRow[] }[] = []
const add = (c: ConvRow, ms: (c: ConvRow) => MsgRow[]) => { const x = { c, ms: ms(c) }; cases.push(x); return x }

const onlyAuto = add(conv('auto'), c => [auto(c)])
const candWrote = add(conv('candwrote'), c => [auto(c), msg(c, c.participant_1, 'I wanted to add that I am available from January and happy to do a trial shift.', '2026-11-02T10:00:00Z')])
const empReplied = add(conv('replied'), c => [auto(c), msg(c, 'emp-gk', 'Thanks, can you do Tuesday?', '2026-11-03T10:00:00Z', 'employer')])
const declineNotice = add(conv('decline'), c => [auto(c), msg(c, 'emp-gk', 'Thank you for applying. We have decided not to take your application further.', '2026-11-04T10:00:00Z', 'employer')])
const noMsgs = add(conv('empty'), () => [])
// The template text sent LATER, by the candidate, is their own words: only the first message is automatic.
const templateLater = add(conv('later'), c => [auto(c), msg(c, c.participant_1, applyTemplate(c.related_job_title, c.participant_2_company), '2026-11-05T10:00:00Z')])
// A role spelled oddly on the message ("employee"): the rule keys on sender_id.
const oddRole = add(conv('oddrole'), c => [msg(c, c.participant_1, applyTemplate(c.related_job_title, c.participant_2_company), '2026-11-01T09:00:03Z', 'employee')])
// The template naming a DIFFERENT advert is not the automatic message.
const wrongTitle = add(conv('wrongtitle'), c => [msg(c, c.participant_1, applyTemplate('Sous Chef', c.participant_2_company), '2026-11-01T09:00:03Z')])
// An erased candidate: participant is the tombstone, their words "[deleted]".
const erased = add(conv('erased', { participant_1: TOMB, participant_1_name: 'Deleted account' }), c => [msg(c, TOMB, '[deleted]', '2026-11-01T09:00:03Z')])
const testEmp = add(conv('testemp', { participant_2: 'emp-test' }), c => [auto(c)])
const testCand = add(conv('testcand', { participant_1: 'cand-test' }), c => [auto(c), msg(c, 'cand-test', 'probe', '2026-11-02T09:00:00Z')])
// Shifts (Q3): the system lines are automatic, a typed note is real.
const shift = add(conv('shift', { related_job_id: null, related_temp_post_id: 'tp1', related_job_title: 'Weekend bar shift' }), c => [
  msg(c, c.participant_1, shiftAvailable(c.related_job_title), '2026-11-06T09:00:00Z'),
  msg(c, c.participant_1, `Cand shift is no longer available for ${c.related_job_title}.`, '2026-11-07T09:00:00Z'),
])
const shiftNote = add(conv('shiftnote', { related_job_id: null, related_temp_post_id: 'tp2', related_job_title: 'Weekend bar shift' }), c => [
  msg(c, c.participant_1, 'I can do both days and have my own black shirt.', '2026-11-06T09:00:00Z'),
])

const F = (x: { c: ConvRow; ms: MsgRow[] }) => convFacts(x.c, x.ms, { isTest, tombstone: TOMB })
const ids = (v: MsgView) => cases.filter(x => inView(F(x), v)).map(x => x.c.id).sort()
const has = (v: MsgView, x: { c: ConvRow }) => ids(v).includes(x.c.id)

// 1. The automatic rule.
check(F(onlyAuto).automatic === 1 && F(onlyAuto).realCandidate === 0, 'the apply template as the first message is automatic, not the candidate\'s words')
check(F(templateLater).automatic === 1 && F(templateLater).realCandidate === 1, 'the same text sent later is the candidate\'s own: only the FIRST message can be automatic')
check(F(oddRole).automatic === 1, 'sender_role "employee" does not matter: the rule keys on sender_id')
check(F(wrongTitle).automatic === 0 && F(wrongTitle).realCandidate === 1, 'a template naming another advert is not this conversation\'s automatic message')
check(F(shift).automatic === 2 && F(shift).realCandidate === 0, 'Q3: "I\'m available for…" and "… is no longer available for…" are automatic')
check(F(shiftNote).automatic === 0 && F(shiftNote).realCandidate === 1, 'Q3: a typed shift note is real')
check(F(declineNotice).realEmployer === 1, 'Q2: an employer\'s decline notice is a real employer reply')

// 2. Views. Test accounts appear ONLY under Test accounts.
check(has('test', testEmp) && has('test', testCand), 'a test employer or a test candidate puts the conversation in Test accounts')
check(!MSG_VIEWS.filter(v => v !== 'test').some(v => has(v, testEmp) || has(v, testCand)), 'no test conversation appears in any other view')
check(!has('test', erased) && has('all', erased) && has('no-reply', erased), 'Q7: an erased candidate is in All and No reply, never Test (the tombstone is not a test account)')
check(F(erased).erasedCandidate && F(erased).deleted === 1 && F(erased).automatic === 0, 'an erased candidate\'s message is "deleted", neither automatic nor real')
check(ids('all').length + ids('test').length === cases.length, 'All + Test accounts = every conversation')
check(has('no-reply', onlyAuto) && has('no-reply', candWrote) && has('no-reply', noMsgs), 'Q1: No reply covers every conversation with no employer message, automatic-only included')
check(!has('no-reply', empReplied) && has('replied', empReplied) && has('replied', declineNotice), 'Employer replied = at least one employer message')
check(ids('no-reply').length + ids('replied').length === ids('all').length, 'No reply + Employer replied = All')
check(has('real', candWrote) && has('real', empReplied) && !has('real', onlyAuto) && !has('real', shift), 'Real messages needs a non-automatic message from either side')

// 3. Message sums: automatic + real + deleted = every message.
const tot = cases.map(F).reduce((s, f) => ({ a: s.a + f.automatic, c: s.c + f.realCandidate, e: s.e + f.realEmployer, d: s.d + f.deleted, o: s.o + f.other, all: s.all + f.thread.length }), { a: 0, c: 0, e: 0, d: 0, o: 0, all: 0 })
check(tot.a + tot.c + tot.e + tot.d + tot.o === tot.all && tot.o === 0, `automatic ${tot.a} + candidate ${tot.c} + employer ${tot.e} + deleted ${tot.d} = ${tot.all} messages`)

// 4. Waiting, last active, previews.
check(F(onlyAuto).startedAt === '2026-11-01T09:00:03Z', 'the wait counts from the first message (when they applied)')
check(F(noMsgs).startedAt === '2026-11-01T09:00:00Z' && lastLine(F(noMsgs)).kind === 'none', 'a conversation with no saved message starts at its own date and has no last line')
check(F(candWrote).lastActiveAt === '2026-11-02T10:00:00Z', 'last active is the newest message, not last_message_at')
check(F(empReplied).firstEmployerAt === '2026-11-03T10:00:00Z', 'replied = the first employer message')
const ll = lastLine(F(onlyAuto))
check(ll.kind === 'automatic' && !('preview' in ll), 'an automatic last message carries NO preview text')
const lc = lastLine(F(candWrote))
check(lc.kind === 'candidate' && 'preview' in lc && lc.preview.length <= 61 && lc.preview.endsWith('…'), `a real last message is cut on the server: "${'preview' in lc ? lc.preview : ''}"`)
check(previewOf('Short one.') === 'Short one.', 'a short message is shown whole')
check(lastLine(F(erased)).kind === 'deleted', 'an erased message shows as deleted, never quoted')

// 5. Q4 key and filters.
check(pairKey({ candidate: 'a', employer: 'b' }) !== pairKey({ candidate: 'a', employer: 'c' }), 'the pair key separates employers')
const now = new Date('2026-12-09T12:00:00Z')
const ff = { candidate: 'keith williams', employer: 'Goldenkeys Recruitment', startedAt: '2026-11-23T09:00:00Z', lastActiveAt: '2026-11-23T09:00:00Z' }
check(matchesFilters(ff, { q: 'KEITH' }, now) && matchesFilters(ff, { q: 'golden' }, now) && !matchesFilters(ff, { q: 'host' }, now), 'search matches candidate or employer, case-insensitive')
check(matchesFilters(ff, { q: "%' or 1=1" }, now) === false, 'search is matched in code: a quote or % is just text')
check(matchesFilters(ff, { started: '30d' }, now) && !matchesFilters(ff, { started: '7d' }, now) && !matchesFilters(ff, { started: 'older' }, now), 'Started buckets')
check(matchesFilters(ff, { employer: 'Goldenkeys Recruitment' }, now) && !matchesFilters(ff, { employer: 'Host Staffing' }, now), 'Employer chip is an exact company')

// 6. Read-only, on the files.
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const route = strip(readFileSync(join(process.cwd(), 'app/api/admin/messages/route.ts'), 'utf8'))
check(/export async function GET/.test(route), 'control: the route\'s GET is found (the scan reads the right file)')
check(!/export (async )?function (POST|PUT|PATCH|DELETE)/.test(route), 'the messages API exports GET only')
check(!/\.(insert|update|upsert|delete|rpc)\(/.test(route), 'the messages API never inserts, updates, upserts, deletes or calls an rpc')
check(!/\.or\(`/.test(route), 'no search text is interpolated into a PostgREST filter')
const page = strip(readFileSync(join(process.cwd(), 'components/admin/console/MessagesConsole.tsx'), 'utf8'))
check(/useAdminFetch/.test(page), 'control: the console is found')
check(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(page) && !/\.from\(/.test(page), 'the console sends no write and never touches the database directly')
check(!/<textarea/i.test(page), 'the panel has no reply box')
const csv = page.slice(page.indexOf('function downloadCsv'), page.indexOf('function Dropdown'))
check(csv.length > 100 && !/preview|\.text\b|content|last\./.test(csv), 'Q6: Export CSV carries no message text')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
