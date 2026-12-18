// PROVE THAT COMPANY AUTO-FILL REFUSES A CALLER WHO IS NOT SIGNED IN, AND
// STILL WORKS FOR ONE WHO IS — BY BOTH ROUTES.
//
//   node scripts/prove-company-scrape-signin.mjs <base-url>
//
// No default target: pass the deployment (or http://localhost:PORT).
// Signs in only as Thrive Test Employer (pauldavies.gbr+employer@), password
// from TEST_EMPLOYER_PASSWORD. Writes nothing to the database. Each successful
// import spends one Firecrawl credit and one small Anthropic request; the
// refusals spend nothing, and that is asserted from Firecrawl's own balance.
//
// The pair is the claim: "anonymous is refused" alone passes on a route that
// refuses EVERYBODY, which would break the feature for real employers.

import fs from 'node:fs'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'

const base = process.argv[2]
if (!base) {
  console.error('SKIP: pass the base URL to test, e.g. http://localhost:3107')
  process.exit(2)
}

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
    .filter(l => /^[A-Z_]+=/.test(l))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')] })
)
const EMAIL = 'pauldavies.gbr+employer@gmail.com'
const PASSWORD = env.TEST_EMPLOYER_PASSWORD
const TARGET = 'https://www.goldenkeys.co.uk/'
const headers = env.VERCEL_AUTOMATION_BYPASS_SECRET && !base.includes('localhost')
  ? { 'x-vercel-protection-bypass': env.VERCEL_AUTOMATION_BYPASS_SECRET }
  : {}

let failures = 0
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  — ' + detail : ''}`)
  if (!ok) failures++
}

async function credits() {
  const r = await fetch('https://api.firecrawl.dev/v2/team/credit-usage', {
    headers: { Authorization: `Bearer ${env.FIRECRAWL_API_KEY}` },
  })
  const j = await r.json()
  return j?.data?.remainingCredits
}

async function post(extraHeaders = {}) {
  const r = await fetch(`${base}/api/company/scrape`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers, ...extraHeaders },
    body: JSON.stringify({ url: TARGET }),
  })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, j }
}

// ── 1. Refusals, and that they cost nothing ──────────────────────────────
const before = await credits()
const anon = await post()
check(anon.status === 401, 'no session, no token: refused', `status ${anon.status}`)
const junk = await post({ Authorization: 'Bearer not-a-real-token' })
check(junk.status === 401, 'made-up bearer token: refused', `status ${junk.status}`)
const afterRefusals = await credits()
check(typeof before === 'number' && before === afterRefusals,
  'refusals spent no Firecrawl credits', `${before} -> ${afterRefusals}`)

// ── 2. Signed in by bearer token ─────────────────────────────────────────
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
const { data: signIn, error: signInErr } = await sb.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
check(!signInErr && !!signIn?.session, 'fixture signs in through the auth API')
if (signIn?.session) {
  const tok = await post({ Authorization: `Bearer ${signIn.session.access_token}` })
  check(tok.status === 200 && !!tok.j?.data?.companyName,
    'bearer token only: imports', `status ${tok.status}, company ${JSON.stringify(tok.j?.data?.companyName ?? null)}`)
}

// ── 3. Signed in through the real page: cookie only, then the button ─────
const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ extraHTTPHeaders: headers })
  const page = await ctx.newPage()
  // Signed in here rather than through scripts/lib/browser-sign-in.mjs: that
  // helper fills the fields at domcontentloaded, and on a cold dev server React
  // has not hydrated yet, so hydration empties them, the form submits blank and
  // the drive times out on /login looking like a broken sign-in. Seen twice on
  // 18 Dec 2026 against localhost. Wait for the network to settle, then fill.
  await page.goto(`${base}/login`, { waitUntil: 'networkidle', timeout: 120000 })
  await page.fill('#login-email', EMAIL)
  await page.fill('#login-password', PASSWORD)
  const form = page.locator('form').filter({ has: page.locator('#login-email') })
  await form.locator('button[type="submit"]').first().click()
  await page.waitForURL(u => !/\/login|\/register/.test(u.toString()), { timeout: 120000 })
  const landed = page.url()
  check(!landed.includes('/login'), 'browser sign-in arrived', landed.replace(base, ''))

  await page.goto(`${base}/settings/company`, { waitUntil: 'domcontentloaded' })

  // Cookie only: a fetch from the page with NO Authorization header.
  const cookieOnly = await page.evaluate(async (target) => {
    const r = await fetch('/api/company/scrape', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: target }),
    })
    const j = await r.json().catch(() => ({}))
    return { status: r.status, company: j?.data?.companyName ?? null }
  }, TARGET)
  check(cookieOnly.status === 200 && !!cookieOnly.company,
    'session cookie only, no token: imports', `status ${cookieOnly.status}, company ${JSON.stringify(cookieOnly.company)}`)

  // The button a person presses — watch the request it actually sends.
  const input = page.locator('input[placeholder="https://yourcompany.com"]')
  await input.waitFor({ timeout: 30000 })
  await input.fill(TARGET)
  const respPromise = page.waitForResponse(r => r.url().includes('/api/company/scrape'), { timeout: 90000 })
  await page.getByRole('button', { name: 'Auto-fill', exact: true }).click()
  const resp = await respPromise
  const sentAuth = !!resp.request().headers()['authorization']
  check(resp.status() === 200, 'the page’s own Import button: imports', `status ${resp.status()}`)
  check(sentAuth, 'the page sends the bearer token as well (second route)')
} finally {
  await browser.close()
}

const afterAll = await credits()
console.log(`\nFirecrawl credits: ${before} before, ${afterAll} after`)
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exitCode = failures ? 1 : 0
