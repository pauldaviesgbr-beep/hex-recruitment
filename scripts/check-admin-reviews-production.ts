// ADMIN ROUND 6 — THE CHECK AFTER MERGE, ON PRODUCTION. Test accounts only.
//
//   npx tsx scripts/check-admin-reviews-production.ts <production-url>
//
// It writes nothing. Production's only admin is Paul's own account, which is
// never driven, so the live /admin/reviews cannot be opened here. What CAN be
// established, and how:
//
//   · The empty state and every view reading 0: computed from production's rows
//     with the SAME functions the page and its API use (inView, isTestReview,
//     averageOf, loadTestAccounts). Read, not driven.
//   · The Overview's flagged-reviews count: the same filter the Overview route
//     runs (is_flagged rows, then the Flagged view's rule). Read, not driven.
//   · The gate: DRIVEN in a browser, signed out and as the non-admin test
//     candidate; and the API, list / panel / hide / remove / delete, with no
//     token and with the non-admin token, all 403.
//   · Delete: the admin check comes first in the route, so a non-admin "remove"
//     or "delete" is refused with 403 before the 405 can be reached. The 405
//     itself was driven on the preview with the same code.
//   · Census before = census after: reviews, moderation events, votes,
//     email_log, notifications.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadTestAccounts } from '../lib/adminTestAccounts'
import { REVIEW_VIEWS, inView, isTestReview, statusOf, averageOf } from '../lib/adminReviews'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the production URL: npx tsx scripts/check-admin-reviews-production.ts <url>'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, CPASS = env.TEST_ACCOUNT_PASSWORD
for (const [k, v] of Object.entries({ SB, SR, ANON, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const NONADMIN = 'pauldavies.gbr+candidate@gmail.com'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(84) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string, col: string) => ((await (await fetch(`${SB}/rest/v1/${table}?select=${col}&order=${col}.desc&limit=1`, { headers: H })).json())[0] || {})[col] || null
const census = async () => ({
  reviews: await countOf('company_reviews'),
  events: await countOf('review_moderation_events'),
  votes: await countOf('review_helpful_votes'),
  emails: await countOf('email_log'), emailNewest: await newest('email_log', 'created_at'),
  notifications: await countOf('notifications'), notifNewest: await newest('notifications', 'created_at'),
})

async function main() {
const before = await census()
note(`census before: ${JSON.stringify(before)}`)
check('census numbers all came back (none NaN)', Object.values(before).every(v => typeof v !== 'number' || Number.isFinite(v)))

// ── what the page would show, from the page's own rules ──
{
  const db = createClient(SB, SR, { auth: { persistSession: false } })
  const tests = await loadTestAccounts(db)
  const { data, error } = await db.from('company_reviews').select('id, reviewer_id, employer_id, company_name, overall_rating, is_flagged, hidden_at')
  check('production reviews read', !error && Array.isArray(data), error?.message || `${data?.length} rows`)
  const rows = (data || []).map(r => ({ ...r, status: statusOf(r as any), test: isTestReview(r as any, tests) }))
  const counts = Object.fromEntries(REVIEW_VIEWS.map(v => [v, rows.filter(r => inView(r, v)).length]))
  note(`views: ${JSON.stringify(counts)} · every review in the table: ${rows.length}`)
  check('every view reads 0 (so the page shows "No reviews yet" and the one empty card)', REVIEW_VIEWS.every(v => counts[v] === 0) && rows.length === 0)
  const avg = averageOf(rows)
  check('no average to show (never "0.0")', avg.avg === null && avg.from === 0, JSON.stringify(avg))
  // The Overview's query: flagged rows, then the Flagged view's rule.
  const { data: fl, error: fe } = await db.from('company_reviews').select('id, reviewer_id, employer_id, company_name, is_flagged, hidden_at').eq('is_flagged', true)
  const overviewFlagged = (fl || []).filter(r => inView({ status: statusOf(r as any), test: isTestReview(r as any, tests) }, 'flagged')).length
  check("Overview's flagged-reviews count is 0", !fe && overviewFlagged === 0, `${overviewFlagged}`)
}

// ── the gate, driven ──
{
  const browser = await chromium.launch()
  try {
  for (const [label, email] of [['signed out', null], ['non-admin (Drive Test)', NONADMIN]] as const) {
    const cx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const pg = await cx.newPage()
    const apiCalls: number[] = []
    pg.on('response', r => { if (r.url().includes('/api/admin/reviews')) apiCalls.push(r.status()) })
    if (email) {
      await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await pg.waitForSelector('#login-email', { timeout: 60000 })
      await pg.fill('#login-email', email); await pg.fill('#login-password', CPASS); await pg.press('#login-password', 'Enter')
      await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
    }
    await pg.goto(`${BASE}/admin/reviews`, { waitUntil: 'domcontentloaded' })
    await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
    await pg.waitForTimeout(1500)
    const t = await pg.evaluate(() => document.body.innerText)
    note(`${label}: landed on ${new URL(pg.url()).pathname}`)
    check(`${label}: the gate refuses /admin/reviews`, /must be logged in as an admin|does not have admin access/.test(t))
    check(`${label}: no counts and no reviews on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="rev-row"]').count()))
    check(`${label}: the page got no data from the reviews API`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
    await cx.close()
  }
  } finally {
    // A failure must not leave the browser open: it kept the process alive past its exit.
    await browser.close()
  }
}

// ── the API, with no token and with the non-admin token ──
{
  const tr = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: NONADMIN, password: CPASS }) })
  const nonTok = (await tr.json()).access_token as string | undefined
  check('the non-admin test token was issued', !!nonTok)
  const someId = '00000000-0000-0000-0000-000000000001'
  for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
    const l = await fetch(`${BASE}/api/admin/reviews?view=all`, { headers: { ...hdr } })
    check(`API list, ${label}: 403 and no rows`, l.status === 403 && !(await l.text()).includes('"rows"'), `HTTP ${l.status}`)
    const d = await fetch(`${BASE}/api/admin/reviews?reviewId=${someId}`, { headers: { ...hdr } })
    check(`API panel, ${label}: 403`, d.status === 403, `HTTP ${d.status}`)
    for (const action of ['hide', 'remove', 'delete']) {
      const p = await fetch(`${BASE}/api/admin/reviews`, { method: 'POST', headers: { ...hdr, 'content-type': 'application/json' }, body: JSON.stringify({ action, reviewId: someId, reason: 'spam' }) })
      check(`API ${action}, ${label}: refused (403, before the 405 can be reached)`, p.status === 403, `HTTP ${p.status}`)
    }
  }
}

const after = await census()
note(`census after:  ${JSON.stringify(after)}`)
check('census after = census before (reviews, history, votes)', after.reviews === before.reviews && after.events === before.events && after.votes === before.votes)
check('no email sent and no notification written', after.emails === before.emails && after.emailNewest === before.emailNewest && after.notifications === before.notifications && after.notifNewest === before.notifNewest,
  `email_log ${before.emails}→${after.emails} · notifications ${before.notifications}→${after.notifications}`)

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL the check ran to the end   ' + (e?.message || e)); process.exitCode = 1 })
