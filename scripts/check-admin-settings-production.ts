// ADMIN ROUND 9 — THE CHECK AFTER MERGE, ON PRODUCTION. Test accounts only.
//
//   npx tsx --conditions=react-server scripts/check-admin-settings-production.ts <production-url>
//
// It writes nothing and sends nothing. Production's only admin is Paul's own
// account, which is never driven, so the live /admin/settings cannot be opened
// here. What CAN be established, and how:
//
//   · The email counts: READ, not driven. Production's rows put through the
//     Settings route's own steps (loadDeliveryPeople, emailFacts,
//     settingsEmailRows), then compared, label by label, with the Delivery
//     route's own filter (view, type = label, sent = 30d). Those two share
//     functions, so there is also a DIRECT count per label (PostgREST
//     count=exact on the stored types): the rows Settings counts plus the rows
//     that label has in Delivery's other views must equal it, all-time and 30d.
//   · Sectors and tags: the route's Jobs 'live' rule against a direct filter.
//   · The gate: DRIVEN in a browser, signed out and as the non-admin test
//     candidate; and all four cards over HTTP with no token, a junk token and
//     the non-admin token, all 403.
//   · Census before = census after.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadDeliveryPeople } from '../lib/adminDeliveryData'
import { loadTestAccounts } from '../lib/adminTestAccounts'
import { fetchAll } from '../lib/adminData'
import { emailFacts, emailLabel, inEmailView, withinSent } from '../lib/adminDelivery'
import { inView as inJobView, type AdminJobRow } from '../lib/adminJobs'
import { settingsEmailRows, settingsKinds, countPills, SETTINGS_CARDS } from '../lib/adminSettings'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the production URL: npx tsx --conditions=react-server scripts/check-admin-settings-production.ts <url>'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, CPASS = env.TEST_ACCOUNT_PASSWORD
for (const [k, v] of Object.entries({ SB, SR, ANON, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const NONADMIN = 'pauldavies.gbr+candidate@gmail.com'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(92) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string) => ((await (await fetch(`${SB}/rest/v1/${table}?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json())[0] || {}).created_at || null
const census = async () => ({
  jobs: await countOf('jobs'), emails: await countOf('email_log'), emailNewest: await newest('email_log'),
  pushes: await countOf('push_log'), notifications: await countOf('notifications'), notifNewest: await newest('notifications'),
  employers: await countOf('employer_profiles'), candidates: await countOf('candidate_profiles'),
})

async function main() {
const before = await census()
note(`census before: ${JSON.stringify(before)}`)
check('census numbers all came back (none NaN)', Object.values(before).every(v => typeof v !== 'number' || Number.isFinite(v)))
const db = createClient(SB, SR, { auth: { persistSession: false } })

// ── the email counts ──
{
  const now = new Date()
  const [people, log] = await Promise.all([
    loadDeliveryPeople(db),
    fetchAll<{ id: string; recipient: string; email_type: string; success: boolean; created_at: string }>(db, 'email_log', 'id, recipient, email_type, success, created_at'),
  ])
  check('every email_log row was read (rows read = direct count)', log.length === before.emails && log.length > 1000, `${log.length} vs ${before.emails}`)
  const facts = new Map(log.map(r => { const p = people.byEmail(r.recipient); return [r.id, emailFacts(r, p?.kind ?? null, !!p && p.test)] as const }))
  const rows = settingsEmailRows(log.map(r => ({ email_type: r.email_type, created_at: r.created_at, facts: facts.get(r.id)! })), now)
  const kinds = settingsKinds()
  check('one row per kind', rows.length === kinds.size && rows.length > 20, `${rows.length} rows, ${kinds.size} kinds`)
  const since = new Date(now.getTime() - 30 * 86400000).toISOString()
  const wrong: string[] = [], wrongDirect: string[] = []
  let sent = 0, sum30 = 0
  for (const row of rows) {
    // Delivery's own filter, as its route applies it for ?view=&type=&sent=30d.
    const inV = log.filter(r => inEmailView(facts.get(r.id)!, row.view) && emailLabel(r.email_type) === row.label)
    const d30 = inV.filter(r => withinSent(r.created_at, '30d', now)).length
    const dLast = inV.reduce<string | null>((m, r) => (!m || r.created_at > m ? r.created_at : m), null)
    if (d30 !== row.last30 || inV.length !== row.total || dLast !== row.lastSentAt) wrong.push(`${row.label}: settings ${row.last30}/${row.total}, delivery ${d30}/${inV.length}`)
    // The direct count knows nothing of views: what is outside this one must make up the difference.
    const out = log.filter(r => !inEmailView(facts.get(r.id)!, row.view) && emailLabel(r.email_type) === row.label)
    const q = `email_log?email_type=in.(${kinds.get(row.label)!.join(',')})`
    const all = await countOf(q), recent = await countOf(`${q}&created_at=gte.${encodeURIComponent(since)}`)
    const out30 = out.filter(r => r.created_at >= since).length
    if (row.total + out.length !== all || row.last30 + out30 !== recent) wrongDirect.push(`${row.label}: ${row.total}+${out.length} vs ${all}; 30d ${row.last30}+${out30} vs ${recent}`)
    if (row.state !== 'never') { sent++; note(`${row.label.padEnd(34)} ${String(row.last30).padStart(4)} in 30 days · ${String(row.total).padStart(4)} ever · last ${row.lastSentAt} · direct ${recent}/${all}, of which ${out30}/${out.length} outside "${row.view}" (test accounts)`) }
    sum30 += row.last30
  }
  check('some kinds have been sent (the comparison is not over nothing)', sent > 5 && sum30 > 0, `${sent} sent, ${rows.length - sent} not sent yet, ${sum30} emails in 30 days`)
  check("every row's 30-day count, total and last-sent equal Delivery's", wrong.length === 0, wrong.join(' | ') || `${rows.length} rows`)
  check('every row adds up to the direct database count, all-time and 30 days', wrongDirect.length === 0, wrongDirect.join(' | ') || `${rows.length} rows`)
}

// ── sectors and tags ──
{
  const [test, jobs] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<{ id: string; status: string | null; category: string | null; tags: string[] | null; employer_id: string | null }>(db, 'jobs', 'id, status, category, tags, employer_id'),
  ])
  const live = jobs.filter(j => inJobView(j as unknown as AdminJobRow, 'live', { isTest: test.has, owners: new Map(), stats: new Map() }))
  const direct = jobs.filter(j => j.status === 'active' && !test.has(j.employer_id))
  check('live adverts: the page rule = a direct filter', live.length === direct.length && live.length > 0, `${live.length} vs ${direct.length}`)
  const sectors = countPills(live.map(j => [j.category])), tags = countPills(live.map(j => (Array.isArray(j.tags) ? j.tags : [])))
  check('each sector and tag pill = a direct count', sectors.every(p => direct.filter(j => (j.category || '').trim() === p.name).length === p.count) && tags.every(p => direct.filter(j => (j.tags || []).some(t => t.trim() === p.name)).length === p.count),
    [...sectors, ...tags].map(p => `${p.name} ${p.count}`).join(' · '))
}

// ── the gate, driven ──
{
  const browser = await chromium.launch()
  try {
  for (const [label, email] of [['signed out', null], ['non-admin (Drive Test)', NONADMIN]] as const) {
    const cx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const pg = await cx.newPage()
    const apiCalls: string[] = []
    pg.on('response', r => { if (/\/api\/admin\/settings/.test(r.url())) apiCalls.push(String(r.status())) })
    if (email) {
      await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await pg.waitForSelector('#login-email', { timeout: 60000 })
      await pg.fill('#login-email', email); await pg.fill('#login-password', CPASS); await pg.press('#login-password', 'Enter')
      await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
    }
    await pg.goto(`${BASE}/admin/settings`, { waitUntil: 'domcontentloaded' })
    await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="card-"]'), null, { timeout: 60000 })
    await pg.waitForTimeout(1500)
    const t = await pg.evaluate(() => document.body.innerText)
    note(`${label}: landed on ${new URL(pg.url()).pathname}`)
    check(`${label}: the gate refuses /admin/settings`, /must be logged in as an admin|does not have admin access/.test(t))
    check(`${label}: no cards and no email rows on the page`, !(await pg.locator('[data-testid^="card-"]').count()) && !(await pg.locator('[data-testid="email-row"]').count()))
    check(`${label}: the page got no data from the settings API`, apiCalls.every(s => s === '401' || s === '403'), apiCalls.join(',') || 'not asked')
    await cx.close()
  }
  } finally {
    await browser.close()
  }
}

// ── the four cards, over HTTP ──
{
  const tr = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: NONADMIN, password: CPASS }) })
  const nonTok = (await tr.json()).access_token as string | undefined
  check('the non-admin test token was issued', !!nonTok)
  for (const [label, hdr] of [['no token', {}], ['junk token', { authorization: 'Bearer not-a-token' }], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
    for (const card of SETTINGS_CARDS) {
      const r = await fetch(`${BASE}/api/admin/settings?card=${card}`, { headers: { ...hdr } })
      const body = await r.text()
      check(`API ${card}, ${label}: 403 and no data`, r.status === 403 && !/"rows"|"pills"|"admins"/.test(body), `HTTP ${r.status}`)
    }
  }
}

const after = await census()
note(`census after:  ${JSON.stringify(after)}`)
check('census unchanged: jobs, emails, pushes, notifications and both profile tables', JSON.stringify(after) === JSON.stringify(before))

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL the check ran to the end   ' + (e?.message || e)); process.exitCode = 1 })
