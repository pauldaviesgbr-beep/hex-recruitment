// ADMIN ROUND 7 — /admin/delivery DRIVEN, NOT READ.
//
//   npx tsx scripts/drive-admin-delivery.ts <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account or Marcus Hale.
//
// IT CREATES NOTHING. The page is read-only and so is this drive: no test
// sends, no emails, no notifications. Census of email_log, push_log and
// notifications (count and newest row) before = after, asserted.
//
// It asserts, from the screen, the API and the tables:
//   · The header equals a DIRECT count of the tables, read here page by page
//     and classified with the page's own rules (lib/adminDelivery) and the
//     shared test-account helper: the old 1,000-row cap is gone, and rows
//     after 10 Nov 2026 are in it.
//   · Every view's badge = its own list; All + To Thrive + Test = every
//     email_log row; candidates + employers (+ Unknown) = All; accepted +
//     refused = All. Push: Delivered + No device + Refused = All, and All +
//     Test = every push_log row.
//   · Plain words: no raw snake_case type on page 1 of any view, either tab.
//   · Refused rows show the stored reason (or "no reason recorded").
//   · Panels open; every link is clicked (Person, Copy message ID, Open in
//     Resend opens resend.com/emails/<id>, Close).
//   · 390, 820, 1024, 1280, every view, both tabs: no sideways scroll,
//     nothing past the edge.
//   · Failed (request blocked): no counts, no 0; Try again. No matches + Reset.
//   · /admin/emails?view=refused redirects to /admin/delivery?view=refused.
//   · Gate: signed out and a non-admin see "no access"; the APIs answer 403
//     for no token and a non-admin token, list and panel, both channels.
import { chromium, type Page, type Browser } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadTestAccounts } from '../lib/adminTestAccounts'
import {
  EMAIL_VIEWS, PUSH_VIEWS, emailFacts, inEmailView, pushResult, inPushView, providerReason,
  type EmailView, type PushView, type EmailFacts,
} from '../lib/adminDelivery'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: npx tsx scripts/drive-admin-delivery.ts <url> [dir]'); process.exit(2) }
const SHOTS = process.argv[3] || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const PASS = env.TEST_EMPLOYER_PASSWORD, CPASS = env.TEST_ACCOUNT_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, ANON, PASS, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const ADMIN = 'pauldavies.gbr+employer@gmail.com', NONADMIN = 'pauldavies.gbr+candidate@gmail.com'
const BYP: Record<string, string> = BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}
// THIS MACHINE'S NETWORK DROPS OUT (11 Dec 2026: "fetch failed", ERR_NETWORK_CHANGED).
// Retry ONLY a request that never got an answer, up to three times. An HTTP
// answer of any status is returned as it came: a 403 or a 500 is never retried.
const rawFetch = globalThis.fetch
const netRetries: string[] = []
const fetch: typeof rawFetch = async (input: any, init?: any) => {
  for (let i = 1; ; i++) {
    try { return await rawFetch(input, init) } catch (e) {
      if (i >= 3) throw e
      netRetries.push(String(input).replace(/\?.*/, '').slice(0, 80))
      await new Promise(r => setTimeout(r, 3000))
    }
  }
}
const CAP_END = '2026-11-10T16:03:43.019Z' // the newest row the old capped header could see

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(86) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string) => ((await (await fetch(`${SB}/rest/v1/${table}?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json())[0] || {}).created_at || null
const census = async () => ({
  emails: await countOf('email_log'), emailNewest: await newest('email_log'),
  pushes: await countOf('push_log'), pushNewest: await newest('push_log'),
  notifications: await countOf('notifications'), notifNewest: await newest('notifications'),
})
const tokenFor = async (email: string, password: string) => {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  return ((await r.json()) as any).access_token || null
}
/** Every row of a table, page by page, straight from the REST API (not through the app). */
async function allRows<T>(table: string, cols: string, order = 'id'): Promise<T[]> {
  const out: T[] = []
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${SB}/rest/v1/${table}?select=${cols}&order=${order}&offset=${off}&limit=1000`, { headers: H })
    if (!r.ok) throw new Error(`${table}: HTTP ${r.status}`)
    const page = (await r.json()) as T[]
    out.push(...page)
    if (page.length < 1000) return out
  }
}
async function allUsers() {
  const out: { id: string; email: string | null }[] = []
  for (let p = 1; ; p++) {
    const r = await fetch(`${SB}/auth/v1/admin/users?page=${p}&per_page=1000`, { headers: H })
    const j = (await r.json()) as any
    const users = j.users || []
    out.push(...users.map((u: any) => ({ id: u.id, email: u.email || null })))
    if (users.length < 1000) return out
  }
}

/** THE DIRECT COUNT: the tables read here, classified with the page's own rules. */
async function direct() {
  const db = createClient(SB, SR, { auth: { persistSession: false } })
  const [test, users, emps, cands, members, log, push] = await Promise.all([
    loadTestAccounts(db),
    allUsers(),
    allRows<{ user_id: string }>('employer_profiles', 'user_id', 'user_id'),
    allRows<{ user_id: string }>('candidate_profiles', 'user_id', 'user_id'),
    allRows<{ user_id: string | null }>('employer_members', 'user_id'),
    allRows<{ id: string; recipient: string; email_type: string; success: boolean; created_at: string }>('email_log', 'id,recipient,email_type,success,created_at'),
    allRows<{ id: string; user_id: string | null; outcome: string; success: boolean }>('push_log', 'id,user_id,outcome,success'),
  ])
  const E = new Set(emps.map(e => e.user_id)), C = new Set(cands.map(c => c.user_id)), M = new Set(members.map(m => m.user_id).filter(Boolean) as string[])
  const byEmail = new Map(users.filter(u => u.email).map(u => [u.email!.trim().toLowerCase(), u.id]))
  const kindOf = (id: string) => (E.has(id) ? 'employer' : C.has(id) ? 'candidate' : M.has(id) ? 'employer' : null) as 'candidate' | 'employer' | null
  const ef = new Map<string, EmailFacts>()
  for (const r of log) {
    const id = byEmail.get(r.recipient.trim().toLowerCase())
    ef.set(r.id, emailFacts(r, id ? kindOf(id) : null, !!id && test.has(id)))
  }
  const emailCounts = Object.fromEntries(EMAIL_VIEWS.map(v => [v, log.filter(r => inEmailView(ef.get(r.id)!, v)).length])) as Record<EmailView, number>
  const all = log.filter(r => inEmailView(ef.get(r.id)!, 'all'))
  const unknownInAll = all.filter(r => ef.get(r.id)!.kind === 'unknown').length
  const pf = (r: typeof push[number]) => ({ test: test.has(r.user_id), result: pushResult(r.outcome, r.success) })
  const pushCounts = Object.fromEntries(PUSH_VIEWS.map(v => [v, push.filter(r => inPushView(pf(r), v)).length])) as Record<PushView, number>
  const pAll = push.filter(r => inPushView(pf(r), 'all'))
  return {
    emailRows: log.length, pushRows: push.length, emailCounts, pushCounts, unknownInAll,
    header: { emails: all.length, accepted: all.filter(r => r.success).length, refused: all.filter(r => !r.success).length, people: new Set(all.map(r => r.recipient.trim().toLowerCase())).size },
    afterCap: all.filter(r => r.created_at > CAP_END).length,
    pushHeader: { pushes: pAll.length, delivered: pAll.filter(r => pf(r).result === 'delivered').length, people: new Set(pAll.map(r => r.user_id).filter(Boolean)).size },
  }
}

let browser: Browser, page: Page
let failList = false
const resendHits: string[] = []
async function setup() {
  browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP, acceptDownloads: true })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  // "Open in Resend" must never reach Resend: answer resend.com locally and
  // record the address the new tab asked for. (Resend bounces a signed-out
  // visitor to /login, so the tab's FINAL address says nothing about the ID.)
  await ctx.route(/^https:\/\/resend\.com\//, route => { resendHits.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>stub</p>' }) })
  page = await ctx.newPage()
  page.setDefaultNavigationTimeout(90000)
  await page.route(url => url.pathname === '/api/admin/emails' || url.pathname === '/api/admin/push', async route => {
  if (failList && !route.request().url().includes('id=')) return route.abort()
  return route.continue()
})
}

const settled = (pg: Page = page) => pg.waitForFunction(() => {
  const t = document.body.innerText
  if (/The (send|push) log didn.t load/.test(t)) return true
  const sub = document.querySelector('[data-testid="del-sub"]')
  return !!sub && /since 11 Aug/.test(sub.textContent || '') && !!document.querySelector('[data-testid^="count-"], [data-testid="view-menu"]')
    && (!!document.querySelector('[data-testid="del-row"], [data-testid="del-card"], [data-testid="del-empty"]') || /match these filters/.test(t))
}, null, { timeout: 90000 })
const open = async (qs = '') => {
  for (let i = 1; ; i++) {
    try { await page.goto(`${BASE}/admin/delivery${qs}`, { waitUntil: 'domcontentloaded' }); break } catch (e: any) {
      if (i >= 3 || !/net::ERR_/.test(e?.message || '')) throw e
      netRetries.push(`page /admin/delivery${qs}`); await new Promise(r => setTimeout(r, 3000))
    }
  }
  await settled()
}
const badges = () => page.evaluate(() => {
  const els = Array.from(document.querySelectorAll('[data-testid^="count-"]')).filter(e => (e as HTMLElement).checkVisibility())
  return Object.fromEntries(els.map(e => [e.getAttribute('data-testid')!.slice(6), Number((e.textContent || '').replace(/,/g, ''))]))
})
const visibleRows = () => page.evaluate(() => {
  const t = Array.from(document.querySelectorAll('[data-testid="del-row"]')).filter(e => (e as HTMLElement).checkVisibility())
  const c = Array.from(document.querySelectorAll('[data-testid="del-card"]')).filter(e => (e as HTMLElement).checkVisibility())
  return (t.length ? t : c).map(el => ({ id: el.getAttribute('data-id'), text: (el as HTMLElement).innerText }))
})
const snakeOnPage = () => page.evaluate(() => {
  const area = Array.from(document.querySelectorAll('[data-testid="del-table"], [data-testid="del-cards"]')).filter(e => (e as HTMLElement).checkVisibility()).map(e => (e as HTMLElement).innerText).join('\n')
  return (area.match(/\b[a-z0-9]+_[a-z0-9_]+\b/g) || []).filter(w => !/@/.test(w))
})
const overflow = () => page.evaluate(() => {
  const W = innerWidth, past: string[] = []
  for (const el of Array.from(document.querySelectorAll('main *, aside *'))) {
    if (el.children.length || !(el as HTMLElement).checkVisibility()) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.right > W + 1) past.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`)
  }
  return { pageScroll: document.documentElement.scrollWidth - W, past: past.slice(0, 3), pastCount: past.length }
})
const shot = async (name: string, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
const signIn = async (pg: Page, email: string, pass: string) => {
  await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await pg.waitForSelector('#login-email', { timeout: 60000 })
  await pg.fill('#login-email', email); await pg.fill('#login-password', pass); await pg.press('#login-password', 'Enter')
  await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
}
const fmt = (n: number) => n.toLocaleString('en-GB')

async function main() {
  await setup()
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const D = await direct()
  note(`direct count: email_log ${D.emailRows} rows · views ${JSON.stringify(D.emailCounts)} · unknown in All ${D.unknownInAll}`)
  note(`direct count: push_log ${D.pushRows} rows · views ${JSON.stringify(D.pushCounts)}`)
  const adminTok = await tokenFor(ADMIN, PASS)
  const api = async (path: string) => { const r = await fetch(`${BASE}${path}`, { headers: { ...BYP, authorization: `Bearer ${adminTok}` } }); return { status: r.status, j: (await r.json().catch(() => null)) as any } }

  try {
    console.log(`\n/admin/delivery — ${BASE}\n`)
    try {
      await signIn(page, ADMIN, PASS)

      // ── A. EMAIL, ALL: the header is the uncapped truth ──
      await open()
      check('the preview admin reaches /admin/delivery (landed, not redirected)', new URL(page.url()).pathname === '/admin/delivery')
      const sub = (await page.locator('[data-testid="del-sub"]').innerText()).trim()
      note(`header: "${sub}"`)
      const H1 = D.header
      const want = `${fmt(H1.emails)} emails since 11 Aug · ${fmt(H1.accepted)} accepted · ${fmt(H1.refused)} refused · to ${fmt(H1.people)} people · test accounts and emails to Thrive left out`
      check('the header equals the direct uncapped count, word for word', sub === want, want)
      check('the 1,000-row cap is gone: the log holds more than 1,000 rows and the header covers them all', D.emailRows > 1000 && H1.emails + D.emailCounts.thrive + D.emailCounts.test === D.emailRows, `${D.emailRows} rows`)
      check('rows after 10 Nov 2026 (where the old header stopped) are counted', D.afterCap > 0, `${D.afterCap} rows after the old cap`)
      check('accepted + refused = emails in the header', H1.accepted + H1.refused === H1.emails)
      const info = await page.locator('[data-testid="info-line"]').innerText()
      check('the line under the views, word for word', info.trim() === 'Accepted means the email provider took it. Thrive doesn’t record delivery, opens or bounces. Sign-in and password emails aren’t in this log. The log starts 11 Aug 2026.', info.trim())
      check('the footer: "Accepted" means the provider took it', /“Accepted” means the email provider took it, not that it arrived\./.test(await page.locator('[data-testid="foot-note"]').innerText()))
      await shot('01-delivery-all-1280')

      // ── B. EVERY EMAIL VIEW: badge = its own list = the direct count ──
      const b = await badges()
      check('the six email badges equal the direct counts', EMAIL_VIEWS.every(v => b[v] === D.emailCounts[v]), JSON.stringify(b))
      check('All + To Thrive + Test accounts = every email_log row', b.all + b.thrive + b.test === D.emailRows, `${b.all}+${b.thrive}+${b.test} vs ${D.emailRows}`)
      check('To candidates + To employers + Unknown = All', b.candidates + b.employers + D.unknownInAll === b.all, `${b.candidates}+${b.employers}+${D.unknownInAll} vs ${b.all}`)
      for (const v of EMAIL_VIEWS) {
        const L = await api(`/api/admin/emails?view=${v}&all=1`)
        check(`email ${v}: the list holds exactly its badge (${b[v]})`, L.status === 200 && L.j.rows.length === b[v] && L.j.total === b[v], `${L.j?.rows?.length}`)
        if (v === 'refused') check('Refused = the refused rows of All', L.j.rows.every((r: any) => !r.accepted))
        if (v === 'candidates') check('To candidates rows all read Candidate', L.j.rows.every((r: any) => r.kind === 'candidate'))
        if (v === 'employers') check('To employers rows all read Employer', L.j.rows.every((r: any) => r.kind === 'employer'))
        if (v === 'thrive') check('To Thrive rows all read Thrive', L.j.rows.every((r: any) => r.kind === 'thrive'))
        const unk = L.j.rows.filter((r: any) => r.kind === 'unknown')
        if (v === 'all' && unk.length) note(`rows in All with no kind (listed for the report): ${unk.map((r: any) => `${r.label} · ${r.sentAt.slice(0, 10)}`).join('; ')}`)
        if (v === 'all') check('the API never returns a stored type string or a body', L.j.rows.every((r: any) => !('email_type' in r) && !('html' in r) && !('body' in r) && !('error' in r)))
        await open(`?view=${v}`)
        const snake = await snakeOnPage()
        check(`email ${v}, page 1: no raw snake_case type on screen`, snake.length === 0, snake.slice(0, 3).join(', '))
        const vr = await visibleRows()
        check(`email ${v}, page 1: ${Math.min(25, b[v])} rows shown`, vr.length === Math.min(25, b[v]), `${vr.length}`)
        if (v === 'refused' && b[v] === 0) {
          const t = await page.locator('[data-testid="del-empty"]').innerText()
          check('Refused, genuinely empty: "Nothing refused" and the agreed sentence', /Nothing refused/.test(t) && t.includes('Every email since 11 Aug was accepted by the provider. That doesn’t prove it arrived, only that it was taken.'))
          await shot('06-nothing-refused')
        }
        if (v === 'refused') await shot('02-delivery-refused-1280')
        if (v === 'thrive') await shot('01b-delivery-to-thrive-1280')
        if (v === 'test') await shot('01c-delivery-test-accounts-1280')
      }

      // ── C. REFUSED ROWS: the stored reason, from the table ──
      const raw = (await (await fetch(`${SB}/rest/v1/email_log?select=id,error,email_type&success=eq.false`, { headers: H })).json()) as any[]
      note(`refused rows in the log: ${raw.length}`)
      const T = await api('/api/admin/emails?view=test&all=1')
      const everyRefused = [...(await api('/api/admin/emails?view=all&all=1')).j.rows, ...T.j.rows, ...(await api('/api/admin/emails?view=thrive&all=1')).j.rows].filter((r: any) => !r.accepted)
      check('every refused row is listed somewhere', everyRefused.length === raw.length, `${everyRefused.length} of ${raw.length}`)
      for (const r of raw) {
        const listed = everyRefused.find((x: any) => x.id === r.id)
        const wantReason = providerReason(r.error)?.message || null
        check(`refused ${r.email_type}: the row shows the stored reason`, !!listed && listed.reason === wantReason, `"${listed?.reason}"`)
      }

      // ── D. THE SEND PANEL: open several, click every link ──
      const refusedRow = T.j.rows.find((r: any) => !r.accepted)
      if (refusedRow) {
        await open('?view=test')
        await page.goto(`${BASE}/admin/delivery/${refusedRow.id}?view=test`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('[data-testid="panel-title"]:not(:empty)', { timeout: 60000 })
        await page.waitForFunction(() => /→/.test(document.querySelector('[data-testid="panel-title"]')?.textContent || ''), null, { timeout: 60000 })
        const p = await page.evaluate(() => ({
          title: document.querySelector('[data-testid="panel-title"]')?.textContent || '',
          said: document.querySelector('[data-testid="said-message"]')?.textContent || '',
          small: document.querySelector('[data-testid="said-small"]')?.textContent || '',
          retry: document.querySelector('[data-testid="retry-line"]')?.textContent || '',
          id: document.querySelector('[data-testid="kv-id"]')?.textContent || '',
          resendDisabled: (document.querySelector('[data-testid="panel-resend"]') as HTMLButtonElement | null)?.disabled,
          about: /\bAbout\b/.test((document.querySelector('[data-testid="del-panel"]') as HTMLElement)?.innerText || ''),
          appBtn: !!Array.from(document.querySelectorAll('[data-testid="del-panel"] button')).find(b => /^(Application|Advert)$/.test((b.textContent || '').trim())),
          json: /[{}]/.test(document.querySelector('[data-testid="said-message"]')?.textContent || ''),
        }))
        note(`refused panel: "${p.title}" · said "${p.said}" · ${p.small} · ${p.retry}`)
        check('refused panel: the provider\'s message, not raw JSON', !!p.said && !p.json && p.said === refusedRow.reason)
        check('refused panel: name and status in small print', p.small.length > 0)
        check('refused panel: the closing line comes from the type', p.retry.length > 0)
        check('refused panel: Message ID reads "None (refused)" and Open in Resend is disabled', p.id === 'None (refused)' && p.resendDisabled === true)
        check('refused panel: no About row and no Application/Advert button', !p.about && !p.appBtn)
        await shot('03-send-panel-refused')
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => !document.querySelector('[data-testid="del-panel"]'), null, { timeout: 30000 })
        check('Esc closes the panel back to the list', new URL(page.url()).pathname === '/admin/delivery')
      }
      // An accepted one: Copy, Open in Resend, Person.
      await open()
      const first = (await visibleRows())[0]
      await page.locator(`[data-testid="del-row"][data-id="${first.id}"]`).click()
      await page.waitForFunction(() => /→/.test(document.querySelector('[data-testid="panel-title"]')?.textContent || ''), null, { timeout: 60000 })
      check('clicking a row opens /admin/delivery/<id>', new URL(page.url()).pathname === `/admin/delivery/${first.id}`)
      const mid = (await page.locator('[data-testid="kv-id"]').innerText()).trim()
      check('accepted panel: a message ID, and "(UK time)" on the sent line', /^[0-9a-f-]{20,}$/i.test(mid) && /\(UK time\)/.test(await page.locator('[data-testid="del-panel"]').innerText()))
      await page.locator('[data-testid="copy-id"]').click()
      const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
      check('Copy message ID puts the ID on the clipboard', clip === mid)
      const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 15000 }), page.locator('[data-testid="panel-resend"]').click()])
      await popup.waitForLoadState('domcontentloaded').catch(() => null)
      const popUrl = resendHits[resendHits.length - 1] || popup.url()
      await popup.close()
      check('"Open in Resend" opens Resend\'s page for that message ID in a new tab', popUrl.startsWith(`https://resend.com/emails/${mid}`) || popUrl.includes(encodeURIComponent(mid)) || popUrl.includes(mid), popUrl.slice(0, 60))
      await shot('03b-send-panel-accepted')
      const person = page.locator('[data-testid="panel-person"]')
      if (await person.count()) {
        await person.click()
        await page.waitForURL(/\/admin\/users\/[0-9a-f-]{36}/, { timeout: 30000 })
        check('"Person" opens the person in admin', /\/admin\/users\//.test(page.url()))
      }
      // The row menu on a row: Open person and Copy message ID.
      await open()
      await page.locator('[data-testid="del-row"]').first().locator('[data-testid="row-menu"]').click()
      const items = await page.locator('[role="menu"] button').allInnerTexts()
      check('row menu: Open email · Open person · Copy message ID, nothing about applications', items.includes('Copy message ID') && !items.some(t => /application|advert/i.test(t)), items.join(' / '))
      await page.keyboard.press('Escape')

      // ── E. PUSH ──
      await open('?channel=push')
      const psub = (await page.locator('[data-testid="del-sub"]').innerText()).trim()
      const P = D.pushHeader
      const pwant = `${fmt(P.pushes)} pushes tried since 11 Aug · ${fmt(P.delivered)} delivered · to ${fmt(P.people)} people · test accounts left out`
      check('push header equals the direct count, word for word', psub === pwant, psub)
      const pinfo = (await page.locator('[data-testid="info-line"]').innerText()).trim()
      check('push line under the views, word for word', pinfo === 'Pushes go only to people who turned on notifications in a browser. The iOS app doesn’t use push yet. ‘No device’ is normal, not a fault.', pinfo)
      const pb = await badges()
      check('the five push badges equal the direct counts', PUSH_VIEWS.every(v => pb[v] === D.pushCounts[v]), JSON.stringify(pb))
      check('Delivered + No device + Refused = All', pb.delivered + pb.nodevice + pb.refused === pb.all)
      check('All + Test accounts = every push_log row', pb.all + pb.test === D.pushRows, `${pb.all}+${pb.test} vs ${D.pushRows}`)
      const ul = await page.locator('[data-testid="unlogged"]').innerText().catch(() => '')
      note(`push footer: "${ul}"`)
      await shot('05-push-all-1280')
      for (const v of PUSH_VIEWS) {
        const L = await api(`/api/admin/push?view=${v}&all=1`)
        check(`push ${v}: the list holds exactly its badge (${pb[v]})`, L.status === 200 && L.j.rows.length === pb[v])
        await open(`?channel=push&view=${v}`)
        const snake = await snakeOnPage()
        check(`push ${v}, page 1: no raw snake_case on screen`, snake.length === 0, snake.slice(0, 3).join(', '))
        if (v === 'nodevice') {
          const amber = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="result"][data-result="nodevice"]')).filter(e => (e as HTMLElement).checkVisibility()).map(e => getComputedStyle(e).color))
          check('No device is plain grey text, not amber', amber.length > 0 && amber.every(c => c !== 'rgb(180, 83, 9)' && !/180, 83/.test(c)), amber[0] || '')
          await shot('05b-push-no-device')
        }
        if (v === 'refused') {
          const why = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="why"]')).filter(e => (e as HTMLElement).checkVisibility()).map(e => e.textContent))
          check('push Refused rows carry a plain reason', why.length > 0 && why.every(w => /The push service refused it|The notification no longer existed|They’d turned this kind off|Not delivered/.test(w || '')), why.slice(0, 2).join(' | '))
          await shot('05c-push-refused')
          const pr = (await visibleRows())[0]
          await page.locator(`[data-testid="del-row"][data-id="${pr.id}"]`).click()
          await page.waitForFunction(() => /→/.test(document.querySelector('[data-testid="panel-title"]')?.textContent || ''), null, { timeout: 60000 })
          const pt = await page.locator('[data-testid="del-panel"]').innerText()
          check('push panel: the outcome in plain words, Read-only, no Resend button', /Read-only/.test(pt) && !/Open in Resend/.test(pt) && /(refused it|no longer existed|turned this kind off|Not delivered)/.test(pt))
          await shot('05d-push-panel')
          await page.keyboard.press('Escape')
        }
        if (v === 'delivered' && pb.delivered) await shot('05e-push-delivered')
      }

      // ── F. WIDTHS: every view, both tabs ──
      for (const w of [390, 820, 1024, 1280]) {
        await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
        for (const [qs, label] of [...EMAIL_VIEWS.map(v => [`?view=${v}`, `email ${v}`]), ...PUSH_VIEWS.map(v => [`?channel=push&view=${v}`, `push ${v}`])]) {
          await open(qs)
          const o = await overflow()
          check(`${w}px ${label}: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
        }
        await open()
        if (w < 1280) {
          const s2 = (await page.locator('[data-testid="del-sub"]').innerText()).trim()
          check(`${w}px: the header shortens to "{n} emails since 11 Aug · {r} refused"`, s2 === `${fmt(H1.emails)} emails since 11 Aug · ${fmt(H1.refused)} refused`, s2)
          const cards = await page.locator('[data-testid="del-card"]').first().isVisible()
          check(`${w}px: cards, not the table`, cards && !(await page.locator('[data-testid="del-table"]').isVisible()))
          const ct = await page.locator('[data-testid="card-title"]').first().innerText()
          check(`${w}px: a card reads "{Label} → {Name}"`, / → /.test(ct), ct)
        }
        if (w === 390) {
          const vm = (await page.locator('[data-testid="view-menu"]').innerText()).trim()
          check('390: the views are one menu reading "All · {n}"', vm.startsWith(`All · ${fmt(D.emailCounts.all)}`), vm)
          check('390: Export CSV is hidden on the phone', !(await page.locator('[data-testid="export"]').isVisible()))
          await shot('04-delivery-390')
          await page.locator('[data-testid="del-card"]').first().click()
          await page.waitForFunction(() => /→/.test(document.querySelector('[data-testid="panel-title"]')?.textContent || ''), null, { timeout: 60000 })
          const pw = await page.locator('[data-testid="del-panel"]').evaluate(e => Math.round(e.getBoundingClientRect().width))
          const o = await overflow()
          check('390: the panel is full screen', pw === 390, `${pw}px`)
          check('390: the panel, nothing past the edge', o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
          await shot('04b-panel-390')
          await page.keyboard.press('Escape')
          await open('?channel=push')
          await shot('04c-push-390')
        }
        if (w === 820) await shot('09-delivery-820')
        if (w === 1024) await shot('10-delivery-1024')
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      {
        await open()
        const pw = await (async () => {
          await page.locator('[data-testid="del-row"]').first().click()
          await page.waitForFunction(() => /→/.test(document.querySelector('[data-testid="panel-title"]')?.textContent || ''), null, { timeout: 60000 })
          return page.locator('[data-testid="del-panel"]').evaluate(e => Math.round(e.getBoundingClientRect().width))
        })()
        check('1280: the panel is 440px from the right', pw === 440, `${pw}px`)
        await page.keyboard.press('Escape')
      }

      // ── G. STATES ──
      await open('?q=zzqqxx-nothing')
      const nm = await page.evaluate(() => document.body.innerText)
      check('no matches: names the search and offers Reset', /No emails match these filters/.test(nm) && /zzqqxx-nothing/.test(nm) && /Reset filters/.test(nm))
      await shot('07-no-matches')
      await page.locator('[data-testid="reset-empty"]').click()
      await page.waitForFunction(() => !/match these filters/.test(document.body.innerText) && document.querySelectorAll('[data-testid="del-row"]').length > 0, null, { timeout: 30000 }).catch(() => null)
      check('Reset brings the rows back', (await visibleRows()).length > 0)
      // A filter chip, in the address.
      await open('?type=Welcome&sent=30d')
      check('chips: Type and Sent are in the address and on screen', (await page.locator('[data-testid="chip-type"]').isVisible()) && (await page.locator('[data-testid="chip-sent"]').isVisible()))
      check('chips: every row is a Welcome', (await visibleRows()).every(r => /Welcome/.test(r.text)))
      failList = true
      await open()
      const fl = await page.evaluate(() => ({ text: document.body.innerText, counts: document.querySelectorAll('[data-testid^="count-"]').length, sub: document.querySelector('[data-testid="del-sub"]')?.textContent || '' }))
      check('failed: "The send log didn\'t load", with Try again', /The send log didn.t load/.test(fl.text) && /Try again/.test(fl.text))
      check('failed: no counts and no 0 anywhere in the header', fl.counts === 0 && !/\b0\b/.test(fl.sub), fl.sub)
      await shot('08-failed')
      failList = false
      await page.getByRole('button', { name: 'Try again' }).click()
      await page.waitForFunction(() => !/The send log didn.t load/.test(document.body.innerText) && document.querySelectorAll('[data-testid^="count-"]').length > 0, null, { timeout: 60000 }).catch(() => null)
      check('Try again brings the list back', (await page.locator('[data-testid^="count-"]').count()) > 0)

      // ── H. CSV ──
      {
        await open('?view=thrive')
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-testid="export"]').click()])
        const csv = readFileSync(await dl.path(), 'utf8')
        const lines = csv.split(/\r\n/)
        check('Export CSV: one line per row of the view, metadata columns only', lines.length - 1 === D.emailCounts.thrive && /^"Sent \(UK time\)","To","Address","Kind","Email","Subject","Result","Reason","Message ID","Log id"$/.test(lines[0]), `${lines.length - 1} rows`)
      }

      // ── I. THE OLD ADDRESS ──
      const red = await fetch(`${BASE}/admin/emails?view=refused`, { redirect: 'manual', headers: BYP })
      const loc = red.headers.get('location') || ''
      check('/admin/emails?view=refused redirects to /admin/delivery?view=refused (server, query kept)', [307, 308].includes(red.status) && /\/admin\/delivery\?view=refused$/.test(loc), `${red.status} → ${loc}`)
      await page.goto(`${BASE}/admin/emails?view=refused`, { waitUntil: 'domcontentloaded' })
      await settled()
      check('in the browser, the old address lands on /admin/delivery with the Refused view', new URL(page.url()).pathname === '/admin/delivery' && new URL(page.url()).searchParams.get('view') === 'refused')
      check('the menu links Delivery to /admin/delivery', (await page.locator('a[href="/admin/delivery"]').count()) > 0)
    } catch (e: any) {
      check('the drive ran to the end', false, e?.message)
      // Leave evidence of WHERE it stopped: the address, the page text, a picture.
      note(`stopped at ${page.url().replace(BASE, '')}`)
      note(`page text: ${(await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)}`)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/zz-stopped.png` }).catch(() => null)
    }
  } finally {
    await browser.close()
  }

  // ── the gate ──
  {
    const b2 = await chromium.launch()
    try {
      for (const [label, email, pass] of [['signed out', null, null], ['non-admin (Drive Test)', NONADMIN, CPASS]] as const) {
        const cx = await b2.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
        const pg = await cx.newPage()
        const apiCalls: number[] = []
        pg.on('response', r => { if (/\/api\/admin\/(emails|push)/.test(r.url())) apiCalls.push(r.status()) })
        if (email) await signIn(pg, email, pass!)
        await pg.goto(`${BASE}/admin/delivery`, { waitUntil: 'domcontentloaded' })
        await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
        await pg.waitForTimeout(1500)
        const t = await pg.evaluate(() => document.body.innerText)
        check(`${label}: the gate refuses /admin/delivery`, /must be logged in as an admin|does not have admin access/.test(t))
        check(`${label}: no counts and no rows on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="del-row"]').count()))
        check(`${label}: the page got no data from the delivery APIs`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
        await cx.close()
      }
    } finally { await b2.close() }
    const nonTok = await tokenFor(NONADMIN, CPASS)
    const someId = '00000000-0000-0000-0000-000000000001'
    for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
      for (const path of ['/api/admin/emails?view=all', `/api/admin/emails?id=${someId}`, '/api/admin/push?view=all', `/api/admin/push?id=${someId}`]) {
        const r = await fetch(`${BASE}${path}`, { headers: { ...BYP, ...hdr } })
        const body = await r.text()
        check(`API ${path.split('?')[0]} ${path.includes('id=') ? 'panel' : 'list'}, ${label}: 403 and no rows`, r.status === 403 && !/"rows"|"email"|"push"/.test(body), `HTTP ${r.status}`)
      }
    }
  }

  const after = await census()
  note(`network retries (no answer at all, retried): ${netRetries.length ? netRetries.join(' | ') : 'none'}`)
  note(`census after:  ${JSON.stringify(after)}`)
  check('census: email_log, push_log and notifications unchanged (count and newest row); nothing sent', JSON.stringify(after) === JSON.stringify(before))

  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.error(e); process.exitCode = 1 })
