// THE APPLICATIONS/JOBS JOIN HOTFIX, CHECKED ON A DEPLOYMENT. Test accounts only, writes nothing.
//
//   npx tsx scripts/check-applications-embed.ts <base-url>
//
// Each question has a different answer before and after the fix:
//   · /applications as the test candidate: "You haven't applied to any jobs
//     yet" and a 300 from the database before; their applications and a 200
//     after. DRIVEN in a browser.
//   · /api/app/me/applications with the test candidate's token: 503 before;
//     200 and the same number of applications as a direct count after.
//   · /api/notifications/notify, asked by the test CANDIDATE to send an
//     employer's event about their own application: 404 "Application not
//     found" before (the lookup was refused); 403 "You do not manage this
//     application" after. The 403 comes before any insert, so nothing is written.
//   · Census before = after: notifications, email_log, push_log.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  usage: npx tsx scripts/check-applications-embed.ts <base-url>'); process.exit(2) }
const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, CPASS = env.TEST_ACCOUNT_PASSWORD
for (const [k, v] of Object.entries({ SB, SR, ANON, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const BYP: Record<string, string> = /thrivecareer\.co\.uk/.test(BASE) ? {} : { 'x-vercel-protection-bypass': env.VERCEL_AUTOMATION_BYPASS_SECRET || '' }
const CANDIDATE = 'pauldavies.gbr+candidate@gmail.com'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(92) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (t: string) => ((await (await fetch(`${SB}/rest/v1/${t}?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json())[0] || {}).created_at || null
const census = async () => ({ notifications: await countOf('notifications'), notifNewest: await newest('notifications'), emails: await countOf('email_log'), emailNewest: await newest('email_log'), pushes: await countOf('push_log') })

async function main() {
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const tr = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: CANDIDATE, password: CPASS }) })
  const tok = await tr.json()
  const token = tok.access_token as string, uid = tok.user?.id as string
  check('the test candidate signed in (auth API)', !!token && !!uid)
  const own = await countOf(`job_applications?candidate_id=eq.${uid}`)
  const { id: someApp } = ((await (await fetch(`${SB}/rest/v1/job_applications?candidate_id=eq.${uid}&select=id&limit=1`, { headers: H })).json())[0] || {})
  note(`the test candidate's applications, counted directly: ${own}`)

  // ── the app's applications API ──
  {
    const r = await fetch(`${BASE}/api/app/me/applications`, { headers: { ...BYP, authorization: `Bearer ${token}` } })
    const body = await r.json().catch(() => ({}))
    const n = Array.isArray(body) ? body.length : Array.isArray(body?.applications) ? body.applications.length : null
    note(`/api/app/me/applications → HTTP ${r.status}, ${n} applications`)
    check('the app\'s applications API answers 200 with every application (was 503)', r.status === 200 && n === own, `${n} vs ${own}`)
  }

  // ── the notify route's lookup ──
  {
    const r = await fetch(`${BASE}/api/notifications/notify`, {
      method: 'POST', headers: { ...BYP, 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ event: 'status_changed', applicationId: someApp, extra: { status: 'shortlisted' } }),
    })
    const body = await r.json().catch(() => ({}))
    note(`notify, a candidate sending an employer's event about their own application → HTTP ${r.status} ${JSON.stringify(body)}`)
    check('the notify route finds the application and refuses the wrong sender (403, was 404 "Application not found")', r.status === 403 && body?.reason === 'not_entitled')
  }

  // ── the candidate's My applications page, driven ──
  {
    const browser = await chromium.launch()
    try {
      const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })).newPage()
      p.setDefaultNavigationTimeout(90000)
      const rest: number[] = []
      p.on('response', r => { if (r.url().includes('/rest/v1/job_applications') && r.request().method() === 'GET') rest.push(r.status()) })
      await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await p.waitForSelector('#login-email', { timeout: 60000 })
      await p.fill('#login-email', CANDIDATE); await p.fill('#login-password', CPASS); await p.press('#login-password', 'Enter')
      await p.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
      await p.goto(`${BASE}/applications`, { waitUntil: 'domcontentloaded' })
      // Settled = either the empty state or at least one application is on the page.
      await p.waitForFunction(() => { const t = document.querySelector('main')?.innerText || ''; return /haven't applied/.test(t) || /Head Chef|Chef de Partie|Restaurant General Manager/.test(t) }, null, { timeout: 60000 })
      const t = await p.evaluate(() => document.querySelector('main')?.innerText || '')
      note(`job_applications requests from the page: ${rest.join(',')}`)
      check('My applications lists the candidate\'s applications (was "You haven\'t applied to any jobs yet")', !/haven't applied/.test(t) && /Head Chef/.test(t) && /Restaurant General Manager/.test(t) && /Chef de Partie/.test(t))
      check('the page\'s request to the database was accepted (200, was 300)', rest.length > 0 && rest.every(s => s === 200), rest.join(','))
      await p.screenshot({ path: `C:/Users/pauld/Downloads/build-check-interview-self-schedule/screenshots/hotfix-applications-${/thrivecareer/.test(BASE) ? 'production' : 'preview'}.png` })
    } finally { await browser.close() }
  }

  const after = await census()
  note(`census after:  ${JSON.stringify(after)}`)
  check('nothing written: notifications, email_log and push_log unchanged', JSON.stringify(after) === JSON.stringify(before))
  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL the check ran to the end   ' + (e?.message || e)); process.exitCode = 1 })
