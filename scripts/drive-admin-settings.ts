// ADMIN ROUND 9 — /admin/settings DRIVEN, NOT READ.
//
//   npx tsx --conditions=react-server scripts/drive-admin-settings.ts <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account or Marcus Hale.
//
// IT CREATES NOTHING. The page is read-only and so is this drive: no emails,
// no writes. Census of jobs, email_log, push_log, notifications and the two
// profile tables (count and newest row), before = after, asserted.
//
// It asserts, from the screen, the API and the tables:
//   · Emails: every kind the code can send appears exactly once (the set is
//     lib/adminSettings settingsKinds, plus the one sign-in row); each row's
//     30-day count equals Delivery's own API for that label, view and 30 days,
//     and its "last sent" equals Delivery's newest row; rows link to Delivery
//     filtered to that label (clicked, landed, chip and rows checked); no raw
//     snake_case anywhere; kinds that can't fire read "Not sent yet · <reason>".
//   · Sectors and tags: each pill's count equals a direct count of live,
//     non-test adverts (status active, owner not a test account), done here
//     without the page's code; a sector found only on test adverts is absent.
//   · 390, 820, 1024, 1280: no sideways scroll, nothing past the edge; the
//     admin address stays inside its row with the badge beside it.
//   · Failure (the emails request blocked): that card says it didn't load and
//     shows no number; the other cards render; Try again restores it.
//   · Gate: signed out and a non-admin are refused; the API answers 403 for
//     no token and a non-admin token, every card.
import { chromium, type Page, type Browser } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { loadTestAccounts } from '../lib/adminTestAccounts'
import { settingsKinds, SIGN_IN_ROW, CANNOT_FIRE, NOT_SENT_BY_CODE } from '../lib/adminSettings'
import { EMAIL_TYPES, emailLabel } from '../lib/adminDelivery'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: npx tsx scripts/drive-admin-settings.ts <url> [dir]'); process.exit(2) }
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
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(90) + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table: string, col = 'created_at') => ((await (await fetch(`${SB}/rest/v1/${table}?select=${col}&order=${col}.desc&limit=1`, { headers: H })).json())[0] || {})[col] || null
const census = async () => ({
  jobs: await countOf('jobs'), emails: await countOf('email_log'), emailNewest: await newest('email_log'),
  pushes: await countOf('push_log'), notifications: await countOf('notifications'), notifNewest: await newest('notifications'),
  employers: await countOf('employer_profiles'), candidates: await countOf('candidate_profiles'),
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
/** THE DIRECT COUNT, without the page's code: active adverts whose owner isn't a test account. */
async function directPills() {
  const db = createClient(SB, SR, { auth: { persistSession: false } })
  const [test, jobs] = await Promise.all([
    loadTestAccounts(db),
    allRows<{ id: string; status: string | null; category: string | null; tags: string[] | null; employer_id: string | null }>('jobs', 'id,status,category,tags,employer_id'),
  ])
  const live = jobs.filter(j => j.status === 'active' && !test.has(j.employer_id))
  const tally = (pick: (j: typeof live[number]) => string[]) => {
    const m = new Map<string, number>()
    for (const j of live) for (const v of Array.from(new Set(pick(j)))) m.set(v, (m.get(v) || 0) + 1)
    return m
  }
  const testOnlySectors = Array.from(new Set(jobs.filter(j => test.has(j.employer_id) && j.category).map(j => j.category!)))
    .filter(s => !live.some(j => j.category === s))
  return {
    live: live.length,
    sectors: tally(j => (j.category ? [j.category] : [])),
    tags: tally(j => (Array.isArray(j.tags) ? j.tags.filter(Boolean) : [])),
    testOnlySectors,
  }
}

let browser: Browser, page: Page
let blockEmails = false
async function setup() {
  browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
  page = await ctx.newPage()
  page.setDefaultNavigationTimeout(90000)
  await page.route(url => url.pathname === '/api/admin/settings', async route => {
    if (blockEmails && route.request().url().includes('card=emails')) return route.abort()
    return route.continue()
  })
}
const signIn = async (pg: Page, email: string, pass: string) => {
  await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await pg.waitForSelector('#login-email', { timeout: 60000 })
  await pg.fill('#login-email', email); await pg.fill('#login-password', pass); await pg.press('#login-password', 'Enter')
  await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
}
// Settled = all four data cards have left 'loading' (ok or error). False while any is still loading or missing.
const settled = () => page.waitForFunction(() => {
  const ids = ['admins', 'emails', 'sectors', 'tags']
  return ids.every(id => { const el = document.querySelector(`[data-testid="card-${id}"]`); return !!el && el.getAttribute('data-state') !== 'loading' })
}, null, { timeout: 90000 })
const openSettings = async () => { await page.goto(`${BASE}/admin/settings`, { waitUntil: 'domcontentloaded' }); await settled() }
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
const cardStates = () => page.evaluate(() => Object.fromEntries(['admins', 'emails', 'sectors', 'tags'].map(id => [id, document.querySelector(`[data-testid="card-${id}"]`)?.getAttribute('data-state') || 'missing'])))

async function main() {
  await setup()
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const P = await directPills()
  note(`direct: ${P.live} live non-test adverts · sectors ${JSON.stringify(Array.from(P.sectors))} · tags ${JSON.stringify(Array.from(P.tags))} · test-only sectors ${JSON.stringify(P.testOnlySectors)}`)
  const adminTok = await tokenFor(ADMIN, PASS)
  check('the preview admin can get a session token', !!adminTok)

  try {
    await signIn(page, ADMIN, PASS)
    await openSettings()
    const st = await cardStates()
    check('all four data cards loaded', Object.values(st).every(s => s === 'ok'), JSON.stringify(st))

    // ── header and removed things ──
    const mainText = await page.evaluate(() => (document.querySelector('main') as HTMLElement)?.innerText || document.body.innerText)
    check('header "Settings" and the new subtitle', /^\s*Settings\s*$/m.test(mainText) && mainText.includes('What’s set up on Thrive. This page shows it and changes nothing.'))
    check('"Platform Settings", "Featured Jobs", "Email Templates" and the file path are gone',
      !/Platform Settings|Featured Jobs|Email Templates|lib\/admin-client|ADMIN_EMAILS/.test(mainText))
    check('no raw snake_case anywhere on the page', !/\b[a-z]+_[a-z_]+\b/.test(mainText), (mainText.match(/\b[a-z]+_[a-z_]+\b/g) || []).slice(0, 5).join(', '))
    check('no "Trial ending" anywhere', !/trial ending/i.test(mainText))

    // ── admins ──
    const admins = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="admin-row"]')).map(r => (r as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))
    check('Admins: one row, paul@thrivecareer.co.uk, "Admin" badge (the constant the gate reads)', admins.length === 1 && /paul@thrivecareer\.co\.uk/.test(admins[0]) && /Admin$/.test(admins[0]), JSON.stringify(admins))
    check('Admins: "Admins are set in the code. Ask Claude Code to add or remove one."', mainText.includes('Admins are set in the code. Ask Claude Code to add or remove one.'))

    // ── emails ──
    const rows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="email-row"]')).map(r => ({
      label: r.getAttribute('data-label')!, state: r.getAttribute('data-state')!, view: r.getAttribute('data-view'),
      last30: r.getAttribute('data-last30'), href: r.getAttribute('href'), text: (r as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    })))
    const want = Array.from(settingsKinds().keys())
    const labels = rows.map(r => r.label)
    check('every kind appears exactly once, plus the one sign-in row, last', new Set(labels).size === labels.length && labels.length === want.length + 1
      && want.every(l => labels.includes(l)) && labels[labels.length - 1] === SIGN_IN_ROW.label, `${labels.length} rows`)
    // Every type the code can write is accounted for: a row (by its label), a test send, or one of the three nothing sends.
    const unplaced = Object.keys(EMAIL_TYPES).filter(t => !(/_test$/.test(t) || (NOT_SENT_BY_CODE as readonly string[]).includes(t) || labels.includes(emailLabel(t))))
    check('every type in Delivery\'s table is on the page (or is a test send / not sent by the code)', unplaced.length === 0, unplaced.join(', '))
    let deliveryMismatches = 0
    for (const r of rows.filter(r => r.state === 'recent' || r.state === 'before')) {
      const q = (extra: string) => fetch(`${BASE}/api/admin/emails?view=${r.view}&type=${encodeURIComponent(r.label)}${extra}`, { headers: { ...BYP, authorization: `Bearer ${adminTok}` } }).then(x => x.json() as any)
      const [d30, all] = await Promise.all([q('&sent=30d'), q('')])
      const delLast = all.rows?.[0]?.sentAt || null
      const shown = Number(r.last30)
      const ok = d30.total === shown && all.total > 0
      if (!ok) deliveryMismatches++
      note(`${r.label.padEnd(28)} view=${r.view} · settings ${shown}/30d · Delivery ${d30.total}/30d, ${all.total} ever, newest ${String(delLast).slice(0, 10)}${ok ? '' : '  <-- MISMATCH'}`)
      const lastShown = (r.text.match(/Last sent ([0-9]{1,2} [A-Za-z]+(?: \d{4})?)/) || [])[1]
      const d = new Date(delLast), M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
      const expectDay = `${d.getDate()} ${M[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ''}`
      if (lastShown !== expectDay) { deliveryMismatches++; note(`   last sent shown "${lastShown}" vs Delivery's newest "${expectDay}"  <-- MISMATCH`) }
      if (r.href !== `/admin/delivery?${new URLSearchParams({ view: r.view!, type: r.label })}`) { deliveryMismatches++; note(`   link ${r.href}  <-- WRONG`) }
    }
    check('every sent kind: 30-day count, last sent and link agree with Delivery\'s own API', deliveryMismatches === 0, `${deliveryMismatches} mismatches`)
    const states = rows.map(r => r.state)
    const rank = (r: typeof rows[number]) => r.state === 'recent' ? 0 : r.state === 'before' ? 1 : r.state === 'signin' ? 4 : /·/.test(r.text.split('Not sent yet')[1] || '') ? 3 : 2
    const ranks = rows.map(rank)
    check('order: sent in 30 days, sent before, not sent yet (can fire), can\'t fire, sign-in last', ranks.every((v, i) => i === 0 || ranks[i - 1] <= v), states.join(','))
    const recent = rows.filter(r => r.state === 'recent').map(r => Number(r.last30))
    check('sent in 30 days: most first', recent.every((n, i) => i === 0 || recent[i - 1] >= n), recent.join(','))
    const never = rows.filter(r => r.state === 'never')
    check('"Not sent yet" rows have no link and no count', never.every(r => !r.href && !/\/ 30 days/.test(r.text)))
    const reasonOf = (label: string) => (rows.find(r => r.label === label)?.text || '')
    for (const [type, reason] of Object.entries(CANNOT_FIRE)) {
      const label = emailLabel(type)
      check(`can't fire: ${label} reads "Not sent yet · ${reason}"`, reasonOf(label).includes(`Not sent yet · ${reason}`), reasonOf(label))
    }
    check('the sign-in row: "Password reset · Email confirmation", "To everyone", not logged, no link',
      /Password reset · Email confirmation To everyone Sent by the sign-in system, not logged/.test(rows[rows.length - 1].text) && !rows[rows.length - 1].href)
    check('a sent-before kind still shows "0 / 30 days" and links', rows.filter(r => r.state === 'before').every(r => /0 \/ 30 days/.test(r.text) && !!r.href))

    // Click two rows and land on Delivery, filtered.
    for (const label of [rows.find(r => r.view === 'all' && r.state === 'recent')?.label, rows.find(r => r.view === 'thrive')?.label].filter(Boolean) as string[]) {
      await openSettings()
      await page.locator(`[data-testid="email-row"][data-label="${label}"]`).click()
      await page.waitForFunction(() => location.pathname === '/admin/delivery', null, { timeout: 30000 })
      await page.waitForFunction(() => !!document.querySelector('[data-testid="del-row"]') || /didn.t load|No emails/i.test(document.body.innerText), null, { timeout: 90000 })
      const u = new URL(page.url())
      const chip = await page.locator('[data-testid="chip-type"]').innerText().catch(() => '')
      const shownLabels = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="del-row"] [data-testid="label"]')).filter(e => (e as HTMLElement).checkVisibility()).map(e => (e as HTMLElement).innerText.trim()))
      check(`clicked "${label}": Delivery opens filtered to it`, u.searchParams.get('type') === label && chip.includes(label) && shownLabels.length > 0 && shownLabels.every(l => l === label),
        `view=${u.searchParams.get('view')} · chip "${chip}" · ${shownLabels.length} rows`)
    }

    // ── sectors and tags ──
    await openSettings()
    const pills = await page.evaluate(() => Object.fromEntries(['sector', 'tag'].map(k => [k, Array.from(document.querySelectorAll(`[data-testid="${k}-pills"] [data-name]`)).map(p => [p.getAttribute('data-name')!, Number(p.getAttribute('data-count'))] as [string, number])])))
    const same = (shown: [string, number][], m: Map<string, number>) => shown.length === m.size && shown.every(([k, n]) => m.get(k) === n)
    check('every sector pill equals a direct count of live, non-test adverts', same(pills.sector, P.sectors), JSON.stringify(pills.sector))
    check('every tag pill equals a direct count of live, non-test adverts', same(pills.tag, P.tags), JSON.stringify(pills.tag))
    check('a sector found only on test adverts does not appear', P.testOnlySectors.every(s => !pills.sector.some(([k]) => k === s)), JSON.stringify(P.testOnlySectors))
    const tagSub = await page.locator('[data-testid="card-tags"] p').first().innerText()
    check(`Job tags subtitle counts the tags (${P.tags.size})`, tagSub.includes(`· ${P.tags.size} ${P.tags.size === 1 ? 'tag' : 'tags'}`), tagSub)
    check('no "Show all" while the tags fit (it appears only past 16)', P.tags.size > 16 || !(await page.getByText(/^Show all/).count()))
    await shot('01-settings-1280', true)

    // ── widths ──
    for (const w of [1280, 1024, 820, 390]) {
      await page.setViewportSize({ width: w, height: 900 })
      await page.waitForTimeout(400)
      const o = await overflow()
      check(`${w}: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, `scroll +${o.pageScroll}${o.past.length ? ' · ' + o.past.join(' | ') : ''}`)
      const a = await page.evaluate(() => {
        const row = document.querySelector('[data-testid="admin-row"]')!, addr = row.querySelector('[title]') as HTMLElement, badge = row.lastElementChild as HTMLElement
        const R = row.getBoundingClientRect(), A = addr.getBoundingClientRect(), B = badge.getBoundingClientRect()
        return { inside: B.right <= R.right + 0.5 && A.right <= B.left + 0.5, ellipsis: getComputedStyle(addr).textOverflow }
      })
      check(`${w}: the admin address stays inside its row, the badge beside it, ellipsis set`, a.inside && a.ellipsis === 'ellipsis')
      // Rows, measured on EVERY row (Claude Design, 14 Dec): below 900px the phone's two-line layout,
      // the label then "To … · last … · n in 30 days" (or the "Not sent yet" note), with the chevron
      // kept on linked rows; 900px and up, the five columns. The first build passed a check that read
      // only the first row while every "Not sent yet" row printed its note twice.
      const rowsAt = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="email-row"]')).map(r => {
        const chev = r.querySelector('svg')
        return {
          label: r.getAttribute('data-label'), linked: r.tagName === 'A',
          lines: (r as HTMLElement).innerText.split('\n').map(s => s.trim()).filter(Boolean),
          tracks: getComputedStyle(r).gridTemplateColumns.split(' ').filter(Boolean).length,
          chevron: !!chev && (chev as unknown as HTMLElement).checkVisibility() && chev.getBoundingClientRect().width > 0,
        }
      }))
      if (w < 900) {
        const notTwo = rowsAt.filter(r => r.lines.length !== 2 || r.lines[0] !== r.label || !r.lines[1].startsWith('To '))
        check(`${w}: every email row is exactly two lines, the label then "To …", nothing repeated`, notTwo.length === 0,
          notTwo.length ? `${notTwo.length} of ${rowsAt.length} rows, e.g. ${JSON.stringify(notTwo[0].lines)}` : `${rowsAt.length} rows`)
        const sent = rowsAt.find(r => r.linked)
        check(`${w}: a sent row's second line reads "To … · last … · n in 30 days"`, !!sent && /^To \w+ · last \d{1,2} \w+.* · \d+ in 30 days$/.test(sent.lines[1] || ''), sent?.lines[1] || '')
        const chevWrong = rowsAt.filter(r => r.chevron !== r.linked)
        check(`${w}: the chevron is kept on every linked row, and only there`, chevWrong.length === 0, chevWrong.length ? `${chevWrong.length} rows, e.g. ${chevWrong[0].label}` : '')
      } else {
        const notFive = rowsAt.filter(r => r.tracks !== 5)
        check(`${w}: every email row keeps the five columns`, notFive.length === 0, notFive.length ? `${notFive.length} rows, e.g. ${notFive[0].label} (${notFive[0].tracks})` : '')
      }
      const order = await page.evaluate(() => ['subscriptions', 'admins', 'emails', 'sectors', 'tags'].map(id => Math.round(document.querySelector(`[data-testid="card-${id}"]`)!.getBoundingClientRect().top)))
      if (w < 1280) check(`${w}: one column, in order Subscriptions, Admins, Emails, Sectors, Job tags`, order.every((t, i) => i === 0 || order[i - 1] < t), order.join(','))
      else check('1280: Subscriptions beside Admins, Sectors beside Job tags', order[0] === order[1] && order[3] === order[4], order.join(','))
      if (w === 1024 || w === 820) await shot(`settings-${w}`, true)
      if (w === 390) await shot('02-settings-390', true)
    }

    // ── failure: block the emails card ──
    await page.setViewportSize({ width: 1280, height: 900 })
    blockEmails = true
    await openSettings()
    const fs = await cardStates()
    const failText = await page.locator('[data-testid="card-emails"]').innerText()
    check('emails blocked: that card says it didn\'t load, the others render', fs.emails === 'error' && fs.admins === 'ok' && fs.sectors === 'ok' && fs.tags === 'ok', JSON.stringify(fs))
    check('the failed card: "Emails didn\'t load", hidden-not-0 line, Try again, and no number', /Emails didn.t load/.test(failText) && failText.includes('The list and counts are hidden, not 0. The other cards are fine.') && /Try again/.test(failText) && !/\d/.test(failText.replace('0. The', '')), failText.replace(/\s+/g, ' '))
    await page.locator('[data-testid="card-emails"]').scrollIntoViewIfNeeded()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/03-one-card-failed.png`, fullPage: true })
    blockEmails = false
    await page.locator('[data-testid="card-emails"] button', { hasText: 'Try again' }).click()
    // Wait on the thing itself: false while the card still reads 'error' (it does for an instant after the
    // click) or 'loading'. A wait on "not loading" was satisfied by the old error state and measured nothing.
    const t0 = Date.now()
    const restored = await page.waitForFunction(() => document.querySelector('[data-testid="card-emails"]')?.getAttribute('data-state') === 'ok', null, { timeout: 90000 }).then(() => true, () => false)
    note(`after Try again: card read 'ok' ${restored ? `after ${((Date.now() - t0) / 1000).toFixed(1)}s` : 'NEVER (90s)'}`)
    check('Try again restores the emails card', (await cardStates()).emails === 'ok' && (await page.locator('[data-testid="email-row"]').count()) === rows.length)
  } catch (e: any) {
    bad++
    console.log('  FAIL drive stopped: ' + e.message)
    note(`stopped at ${page.url().replace(BASE, '')}`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/zz-stopped.png` }).catch(() => null)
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
        pg.on('response', r => { if (/\/api\/admin\/settings/.test(r.url())) apiCalls.push(r.status()) })
        if (email) await signIn(pg, email, pass!)
        await pg.goto(`${BASE}/admin/settings`, { waitUntil: 'domcontentloaded' })
        await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid="card-emails"]'), null, { timeout: 60000 })
        await pg.waitForTimeout(1500)
        const t = await pg.evaluate(() => document.body.innerText)
        check(`${label}: the gate refuses /admin/settings`, /must be logged in as an admin|does not have admin access/.test(t))
        check(`${label}: no cards, no rows, no pills on the page`, !(await pg.locator('[data-testid^="card-"]').count()) && !(await pg.locator('[data-testid="email-row"]').count()))
        check(`${label}: the page got no data from the settings API`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
        await cx.close()
      }
    } finally { await b2.close() }
    const nonTok = await tokenFor(NONADMIN, CPASS)
    for (const [label, hdr] of [['no token', {}], ['junk token', { authorization: 'Bearer not-a-token' }], ['non-admin token', { authorization: `Bearer ${nonTok}` }]] as const) {
      for (const card of ['admins', 'emails', 'sectors', 'tags']) {
        const r = await fetch(`${BASE}/api/admin/settings?card=${card}`, { headers: { ...BYP, ...hdr } })
        const body = await r.text()
        check(`API ${card}, ${label}: 403 and no data`, r.status === 403 && !/"rows"|"pills"|"admins"/.test(body), `HTTP ${r.status}`)
      }
    }
  }

  const after = await census()
  note(`network retries (no answer at all, retried): ${netRetries.length ? netRetries.join(' | ') : 'none'}`)
  note(`census after:  ${JSON.stringify(after)}`)
  check('census: jobs, emails, pushes, notifications and both profile tables unchanged', JSON.stringify(after) === JSON.stringify(before))

  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL ' + e.message); process.exitCode = 1 })
