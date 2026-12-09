// A RECIPIENT OPENING A THREAD STILL MARKS IT READ, AFTER messages UPDATE WAS
// LOCKED TO "recipient only, is_read only" (migration 20261209200638).
//
//   node scripts/drive-messages-mark-read.mjs <base-url>     (run from the repo root)
//
// Driven, not read: each fixture signs in through /login in a real browser,
// opens /messages?conversation=<id>, and the page's own markConversationAsRead
// runs. The verdict comes from the ROW (service role) and from
// /api/app/me/unread asked with that fixture's own token, before and after.
//
// Writes only rows it creates: one conversation between Thrive Test Employer and
// Drive Test (both is_test) with one unread message each way, made with the
// service role so no app code runs and nothing notifies. Deleted by id at the
// end; the fixtures' census must match the start.
import { createRequire } from 'node:module'
import { loadEnv, sessionFor } from './lib/rls-probe.mjs'
const require = createRequire(process.cwd() + '/package.json')
const { chromium } = require('playwright')

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the base url'); process.exit(2) }
const env = loadEnv()
for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'TEST_ACCOUNT_PASSWORD', 'TEST_EMPLOYER_PASSWORD']) if (!env[k]) { console.log('SKIP  missing ' + k); process.exit(2) }
const SB = env.NEXT_PUBLIC_SUPABASE_URL
const SR = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }
const RUN = `drive-markread-${Date.now().toString(36)}`
const FIX = {
  employer: { email: 'pauldavies.gbr+employer@gmail.com', pass: env.TEST_EMPLOYER_PASSWORD },
  candidate: { email: 'pauldavies.gbr+candidate@gmail.com', pass: env.TEST_ACCOUNT_PASSWORD },
}

let bad = 0
const check = (l, ok, d = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(l).padEnd(74) + d) }
async function sr(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...SR, ...(init.headers || {}) } })
  const t = await r.text()
  if (!r.ok) throw new Error(`service ${init.method || 'GET'} ${path.split('?')[0]} -> ${r.status} ${t.slice(0, 160)}`)
  return t ? JSON.parse(t) : null
}
const count = async (path) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...SR, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])

const emp = await sessionFor(env, FIX.employer.email)
const cand = await sessionFor(env, FIX.candidate.email)
async function census() {
  const ids = `(${emp.userId},${cand.userId})`
  const convIds = (await sr(`conversations?select=id&or=(participant_1.in.${ids},participant_2.in.${ids})`)).map(c => c.id)
  return { conversations: convIds.length, messages: convIds.length ? await count(`messages?conversation_id=in.(${convIds.join(',')})`) : 0, notifications: await count(`notifications?user_id=in.${ids}`) }
}
const unread = async (token) => {
  const r = await fetch(`${BASE}/api/app/me/unread`, { headers: { authorization: `Bearer ${token}` } })
  return r.ok ? (await r.json()).messages : `HTTP ${r.status}`
}

const before = await census()
console.log(`base ${BASE} · run ${RUN}\ncensus before: ${JSON.stringify(before)}`)
const [conv] = await sr('conversations', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
  participant_1: emp.userId, participant_1_role: 'employer', participant_1_name: 'Thrive Test Employer', participant_1_company: 'Thrive Test Employer',
  participant_2: cand.userId, participant_2_role: 'candidate', participant_2_name: 'Drive Test', related_job_title: RUN, last_message: RUN }) })
const inserted = await sr('messages', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([
  { conversation_id: conv.id, sender_id: emp.userId, sender_name: 'Thrive Test Employer', sender_role: 'employer', content: `${RUN} from the employer`, is_read: false },
  { conversation_id: conv.id, sender_id: cand.userId, sender_name: 'Drive Test', sender_role: 'candidate', content: `${RUN} from the candidate`, is_read: false },
]) })
const E = inserted.find(m => m.sender_id === emp.userId), C = inserted.find(m => m.sender_id === cand.userId)
const row = async (id) => (await sr(`messages?select=is_read,content,sender_id&id=eq.${id}`))[0]

const browser = await chromium.launch()
async function openAs(who, session, theirs, mine) {
  console.log(`\n${who} opens the thread`)
  const u0 = await unread(session.token)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  const patches = []
  page.on('response', r => { if (r.request().method() === 'PATCH' && r.url().includes('/rest/v1/messages')) patches.push(r.status()) })
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', FIX[who].email)
  await page.fill('#login-password', FIX[who].pass)
  await page.press('#login-password', 'Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  await page.goto(`${BASE}/messages?conversation=${conv.id}`, { waitUntil: 'domcontentloaded' })
  // Settled = the thread's own words are on the screen.
  await page.waitForFunction((t) => document.body.innerText.includes(t), `${RUN} from the`, { timeout: 60000 })
  // Wait on the thing being measured: the row flipping, or 20s.
  let r = await row(theirs.id)
  for (let i = 0; i < 40 && !r.is_read; i++) { await page.waitForTimeout(500); r = await row(theirs.id) }
  const own = await row(mine.id)
  const u1 = await unread(session.token)
  console.log(`       unread before ${u0} · after ${u1} · the page's PATCH answered ${patches.join(',') || 'nothing sent'}`)
  check(`${who}: the other side's message is now read (from the row)`, r.is_read === true)
  check(`${who}: its words and sender are untouched`, r.content === theirs.content && r.sender_id === theirs.sender_id)
  check(`${who}: their OWN message's read flag did not move`, own.is_read === mine.is_read, `is_read ${own.is_read}`)
  check(`${who}: the page's mark-read PATCH was accepted (not 401/403)`, patches.length > 0 && patches.every(s => s >= 200 && s < 300), patches.join(','))
  check(`${who}: /api/app/me/unread fell by exactly 1`, typeof u0 === 'number' && u1 === u0 - 1, `${u0} -> ${u1}`)
  await ctx.close()
}

try {
  await openAs('candidate', cand, E, C)
  const Cnow = await row(C.id)
  await openAs('employer', emp, { ...C, ...Cnow, is_read: false, content: C.content, sender_id: C.sender_id }, { ...E, is_read: true })
} finally {
  await browser.close()
  await fetch(`${SB}/rest/v1/messages?conversation_id=eq.${conv.id}`, { method: 'DELETE', headers: SR })
  await fetch(`${SB}/rest/v1/conversations?id=eq.${conv.id}`, { method: 'DELETE', headers: SR })
  check('teardown: the drive conversation and its messages are gone', (await count(`conversations?id=eq.${conv.id}`)) === 0 && (await count(`messages?conversation_id=eq.${conv.id}`)) === 0)
  const after = await census()
  console.log(`census after:  ${JSON.stringify(after)}`)
  check('census after = census before', JSON.stringify(after) === JSON.stringify(before))
}
console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
