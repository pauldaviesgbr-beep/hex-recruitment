// "RESPOND TO THIS REVIEW" REALLY SAVES — driven, on a test employer and a test review.
//
//   node scripts/drive-review-respond.mjs <deployment-url>
//
// Before the fix the reply was a browser UPDATE that the table's rules matched
// to no row: success came back and nothing was stored. It now goes through
// POST /api/reviews/respond, which checks ownership and writes with the server
// key. This drive proves it from THE ROW, not the screen.
//
// WHAT IT WRITES. One review by Drive Test (candidate fixture) of Thrive Test
// Employer (the employer fixture's own company), made with the service role so
// nothing notifies; the reply the employer fixture posts through the real page.
// The review is deleted by id at the end; the fixtures' review census must
// match the start.
import { createRequire } from 'node:module'
import { loadEnv, sessionFor } from './lib/rls-probe.mjs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the deployment to drive: node scripts/drive-review-respond.mjs <url>'); process.exit(2) }
const env = loadEnv()
for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'TEST_EMPLOYER_PASSWORD']) if (!env[k]) { console.log('SKIP  missing ' + k); process.exit(2) }
const SB = env.NEXT_PUBLIC_SUPABASE_URL
const SR = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }
const BYP = env.VERCEL_AUTOMATION_BYPASS_SECRET ? { 'x-vercel-protection-bypass': env.VERCEL_AUTOMATION_BYPASS_SECRET } : {}
const COMPANY = 'Thrive Test Employer'
const RUN = `drive-respond-${Date.now().toString(36)}`

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(76) + detail) }
const sr = async (path, init = {}) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...SR, ...(init.headers || {}) } })
  const t = await r.text(); if (!r.ok) throw new Error(`service ${path.split('?')[0]} -> ${r.status} ${t.slice(0, 120)}`)
  return t ? JSON.parse(t) : null
}
const count = async (path) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...SR, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])

const emp = await sessionFor(env, 'pauldavies.gbr+employer@gmail.com')
const cand = await sessionFor(env, 'pauldavies.gbr+candidate@gmail.com')
const census = async () => ({ reviews: await count(`company_reviews?reviewer_id=in.(${emp.userId},${cand.userId})`), all: await count('company_reviews') })
const before = await census()
console.log(`run ${RUN} · census before ${JSON.stringify(before)}`)
if (before.reviews !== 0) { console.log('STOP  the fixtures already have reviews'); process.exit(1) }

const [R] = await sr('company_reviews', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
  reviewer_id: cand.userId, company_name: COMPANY, employer_id: emp.userId, overall_rating: 4,
  pros: `${RUN} the team was kind`, cons: `${RUN} long shifts`, job_title: 'Commis chef', employment_status: 'former',
}) })
const REPLY = `${RUN} Thank you for the review.`
const api = (token, body) => fetch(`${BASE}/api/reviews/respond`, { method: 'POST', headers: { ...BYP, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })

const browser = await chromium.launch()
try {
  console.log('\nrefusals before anyone replies')
  check('no token: 401', (await api(null, { reviewId: R.id, text: 'x' })).status === 401)
  check('the reviewer (not the company) replies: 403', (await api(cand.token, { reviewId: R.id, text: 'x' })).status === 403)
  check('row still has no reply after both refusals', (await sr(`company_reviews?select=employer_response&id=eq.${R.id}`))[0].employer_response === null)

  console.log('\nthe employer replies through the real page')
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', 'pauldavies.gbr+employer@gmail.com')
  await page.fill('#login-password', env.TEST_EMPLOYER_PASSWORD)
  await page.press('#login-password', 'Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  await page.goto(`${BASE}/company/${encodeURIComponent(COMPANY)}`, { waitUntil: 'domcontentloaded' })
  // Settled = this run's review text is on the page (absent while loading).
  await page.waitForFunction(r => document.body.innerText.includes(r), `${RUN} the team was kind`, { timeout: 60000 })
  const respondBtn = page.getByRole('button', { name: 'Respond to this review' })
  check('the owner sees "Respond to this review"', await respondBtn.count() === 1, `${await respondBtn.count()}`)
  await respondBtn.click()
  await page.fill('textarea[placeholder="Write a public response to this review…"]', REPLY)
  const resp = page.waitForResponse(r => new URL(r.url()).pathname === '/api/reviews/respond', { timeout: 30000 })
  await page.getByRole('button', { name: 'Post response' }).click()
  const r1 = await resp
  check('the page posted to the reply route and got 200', r1.status() === 200, `http ${r1.status()}`)
  const row = (await sr(`company_reviews?select=employer_response,employer_response_at,pros,cons&id=eq.${R.id}`))[0]
  check('THE ROW holds the reply (state, not screen)', row.employer_response === REPLY, JSON.stringify(row.employer_response))
  check('the row has a reply date', !!row.employer_response_at, String(row.employer_response_at))
  check('the review\'s own words are untouched', row.pros === R.pros && row.cons === R.cons)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(r => document.body.innerText.includes(r), REPLY, { timeout: 60000 })
  // The label is CSS-uppercased, and innerText returns the RENDERED case, so compare case-insensitively.
  check('after a reload the page shows "Company response" with the reply', (await page.locator('body').innerText()).toLowerCase().includes('company response'))

  console.log('\nafter the reply')
  check('a second reply by the owner: 409, nothing overwritten', (await api(emp.token, { reviewId: R.id, text: 'second' })).status === 409
    && (await sr(`company_reviews?select=employer_response&id=eq.${R.id}`))[0].employer_response === REPLY)
  await ctx.close()
} finally {
  await browser.close()
  await fetch(`${SB}/rest/v1/company_reviews?id=eq.${R.id}`, { method: 'DELETE', headers: SR })
  check('teardown: the test review is gone', await count(`company_reviews?id=eq.${R.id}`) === 0)
  const after = await census()
  console.log(`census after  ${JSON.stringify(after)}`)
  check('census after = census before', JSON.stringify(after) === JSON.stringify(before))
}
console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
