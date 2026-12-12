// ADMIN ROUND 7 — THE CHECK AFTER MERGE, ON PRODUCTION. Test accounts only.
//
//   npx tsx scripts/check-admin-delivery-production.ts <production-url>
//
// It writes nothing and sends nothing. Production's only admin is Paul's own
// account, which is never driven, so the live /admin/delivery cannot be opened
// here. What CAN be established, and how:
//
//   · The redirect: /admin/emails?view=refused answers with a redirect whose
//     Location is /admin/delivery?view=refused (the route's own header, not
//     wherever a browser comes to rest). Read over HTTP.
//   · The header and view counts: computed from production's rows with the
//     SAME functions the two APIs use (loadDeliveryPeople, fetchAll, emailFacts,
//     inEmailView, pushResult, inPushView). Then checked against a DIRECT,
//     uncapped count of each table (PostgREST count=exact): the views must
//     partition every row, the pass must have seen every row, and it must
//     include rows after 10 Nov 2026 (the old 1,000-row cap stopped there).
//   · The gate: DRIVEN in a browser, signed out and as the non-admin test
//     candidate, on /admin/delivery; and both APIs, list and panel, with no
//     token and with the non-admin token, all 403.
//   · Census before = census after: email_log, push_log, notifications.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadDeliveryPeople } from '../lib/adminDeliveryData'
import { fetchAll } from '../lib/adminData'
import { EMAIL_VIEWS, PUSH_VIEWS, emailFacts, inEmailView, pushResult, inPushView } from '../lib/adminDelivery'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the production URL: npx tsx scripts/check-admin-delivery-production.ts <url>'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, CPASS = env.TEST_ACCOUNT_PASSWORD
for (const [k, v] of Object.entries({ SB, SR, ANON, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const NONADMIN = 'pauldavies.gbr+candidate@gmail.com'
const CAP_DAY = '2026-11-10T23:59:59Z'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(92) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string, col: string) => ((await (await fetch(`${SB}/rest/v1/${table}?select=${col}&order=${col}.desc&limit=1`, { headers: H })).json())[0] || {})[col] || null
const census = async () => ({
  emails: await countOf('email_log'), emailNewest: await newest('email_log', 'created_at'),
  pushes: await countOf('push_log'), pushNewest: await newest('push_log', 'created_at'),
  notifications: await countOf('notifications'), notifNewest: await newest('notifications', 'created_at'),
})

async function main() {
const before = await census()
note(`census before: ${JSON.stringify(before)}`)
check('census numbers all came back (none NaN)', Object.values(before).every(v => typeof v !== 'number' || Number.isFinite(v)))

// ── the redirect, read from the route's own Location header ──
{
  const r = await fetch(`${BASE}/admin/emails?view=refused`, { redirect: 'manual' })
  const loc = r.headers.get('location') || ''
  const target = loc ? new URL(loc, BASE) : null
  note(`/admin/emails?view=refused → HTTP ${r.status}, Location ${loc || '(none)'}`)
  check('/admin/emails?view=refused redirects to /admin/delivery?view=refused',
    r.status >= 300 && r.status < 400 && !!target && target.pathname === '/admin/delivery' && target.searchParams.get('view') === 'refused')
}

// ── what the page would show, from the APIs' own rules, against a direct count ──
{
  const db = createClient(SB, SR, { auth: { persistSession: false } })
  const people = await loadDeliveryPeople(db)
  const emailRows = await fetchAll<{ id: string; recipient: string; email_type: string; success: boolean; created_at: string }>(db, 'email_log', 'id, recipient, email_type, success, created_at')
  const pushRows = await fetchAll<{ id: string; user_id: string | null; success: boolean; outcome: string; created_at: string }>(db, 'push_log', 'id, user_id, success, outcome, created_at')

  // Email: the route's load() and summary, line for line.
  const ef = new Map(emailRows.map(r => { const p = people.byEmail(r.recipient); return [r.id, emailFacts(r, p?.kind ?? null, !!p && p.test)] as const }))
  const ecounts = Object.fromEntries(EMAIL_VIEWS.map(v => [v, emailRows.filter(r => inEmailView(ef.get(r.id)!, v)).length]))
  const eall = emailRows.filter(r => inEmailView(ef.get(r.id)!, 'all'))
  const esum = { emails: eall.length, accepted: eall.filter(r => r.success).length, refused: eall.filter(r => !r.success).length, people: new Set(eall.map(r => r.recipient.trim().toLowerCase())).size }
  const eDirect = before.emails
  const eNewest = emailRows.reduce((m, r) => (r.created_at > m ? r.created_at : m), '')
  const eFirst = emailRows.reduce((m, r) => (!m || r.created_at < m ? r.created_at : m), '')
  note(`email header: ${JSON.stringify(esum)} · first ${eFirst} · newest ${eNewest}`)
  note(`email views: ${JSON.stringify(ecounts)} · direct uncapped count of email_log: ${eDirect}`)
  check('email: the pass saw every row (rows read = direct count)', emailRows.length === eDirect, `${emailRows.length} vs ${eDirect}`)
  check('email: All + To Thrive + Test accounts = every row (each row in exactly one)', ecounts.all + ecounts.thrive + ecounts.test === eDirect, `${ecounts.all}+${ecounts.thrive}+${ecounts.test}`)
  check('email: header emails = the All view, accepted + refused = emails', esum.emails === ecounts.all && esum.accepted + esum.refused === esum.emails)
  check('email: Refused view = header refused', ecounts.refused === esum.refused, `${ecounts.refused}`)
  check('email: Candidates + Employers <= All (no Unknown left out of the sum by accident)', ecounts.candidates + ecounts.employers <= ecounts.all)
  check('email: the rows counted include sends after 10 Nov 2026', eall.some(r => r.created_at > CAP_DAY), `newest in All ${eall.reduce((m, r) => (r.created_at > m ? r.created_at : m), '')}`)
  check('email: more than 1,000 rows counted (the old cap is gone)', emailRows.length > 1000, `${emailRows.length}`)
  const eAfterCap = await countOf(`email_log?created_at=gt.${CAP_DAY}`)
  check('email: rows after 10 Nov in the pass = direct count of them', emailRows.filter(r => r.created_at > CAP_DAY).length === eAfterCap, `${eAfterCap}`)

  // Push: the route's load() and summary, line for line.
  const pf = new Map(pushRows.map(r => [r.id, { test: people.test.has(r.user_id as string), result: pushResult(r.outcome, r.success) }] as const))
  const pcounts = Object.fromEntries(PUSH_VIEWS.map(v => [v, pushRows.filter(r => inPushView(pf.get(r.id)!, v)).length]))
  const pall = pushRows.filter(r => inPushView(pf.get(r.id)!, 'all'))
  const psum = { pushes: pall.length, delivered: pall.filter(r => pf.get(r.id)!.result === 'delivered').length, people: new Set(pall.map(r => r.user_id).filter(Boolean)).size }
  const pDirect = before.pushes
  note(`push header: ${JSON.stringify(psum)}`)
  note(`push views: ${JSON.stringify(pcounts)} · direct uncapped count of push_log: ${pDirect}`)
  check('push: the pass saw every row (rows read = direct count)', pushRows.length === pDirect, `${pushRows.length} vs ${pDirect}`)
  check('push: All + Test accounts = every row', pcounts.all + pcounts.test === pDirect, `${pcounts.all}+${pcounts.test}`)
  check('push: Delivered + No device + Refused = All', pcounts.delivered + pcounts.nodevice + pcounts.refused === pcounts.all)
  check('push: header pushes = All, header delivered = Delivered view', psum.pushes === pcounts.all && psum.delivered === pcounts.delivered)
  const pAfterCap = await countOf(`push_log?created_at=gt.${CAP_DAY}`)
  check('push: rows after 10 Nov in the pass = direct count of them', pushRows.filter(r => r.created_at > CAP_DAY).length === pAfterCap, `${pAfterCap}`)
}

// ── the gate, driven ──
{
  const browser = await chromium.launch()
  try {
  for (const [label, email] of [['signed out', null], ['non-admin (Drive Test)', NONADMIN]] as const) {
    const cx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const pg = await cx.newPage()
    const apiCalls: string[] = []
    pg.on('response', r => { if (/\/api\/admin\/(emails|push)/.test(r.url())) apiCalls.push(String(r.status())) })
    if (email) {
      await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await pg.waitForSelector('#login-email', { timeout: 60000 })
      await pg.fill('#login-email', email); await pg.fill('#login-password', CPASS); await pg.press('#login-password', 'Enter')
      await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
    }
    await pg.goto(`${BASE}/admin/delivery?view=refused`, { waitUntil: 'domcontentloaded' })
    await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
    await pg.waitForTimeout(1500)
    const t = await pg.evaluate(() => document.body.innerText)
    note(`${label}: landed on ${new URL(pg.url()).pathname}`)
    check(`${label}: the gate refuses /admin/delivery`, /must be logged in as an admin|does not have admin access/.test(t))
    check(`${label}: no counts and no rows on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="result"]').count()))
    check(`${label}: the page got no data from either delivery API`, apiCalls.every(s => s === '401' || s === '403'), apiCalls.join(',') || 'not asked')
    await cx.close()
  }
  } finally {
    await browser.close()
  }
}

// ── both APIs, list and panel, with no token and with the non-admin token ──
{
  const tr = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: NONADMIN, password: CPASS }) })
  const nonTok = (await tr.json()).access_token as string | undefined
  check('the non-admin test token was issued', !!nonTok)
  const someId = '00000000-0000-0000-0000-000000000001'
  for (const api of ['emails', 'push']) {
    for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
      const l = await fetch(`${BASE}/api/admin/${api}?view=all`, { headers: { ...hdr } })
      const lt = await l.text()
      check(`/api/admin/${api} list, ${label}: 403 and no rows or counts`, l.status === 403 && !lt.includes('"rows"') && !lt.includes('"counts"'), `HTTP ${l.status}`)
      const d = await fetch(`${BASE}/api/admin/${api}?id=${someId}`, { headers: { ...hdr } })
      check(`/api/admin/${api} panel, ${label}: 403`, d.status === 403, `HTTP ${d.status}`)
    }
  }
}

const after = await census()
note(`census after:  ${JSON.stringify(after)}`)
check('nothing sent: email_log and push_log unchanged (count and newest row)', after.emails === before.emails && after.emailNewest === before.emailNewest && after.pushes === before.pushes && after.pushNewest === before.pushNewest,
  `email_log ${before.emails}→${after.emails} · push_log ${before.pushes}→${after.pushes}`)
check('no notification written', after.notifications === before.notifications && after.notifNewest === before.notifNewest, `notifications ${before.notifications}→${after.notifications}`)

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL the check ran to the end   ' + (e?.message || e)); process.exitCode = 1 })
