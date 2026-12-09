// ADMIN ROUND 3 — /admin/applications DRIVEN, NOT READ.
//
//   node scripts/drive-admin-applications.mjs <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account. It WRITES NOTHING: it only reads
// pages and the database, and it fails if the page sends any write request.
//
// What it asserts, each from the screen or the rows, never from the code:
//   · 390, 820, 1024, 1280, every view: the view's count equals its list, the
//     page never scrolls sideways, nothing sits past the screen's edge, and the
//     ⋯ menu opens inside the screen with nothing scrolled.
//   · Not opened since 1 Oct = the menu badge = the Overview's link = the Jobs
//     view's Not opened total. All + Test accounts = every application in the
//     table (counted in the database).
//   · Two filters and page 2 survive a reload, same rows.
//   · Blocking the list request shows the failed state with no counts and no
//     0; Try again brings it back.
//   · Copy candidate emails copies exactly the ticked rows' emails (checked
//     against the database) and says erased candidates have none.
//   · The keyboard row is hidden at 390 and 1024 on Jobs, Users and
//     Applications, and shown at 1280.
//   · The panel: the timeline, the cover letter, no automatic message shown
//     as theirs, and an erased candidate's panel says the erase date is not
//     recorded.

import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: node scripts/drive-admin-applications.mjs <url> [dir]'); process.exit(2) }
const SHOTS = process.argv[3] || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, PASS = env.TEST_EMPLOYER_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, PASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const EMAIL = 'pauldavies.gbr+employer@gmail.com'

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(78) + detail) }
const note = s => console.log('       ' + s)
const rest = async path => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: SR, Authorization: `Bearer ${SR}`, Prefer: 'count=exact' } })
  return { data: await r.json(), count: Number((r.headers.get('content-range') || '').split('/')[1]) }
}

const VIEWS = ['all', 'not-opened', 'not-opened-since-oct', 'opened', 'withdrawn', 'erased', 'test']
const WIDTHS = [390, 820, 1024, 1280]
const num = s => (s == null ? null : Number(String(s).replace(/[^0-9]/g, '')))

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {} })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin })
const page = await ctx.newPage()
const writes = []
page.on('request', r => {
  const u = r.url()
  if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.method() !== 'OPTIONS' && !u.includes('/auth/v1/') && (u.includes('/rest/v1/') || u.includes('/api/'))) writes.push(`${r.method()} ${u.split('?')[0]}`)
})

// The list has SETTLED when the view's count is on screen, the list is not in
// its loading fade, and either the total, an empty state or the failure shows.
// False while the answer is missing: an unrendered page has no count.
const settled = async (v) => page.waitForFunction((v) => {
  const failed = /The applications didn.t load/.test(document.body.innerText)
  if (failed) return true
  const count = document.querySelector(`[data-testid="count-${v}"]`)
  if (!count) return false
  const fading = [...document.querySelectorAll('[style*="opacity: 0.6"]')].length > 0
  const total = document.querySelector('[data-testid="apps-total"]')
  const empty = /Every application|No applications|No application has|No withdrawn|No erased|No test-account/.test(document.body.innerText)
  return !fading && (!!total || empty)
}, v, { timeout: 60000 })

const open = async (qs, v) => {
  await page.goto(`${BASE}/admin/applications${qs ? `?${qs}` : ''}`, { waitUntil: 'domcontentloaded' })
  await settled(v)
}
const readList = () => page.evaluate(() => {
  const vis = el => !!el && el.checkVisibility()
  const rows = [...document.querySelectorAll('[data-testid="app-row"]')].filter(vis)
  const cards = [...document.querySelectorAll('[data-testid="app-card"]')].filter(vis)
  const t = document.querySelector('[data-testid="apps-total"]')
  return {
    total: t ? Number(t.textContent) : null,
    rows: rows.length, cards: cards.length,
    ids: rows.map(r => r.getAttribute('data-app-id')),
    sub: document.querySelector('[data-testid="apps-sub"]')?.textContent || '',
    counts: Object.fromEntries([...document.querySelectorAll('[data-testid^="count-"]')].map(e => [e.getAttribute('data-testid').slice(6), Number(e.textContent)])),
    viewMenu: document.querySelector('[data-testid="view-menu"]')?.textContent || '',
  }
})
// Nothing past the screen's edge, and the page never scrolls sideways.
// Content inside a sideways-scrolling container (a wide table) is allowed.
const overflow = () => page.evaluate(() => {
  const W = innerWidth
  const pageScroll = document.documentElement.scrollWidth - W
  const inScroller = el => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true } return false }
  const past = []
  for (const el of document.querySelectorAll('main *, [role="dialog"] *')) {
    if (el.children.length || !el.checkVisibility()) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0) continue
    if (r.right > W + 1 && !inScroller(el)) past.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`)
  }
  return { pageScroll, past: past.slice(0, 4), pastCount: past.length }
})
const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }

try {
  console.log(`\n/admin/applications — ${BASE}\n`)
  const dbTotal = (await rest('job_applications?select=id&limit=1')).count
  note(`applications in the table right now: ${dbTotal}`)

  // ── sign in ──
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', EMAIL)
  await page.fill('#login-password', PASS)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  await open('', 'all')
  check('the preview admin reaches /admin/applications (landed, not redirected)', new URL(page.url()).pathname === '/admin/applications', new URL(page.url()).pathname)
  writes.length = 0 // count only what the admin pages send, not the sign-in or the employer dashboard

  // ── every width, every view ──
  let counts1280 = null
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
    console.log(`\n  at ${w}px`)
    for (const v of VIEWS) {
      await open(`view=${v}`, v)
      const L = await readList()
      if (w === 1280) counts1280 = L.counts
      const shownTotal = L.total ?? 0
      const listed = w >= 1280 ? L.rows : L.cards
      const want = Math.min(25, shownTotal)
      check(`${w} ${v}: the count (${L.counts[v]}) equals the list's total, and the page shows its rows`, L.counts[v] === shownTotal && listed === want, `count ${L.counts[v]} · total ${L.total} · on page ${listed}/${want}`)
      const o = await overflow()
      check(`${w} ${v}: no sideways scroll, nothing past the edge`, o.pageScroll <= 1 && o.pastCount === 0, o.pastCount ? o.past.join(' | ') : `scroll ${o.pageScroll}`)
      if (w >= 1280) check(`${w} ${v}: table shown, cards hidden`, L.cards === 0 && (L.rows > 0 || shownTotal === 0))
      else check(`${w} ${v}: cards shown, table hidden`, L.rows === 0 && (L.cards > 0 || shownTotal === 0))
      if (v === 'not-opened-since-oct' && shownTotal > 0) {
        // The ⋯ menu opens inside the screen, with nothing scrolled sideways.
        const dots = page.locator(w >= 1280 ? '[data-testid="app-row"] [data-testid="row-menu"]' : '[data-testid="app-card"] [data-testid="row-menu"]').first()
        await dots.click()
        await page.waitForSelector('[role="menu"]', { timeout: 10000 })
        const m = await page.evaluate(() => {
          const menu = [...document.querySelectorAll('[role="menu"]')].find(e => e.checkVisibility())
          const r = menu.getBoundingClientRect()
          let scrolled = 0
          for (let p = menu.parentElement; p; p = p.parentElement) scrolled += p.scrollLeft
          return { left: Math.round(r.left), right: Math.round(r.right), W: innerWidth, scrolled, items: [...menu.querySelectorAll('button, a')].map(b => b.textContent.trim()) }
        })
        check(`${w}: the ⋯ menu opens inside the screen, nothing scrolled`, m.left >= 0 && m.right <= m.W && m.scrolled === 0, `${m.left}–${m.right} of ${m.W}, scrolled ${m.scrolled}`)
        check(`${w}: the ⋯ menu offers Open candidate, Open advert (and View CV only with a CV), no status change`, m.items.some(x => x.startsWith('Open candidate')) && m.items.includes('Open advert') && !m.items.some(x => /status|shortlist|reject|interview|offer/i.test(x)), m.items.join(' · '))
        await page.keyboard.press('Escape'); await page.mouse.click(5, 5)
        if (w === 820 || w === 1024) await shot(String(w))
      }
    }
  }

  // ── the sums ──
  await page.setViewportSize({ width: 1280, height: 900 })
  const c = counts1280
  check('All + Test accounts = every application in the table', c.all + c.test === dbTotal, `${c.all} + ${c.test} = ${c.all + c.test} · table ${dbTotal}`)
  await open('view=all', 'all')
  const sub = (await readList()).sub
  check('header subline', sub === `${c.all} applications · test accounts left out`, sub)
  const badge = num(await page.locator('[data-testid="menu-badge-applications"]').first().textContent({ timeout: 20000 }).catch(() => null))
  check('the menu badge = Not opened since 1 Oct', badge === c['not-opened-since-oct'], `badge ${badge} · view ${c['not-opened-since-oct']}`)
  const badgeHref = await page.locator('nav a', { has: page.locator('[data-testid="menu-badge-applications"]') }).first().getAttribute('href')
  check('the menu badge opens ?view=not-opened-since-oct', badgeHref === '/admin/applications?view=not-opened-since-oct', badgeHref)
  await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="see-unopened"]', { timeout: 60000 })
  const ovText = await page.locator('[data-testid="see-unopened"]').textContent()
  const ovHref = await page.locator('[data-testid="see-unopened"]').getAttribute('href')
  check('the Overview\'s "See the N applications" = Not opened since 1 Oct, and opens that view', num(ovText) === c['not-opened-since-oct'] && ovHref === '/admin/applications?view=not-opened-since-oct', `${ovText.trim()} → ${ovHref}`)
  await page.goto(`${BASE}/admin/jobs?view=notopened`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="notopened-note"]', { timeout: 60000 })
  const jobsNote = await page.locator('[data-testid="notopened-note"] b').first().textContent()
  check('the Jobs view\'s Not opened total = Not opened since 1 Oct', num(jobsNote) === c['not-opened-since-oct'], `Jobs "${jobsNote}" · view ${c['not-opened-since-oct']}`)
  // The old address still works.
  await page.goto(`${BASE}/admin/applications?filter=unopened-since-oct`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => location.search.includes('view=not-opened-since-oct'), null, { timeout: 30000 })
  await settled('not-opened-since-oct')
  check('the old ?filter=unopened-since-oct becomes ?view=not-opened-since-oct', !page.url().includes('filter=') && (await readList()).total === c['not-opened-since-oct'], new URL(page.url()).search)

  // ── the address survives a reload ──
  await open('view=all', 'all')
  let combo = null
  for (const [k1, v1, k2, v2] of [['source', 'goldenkeys', 'status', 'waiting'], ['source', 'host', 'status', 'waiting'], ['status', 'waiting', 'applied', 'older']]) {
    await open(`view=all&${k1}=${v1}&${k2}=${v2}`, 'all')
    if (((await readList()).total || 0) > 25) { combo = [k1, v1, k2, v2]; break }
  }
  if (!combo) check('two filters with more than one page exist to test the address', false)
  else {
    // Drive it the way a person does: chips from the menus, then page 2.
    await open('view=all', 'all')
    const NAME = { goldenkeys: 'Goldenkeys', host: 'Host', waiting: 'Waiting', older: 'Over 90 days ago' }
    for (const [k, v] of [[combo[0], combo[1]], [combo[2], combo[3]]]) {
      await page.locator(`[data-testid="add-${k}"]`).first().click()
      await page.locator('[role="menu"] button', { hasText: NAME[v] }).first().click()
      await page.waitForFunction(([k, v]) => new URLSearchParams(location.search).get(k) === v, [k, v], { timeout: 20000 })
      await settled('all')
    }
    await page.locator('[data-testid="next-page"]').click()
    await page.waitForFunction(() => new URLSearchParams(location.search).get('page') === '2', null, { timeout: 20000 })
    await settled('all')
    const before = { url: page.url(), ids: (await readList()).ids, page: await page.locator('[data-testid="apps-page"]').textContent() }
    await page.reload({ waitUntil: 'domcontentloaded' })
    await settled('all')
    const after = { url: page.url(), ids: (await readList()).ids, page: await page.locator('[data-testid="apps-page"]').textContent() }
    check(`two filters (${combo[0]}=${combo[1]}, ${combo[2]}=${combo[3]}) and page 2 survive a reload, same rows`, before.url === after.url && before.page === '2' && after.page === '2' && before.ids.length > 0 && before.ids.join() === after.ids.join(), `${new URL(after.url).search} · ${after.ids.length} rows`)
    const chips = await page.locator('[data-testid^="chip-"]').count()
    check('both filters show as chips after the reload', chips === 2, `${chips} chips`)
  }

  // ── no matches ──
  await open('view=all&q=zzqx-no-such-candidate', 'all')
  const nm = await page.evaluate(() => document.body.innerText)
  check('no matches: names the search and offers Reset filters', /No applications match these filters/.test(nm) && /zzqx-no-such-candidate/.test(nm) && /Reset filters/.test(nm))
  await shot('05-no-matches')

  // ── failed state: block the list request ──
  await page.route('**/api/admin/applications?**', r => r.abort())
  await page.goto(`${BASE}/admin/applications?view=not-opened-since-oct`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => /The applications didn.t load/.test(document.body.innerText), null, { timeout: 60000 })
  const f = await page.evaluate(() => ({
    counts: document.querySelectorAll('[data-testid^="count-"]').length,
    sub: document.querySelector('[data-testid="apps-sub"]')?.textContent || '',
    zero: /\b0 applications\b/.test(document.body.innerText),
    retry: !!([...document.querySelectorAll('button')].find(b => /Try again/.test(b.textContent))),
  }))
  check('failed: "The applications didn\'t load", no counts, never 0, Try again', f.counts === 0 && /didn.t load/.test(f.sub) && !f.zero && f.retry, JSON.stringify(f))
  await shot('06-failed')
  await page.unroute('**/api/admin/applications?**')
  await page.locator('button', { hasText: 'Try again' }).first().click()
  // The failure text satisfies settled(), so wait for it to GO first, then settle.
  await page.waitForFunction(() => !/The applications didn.t load/.test(document.body.innerText), null, { timeout: 60000 })
  await settled('not-opened-since-oct')
  check('Try again brings the list back', ((await readList()).total || 0) === c['not-opened-since-oct'])

  // ── Not opened, genuinely empty: there is no such state in today's data, so it is MANUFACTURED ──
  await page.route('**/api/admin/applications?**', async r => {
    if (!r.request().url().includes('view=not-opened&') && !r.request().url().endsWith('view=not-opened')) return r.continue()
    const res = await r.fetch(); const j = await res.json()
    j.rows = []; j.total = 0; j.totalPages = 1; j.counts['not-opened'] = 0
    await r.fulfill({ response: res, json: j })
  })
  await open('view=not-opened', 'not-opened')
  const em = await page.evaluate(() => document.body.innerText)
  check('Not opened, empty (MANUFACTURED by rewriting the response): "Every application has been opened" with the reason', /Every application has been opened/.test(em) && /nobody is waiting on them/.test(em))
  await shot('04-not-opened-empty')
  await page.unroute('**/api/admin/applications?**')

  // ── copy emails ──
  await open('view=erased', 'erased')
  await page.locator('[data-testid="app-row"] input[type="checkbox"]').first().check()
  await page.locator('[data-testid="bulk-copy"]').click()
  const t1 = await page.locator('[data-testid="toast"]').textContent({ timeout: 10000 })
  check('copying an erased candidate copies nothing and says they have no email', /Nothing copied/.test(t1) && /erased candidate has no email/.test(t1), t1)
  await shot('07-erased-candidate-row')
  await open('view=not-opened-since-oct', 'not-opened-since-oct')
  const boxes = page.locator('[data-testid="app-row"] input[type="checkbox"]')
  await boxes.nth(0).check(); await boxes.nth(2).check()
  const picked = await page.evaluate(() => [...document.querySelectorAll('[data-testid="app-row"]')].filter(r => r.querySelector('input').checked).map(r => r.getAttribute('data-app-id')))
  await page.locator('[data-testid="bulk-copy"]').click()
  const t2 = await page.locator('[data-testid="toast"]').textContent({ timeout: 10000 })
  const clip = (await page.evaluate(() => navigator.clipboard.readText())).split(',').map(s => s.trim()).filter(Boolean).sort()
  const apps = (await rest(`job_applications?id=in.(${picked.join(',')})&select=candidate_id`)).data
  const profs = (await rest(`candidate_profiles?user_id=in.(${apps.map(a => a.candidate_id).join(',')})&select=email`)).data
  const want = [...new Set(profs.map(p => p.email).filter(Boolean))].sort()
  check('Copy candidate emails copies exactly the ticked rows\' emails (checked against the database)', picked.length === 2 && clip.length === want.length && clip.join() === want.join(), `${picked.length} ticked · ${clip.length} copied · toast "${t2}"`)
  await shot('01-applications-1280')
  const footer = await page.locator('[data-testid="apps-selected"]').textContent()
  check('footer: "2 of N selected · Opened means the employer loaded their applicant list…"', footer.startsWith(`2 of ${c['not-opened-since-oct']} selected`) && footer.includes('Opened means the employer loaded their applicant list with this application in it.'), footer)
  const bulk = await page.locator('[data-testid="bulk-bar"]').textContent()
  check('the bulk bar: Copy candidate emails and Export CSV, nothing else', /Copy candidate emails/.test(bulk) && /Export CSV/.test(bulk) && !/status|archive|ban|delete|email them/i.test(bulk.replace(/Copy candidate emails/, '')), bulk.replace(/\s+/g, ' '))

  // ── the panel ──
  await page.locator('[data-testid="app-row"]').nth(1).click()
  await page.waitForSelector('[data-testid="timeline"]', { timeout: 30000 })
  const p = await page.evaluate(() => ({
    url: location.pathname,
    width: Math.round(document.querySelector('[data-testid="app-panel"]').getBoundingClientRect().width),
    tl: [...document.querySelectorAll('[data-testid="timeline"] b')].map(b => b.textContent),
    // textContent, not innerText: the heading is uppercased by CSS.
    letterHead: document.querySelector('[data-testid="cover-letter"] h4')?.textContent || '',
    letterBody: document.querySelector('[data-testid="cover-letter"] p')?.textContent || '',
    text: document.querySelector('[data-testid="app-panel"]').innerText,
  }))
  check('the panel opens at /admin/applications/<id>, 440px wide', /^\/admin\/applications\/[0-9a-f-]{36}$/.test(p.url) && p.width === 440, `${p.url} · ${p.width}px`)
  check('the timeline starts "Applied" and ends amber "Employer hasn\'t opened it"', p.tl[0] === 'Applied' || p.tl[1] === 'Applied' ? p.tl[p.tl.length - 1] === "Employer hasn't opened it" : false, p.tl.join(' → '))
  check('"Their cover letter", with their letter or "No cover letter with this application"', p.letterHead === 'Their cover letter' && p.letterBody.trim().length > 0, `${p.letterHead} / ${p.letterBody.trim().slice(0, 70)}`)
  check('the automatic "I\'ve applied" message is never shown as theirs', !/I.ve just applied/i.test(p.text))
  check('the advert block says "Last opened an application", not "last signed in"', /Last opened an application/.test(p.text) && !/last signed in/i.test(p.text))
  // View CV: the row said "Candidate · CV", so the button must be a working link, never missing.
  const cv = await page.evaluate(() => { const e = document.querySelector('[data-testid="panel-cv"]'); return e ? { tag: e.tagName, href: e.getAttribute('href') || '', text: e.textContent.trim() } : null })
  const rowSaysCv = await page.evaluate(id => /Candidate · CV/.test(document.querySelector(`[data-app-id="${id}"]`)?.innerText || ''), p.url.split('/').pop())
  check('View CV is a working signed link when the row says CV (never missing)', !!cv && (!rowSaysCv || (cv.tag === 'A' && /^https:\/\//.test(cv.href))), cv ? `${cv.tag} "${cv.text}"${cv.href ? ' (signed link)' : ''} · row says CV: ${rowSaysCv}` : 'no button')
  if (cv?.href) { const res = await fetch(cv.href, { method: 'HEAD' }); check('the signed CV link answers 200', res.status === 200, String(res.status)) }
  // "Last opened an application" = the newest viewed_at on that employer's adverts (erased candidates count).
  const appRow = (await rest(`job_applications?id=eq.${p.url.split('/').pop()}&select=job_id`)).data[0]
  const emp = (await rest(`jobs?id=eq.${appRow.job_id}&select=employer_id`)).data[0].employer_id
  const empJobs = (await rest(`jobs?employer_id=eq.${emp}&select=id`)).data.map(x => x.id)
  const opened = (await rest(`job_applications?job_id=in.(${empJobs.join(',')})&viewed_at=not.is.null&select=viewed_at&order=viewed_at.desc&limit=1`)).data[0]?.viewed_at || null
  const wantLast = opened ? `${new Date(opened).getUTCDate()} ${new Date(opened).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}` : 'Never'
  const shownLast = (p.text.match(/Last opened an application\s*\n?\s*([^\n]+)/) || [])[1]?.trim()
  check('"Last opened an application" = the newest opening on that employer\'s adverts', shownLast === wantLast, `shown "${shownLast}" · database "${wantLast}"`)
  await shot('02-application-panel')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-testid="app-panel"]'), null, { timeout: 10000 })
  // An erased candidate's panel.
  await open('view=erased', 'erased')
  await page.locator('[data-testid="app-row"]').first().click()
  await page.waitForSelector('[data-testid="timeline"]', { timeout: 30000 })
  const pe = await page.evaluate(() => ({
    text: document.querySelector('[data-testid="app-panel"]').innerText,
    letter: !!document.querySelector('[data-testid="cover-letter"]'),
    candDisabled: document.querySelector('[data-testid="panel-candidate"]').disabled,
  }))
  check('an erased candidate\'s panel: "Account erased. The date isn\'t recorded.", no cover letter, no candidate block, Open candidate off', /Account erased\. The date isn.t recorded\./.test(pe.text) && !pe.letter && !/The candidate/.test(pe.text) && pe.candDisabled && /Erased candidate/.test(pe.text) && !/Waiting/.test(pe.text))
  await shot('08-erased-candidate-panel')
  // At 390 the panel is the whole screen.
  await page.setViewportSize({ width: 390, height: 844 })
  const pw = await page.evaluate(() => Math.round(document.querySelector('[data-testid="app-panel"]').getBoundingClientRect().width))
  check('at 390 the panel is full screen', pw === 390, `${pw}px`)
  await page.keyboard.press('Escape')
  await open('view=not-opened-since-oct', 'not-opened-since-oct')
  await shot('03-applications-390')

  // ── the keyboard row: hidden below 1280 on all three pages ──
  for (const w of [390, 1024, 1280]) {
    await page.setViewportSize({ width: w, height: 900 })
    for (const path of ['/admin/jobs', '/admin/users', '/admin/applications']) {
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('main h1') && document.querySelectorAll('kbd').length > 0, null, { timeout: 60000 })
      const shown = await page.evaluate(() => [...document.querySelectorAll('main kbd')].some(k => k.checkVisibility()))
      check(`${w} ${path}: keyboard row ${w >= 1280 ? 'shown' : 'hidden'}`, shown === (w >= 1280))
    }
  }

  // ── no writes ──
  check('the drive saw no write request from any page (auth refreshes aside)', writes.length === 0, writes.slice(0, 3).join(' | '))
} catch (e) {
  bad++; console.log('  FAIL ' + (e?.message || String(e)).split('\n')[0])
} finally {
  await browser.close().catch(() => {})
}
console.log(bad ? `\n${bad} FAILED\n` : '\nall passed\n')
process.exitCode = bad ? 1 : 0
