// ADMIN ROUND 8 — /admin/waitlist DRIVEN, NOT READ.
//
//   npx tsx scripts/drive-admin-waitlist.ts <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account or Marcus Hale.
//
// IT CREATES NOTHING. The page is read-only and so is this drive: no signups,
// no emails, no seat changes. Census of employer_profiles, employer_subscriptions,
// waitlist, email_log, push_log and notifications (count and newest row), and
// the seat function, before = after, asserted.
//
// It asserts, from the screen, the API and the tables:
//   · The seat count equals count_founding_spots_claimed() called directly AND
//     the homepage counter (/api/check-spots) on the same preview, read together.
//   · Founding seats view = the seat count, exactly (Paul, 13 Dec). Every view's
//     badge = its own list = a direct count with the page's own rules
//     (lib/adminWaitlist) and the shared test-account helper. left = 100 - taken.
//   · Panels open; every link is clicked (Copy email, Open in Users, Close).
//   · 390, 820, 1024, 1280, every view: no sideways scroll, nothing past the edge.
//   · Failed (request blocked): no count, no bar, no 0; Try again. No matches + Reset.
//   · Gate: signed out and a non-admin see "no access"; the API answers 403
//     for no token and a non-admin token, list and panel.
import { chromium, type Page, type Browser } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadTestAccounts } from '../lib/adminTestAccounts'
import { seatHolders, waiting, testAccounts, type EmployerFacts, type FormEntry } from '../lib/adminWaitlist'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: npx tsx scripts/drive-admin-waitlist.ts <url> [dir]'); process.exit(2) }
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
// Retry ONLY a request that never got an answer. An HTTP answer of any status is returned as it came.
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

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(86) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string, col = 'created_at') => ((await (await fetch(`${SB}/rest/v1/${table}?select=${col}&order=${col}.desc&limit=1`, { headers: H })).json())[0] || {})[col] || null
const seatFn = async () => (await (await fetch(`${SB}/rest/v1/rpc/count_founding_spots_claimed`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: '{}' })).json()) as number
const census = async () => ({
  profiles: await countOf('employer_profiles'), subs: await countOf('employer_subscriptions'), subsNewest: await newest('employer_subscriptions'),
  waitlist: await countOf('waitlist'),
  emails: await countOf('email_log'), emailNewest: await newest('email_log'),
  pushes: await countOf('push_log'), notifications: await countOf('notifications'), notifNewest: await newest('notifications'),
  seats: await seatFn(),
})
const tokenFor = async (email: string, password: string) => {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  return ((await r.json()) as any).access_token || null
}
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

/** THE DIRECT COUNT: the tables read here, classified with the page's own rules. */
async function direct() {
  const db = createClient(SB, SR, { auth: { persistSession: false } })
  const [test, profs, subs, forms, fn] = await Promise.all([
    loadTestAccounts(db),
    allRows<{ user_id: string; company_name: string | null; contact_name: string | null; approval_status: string | null; is_house: boolean | null; created_at: string }>('employer_profiles', 'user_id,company_name,contact_name,approval_status,is_house,created_at', 'user_id'),
    allRows<{ user_id: string; created_at: string }>('employer_subscriptions', 'user_id,created_at'),
    allRows<FormEntry>('waitlist', 'id,name,company,email,type,created_at'),
    seatFn(),
  ])
  const subAt = new Map(subs.map(s => [s.user_id, s.created_at]))
  const facts: EmployerFacts[] = profs.map(p => ({
    userId: p.user_id, company: p.company_name, contact: p.contact_name, email: null, approval: p.approval_status,
    test: test.has(p.user_id), house: !!p.is_house, signedUpAt: p.created_at, subscriptionAt: subAt.get(p.user_id) || null,
    lastSignInAt: null, live: 0, other: 0, applications: 0,
  }))
  return { fn, seats: seatHolders(facts), waiting: waiting(facts, forms), test: testAccounts(facts), forms: forms.length }
}

let browser: Browser, page: Page
let failList = false
async function setup() {
  browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP, acceptDownloads: true })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  page = await ctx.newPage()
  page.setDefaultNavigationTimeout(90000)
  await page.route(url => url.pathname === '/api/admin/waitlist', async route => {
    if (failList && !route.request().url().includes('id=')) return route.abort()
    return route.continue()
  })
}

// Settled = the header carries the seat line (or the failure), and the list,
// an empty state or a no-matches state has arrived. False while either is missing.
const settled = (pg: Page = page) => pg.waitForFunction(() => {
  const t = document.body.innerText
  if (/The waitlist didn.t load/.test(t)) return true
  const sub = document.querySelector('[data-testid="wl-sub"]')
  return !!sub && /founding seats taken/.test(sub.textContent || '') && !!document.querySelector('[data-testid^="count-"], [data-testid="view-menu"]')
    && (!!document.querySelector('[data-testid="wl-row"], [data-testid="wl-card"], [data-testid="wl-empty"]') || /match these filters/.test(t))
}, null, { timeout: 90000 })
const open = async (qs = '') => {
  for (let i = 1; ; i++) {
    try { await page.goto(`${BASE}/admin/waitlist${qs}`, { waitUntil: 'domcontentloaded' }); break } catch (e: any) {
      if (i >= 3 || !/net::ERR_/.test(e?.message || '')) throw e
      netRetries.push(`page /admin/waitlist${qs}`); await new Promise(r => setTimeout(r, 3000))
    }
  }
  await settled()
}
const badges = () => page.evaluate(() => {
  const els = Array.from(document.querySelectorAll('[data-testid^="count-"]')).filter(e => (e as HTMLElement).checkVisibility())
  return Object.fromEntries(els.map(e => [e.getAttribute('data-testid')!.slice(6), Number((e.textContent || '').replace(/,/g, ''))]))
})
const visibleRows = () => page.evaluate(() => {
  const t = Array.from(document.querySelectorAll('[data-testid="wl-row"]')).filter(e => (e as HTMLElement).checkVisibility())
  const c = Array.from(document.querySelectorAll('[data-testid="wl-card"]')).filter(e => (e as HTMLElement).checkVisibility())
  return (t.length ? t : c).map(el => ({ id: el.getAttribute('data-id'), text: (el as HTMLElement).innerText }))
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
const panelReady = () => page.waitForFunction(() => {
  const t = document.querySelector('[data-testid="panel-title"]')?.textContent || ''
  return t.trim().length > 1 && !!document.querySelector('[data-testid="kv-name"]')
}, null, { timeout: 60000 })

async function main() {
  await setup()
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const D = await direct()
  note(`direct: function ${D.fn} · seat holders ${D.seats.length} · waiting ${D.waiting.length} (form ${D.forms}) · test accounts ${D.test.length}`)
  check('the direct seat list equals the function, exactly (the rule and the SQL agree)', D.seats.length === D.fn, `${D.seats.length} vs ${D.fn}`)
  const adminTok = await tokenFor(ADMIN, PASS)
  const api = async (path: string) => { const r = await fetch(`${BASE}${path}`, { headers: { ...BYP, authorization: `Bearer ${adminTok}` } }); return { status: r.status, j: (await r.json().catch(() => null)) as any } }

  try {
    console.log(`\n/admin/waitlist — ${BASE}\n`)
    try {
      await signIn(page, ADMIN, PASS)

      // ── A. THE SEAT COUNT: the page, the function and the homepage counter, read together ──
      await open()
      check('the preview admin reaches /admin/waitlist (landed, not redirected)', new URL(page.url()).pathname === '/admin/waitlist')
      const [sub, spots, fnNow] = await Promise.all([
        page.locator('[data-testid="wl-sub"]').innerText().then(s => s.trim()),
        fetch(`${BASE}/api/check-spots`, { headers: BYP }).then(r => r.json() as Promise<{ spotsRemaining: number }>),
        seatFn(),
      ])
      note(`header: "${sub}" · homepage counter: ${spots.spotsRemaining} left · function: ${fnNow}`)
      const left = 100 - fnNow
      const want = `${fnNow} of 100 founding seats taken · ${left} left · ${D.waiting.length === 0 ? 'nobody waiting' : `${D.waiting.length} waiting`}`
      check('the header, word for word, from the function', sub === want, want)
      check('the page\'s seats left = the homepage counter\'s, on the same preview, read together', spots.spotsRemaining === left, `${spots.spotsRemaining} vs ${left}`)
      const card = (await page.locator('[data-testid="seats-card"]').innerText()).replace(/\s+/g, ' ').trim()
      check('the seats card: "Founding seats", "n of 100", the homepage line, no test-employer sentence, no %',
        card === `Founding seats ${fnNow} of 100 The same count the homepage shows. When all 100 are taken, new employers are sent to the waitlist instead.` && !/%/.test(card), card)
      const barW = await page.evaluate(() => { const b = document.querySelector('[data-testid="seats-card"] [role="img"]'); const i = b?.querySelector('i'); return b && i ? Math.round(i.getBoundingClientRect().width / b.getBoundingClientRect().width * 1000) / 10 : -1 })
      check('the bar is filled to taken / 100', Math.abs(barW - fnNow) <= 0.6, `${barW} of 100`)
      await shot('01-waitlist-seats-1280')

      // ── B. EVERY VIEW: badge = its own list = the direct count ──
      const b = await badges()
      check('Founding seats badge = the seat count, exactly', b.seats === fnNow, `${b.seats} vs ${fnNow}`)
      check('the three badges equal the direct counts', b.seats === D.seats.length && b.waiting === D.waiting.length && b.test === D.test.length, JSON.stringify(b))
      for (const v of ['seats', 'waiting', 'test'] as const) {
        const L = await api(`/api/admin/waitlist?view=${v}&all=1`)
        check(`${v}: the list holds exactly its badge (${b[v]})`, L.status === 200 && L.j.rows.length === b[v] && L.j.total === b[v], `${L.j?.rows?.length}`)
        if (v === 'seats') {
          check('seats: numbered 1..n in seat order, the same order as the rule applied to the tables',
            JSON.stringify(L.j.rows.map((r: any) => r.id)) === JSON.stringify(D.seats.map(s => s.userId)) && L.j.rows.every((r: any, i: number) => r.seat === i + 1))
          note(`seat order: ${L.j.rows.map((r: any) => `${r.seat} ${r.company}`).join(' · ')}`)
        }
        if (v === 'test') {
          const house = L.j.rows.filter((r: any) => r.house)
          check('Test accounts include the house account, badged House, and nothing else is house', house.length === D.test.filter(t => t.house).length && house.length >= 1, house.map((h: any) => h.company).join(', '))
        }
        check(`${v}: the API carries no last sign-in, application count or approval status in the list`, L.j.rows.every((r: any) => !('lastSignInAt' in r) && !('approval' in r)))
        await open(v === 'seats' ? '' : `?view=${v}`)
        const vr = await visibleRows()
        check(`${v}, page 1: ${Math.min(25, b[v])} rows shown`, vr.length === Math.min(25, b[v]), `${vr.length}`)
        if (v === 'waiting' && b.waiting === 0) {
          const t = (await page.locator('[data-testid="wl-empty"]').innerText()).replace(/\s+/g, ' ').trim()
          check('Waiting, genuinely empty: the true wording (Q3)', t === 'Nobody is waiting Employers are sent here once all 100 founding seats are taken.', t)
          await shot('02-waitlist-waiting-empty-1280')
        }
        if (v === 'test') {
          check('the House badge is on screen', await page.locator('[data-testid="house"]').first().isVisible())
          await shot('05-waitlist-test-accounts-1280')
        }
      }
      const foot = await (await open(), page.locator('[data-testid="foot-note"]').innerText())
      check('Founding seats footer, word for word', foot.trim() === 'Business email signups get a seat straight away; personal-email signups wait for Paul’s approval.', foot.trim())

      // ── C. THE PANEL: open one, click every link ──
      const first = (await visibleRows())[0]
      await page.locator(`[data-testid="wl-row"][data-id="${first.id}"]`).click()
      await panelReady()
      check('clicking a row opens /admin/waitlist/<id>', new URL(page.url()).pathname === `/admin/waitlist/${first.id}`)
      const ps = (await page.locator('[data-testid="panel-sub"]').innerText()).trim()
      check('panel: "Founding seat 1 of 100 · joined …"', /^Founding seat 1 of 100 · joined \d{1,2} \w+ \d{4}$/.test(ps), ps)
      const pt = await page.locator('[data-testid="wl-panel"]').innerText()
      // The block headings are uppercased by CSS, and innerText returns what is painted ("CONTACT"): case-blind.
  check('panel: Founding seat and Read-only badges, Contact / On Thrive / History', /Founding seat/.test(pt) && /Read-only/.test(pt) && /\bContact\b/i.test(pt) && /\bOn Thrive\b/i.test(pt) && /\bHistory\b/i.test(pt))
      check('panel: live adverts, other adverts, applications received, last signed in with its note',
        /Live adverts/.test(pt) && /Other adverts/.test(pt) && /Applications received/.test(pt) && /Last signed in/.test(pt) && /only changes on a fresh sign-in/.test(pt))
      const em = (await page.locator('[data-testid="kv-email"]').innerText()).trim()
      await page.locator('[data-testid="copy-email"]').click()
      const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
      check('Copy (icon) puts the email on the clipboard', !!em && clip === em)
      await page.evaluate(() => navigator.clipboard.writeText(''))
      await page.locator('[data-testid="panel-copy"]').click()
      const clip2 = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
      check('Copy email (footer) puts the email on the clipboard, and says so', clip2 === em && /Email copied/.test(await page.locator('[data-testid="toast"]').innerText().catch(() => '')))
      await page.setViewportSize({ width: 1280, height: 900 })
      const pw = await page.locator('[data-testid="wl-panel"]').evaluate(e => Math.round(e.getBoundingClientRect().width))
      check('1280: the panel is 440px from the right', pw === 440, `${pw}px`)
      await shot('03-seat-panel')
      await page.locator('[data-testid="panel-users"]').click()
      await page.waitForURL(/\/admin\/users\/[0-9a-f-]{36}/, { timeout: 30000 })
      check('"Open in Users" opens that employer in Users', new URL(page.url()).pathname === `/admin/users/${first.id}`)
      // Close: the X, then Esc.
      await page.goto(`${BASE}/admin/waitlist/${first.id}`, { waitUntil: 'domcontentloaded' }); await panelReady()
      await page.locator('[data-testid="panel-close"]').click()
      await page.waitForFunction(() => !document.querySelector('[data-testid="wl-panel"]'), null, { timeout: 30000 })
      check('the X closes the panel back to the list', new URL(page.url()).pathname === '/admin/waitlist')
      await page.goto(`${BASE}/admin/waitlist/${first.id}`, { waitUntil: 'domcontentloaded' }); await panelReady()
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('[data-testid="wl-panel"]'), null, { timeout: 30000 })
      check('Esc closes the panel back to the list', new URL(page.url()).pathname === '/admin/waitlist')
      // A test account's panel: no seat claimed.
      if (D.test.length) {
        await page.goto(`${BASE}/admin/waitlist/${D.test[0].userId}?view=test`, { waitUntil: 'domcontentloaded' }); await panelReady()
        const tp = await page.locator('[data-testid="wl-panel"]').innerText()
        check('a test account\'s panel claims no seat', !/Founding seat \d/.test(tp) && /Read-only/.test(tp))
        await page.keyboard.press('Escape')
      }
      // The row menu.
      await open()
      await page.locator('[data-testid="wl-row"]').first().locator('[data-testid="row-menu"]').click()
      const items = await page.locator('[role="menu"] button').allInnerTexts()
      check('row menu: Open in Users · Copy email, nothing that changes a seat', items.join('/') === 'Open in Users/Copy email', items.join(' / '))
      await page.locator('[role="menu"] button', { hasText: 'Copy email' }).click()
      const clip3 = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
      check('row menu Copy email copies that row\'s email', /@/.test(clip3))

      // ── D. WIDTHS: every view ──
      for (const w of [390, 820, 1024, 1280]) {
        await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
        for (const qs of ['', '?view=waiting', '?view=test']) {
          await open(qs)
          const o = await overflow()
          check(`${w}px ${qs || 'seats'}: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
        }
        await open()
        if (w < 1280) {
          check(`${w}px: cards, not the table`, (await page.locator('[data-testid="wl-card"]').first().isVisible()) && !(await page.locator('[data-testid="wl-table"]').isVisible()))
          const c1 = await page.locator('[data-testid="wl-card"]').first().innerText()
          check(`${w}px: a card reads company, "Seat 1 · joined …", "{contact} · adverts: …"`, /Seat 1 · joined/.test(c1) && /adverts: /.test(c1), c1.replace(/\n/g, ' | '))
          check(`${w}px: the seats card stays`, await page.locator('[data-testid="seats-card"]').isVisible())
        } else {
          check('1280: the table, not cards', (await page.locator('[data-testid="wl-table"]').isVisible()) && !(await page.locator('[data-testid="wl-card"]').first().isVisible()))
        }
        if (w === 390) {
          const vm = (await page.locator('[data-testid="view-menu"]').innerText()).trim()
          check('390: the views are one menu reading "Founding seats · {n}"', vm.startsWith(`Founding seats · ${fnNow}`), vm)
          check('390: Export CSV is hidden on the phone', !(await page.locator('[data-testid="export"]').isVisible()))
          await shot('04-waitlist-390')
          await page.locator('[data-testid="wl-card"]').first().click()
          await panelReady()
          const ppw = await page.locator('[data-testid="wl-panel"]').evaluate(e => Math.round(e.getBoundingClientRect().width))
          const o = await overflow()
          check('390: the panel is full screen', ppw === 390, `${ppw}px`)
          check('390: the panel, nothing past the edge', o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
          await shot('04b-panel-390')
          await page.keyboard.press('Escape')
        }
        if (w === 820) await shot('09-waitlist-820')
        if (w === 1024) {
          await shot('10-waitlist-1024')
          await page.locator('[data-testid="wl-card"]').first().click(); await panelReady()
          const ppw = await page.locator('[data-testid="wl-panel"]').evaluate(e => Math.round(e.getBoundingClientRect().width))
          check('1024: the panel is full screen (below 1280)', ppw === 1024, `${ppw}px`)
          await page.keyboard.press('Escape')
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 })

      // ── E. STATES ──
      await open('?q=zzqqxx-nothing&joined=7d')
      const nm = await page.evaluate(() => document.body.innerText)
      check('no matches: names the search and the filter, offers Reset', /No seat holders match these filters/.test(nm) && /zzqqxx-nothing/.test(nm) && /Joined: Last 7 days/.test(nm) && /Reset filters/.test(nm))
      await shot('06-no-matches')
      await page.locator('[data-testid="reset-empty"]').click()
      await page.waitForFunction(() => !/match these filters/.test(document.body.innerText) && document.querySelectorAll('[data-testid="wl-row"]').length > 0, null, { timeout: 30000 }).catch(() => null)
      check('Reset brings the rows back', (await visibleRows()).length === Math.min(25, fnNow))
      // Chips in the address: Adverts live.
      const liveN = (await api('/api/admin/waitlist?view=seats&adverts=live&all=1')).j.rows.length
      await open('?adverts=live')
      check('chips: Adverts is in the address and on screen', await page.locator('[data-testid="chip-adverts"]').isVisible())
      const lr = await visibleRows()
      check('chips: every row has live adverts, and the badge still counts the whole view', lr.length === liveN && lr.every(r => /\d+ live/.test(r.text)) && (await badges()).seats === fnNow, `${lr.length} rows`)
      // The search reaches company, contact and email.
      const s1 = D.seats[0]
      await open(`?q=${encodeURIComponent((s1.company || '').slice(0, 6))}`)
      check('search by company finds the seat holder', (await visibleRows()).some(r => r.id === s1.userId))
      // Failed.
      failList = true
      await open()
      const fl = await page.evaluate(() => ({ text: document.body.innerText, counts: document.querySelectorAll('[data-testid^="count-"]').length, card: !!document.querySelector('[data-testid="seats-card"]'), sub: document.querySelector('[data-testid="wl-sub"]')?.textContent || '' }))
      check('failed: "The waitlist didn\'t load", with Try again', /The waitlist didn.t load/.test(fl.text) && /Try again/.test(fl.text))
      check('failed: no counts, no seats card, no "of 100", no 0', fl.counts === 0 && !fl.card && !/of 100/.test(fl.text) && !/\b0\b/.test(fl.sub), fl.sub)
      await shot('07-failed')
      failList = false
      await page.getByRole('button', { name: 'Try again' }).click()
      await page.waitForFunction(() => !/The waitlist didn.t load/.test(document.body.innerText) && document.querySelectorAll('[data-testid^="count-"]').length > 0, null, { timeout: 60000 }).catch(() => null)
      check('Try again brings the page back', (await page.locator('[data-testid^="count-"]').count()) > 0 && await page.locator('[data-testid="seats-card"]').isVisible())

      // ── F. CSV: the current view only ──
      {
        await open('?view=test')
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-testid="export"]').click()])
        const csv = readFileSync(await dl.path(), 'utf8')
        const lines = csv.split(/\r\n/)
        check('Export CSV (Test accounts): one line per row of THIS view, metadata columns only', lines.length - 1 === D.test.length && lines[0] === '"Company","Contact","Email","Joined","House","Live adverts","Other adverts"', `${lines.length - 1} rows · ${lines[0]}`)
        await open()
        const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-testid="export"]').click()])
        const csv2 = readFileSync(await dl2.path(), 'utf8').split(/\r\n/)
        check('Export CSV (Founding seats): one line per seat', csv2.length - 1 === fnNow && csv2[0].startsWith('"Seat","Company"'), `${csv2.length - 1} rows`)
      }
      check('the menu links Waitlist to /admin/waitlist', (await page.locator('a[href="/admin/waitlist"]').count()) > 0)
    } catch (e: any) {
      check('the drive ran to the end', false, e?.message)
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
        pg.on('response', r => { if (/\/api\/admin\/waitlist/.test(r.url())) apiCalls.push(r.status()) })
        if (email) await signIn(pg, email, pass!)
        await pg.goto(`${BASE}/admin/waitlist`, { waitUntil: 'domcontentloaded' })
        await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
        await pg.waitForTimeout(1500)
        const t = await pg.evaluate(() => document.body.innerText)
        check(`${label}: the gate refuses /admin/waitlist`, /must be logged in as an admin|does not have admin access/.test(t))
        check(`${label}: no counts, no seats card, no rows on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="seats-card"]').count()) && !(await pg.locator('[data-testid="wl-row"]').count()))
        check(`${label}: the page got no data from the waitlist API`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
        await cx.close()
      }
    } finally { await b2.close() }
    const nonTok = await tokenFor(NONADMIN, CPASS)
    const someId = D.seats[0]?.userId || '00000000-0000-0000-0000-000000000001'
    for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
      for (const path of ['/api/admin/waitlist?view=seats', `/api/admin/waitlist?id=${someId}`]) {
        const r = await fetch(`${BASE}${path}`, { headers: { ...BYP, ...hdr } })
        const body = await r.text()
        check(`API ${path.includes('id=') ? 'panel' : 'list'}, ${label}: 403 and no rows`, r.status === 403 && !/"rows"|"detail"|"summary"/.test(body), `HTTP ${r.status}`)
      }
    }
  }

  const after = await census()
  note(`network retries (no answer at all, retried): ${netRetries.length ? netRetries.join(' | ') : 'none'}`)
  note(`census after:  ${JSON.stringify(after)}`)
  check('census: profiles, subscriptions, waitlist, emails, pushes, notifications and the seat count unchanged', JSON.stringify(after) === JSON.stringify(before))

  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.error(e); process.exitCode = 1 })
