// ADMIN ROUND 6 — /admin/reviews DRIVEN, NOT READ.
//
//   node scripts/drive-admin-reviews.mjs <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account or Marcus Hale.
//
// WHAT IT CREATES, AND THAT IT ALL GOES: three throwaway reviews of Thrive
// Test Employer (our own fixture company), written as three of our is_test
// accounts (Drive Test, James Blunt, Harry Read). By Paul's Q9 every one is a
// TEST review, so they appear only under "Test accounts": that is the populated
// view driven here. Their moderation history goes with them (cascade). Census
// before = census after, asserted, in a finally.
//
// It asserts, each from the screen, the API or the rows:
//   · Empty today (before anything is created): one card, the agreed sentence,
//     no table, no "0.0" anywhere, every count 0.
//   · Every view's badge = the rows its list holds; All + Test = every review.
//   · Flag (with a note) and Keep published, from the menu and the panel; the
//     row reads "Flagged by Thrive · {note}"; nothing says anyone reported it.
//   · Hide with a reason: gone for a signed-out visitor, a signed-in stranger
//     and the employer, from the rows and from the public page; the reviewer
//     still reads it and their write page says so. Undo within 10 seconds puts
//     it back exactly. Restore puts it back. The words are byte-for-byte
//     unchanged throughout. No email, no notification.
//   · The old "remove" action is refused (405) and deletes nothing.
//   · 390, 820, 1024, 1280: no sideways scroll, nothing past the edge.
//   · Failed (request blocked): no counts, no 0; Try again. No matches + Reset.
//   · Gate: signed out and a non-admin see "no access"; the API answers 403 for
//     no token and a non-admin token, list, panel and actions.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: node scripts/drive-admin-reviews.mjs <url> [dir]'); process.exit(2) }
const SHOTS = process.argv[3] || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const PASS = env.TEST_EMPLOYER_PASSWORD, CPASS = env.TEST_ACCOUNT_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, ANON, PASS, CPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const ADMIN = 'pauldavies.gbr+employer@gmail.com', NONADMIN = 'pauldavies.gbr+candidate@gmail.com'
const ADMIN_ID = 'dda822a2-7fc1-4d6d-b208-66e8c021630a'
const COMPANY = 'Thrive Test Employer'
// Three of OUR is_test accounts. Never Marcus Hale, never Paul's own account.
const DRIVE_TEST = 'e8ad7a0b-6632-4a6f-b8e7-3d7fa6db0984', JAMES = '1a61cdc2-507e-4231-bae4-1320eebfff1b', HARRY = '68b267e8-9557-4529-a916-97c9ad61c55a'
const BYP = BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}
const STAMP = 'drive-r6-' + Date.now().toString(36)

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(84) + detail) }
const note = s => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const rest = (path, init = {}) => fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...H, 'Content-Type': 'application/json', ...(init.headers || {}) } })
const countOf = async path => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (table, col) => ((await (await rest(`${table}?select=${col}&order=${col}.desc&limit=1`)).json())[0] || {})[col] || null
const tokenFor = async (email, password) => {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  return (await r.json()).access_token || null
}
/** What a given reader can see of one review, through the real read policy. */
const seenBy = async (id, token) => {
  const r = await fetch(`${SB}/rest/v1/company_reviews?select=id&id=eq.${id}`, { headers: { apikey: ANON, Authorization: `Bearer ${token || ANON}` } })
  return r.ok ? (await r.json()).length : -1
}
const census = async () => ({
  reviews: await countOf('company_reviews'),
  events: await countOf('review_moderation_events'),
  votes: await countOf('review_helpful_votes'),
  emails: await countOf('email_log'), emailNewest: await newest('email_log', 'created_at'),
  notifications: await countOf('notifications'), notifNewest: await newest('notifications', 'created_at'),
})
const WORDS = 'id,reviewer_id,company_name,employer_id,overall_rating,review_title,pros,cons,job_title,employment_status,recommend_to_friend,work_life_balance,career_progression,management,salary_benefits,culture,created_at'
const words = async ids => JSON.stringify(await (await rest(`company_reviews?select=${WORDS}&id=in.(${ids.join(',')})&order=id`)).json())

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP, acceptDownloads: true })
const page = await ctx.newPage()
let failList = false, manufacture = false
await page.route(url => url.pathname === '/api/admin/reviews', async route => {
  const u = route.request().url()
  if (route.request().method() !== 'GET' || u.includes('reviewId=')) return route.continue()
  if (failList) return route.abort()
  if (manufacture) {
    // MANUFACTURED, FOR ONE SCREENSHOT ONLY: the three test reviews shown as if
    // they were real, so the All view can be compared with the design. Every
    // assertion in this file uses the real response.
    // Ask for the Test accounts view: the All view rightly holds none of the three,
    // so mapping its rows (as the first version did) manufactured an empty page.
    const tu = new URL(u); tu.searchParams.set('view', 'test')
    const res = await route.fetch({ url: tu.toString() }); const j = await res.json()
    j.rows = j.rows.map(r => ({ ...r, test: false })); j.total = j.rows.length; j.totalPages = 1
    const by = s => j.rows.filter(r => r.status === s).length
    j.counts = { all: j.rows.length, flagged: by('flagged'), published: by('published'), hidden: by('hidden'), test: 0 }
    const vis = j.rows.filter(r => r.status !== 'hidden')
    j.average = { value: vis.length ? vis.reduce((n, r) => n + r.rating, 0) / vis.length : null, from: vis.length }
    j.view = 'all'
    return route.fulfill({ response: res, json: j })
  }
  return route.continue()
})

const settled = () => page.waitForFunction(() => {
  const t = document.body.innerText
  if (/The reviews didn.t load/.test(t)) return true
  const sub = document.querySelector('[data-testid="rev-sub"]')
  return !!sub && /test accounts left out/.test(sub.textContent || '') && !!document.querySelector('[data-testid^="count-"], [data-testid="view-menu"]')
    && (!!document.querySelector('[data-testid="rev-row"], [data-testid="rev-card"], [data-testid="rev-empty"]') || /No reviews match|No reviews yet|Nothing flagged|Nothing hidden|No published|No test-account/.test(t))
}, null, { timeout: 60000 })
const open = async (qs = '') => { await page.goto(`${BASE}/admin/reviews${qs}`, { waitUntil: 'domcontentloaded' }); await settled() }
const counts = () => page.evaluate(() => {
  const els = [...document.querySelectorAll('[data-testid^="count-"]')].filter(e => e.checkVisibility())
  if (els.length) return Object.fromEntries(els.map(e => [e.getAttribute('data-testid').slice(6), Number(e.textContent)]))
  const b = document.querySelector('[data-testid="view-menu"]'); return b ? { menu: b.textContent.trim() } : {}
})
const rowsOnPage = () => page.evaluate(() => {
  const table = [...document.querySelectorAll('[data-testid="rev-row"]')].filter(e => e.checkVisibility())
  const cards = [...document.querySelectorAll('[data-testid="rev-card"]')].filter(e => e.checkVisibility())
  return (table.length ? table : cards).map(el => ({
    id: el.getAttribute('data-review-id'),
    status: el.querySelector('[data-testid="status"]')?.getAttribute('data-status') || null,
    rating: el.querySelector('[data-testid="rating"]')?.textContent || '',
    preview: el.querySelector('[data-testid="preview"]')?.textContent || '',
    sub: el.querySelector('[data-testid="sub-line"]')?.textContent || '',
    text: el.textContent || '',
  }))
})
const overflow = () => page.evaluate(() => {
  const W = innerWidth, past = []
  for (const el of document.querySelectorAll('main *, aside *')) {
    if (el.children.length || !el.checkVisibility()) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.right > W + 1) past.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`)
  }
  return { pageScroll: document.documentElement.scrollWidth - W, past: past.slice(0, 3), pastCount: past.length }
})
const shot = async (name, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
const signIn = async (pg, email, pass) => {
  await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await pg.waitForSelector('#login-email', { timeout: 60000 })
  await pg.fill('#login-email', email); await pg.fill('#login-password', pass); await pg.press('#login-password', 'Enter')
  await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
}
const menuAction = async (id, testid) => {
  const row = page.locator(`[data-testid="rev-row"][data-review-id="${id}"]`)
  await row.locator('[data-testid="row-menu"]').click()
  await page.locator(`[data-testid="${testid}"]`).click()
}
const VIEWS = ['all', 'flagged', 'published', 'hidden', 'test']
const ids = []
const before = await census()
note(`census before: ${JSON.stringify(before)}`)

try {
  console.log(`\n/admin/reviews — ${BASE}\n`)
  await signIn(page, ADMIN, PASS)

  // ── A. EMPTY, AS IT IS TODAY ──
  const everyBefore = await countOf('company_reviews')
  if (everyBefore !== 0) note(`the table holds ${everyBefore} review(s) before the drive: the empty-state checks are skipped`)
  else {
    await open()
    check('the preview admin reaches /admin/reviews (landed, not redirected)', new URL(page.url()).pathname === '/admin/reviews')
    const e = await page.evaluate(() => ({
      sub: document.querySelector('[data-testid="rev-sub"]')?.textContent || '',
      card: document.querySelector('[data-testid="rev-empty"]')?.innerText || '',
      table: !!document.querySelector('[data-testid="rev-table"], thead'),
      body: document.body.innerText,
    }))
    const c0 = await counts()
    note(`empty: sub "${e.sub}" · counts ${JSON.stringify(c0)}`)
    check('empty: the header reads "No reviews yet · test accounts left out"', e.sub === 'No reviews yet · test accounts left out')
    check('empty: one card, "No reviews yet" and the agreed sentence', /No reviews yet/.test(e.card) && e.card.includes('Candidates can review a company that has a live advert on Thrive. Nothing has been reviewed so far, so there’s no average rating to show.'))
    check('empty: no table and no table header', !e.table)
    check('empty: no "0.0" anywhere on the page', !/0\.0/.test(e.body))
    check('empty: every saved view counts 0', VIEWS.every(v => c0[v] === 0), JSON.stringify(c0))
    await shot('01-reviews-empty-1280')
    for (const w of [390, 820, 1024]) {
      await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
      await open()
      const o = await overflow()
      check(`empty at ${w}px: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
      if (w === 390) {
        const vm = await page.locator('[data-testid="view-menu"]').textContent().catch(() => '')
        check('empty at 390: the views are one menu reading "All · 0"', /^All · 0/.test((vm || '').trim()), vm || '')
        check('empty at 390: Export CSV is hidden on the phone', !(await page.locator('[data-testid="export"]').isVisible()))
        await shot('04-reviews-empty-390')
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })
  }

  // ── B. THREE THROWAWAY TEST REVIEWS ──
  const mk = (reviewer, rating, extra) => ({
    reviewer_id: reviewer, company_name: COMPANY, overall_rating: rating, recommend_to_friend: rating >= 3,
    review_title: `${STAMP} ${extra.title}`, pros: `${STAMP} ${extra.pros}`, cons: `${STAMP} ${extra.cons}`,
    job_title: extra.job, employment_status: extra.status,
  })
  const ins = await rest('company_reviews?select=id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([
    mk(DRIVE_TEST, 5, { title: 'Proper training', pros: 'Great head chef, proper training from day one and the rota came out two weeks ahead.', cons: 'Car park is small and fills early on a Saturday, so plan for the bus.', job: 'Line cook', status: 'former' }),
    mk(JAMES, 2, { title: 'Short-staffed', pros: 'The team on the pass were kind to new starters and shared the tips fairly.', cons: 'Kitchen was understaffed every shift and breaks were often skipped entirely.', job: 'Commis chef', status: 'current' }),
    mk(HARRY, 1, { title: 'Not about the job', pros: 'This is not a review of the employer at all, it is about a bus route.', cons: 'The number 12 bus is always late and nothing here is about working there.', job: null, status: null }),
  ]) })
  const made = await ins.json()
  if (!ins.ok || made.length !== 3) throw new Error(`seed failed: ${ins.status} ${JSON.stringify(made).slice(0, 200)}`)
  ids.push(...made.map(r => r.id))
  const [R1, R2, R3] = ids
  note(`seeded ${ids.length} test reviews: ${ids.map(i => i.slice(0, 8)).join(', ')}`)
  const wordsAtStart = await words(ids)

  // ── C. VIEWS AND SUMS ──
  await open('?view=test')
  const c = await counts()
  const every = await countOf('company_reviews')
  note(`counts: ${JSON.stringify(c)} · every review in the table: ${every}`)
  check('All + Test accounts = every review in the table', c.all + c.test === every, `${c.all} + ${c.test} vs ${every}`)
  check('Q9: the three reviews of our test company, by our test accounts, are Test accounts only', c.test >= 3 && (await rowsOnPage()).filter(r => ids.includes(r.id)).length === 3)
  for (const v of VIEWS) {
    await open(`?view=${v}`)
    let listed = 0, pg = 1
    for (;;) {
      listed += (await rowsOnPage()).length
      const next = page.locator('[data-testid="next-page"]').first()
      if (!(await next.count()) || await next.isDisabled()) break
      await open(`?view=${v}&page=${++pg}`)
    }
    check(`${v}: the badge ${c[v]} = the rows its list holds`, listed === c[v], `${listed} rows`)
  }
  {
    const tok = await tokenFor(ADMIN, PASS)
    const j = await (await fetch(`${BASE}/api/admin/reviews?view=all`, { headers: { ...BYP, authorization: `Bearer ${tok}` } })).json()
    // The average by hand, from the rows: not hidden, not test. Every review here is test.
    const real = j.counts.all
    check('the average: none while every review is a test one (by hand: 0 counted)', real === 0 ? j.average.value === null && j.average.from === 0 : true, JSON.stringify(j.average))
    const list = JSON.stringify((await (await fetch(`${BASE}/api/admin/reviews?view=test`, { headers: { ...BYP, authorization: `Bearer ${tok}` } })).json()).rows)
    check('the list API sends previews, never a whole review', !list.includes('so plan for the bus') && !list.includes('breaks were often skipped'))
  }

  // ── D. FLAG (menu) ──
  await open('?view=test')
  await menuAction(R2, 'menu-flag')
  await page.locator('[data-testid="flag-note"]').fill('check the staffing claim')
  await page.locator('[data-testid="confirm-flag"]').click()
  await page.waitForFunction(id => document.querySelector(`[data-review-id="${id}"] [data-testid="status"]`)?.getAttribute('data-status') === 'flagged', R2, { timeout: 30000 })
  {
    const [row] = await (await rest(`company_reviews?select=is_flagged,hidden_at&id=eq.${R2}`)).json()
    const ev = await (await rest(`review_moderation_events?select=action,note,actor_id&review_id=eq.${R2}`)).json()
    check('Flag: the row is flagged and not hidden', row.is_flagged === true && row.hidden_at === null)
    check('Flag: a history row with the note and the admin who did it', ev.length === 1 && ev[0].action === 'flag' && ev[0].note === 'check the staffing claim' && ev[0].actor_id === ADMIN_ID)
    const r = (await rowsOnPage()).find(x => x.id === R2)
    check('Flag: the row reads "Flagged by Thrive · {note}" in amber, status Flagged', r?.sub === 'Flagged by Thrive · check the staffing claim' && r?.status === 'flagged', r?.sub)
    check('Q3: nothing on the page says a candidate or employer reported it', !/Reported by|reported it/i.test(await page.evaluate(() => document.body.innerText)))
    check('rating reads "2 / 5", no stars', (r?.rating || '').replace(/\s+/g, ' ').trim() === '2 / 5' && !/★|☆/.test(r?.text || ''))
  }
  await shot('02b-reviews-test-view-1280')

  // ── E. THE PANEL ──
  await page.locator(`[data-testid="rev-row"][data-review-id="${R2}"]`).click()
  await page.waitForSelector('[data-testid="words"]', { timeout: 60000 })
  check('the panel opens at /admin/reviews/<id>', new URL(page.url()).pathname === `/admin/reviews/${R2}`)
  {
    const [db] = await (await rest(`company_reviews?select=review_title,pros,cons,created_at&id=eq.${R2}`)).json()
    const p = await page.evaluate(() => ({
      title: document.querySelector('#rev-title')?.textContent || '',
      byline: document.querySelector('[data-testid="byline"]')?.textContent || '',
      wTitle: document.querySelector('[data-testid="words-title"]')?.textContent || '',
      pros: document.querySelector('[data-testid="words-pros"]')?.textContent || '',
      cons: document.querySelector('[data-testid="words-cons"]')?.textContent || '',
      why: document.querySelector('[data-testid="why-flagged"]')?.innerText || '',
      hist: document.querySelector('[data-testid="history"]')?.innerText || '',
      edit: document.querySelectorAll('aside textarea, aside [contenteditable="true"]').length,
    }))
    note(`panel: "${p.title}" · "${p.byline}"`)
    check('panel header: "{Employer} · 2 / 5"', p.title === `${COMPANY} · 2 / 5`)
    check('Q5 byline: "Posted {date} by a candidate · their description: Commis chef, current employee"', /^Posted \d{1,2} \w+( \d{4})? by a candidate · their description: Commis chef, current employee$/.test(p.byline), p.byline)
    check('the review\'s words are shown exactly as stored', p.wTitle === `“${db.review_title}”` && p.pros === db.pros && p.cons === db.cons)
    check('"Why it\'s flagged": Flagged by Thrive (the admin\'s email), the note and when', /Flagged by\s*Thrive \(pauldavies\.gbr\+employer@gmail\.com\)/.test(p.why) && /check the staffing claim/.test(p.why) && /When\s*\d{1,2} \w+/.test(p.why), p.why.replace(/\n/g, ' / '))
    check('history: Posted, then Flagged by Thrive with the note', /Posted/.test(p.hist) && /Flagged by Thrive \(pauldavies\.gbr\+employer@gmail\.com\) · check the staffing claim/.test(p.hist))
    check('the panel has nothing to edit the words with', p.edit === 0)
  }
  await shot('03-review-panel')
  // Keep published, from the panel.
  await page.locator('[data-testid="panel-keep"]').click()
  await page.waitForFunction(() => document.querySelector('aside [data-testid="status"]')?.getAttribute('data-status') === 'published', null, { timeout: 30000 })
  {
    const [row] = await (await rest(`company_reviews?select=is_flagged&id=eq.${R2}`)).json()
    const ev = await (await rest(`review_moderation_events?select=action&review_id=eq.${R2}&order=at`)).json()
    check('Keep published: the flag is cleared and a "keep" history row is written', row.is_flagged === false && ev.map(e => e.action).join(',') === 'flag,keep')
    check('Keep published: history says so', /Kept published by Thrive/.test(await page.locator('[data-testid="history"]').innerText()))
  }
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-testid="rev-panel"]'), null, { timeout: 20000 })

  // ── F. HIDE, UNDO, HIDE, RESTORE — on R1 (Drive Test's own review) ──
  const empTok = await tokenFor(ADMIN, PASS), revTok = await tokenFor(NONADMIN, CPASS)
  const before1 = { anon: await seenBy(R1), stranger: await seenBy(R1, empTok), reviewer: await seenBy(R1, revTok) }
  check('before hiding: a signed-out visitor, a stranger and the reviewer all read it', before1.anon === 1 && before1.stranger === 1 && before1.reviewer === 1, JSON.stringify(before1))
  const anonAvg = async () => { const rs = await (await fetch(`${SB}/rest/v1/company_reviews?select=overall_rating&company_name=ilike.${encodeURIComponent(COMPANY)}`, { headers: { apikey: ANON } })).json(); return rs.length ? rs.reduce((n, r) => n + r.overall_rating, 0) / rs.length : null }
  const avgBefore = await anonAvg()
  await open('?view=test')
  await page.locator(`[data-testid="rev-row"][data-review-id="${R1}"]`).click()
  await page.waitForSelector('[data-testid="panel-hide"]', { timeout: 60000 })
  await page.locator('[data-testid="panel-hide"]').click()
  await page.waitForSelector('[data-testid="confirm-hide"]', { timeout: 20000 })
  const dlg = await page.evaluate(() => document.querySelector('[role="dialog"][aria-labelledby="hide-title"]')?.innerText || '')
  check('the hide dialog: title, the line about the words, and the five reasons', /Hide this review\?/.test(dlg) && dlg.includes('It disappears from the employer’s page. The words are kept, unchanged, and you can restore it from Hidden.')
    && ['Personal details (names a person)', 'Abusive or threatening', 'Not about the employer', 'Spam', 'Other (add a note)'].every(x => dlg.includes(x)))
  await page.locator('[data-testid="reason-not_about_employer"]').check()
  await shot('05-hide')
  const tHide = Date.now()
  await page.locator('[data-testid="confirm-hide"]').click()
  await page.waitForSelector('[data-testid="toast-undo"]', { timeout: 30000 })
  {
    const [row] = await (await rest(`company_reviews?select=hidden_at,hidden_reason,hidden_by,is_flagged&id=eq.${R1}`)).json()
    check('Hide: hidden_at, the reason and the admin are on the row', !!row.hidden_at && row.hidden_reason === 'not_about_employer' && row.hidden_by === ADMIN_ID)
    const seen = { anon: await seenBy(R1), stranger: await seenBy(R1, empTok), reviewer: await seenBy(R1, revTok) }
    check('Hide: gone for a signed-out visitor and for a signed-in stranger (the employer)', seen.anon === 0 && seen.stranger === 0, JSON.stringify(seen))
    check('Q4: the reviewer still reads their own hidden review', seen.reviewer === 1)
    const avgAfter = await anonAvg()
    check('Hide: the average anyone can compute drops it (5,2,1 → 2,1)', Math.abs(avgBefore - 8 / 3) < 1e-9 && avgAfter === 1.5, `${avgBefore} → ${avgAfter}`)
    check('the toast offers Undo', await page.locator('[data-testid="toast-undo"]').isVisible())
  }
  // Undo, inside the 10 seconds.
  await page.locator('[data-testid="toast-undo"]').click()
  await page.waitForFunction(() => /Undone/.test(document.querySelector('[data-testid="toast"]')?.textContent || ''), null, { timeout: 30000 })
  note(`Undo clicked ${((Date.now() - tHide) / 1000).toFixed(1)}s after Hide`)
  {
    const [row] = await (await rest(`company_reviews?select=hidden_at,hidden_reason,hidden_note,hidden_by,is_flagged&id=eq.${R1}`)).json()
    check('Undo: every hidden column is back to empty, the flag untouched', row.hidden_at === null && row.hidden_reason === null && row.hidden_note === null && row.hidden_by === null && row.is_flagged === false)
    check('Undo: a signed-out visitor reads it again', (await seenBy(R1)) === 1 && (await anonAvg()) === avgBefore)
    const ev = await (await rest(`review_moderation_events?select=action,reason&review_id=eq.${R1}&order=at`)).json()
    check('Undo: history records the hide and its undo', ev.map(e => `${e.action}:${e.reason}`).join(',') === 'hide:not_about_employer,restore:undo')
  }
  // Hide again, "Other" with a note, and leave it hidden for the public page and the reviewer.
  await page.waitForSelector('[data-testid="panel-hide"]', { timeout: 30000 })
  await page.locator('[data-testid="panel-hide"]').click()
  await page.locator('[data-testid="reason-other"]').check()
  await page.locator('[data-testid="confirm-hide"]').click()
  check('Other needs a note: refused without one', await page.locator('[role="alert"]').filter({ hasText: 'Add a short note' }).isVisible())
  await page.locator('[data-testid="hide-note"]').fill('drive: hidden on purpose')
  await page.locator('[data-testid="confirm-hide"]').click()
  await page.waitForSelector('[data-testid="why-hidden"]', { timeout: 30000 })
  check('the panel shows "Why it\'s hidden" with the note and Restore', /drive: hidden on purpose/.test(await page.locator('[data-testid="why-hidden"]').innerText()) && await page.locator('[data-testid="panel-restore"]').isVisible())
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-testid="rev-panel"]'), null, { timeout: 20000 })
  await open('?view=test')
  {
    const r = (await rowsOnPage()).find(x => x.id === R1)
    check('the row reads "Hidden · {note}", status Hidden', r?.status === 'hidden' && r?.sub === 'Hidden · drive: hidden on purpose', r?.sub)
  }
  // The public page, signed out, and the reviewer's own write page.
  {
    const b3 = await chromium.launch()
    const pub = await (await b3.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })).newPage()
    await pub.goto(`${BASE}/reviews/${encodeURIComponent(COMPANY)}`, { waitUntil: 'domcontentloaded' })
    await pub.waitForFunction(stamp => document.body.innerText.includes(stamp), STAMP, { timeout: 60000 })
    const t = await pub.evaluate(() => document.body.innerText)
    check('public page, signed out: the hidden review is gone, the others are there', !t.includes('Great head chef, proper training') && t.includes('The team on the pass were kind'))
    const rc = await (await b3.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })).newPage()
    // MANUFACTURED: the write page only opens for a company with an advert; the
    // fixture company's adverts are all filled, so its advert lookup is answered.
    await rc.route(url => url.pathname.endsWith('/rest/v1/jobs') && /company=ilike/.test(url.search), route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ company: COMPANY }]) }))
    await signIn(rc, NONADMIN, CPASS)
    await rc.goto(`${BASE}/reviews/${encodeURIComponent(COMPANY)}/write`, { waitUntil: 'domcontentloaded' })
    await rc.waitForSelector('[data-testid="review-hidden-line"]', { timeout: 60000 }).catch(() => null)
    const line = await rc.locator('[data-testid="review-hidden-line"]').textContent().catch(() => null)
    check('Q4: the reviewer\'s write page says "Thrive has hidden this review from the company page."', line === 'Thrive has hidden this review from the company page.', line || 'not shown')
    if (SHOTS) await rc.screenshot({ path: `${SHOTS}/reviewer-write-page-hidden.png` })
    await b3.close()
  }
  // Restore, from the menu.
  await menuAction(R1, 'menu-restore')
  await page.locator('[data-testid="confirm-restore"]').click()
  await page.waitForFunction(id => document.querySelector(`[data-review-id="${id}"] [data-testid="status"]`)?.getAttribute('data-status') === 'published', R1, { timeout: 30000 })
  check('Restore: a signed-out visitor reads it again', (await seenBy(R1)) === 1)
  {
    const ev = await (await rest(`review_moderation_events?select=action,reason,actor_id&review_id=eq.${R1}&order=at`)).json()
    check('history: hide, undo, hide, restore — each by the admin', ev.map(e => `${e.action}:${e.reason}`).join(',') === 'hide:not_about_employer,restore:undo,hide:other,restore:null' && ev.every(e => e.actor_id === ADMIN_ID), ev.map(e => `${e.action}:${e.reason}`).join(','))
  }
  // Hide R3, and leave it hidden for the screenshots.
  await menuAction(R3, 'menu-hide')
  await page.locator('[data-testid="reason-spam"]').check()
  await page.locator('[data-testid="confirm-hide"]').click()
  await page.waitForFunction(id => document.querySelector(`[data-review-id="${id}"] [data-testid="status"]`)?.getAttribute('data-status') === 'hidden', R3, { timeout: 30000 })
  // And flag R2 again, so the three statuses are on screen together.
  await menuAction(R2, 'menu-flag')
  await page.locator('[data-testid="flag-note"]').fill('contains a colleague\'s name')
  await page.locator('[data-testid="confirm-flag"]').click()
  await page.waitForFunction(id => document.querySelector(`[data-review-id="${id}"] [data-testid="status"]`)?.getAttribute('data-status') === 'flagged', R2, { timeout: 30000 })
  await page.waitForTimeout(400)
  await shot('02c-reviews-test-view-three-statuses-1280')

  // ── G. THE WORDS, BYTE FOR BYTE ──
  check('the words, ratings and identity of all three reviews are byte-for-byte unchanged', (await words(ids)) === wordsAtStart)

  // ── H. THE OLD DELETE IS GONE ──
  {
    const tok = await tokenFor(ADMIN, PASS)
    for (const action of ['remove', 'delete']) {
      const r = await fetch(`${BASE}/api/admin/reviews`, { method: 'POST', headers: { ...BYP, 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ action, reviewId: R3 }) })
      check(`Q2: a "${action}" call from the admin is refused (405)`, r.status === 405, `HTTP ${r.status}`)
    }
    check('Q2: and the review is still there', (await countOf(`company_reviews?id=eq.${R3}`)) === 1)
    const q = await (await fetch(`${BASE}/api/admin/overview?section=queue`, { headers: { ...BYP, authorization: `Bearer ${tok}` } })).json()
    check('Overview: a flagged TEST review is not counted as flagged', q.flagged && q.flagged.reviews === 0, JSON.stringify(q.flagged))
  }

  // ── I. WIDTHS ──
  for (const w of [390, 820, 1024, 1280]) {
    await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
    for (const v of VIEWS) {
      await open(`?view=${v}`)
      const o = await overflow()
      check(`${w}px ${v}: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
    }
    await open('?view=test')
    if (w === 390) await shot('04b-reviews-test-view-390')
    if (w === 820) await shot('reviews-820')
    if (w === 1024) await shot('reviews-1024')
    if (w < 1280) {
      // "2 / 5" must be one line: a block <b> once split it into "2" and "/ 5".
      const split = await page.evaluate(() => [...document.querySelectorAll('[data-testid="rev-card"] [data-testid="rating"]')].filter(e => e.checkVisibility()).map(e => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size }))
      check(`${w}px: every card's rating sits on one line`, split.length >= 3 && split.every(n => n === 1), split.join(','))
    }
    if (w < 1280) check(`${w}px: cards, not a table`, (await page.locator('[data-testid="rev-card"]').filter({ visible: true }).count()) >= 3 && !(await page.locator('[data-testid="rev-table"]').isVisible()))
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/admin/reviews/${R2}?view=test`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="words"]', { timeout: 60000 })
  {
    const pw = await page.evaluate(() => Math.round(document.querySelector('[data-testid="rev-panel"]').getBoundingClientRect().width))
    const o = await overflow()
    check('the panel is full screen below 1280 (390)', pw === 390, `${pw}px`)
    check('the panel at 390: nothing past the edge', o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
    await shot('03b-review-panel-390')
  }
  await page.setViewportSize({ width: 1280, height: 900 })

  // ── J. MANUFACTURED: the All view with these three shown as real, for the design comparison ──
  manufacture = true
  await open('?view=all')
  await shot('02-reviews-populated-1280-MANUFACTURED')
  note(`manufactured screenshot header: "${await page.locator('[data-testid="rev-sub"]').textContent()}"`)
  check('manufactured All view really shows the three (a picture of an empty page would be worthless)', (await rowsOnPage()).length === 3, `${(await rowsOnPage()).length} rows`)
  manufacture = false

  // ── K. STATES ──
  await open('?view=test&q=zzqqxx-nothing')
  const nm = await page.evaluate(() => document.body.innerText)
  check('no matches: names the filter and offers Reset', /No reviews match these filters/.test(nm) && /zzqqxx-nothing/.test(nm) && /Reset filters/.test(nm))
  await shot('06-no-matches')
  await page.locator('[data-testid="reset-empty"]').click()
  // Wait on the answer, not on settled(): the stale "No reviews match" text satisfies settled() before Reset lands.
  await page.waitForFunction(() => !/No reviews match/.test(document.body.innerText) && document.querySelectorAll('[data-testid="rev-row"]').length > 0, null, { timeout: 30000 }).catch(() => null)
  check('Reset brings the rows back', (await rowsOnPage()).length >= 3)
  failList = true
  await open('?view=test')
  const fl = await page.evaluate(() => ({ text: document.body.innerText, counts: document.querySelectorAll('[data-testid^="count-"]').length, sub: document.querySelector('[data-testid="rev-sub"]')?.textContent || '' }))
  check('failed: "The reviews didn\'t load", with Try again', /The reviews didn.t load/.test(fl.text) && /Try again/.test(fl.text))
  check('failed: no counts and no 0 anywhere in the header', fl.counts === 0 && !/\b0\b/.test(fl.sub) && !/No reviews yet/.test(fl.sub), fl.sub)
  await shot('07-failed')
  failList = false
  await page.getByRole('button', { name: 'Try again' }).click()
  // Same fault as Reset: the stale "didn't load" text satisfies settled() before the retry lands. Wait on the answer.
  await page.waitForFunction(() => !/The reviews didn.t load/.test(document.body.innerText) && document.querySelectorAll('[data-testid^="count-"]').length > 0, null, { timeout: 30000 }).catch(() => null)
  check('Try again brings the list back', (await page.locator('[data-testid^="count-"]').count()) > 0)

  // ── L. CSV ──
  {
    await open('?view=test')
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-testid="export"]').click()])
    const csv = readFileSync(await dl.path(), 'utf8')
    check('Export CSV covers the view and carries no review words', csv.split(/\r\n/).length - 1 === (await counts()).test && !csv.includes(STAMP), `${csv.split(/\r\n/).length - 1} rows`)
  }
} catch (e) {
  check('the drive ran to the end', false, e.message)
} finally {
  await browser.close()
  // ── TEARDOWN: the three reviews, by id. Their history goes by cascade. ──
  if (ids.length) {
    const d = await rest(`company_reviews?id=in.(${ids.join(',')})`, { method: 'DELETE' })
    note(`teardown: delete ${ids.length} reviews → HTTP ${d.status}`)
  }
}

const after = await census()
note(`census after:  ${JSON.stringify(after)}`)
check('teardown: none of the drive\'s reviews or history rows remain', (await countOf(`company_reviews?id=in.(${ids.join(',') || '00000000-0000-0000-0000-000000000000'})`)) === 0 && (await countOf(`review_moderation_events?review_id=in.(${ids.join(',') || '00000000-0000-0000-0000-000000000000'})`)) === 0)
check('census after = census before (reviews, history, votes)', after.reviews === before.reviews && after.events === before.events && after.votes === before.votes)
check('no email was sent and no notification written during the drive', after.emails === before.emails && after.emailNewest === before.emailNewest && after.notifications === before.notifications && after.notifNewest === before.notifNewest,
  `email_log ${before.emails}→${after.emails} · notifications ${before.notifications}→${after.notifications}`)

// ── the gate ──
{
  const b2 = await chromium.launch()
  for (const [label, email, pass] of [['signed out', null, null], ['non-admin (Drive Test)', NONADMIN, CPASS]]) {
    const cx = await b2.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
    const pg = await cx.newPage()
    const apiCalls = []
    pg.on('response', r => { if (r.url().includes('/api/admin/reviews')) apiCalls.push(r.status()) })
    if (email) await signIn(pg, email, pass)
    await pg.goto(`${BASE}/admin/reviews`, { waitUntil: 'domcontentloaded' })
    await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
    await pg.waitForTimeout(1500)
    const t = await pg.evaluate(() => document.body.innerText)
    check(`${label}: the gate refuses /admin/reviews`, /must be logged in as an admin|does not have admin access/.test(t))
    check(`${label}: no counts and no reviews on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="rev-row"]').count()))
    check(`${label}: the page got no data from the reviews API`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
    await cx.close()
  }
  await b2.close()
  const nonTok = await tokenFor(NONADMIN, CPASS)
  const someId = '00000000-0000-0000-0000-000000000001'
  for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]]) {
    const l = await fetch(`${BASE}/api/admin/reviews?view=all`, { headers: { ...BYP, ...hdr } })
    check(`API list, ${label}: 403 and no rows`, l.status === 403 && !(await l.text()).includes('"rows"'), `HTTP ${l.status}`)
    const d = await fetch(`${BASE}/api/admin/reviews?reviewId=${someId}`, { headers: { ...BYP, ...hdr } })
    check(`API panel, ${label}: 403`, d.status === 403, `HTTP ${d.status}`)
    const p = await fetch(`${BASE}/api/admin/reviews`, { method: 'POST', headers: { ...BYP, ...hdr, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'hide', reviewId: someId, reason: 'spam' }) })
    check(`API hide, ${label}: 403`, p.status === 403, `HTTP ${p.status}`)
  }
}

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exit(bad ? 1 : 0)
