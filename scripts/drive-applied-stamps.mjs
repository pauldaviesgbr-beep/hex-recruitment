// /applied RECORDS "OPENED" — DRIVEN, AND READ BACK FROM THE DATABASE.
//
//   node scripts/drive-applied-stamps.mjs <deployment-url>
//
// No default target: this script WRITES (two throwaway adverts, two throwaway
// applications) and a script that can write must not guess where.
//
// What it proves, each from the row, never from the screen:
//   1. Loading /applied stamps viewed_at on an unopened application on the
//      employer's own advert.
//   2. Loading it again does not move that first date, and sends no update.
//   3. The guard holds at the API too: the employer's own session, sending the
//      exact update the page sends, changes nothing once a date exists.
//   4. It never stamps another employer's application — neither through the
//      page nor by sending the update straight at that row with the
//      employer's session (RLS refuses it).
//   5. Nothing tells the candidate: no notification, no email.
//   6. No other application of the employer's moved.
// Then everything it made is deleted by id and the census is asserted 0.
//
// Fixtures only: Thrive Test Employer (the employer), Thrive Demo Bistro (the
// other employer), Drive Test (the applicant). Both adverts are FILLED, so they
// are never on the board and can never reach a job alert. Opened through
// /applied?job=<id>, which shows one advert whatever its status.
//
// Positive control: run it against production (the build without the fix)
// and check 1 must go red.

import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the deployment to drive: node scripts/drive-applied-stamps.mjs <url>'); process.exit(2) }

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL
const SR = env.SUPABASE_SERVICE_ROLE_KEY
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const PASS = env.TEST_EMPLOYER_PASSWORD
const BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, ANON, PASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }

const EMPLOYER = 'dda822a2-7fc1-4d6d-b208-66e8c021630a'   // Thrive Test Employer
const OTHER = '6ac1c745-5cab-48f9-b7de-17c25f5df0ce'      // Thrive Demo Bistro
const CANDIDATE = 'e8ad7a0b-6632-4a6f-b8e7-3d7fa6db0984'  // Drive Test
const EMAIL = 'pauldavies.gbr+employer@gmail.com'
const RUN = 'Zz Applied stamp proof ' + Date.now().toString(36)
const START = new Date().toISOString()

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(64) + detail) }
const note = s => console.log('       ' + s)

async function rest(path, { method = 'GET', body, token = SR, key = SR } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let data = null; try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: r.status, data }
}
// The row absent is MISSING; an unopened row is null. (?? would turn the null into MISSING too.)
const viewedOf = async id => { const d = (await rest(`job_applications?id=eq.${id}&select=viewed_at`)).data; return Array.isArray(d) && d.length ? d[0].viewed_at : 'MISSING' }
const isDate = v => typeof v === 'string' && v !== 'MISSING' && !Number.isNaN(Date.parse(v))
const snapshot = async employer => {
  const { data: js } = await rest(`jobs?employer_id=eq.${employer}&select=id`)
  const ids = (js || []).map(j => j.id)
  if (!ids.length) return {}
  const { data } = await rest(`job_applications?job_id=in.(${ids.join(',')})&select=id,viewed_at`)
  return Object.fromEntries((data || []).map(a => [a.id, a.viewed_at]))
}

const made = { jobs: [], apps: [] }
let browser
try {
  console.log(`\n/applied stamps viewed_at — ${BASE}\n`)
  const before = await snapshot(EMPLOYER)

  // ── the throwaways ──
  const mkJob = async (employer, company, tag) => {
    const r = await rest('jobs', { method: 'POST', body: { employer_id: employer, company, title: `${RUN} ${tag}`, location: 'London', salary_min: 0, salary_max: 0, status: 'filled' } })
    if (r.status >= 300 || !r.data?.[0]?.id) throw new Error(`could not create advert ${tag}: ${r.status}`)
    made.jobs.push(r.data[0].id); return r.data[0].id
  }
  const mkApp = async (jobId, tag) => {
    const r = await rest('job_applications', { method: 'POST', body: { job_id: jobId, candidate_id: CANDIDATE, job_title: `${RUN} ${tag}`, status: 'pending', applied_at: new Date().toISOString() } })
    if (r.status >= 300 || !r.data?.[0]?.id) throw new Error(`could not create application ${tag}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`)
    made.apps.push(r.data[0].id); return r.data[0].id
  }
  const jobA = await mkJob(EMPLOYER, 'Thrive Test Employer', 'A')
  const jobB = await mkJob(OTHER, 'Thrive Demo Bistro', 'B')
  const appA = await mkApp(jobA, 'A')
  const appB = await mkApp(jobB, 'B')
  note(`made: 2 filled adverts, 2 applications (${RUN})`)
  check('both throwaway applications start unopened', (await viewedOf(appA)) === null && (await viewedOf(appB)) === null)

  // ── drive ──
  browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {} })
  const page = await ctx.newPage()
  const patches = []
  page.on('request', req => { if (req.method() === 'PATCH' && req.url().includes('/rest/v1/job_applications')) patches.push(req.url()) })

  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', EMAIL)
  await page.fill('#login-password', PASS)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  note(`signed in as Thrive Test Employer, landed on ${new URL(page.url()).pathname}`)

  const openList = async () => {
    await page.goto(`${BASE}/applied?job=${jobA}`, { waitUntil: 'domcontentloaded' })
    // SETTLED: the throwaway application's row is on the screen. False while it is missing.
    await page.waitForFunction(() => /Drive Test/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 60000 })
    note(`landed on ${new URL(page.url()).pathname}${new URL(page.url()).search}, the Drive Test row is showing`)
  }
  const pollViewed = async (id, ms) => {
    const until = Date.now() + ms
    while (Date.now() < until) { const v = await viewedOf(id); if (v) return v; await page.waitForTimeout(500) }
    return await viewedOf(id)
  }

  // 1. first load
  await openList()
  const first = await pollViewed(appA, 15000)
  check('1. first load stamps the employer\'s own unopened application', isDate(first), `viewed_at = ${first}`)
  const patchesAfterFirst = patches.length
  note(`update requests sent on the first load: ${patchesAfterFirst}`)

  // 2. second load
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => /Drive Test/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 60000 })
  await page.waitForTimeout(4000) // the stamp, when it fires, fires within a second of the row rendering (first load: see above)
  const second = await viewedOf(appA)
  check('2. a second load leaves the first date where it was', isDate(first) && second === first, `first ${first} · now ${second}`)
  check('2. and the second load sends no update at all', patches.length === patchesAfterFirst, `${patches.length - patchesAfterFirst} sent`)

  // 3 + 4. the API, with the employer's own session
  const tok = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASS }) }).then(r => r.json())
  if (!tok.access_token) throw new Error('could not get the employer session for the API checks')
  const asEmployer = (id) => rest(`job_applications?id=eq.${id}&viewed_at=is.null&select=id,viewed_at`, { method: 'PATCH', body: { viewed_at: new Date().toISOString() }, token: tok.access_token, key: ANON })
  const again = await asEmployer(appA)
  check('3. the employer\'s own update, once a date exists, changes nothing', Array.isArray(again.data) && again.data.length === 0 && (await viewedOf(appA)) === first, `${again.status}, ${JSON.stringify(again.data)}`)
  const other = await asEmployer(appB)
  check('4. the same update aimed at another employer\'s application: refused', Array.isArray(other.data) && other.data.length === 0, `${other.status}, ${JSON.stringify(other.data)}`)
  check('4. and the other employer\'s application is still unopened', (await viewedOf(appB)) === null, `viewed_at = ${await viewedOf(appB)}`)

  // 5. nothing told the candidate
  const notes = await rest(`notifications?user_id=eq.${CANDIDATE}&created_at=gte.${START}&select=id,type`)
  check('5. no notification to the candidate since the run started', Array.isArray(notes.data) && notes.data.length === 0, `${notes.data?.length ?? '?'} found`)
  const mails = await rest(`email_log?created_at=gte.${START}&recipient=ilike.*candidate*&select=id`)
  if (mails.status < 300) check('5. no email to the candidate since the run started', Array.isArray(mails.data) && mails.data.length === 0, `${mails.data?.length} found`)
  else note(`email_log not readable by that filter (${mails.status}) — checked by SQL in the report instead`)

  // 6. nothing else moved
  const after = await snapshot(EMPLOYER)
  const moved = Object.keys(before).filter(id => before[id] !== after[id])
  check('6. no other application of the employer\'s changed', moved.length === 0, `${Object.keys(before).length} checked, ${moved.length} moved`)
} catch (e) {
  bad++; console.log('  FAIL ' + (e?.message || String(e)))
} finally {
  if (browser) await browser.close().catch(() => {})
  // Teardown by the ids this run made, never by a pattern.
  for (const id of made.apps) await rest(`application_status_events?application_id=eq.${id}`, { method: 'DELETE' })
  if (made.apps.length) await rest(`job_applications?id=in.(${made.apps.join(',')})`, { method: 'DELETE' })
  if (made.jobs.length) await rest(`jobs?id=in.(${made.jobs.join(',')})`, { method: 'DELETE' })
  const leftJobs = made.jobs.length ? (await rest(`jobs?id=in.(${made.jobs.join(',')})&select=id`)).data : []
  const leftApps = made.apps.length ? (await rest(`job_applications?id=in.(${made.apps.join(',')})&select=id`)).data : []
  const leftEv = made.apps.length ? (await rest(`application_status_events?application_id=in.(${made.apps.join(',')})&select=id`)).data : []
  const census = (await rest(`jobs?title=like.${encodeURIComponent(RUN)}*&select=id`)).data
  check('teardown: everything this run made is gone (census 0)', [leftJobs, leftApps, leftEv, census].every(x => Array.isArray(x) && x.length === 0),
    `adverts ${leftJobs?.length}, applications ${leftApps?.length}, status events ${leftEv?.length}, by title ${census?.length}`)
}

console.log(bad ? `\n${bad} FAILED\n` : '\nall passed\n')
process.exitCode = bad ? 1 : 0
