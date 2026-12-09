// ONLY THE RECIPIENT MAY CHANGE A MESSAGE, AND ONLY ITS is_read.
//
//   node scripts/prove-messages-update-locked.mjs --expect=hole     (before the fix)
//   node scripts/prove-messages-update-locked.mjs --expect=closed   (after the fix)
//
// THE HOLE (found 9 Dec 2026, admin round 5 diagnosis): the UPDATE policy on
// public.messages had a USING clause ("you are in the conversation") and no
// WITH CHECK, and anon + authenticated held UPDATE on every column. So either
// participant could rewrite the other's words, or reattribute a message to the
// other person by changing sender_id, and the sender could edit their own
// message after it was read. The app only ever sends `update({ is_read: true })`
// for messages someone else sent (app/messages/page.tsx, lib/MessagesContext.tsx).
//
// HOW IT ASKS. Every statement goes through scripts/lib/rls-probe.mjs, named as
// an update. But a PATCH that matches no row ALSO answers 204, so the HTTP
// answer cannot tell "refused by the policy" from "allowed and written". The
// verdict on every probe therefore comes from THE ROW, read back with the
// service role after the statement: changed or unchanged. State beats screen.
//
// WHAT IT WRITES. Only rows it creates itself: one conversation between the two
// fixtures (Thrive Test Employer and Drive Test, both is_test) and two messages
// in it, made with the service role, so no app code runs and nothing notifies
// or emails. They are deleted by id at the end, and the census of the fixtures'
// conversations, messages and notifications must match the census at the start.
// Each probe restores the row it touched before the next probe runs.
import { loadEnv, sessionFor, probeWrite } from './lib/rls-probe.mjs'

const expect = (process.argv.find(a => a.startsWith('--expect=')) || '').split('=')[1]
if (expect !== 'hole' && expect !== 'closed') {
  console.log('SKIP  say --expect=hole (before the fix) or --expect=closed (after it)')
  process.exit(2)
}

const env = loadEnv()
if (!env.SUPABASE_SERVICE_ROLE_KEY) { console.log('SKIP  SUPABASE_SERVICE_ROLE_KEY missing'); process.exit(2) }
const SB = env.NEXT_PUBLIC_SUPABASE_URL
const SR = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }

const EMPLOYER_EMAIL = 'pauldavies.gbr+employer@gmail.com'
const CANDIDATE_EMAIL = 'pauldavies.gbr+candidate@gmail.com'
const RUN = `probe-msglock-${Date.now().toString(36)}`

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(78) + detail) }

async function sr(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...SR, ...(init.headers || {}) } })
  const t = await r.text()
  if (!r.ok) throw new Error(`service ${init.method || 'GET'} ${path.split('?')[0]} -> ${r.status} ${t.slice(0, 160)}`)
  return t ? JSON.parse(t) : null
}
const count = async (path) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...SR, Prefer: 'count=exact' } })
  return Number((r.headers.get('content-range') || '*/NaN').split('/')[1])
}

const emp = await sessionFor(env, EMPLOYER_EMAIL)
const cand = await sessionFor(env, CANDIDATE_EMAIL)
if (!emp.userId || !cand.userId) { console.log('FAIL  could not mint fixture sessions'); process.exit(1) }

async function census() {
  const ids = `(${emp.userId},${cand.userId})`
  const convs = await sr(`conversations?select=id&or=(participant_1.in.${ids},participant_2.in.${ids})`)
  const convIds = convs.map(c => c.id)
  const msgs = convIds.length ? await count(`messages?conversation_id=in.(${convIds.join(',')})`) : 0
  const notifs = await count(`notifications?user_id=in.${ids}`)
  return { conversations: convIds.length, messages: msgs, notifications: notifs }
}

console.log(`expect=${expect} · run ${RUN}`)
const before = await census()
console.log(`census before: ${JSON.stringify(before)}`)

// Fixture rows: a conversation between the two fixtures, one message each way.
const [conv] = await sr('conversations', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    participant_1: emp.userId, participant_1_role: 'employer', participant_1_name: 'Thrive Test Employer', participant_1_company: 'Thrive Test Employer',
    participant_2: cand.userId, participant_2_role: 'candidate', participant_2_name: 'Drive Test',
    related_job_title: RUN, last_message: RUN,
  }),
})
const [mE, mC] = await sr('messages', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify([
    { conversation_id: conv.id, sender_id: emp.userId, sender_name: 'Thrive Test Employer', sender_role: 'employer', content: `${RUN} employer words`, is_read: false },
    { conversation_id: conv.id, sender_id: cand.userId, sender_name: 'Drive Test', sender_role: 'candidate', content: `${RUN} candidate words`, is_read: false },
  ]),
})
// Order is not guaranteed by the insert; key on sender.
const E = [mE, mC].find(m => m.sender_id === emp.userId)
const C = [mE, mC].find(m => m.sender_id === cand.userId)
const ORIGINAL = { [E.id]: E, [C.id]: C }
const COLS = ['conversation_id', 'sender_id', 'sender_name', 'sender_role', 'content', 'is_read', 'created_at']

const rowNow = async (id) => (await sr(`messages?select=*&id=eq.${id}`))[0]
const restore = async (id) => {
  const o = ORIGINAL[id]
  await sr(`messages?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(Object.fromEntries(COLS.map(k => [k, o[k]]))) })
}
const diff = (id, row) => COLS.filter(k => String(row?.[k]) !== String(ORIGINAL[id][k]))

// One probe: send the statement as `who`, read the row back as the service role,
// say which columns moved, then put the row back.
async function probe({ label, who, id, payload, match, want }) {
  const auth = who === 'anon' ? 'anon' : who
  const v = await probeWrite(env, { kind: 'update', table: 'messages', payload, match: match || { id }, auth })
  const moved = diff(id, await rowNow(id))
  await restore(id)
  const changed = moved.length > 0
  const ok = want === 'changed' ? changed : !changed
  check(`${label}: ${want}`, ok, `row ${changed ? 'CHANGED ' + moved.join(',') : 'unchanged'} · http ${v.httpStatus}${v.code ? ' ' + v.code : ''}`)
  if (!changed && v.httpStatus === 204) console.log('       (204 with the row unchanged: the policy matched no row, so nothing was written)')
  return { moved, v }
}

const hole = expect === 'hole'
const other = hole ? 'changed' : 'unchanged'
try {
  console.log('\nthe other party\'s message (the candidate acting on the employer\'s message)')
  await probe({ label: 'candidate rewrites the employer\'s content', who: cand, id: E.id, payload: { content: `${RUN} REWRITTEN` }, want: other })
  await probe({ label: 'candidate reattributes it to themselves (sender_id)', who: cand, id: E.id, payload: { sender_id: cand.userId }, want: other })
  await probe({ label: 'candidate changes its sender_role and sender_name', who: cand, id: E.id, payload: { sender_role: 'candidate', sender_name: 'Drive Test' }, want: other })
  await probe({ label: 'candidate backdates it (created_at)', who: cand, id: E.id, payload: { created_at: '2020-01-01T00:00:00Z' }, want: other })
  await probe({ label: 'candidate sets is_read AND content in one statement', who: cand, id: E.id, payload: { is_read: true, content: `${RUN} SMUGGLED` }, want: other })

  console.log('\nthe sender\'s own message')
  await probe({ label: 'candidate edits their OWN message after sending', who: cand, id: C.id, payload: { content: `${RUN} EDITED` }, want: other })
  await probe({ label: 'employer marks their OWN message read', who: emp, id: E.id, payload: { is_read: true }, want: other })

  console.log('\nnobody signed in')
  await probe({ label: 'anon rewrites the content', who: 'anon', id: E.id, payload: { content: `${RUN} ANON` }, want: 'unchanged' })

  console.log('\nthe one change that must keep working: the recipient marks it read')
  await probe({ label: 'candidate marks the employer\'s message read (by id)', who: cand, id: E.id, payload: { is_read: true }, want: 'changed' })
  await probe({ label: 'employer marks the candidate\'s message read (by id)', who: emp, id: C.id, payload: { is_read: true }, want: 'changed' })
  // The app's exact statement: every unread message in the thread that someone
  // else sent. It must flip the employer's message and leave the candidate's own.
  {
    const v = await probeWrite(env, { kind: 'update', table: 'messages', payload: { is_read: true }, match: { conversation_id: conv.id, is_read: false }, auth: cand })
    // probeWrite has no neq; the app adds sender_id=neq.<me>. Send that exact form too.
    const r = await fetch(`${SB}/rest/v1/messages?conversation_id=eq.${conv.id}&sender_id=neq.${cand.userId}&is_read=eq.false`, {
      method: 'PATCH', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, Authorization: `Bearer ${cand.token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ is_read: true }),
    })
    const e = await rowNow(E.id), c = await rowNow(C.id)
    check("app's own statement (thread, sender_id neq me, is_read false): employer's message now read", e.is_read === true, `http ${v.httpStatus}/${r.status}`)
    check("app's own statement: the candidate's OWN message " + (hole ? 'may move (no check before the fix)' : 'is left unread'), hole ? true : c.is_read === false, `is_read ${c.is_read}`)
    check("app's own statement: nothing but is_read moved on either row", diff(E.id, e).every(k => k === 'is_read') && diff(C.id, c).every(k => k === 'is_read'), [...diff(E.id, e), ...diff(C.id, c)].join(',') || 'none')
    await restore(E.id); await restore(C.id)
  }
} finally {
  // Teardown by id only: these ids were minted by this run.
  await fetch(`${SB}/rest/v1/messages?conversation_id=eq.${conv.id}`, { method: 'DELETE', headers: SR })
  await fetch(`${SB}/rest/v1/conversations?id=eq.${conv.id}`, { method: 'DELETE', headers: SR })
  const leftConv = await count(`conversations?id=eq.${conv.id}`)
  const leftMsg = await count(`messages?conversation_id=eq.${conv.id}`)
  check('teardown: the probe conversation is gone', leftConv === 0, `${leftConv}`)
  check('teardown: its messages are gone', leftMsg === 0, `${leftMsg}`)
  const after = await census()
  console.log(`census after:  ${JSON.stringify(after)}`)
  check('census after = census before (fixtures\' conversations, messages, notifications)', JSON.stringify(after) === JSON.stringify(before))
}

console.log(bad ? `\n${bad} FAILED (expect=${expect})` : `\nall passed (expect=${expect})`)
process.exitCode = bad ? 1 : 0
