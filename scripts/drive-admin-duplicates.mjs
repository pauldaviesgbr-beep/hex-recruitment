// ADMIN ROUND 4 — /admin/duplicates DRIVEN, NOT READ.
//
//   node scripts/drive-admin-duplicates.mjs <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account.
//
// DECISIONS ARE MADE ONLY ON THROWAWAY TEST CANDIDATES IT CREATES (Paul's Q10),
// in the Test accounts view, and it ENFORCES that: every decision request the
// page sends is intercepted, and any whose userId is not one of this run's
// throwaways is aborted and counted as a failure. So no click — however a
// selector misfires — can hide or show Kyriaki, Rodrigue or anybody real.
// Their rows are read before and after and must be identical.
//
// The throwaways: two auth users with example.com addresses (no email is sent:
// admin.createUser with email_confirm), each with a candidate_profiles row
// flagged is_test, both named "Zzdupe <run letters>" so they form one group of
// their own. Creating an auth user also creates an employees row (the
// on_auth_user_created trigger); deleting the user cascades every dependent.
// Dependents are counted before the delete and must be zero after it.
//
// What it asserts, each from the screen or the rows:
//   · 390, 820, 1024, 1280, every view: no sideways scroll, nothing past the
//     edge; the count equals the list; profiles side by side at 1280 and
//     stacked below.
//   · Waiting = the Overview's queue = the menu badge.
//   · Every visibility badge on every view matches is_discoverable (and its
//     cause) in the database.
//   · Same person + toast Undo; Different people (narrowed: a profile hidden
//     for another reason stays hidden) + Undo this decision; Close the group
//     ('kept') + Undo. Each result read from the rows, decidedBy and
//     visibleBefore included.
//   · Blocking the list request shows the failed state with no counts and no
//     0; Try again brings it back.

import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: node scripts/drive-admin-duplicates.mjs <url> [dir]'); process.exit(2) }
const SHOTS = process.argv[3] || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, PASS = env.TEST_EMPLOYER_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, PASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const ADMIN = 'pauldavies.gbr+employer@gmail.com'

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(84) + detail) }
const note = s => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' }
const rest = async (path, init = {}) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...H, Prefer: 'return=representation', ...(init.headers || {}) } })
  const t = await r.text()
  if (!r.ok) throw new Error(`${path}: ${r.status} ${t.slice(0, 200)}`)
  return t ? JSON.parse(t) : null
}
const authAdmin = async (method, path, body) => {
  const r = await fetch(`${SB}/auth/v1/admin/${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text()
  if (!r.ok) throw new Error(`auth ${path}: ${r.status} ${t.slice(0, 200)}`)
  return t ? JSON.parse(t) : null
}

// ── the run's throwaways ──
const run = Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('')
const NAME = `Zzdupe ${run[0].toUpperCase()}${run.slice(1)}`
const made = [] // user ids, for the teardown
const REAL_KEYS = ['kyriaki kyrstavridou', 'fotue rodrigue tegue']

async function makeCandidate(letter, profile) {
  const email = `zzdupe-${run}-${letter}@example.com`
  const u = await authAdmin('POST', 'users', { email, email_confirm: true, user_metadata: { role: 'employee', full_name: NAME } })
  const id = u.id || u.user?.id
  made.push(id)
  await rest('candidate_profiles?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({ user_id: id, email, full_name: NAME, is_test: true, created_at: new Date(Date.now() - (letter === 'a' ? 3 : 1) * 3600e3).toISOString(), ...profile }) })
  return { id, email }
}
const readRows = async ids => rest(`candidate_profiles?select=user_id,email,full_name,is_discoverable,duplicate_hold&user_id=in.(${ids.join(',')})`)
const hold = r => r?.duplicate_hold || {}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {} })
const page = await ctx.newPage()
const posts = [], refused = []
let failList = false, emptyWaiting = false

// THE GUARD. Every decision request passes through here.
await page.route('**/api/admin/duplicates', async route => {
  const req = route.request()
  if (req.method() === 'POST') {
    let body = {}; try { body = JSON.parse(req.postData() || '{}') } catch {}
    if (!made.includes(body.userId)) { refused.push(`${body.verdict} ${body.userId}`); return route.abort() }
    posts.push(`${body.verdict} ${body.userId.slice(0, 8)}`)
    return route.continue()
  }
  if (failList) return route.abort()
  if (emptyWaiting) {
    const res = await route.fetch(); const j = await res.json()
    j.views.waiting = []; j.counts.waiting = 0
    return route.fulfill({ response: res, json: j })
  }
  return route.continue()
})

const settled = () => page.waitForFunction(() => {
  if (/The duplicates didn.t load/.test(document.body.innerText)) return true
  const sub = document.querySelector('[data-testid="dup-sub"]')
  return !!sub && /groups? waiting/.test(sub.textContent || '') && !!document.querySelector('[data-testid^="count-"]')
}, null, { timeout: 60000 })
const open = async view => { await page.goto(`${BASE}/admin/duplicates${view && view !== 'waiting' ? `?view=${view}` : ''}`, { waitUntil: 'domcontentloaded' }); await settled() }
const counts = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid^="count-"]')].filter(e => e.checkVisibility()).map(e => [e.getAttribute('data-testid').slice(6), Number(e.textContent)])))
const groupsOnPage = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="dup-group"]')].map(g => ({
  key: g.getAttribute('data-key'), status: g.getAttribute('data-status'),
  profiles: [...g.querySelectorAll('[data-testid="dup-profile"]')].map(p => {
    const r = p.getBoundingClientRect()
    return { user: p.getAttribute('data-user'), vis: p.getAttribute('data-vis'), visible: p.getAttribute('data-visible'), badge: p.querySelector('[data-testid="vis-badge"]')?.textContent || '', top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left) }
  }),
})))
const overflow = () => page.evaluate(() => {
  const W = innerWidth
  const past = []
  for (const el of document.querySelectorAll('main *')) {
    if (el.children.length || !el.checkVisibility()) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.right > W + 1) past.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`)
  }
  return { pageScroll: document.documentElement.scrollWidth - W, past: past.slice(0, 3), pastCount: past.length }
})
const shot = async (name, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
const toastText = async () => (await page.locator('[data-testid="toast"]').textContent({ timeout: 20000 }).catch(() => '')) || ''
const waitRow = async (id, pred, label) => {
  for (let i = 0; i < 30; i++) { const [r] = await readRows([id]); if (pred(r)) return r; await new Promise(res => setTimeout(res, 500)) }
  const [r] = await readRows([id]); note(`${label}: row is ${JSON.stringify({ disc: r.is_discoverable, hold: r.duplicate_hold })}`); return r
}
const fmtDay = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

// What the badge must say for a row, from the database alone.
function expectedBadge(r) {
  const h = hold(r)
  if (r.is_discoverable) return h.reviewedAt && h.verdict === 'same' ? `Visible to employers · decided same person on ${fmtDay(h.reviewedAt)}` : 'Visible to employers'
  if (h.heldAt && !h.reviewedAt && !h.releasedAt) return /^Held · becomes visible /
  if (h.reviewedAt && h.verdict === 'same') return `Hidden · decided same person on ${fmtDay(h.reviewedAt)}`
  return 'Hidden from employers'
}
async function badgesMatch(label) {
  const gs = await groupsOnPage()
  const ids = gs.flatMap(g => g.profiles.map(p => p.user))
  if (!ids.length) { check(`${label}: badges match the database (no profiles shown)`, true); return }
  const rows = new Map((await readRows(ids)).map(r => [r.user_id, r]))
  const wrong = []
  for (const g of gs) for (const p of g.profiles) {
    const want = expectedBadge(rows.get(p.user))
    const ok = want instanceof RegExp ? want.test(p.badge) : p.badge === want
    if (!ok || p.visible !== String(!!rows.get(p.user).is_discoverable)) wrong.push(`${p.user.slice(0, 8)} "${p.badge}" want "${want}"`)
  }
  check(`${label}: every visibility badge matches is_discoverable (${ids.length} profiles)`, wrong.length === 0, wrong.join(' | '))
}

let realBefore = null
try {
  console.log(`\n/admin/duplicates — ${BASE}  (run ${run})\n`)
  // Real groups' rows, to assert nothing touched them.
  const allCands = await rest('candidate_profiles?select=user_id,full_name,is_discoverable,duplicate_hold')
  const key = n => { const w = (n || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(x => x.length > 1); return w.length < 2 ? null : [...new Set(w)].sort().join(' ') }
  realBefore = allCands.filter(c => REAL_KEYS.includes(key(c.full_name))).map(c => ({ id: c.user_id, disc: c.is_discoverable, hold: JSON.stringify(c.duplicate_hold) }))
  note(`real profiles watched (Kyriaki, Rodrigue): ${realBefore.length}`)

  // ── the throwaways: A visible, B visible (scenario 1 starts here) ──
  const A = await makeCandidate('a', { is_discoverable: true, job_title: 'Sous Chef' })
  const B = await makeCandidate('b', { is_discoverable: true })
  note(`throwaways: ${NAME} · A ${A.id.slice(0, 8)} · B ${B.id.slice(0, 8)} (test accounts)`)

  // ── sign in ──
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', ADMIN)
  await page.fill('#login-password', PASS)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  await open('waiting')
  check('the preview admin reaches /admin/duplicates (landed, not redirected)', new URL(page.url()).pathname === '/admin/duplicates')

  // ── every width, every view ──
  const VIEWS = ['waiting', 'decided', 'test', 'unchecked']
  let c1280 = null
  for (const w of [390, 820, 1024, 1280]) {
    await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
    console.log(`\n  at ${w}px`)
    for (const v of VIEWS) {
      await open(v)
      const c = await counts()
      if (w === 1280) c1280 = c
      const listed = v === 'unchecked'
        ? await page.locator('[data-testid="unchecked-row"]').count()
        : (await groupsOnPage()).length
      // The phone hides the tab strip and shows the menu; its label carries the count.
      const shown = w < 600 ? Number(((await page.locator('[data-testid="view-menu"]').textContent()) || '').split('·').pop().replace(/\D/g, '')) : c[v]
      check(`${w} ${v}: the count (${shown}) equals the list (${listed})`, shown === listed)
      const o = await overflow()
      check(`${w} ${v}: no sideways scroll, nothing past the edge`, o.pageScroll <= 1 && o.pastCount === 0, o.pastCount ? o.past.join(' | ') : `scroll ${o.pageScroll}`)
      if (v !== 'unchecked') {
        const gs = await groupsOnPage()
        const lay = gs.map(g => {
          const [p, q] = g.profiles
          if (!q) return 'single'
          return Math.abs(p.top - q.top) < 2 && q.left > p.left ? 'side' : q.top >= p.bottom ? 'stacked' : 'other'
        })
        const want = w >= 1280 ? 'side' : 'stacked'
        check(`${w} ${v}: profiles ${want === 'side' ? 'side by side' : 'stacked'}`, lay.every(x => x === want), lay.join(','))
        if (w === 1280) await badgesMatch(`${w} ${v}`)
      }
      if (v === 'waiting' && (w === 820 || w === 1024)) await shot(String(w))
      if (v === 'waiting' && w === 390) await shot('02-duplicates-390')
      if (v === 'waiting' && w === 1280) await shot('01-duplicates-1280', true)
      if (v === 'unchecked' && w === 1280) await shot('07-cant-be-checked')
    }
  }

  // ── the sums ──
  await page.setViewportSize({ width: 1280, height: 900 })
  await open('waiting')
  const sub = await page.locator('[data-testid="dup-sub"]').textContent()
  check('header subline', sub === `${c1280.waiting} ${c1280.waiting === 1 ? 'group' : 'groups'} waiting for a decision · test accounts left out · nothing is deleted either way`, sub)
  const badge = Number(((await page.locator('[data-testid="menu-badge-duplicates"]').first().textContent({ timeout: 20000 }).catch(() => '')) || '').replace(/\D/g, ''))
  await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="queue-duplicates-n"]', { timeout: 60000 })
  const ovText = ((await page.locator('[data-testid="queue-duplicates-n"]').textContent()) || '').trim()
  const overview = ovText === 'None' ? 0 : Number(ovText)
  check('Waiting = the menu badge = the Overview’s queue', c1280.waiting === badge && badge === overview, `${c1280.waiting} = ${badge} = ${overview}`)
  check('the throwaway group is a test group: Waiting did not count it', !(await (async () => { await open('waiting'); return (await groupsOnPage()).some(g => g.key.includes(run)) })()))

  // ── decisions, Test accounts view only ──
  await open('test')
  const card = () => page.locator(`[data-testid="dup-group"][data-key*="${run}"]`)
  const prof = id => card().locator(`[data-testid="dup-profile"][data-user="${id}"]`)
  check('the throwaway group shows in Test accounts, waiting', (await card().getAttribute('data-status')) === 'waiting')
  await badgesMatch('test, before any decision')

  // 1. Same person on B, then the toast's Undo.
  console.log('\n  1. Same person · hide this one, then Undo')
  await prof(B.id).locator('[data-testid="hide"]').click()
  let rb = await waitRow(B.id, r => hold(r).verdict === 'same', 'same')
  check('B: hidden, verdict same', rb.is_discoverable === false && hold(rb).verdict === 'same')
  check('B: decidedBy is the admin who clicked, visibleBefore true', hold(rb).decidedBy === ADMIN && hold(rb).visibleBefore === true, `${hold(rb).decidedBy} · ${hold(rb).visibleBefore}`)
  const [ra1] = await readRows([A.id])
  check('A: untouched', ra1.is_discoverable === true && !ra1.duplicate_hold)
  const t1 = await toastText()
  check('toast: "{email} hidden · same person as {name} ({letter})"', t1.startsWith(`${B.email} hidden · same person as ${NAME} (A)`), t1)
  await page.waitForFunction(r => document.querySelector(`[data-testid="dup-group"][data-key*="${r}"]`)?.getAttribute('data-status') === 'half', run, { timeout: 30000 })
  check('the group now reads Half decided', (await card().locator('[data-testid="group-pill"]').textContent()) === 'Half decided')
  await shot('03-undo')
  await page.locator('[data-testid="toast-undo"]').click()
  rb = await waitRow(B.id, r => !hold(r).verdict, 'undo')
  check('Undo: B visible again (visibleBefore restored), record cleared', rb.is_discoverable === true && rb.duplicate_hold === null, JSON.stringify(rb.duplicate_hold))
  await page.waitForFunction(r => document.querySelector(`[data-testid="dup-group"][data-key*="${r}"]`)?.getAttribute('data-status') === 'waiting', run, { timeout: 30000 })
  check('Undo: the group is back to Waiting, exactly as before', true)

  // 2. Different people — narrowed. A is HELD (the check hid it), B hidden for
  //    another reason (no record). Only A may become visible.
  console.log('\n  2. Different people (narrowed), then Undo this decision')
  const heldAt = new Date().toISOString()
  await rest(`candidate_profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: JSON.stringify({ is_discoverable: false, duplicate_hold: { heldAt, releasedAt: null, reviewedAt: null, verdict: null, matchedUserId: B.id, notCheckedAt: null, notCheckedReason: null } }) })
  await rest(`candidate_profiles?user_id=eq.${B.id}`, { method: 'PATCH', body: JSON.stringify({ is_discoverable: false, duplicate_hold: null }) })
  await open('test')
  await badgesMatch('test, A held and B hidden')
  const heldBadge = await prof(A.id).locator('[data-testid="vis-badge"]').textContent()
  // 7 days if the hold starts before 12:00 UTC, 8 after: the cron runs at 12:00.
  check('A reads "Held · becomes visible in 7 (or 8) days"', /^Held · becomes visible in [78] days$/.test(heldBadge), heldBadge)
  check('B reads "Hidden from employers"', (await prof(B.id).locator('[data-testid="vis-badge"]').textContent()) === 'Hidden from employers')
  await card().locator('[data-testid="different"]').click()
  let ra = await waitRow(A.id, r => hold(r).verdict === 'different', 'different A')
  rb = await waitRow(B.id, r => hold(r).verdict === 'different', 'different B')
  check('A (held by the check): made visible, verdict different', ra.is_discoverable === true && hold(ra).verdict === 'different')
  check('B (hidden for another reason): STAYS hidden, verdict different', rb.is_discoverable === false && hold(rb).verdict === 'different')
  check('both record decidedBy and visibleBefore false', hold(ra).decidedBy === ADMIN && hold(rb).decidedBy === ADMIN && hold(ra).visibleBefore === false && hold(rb).visibleBefore === false)
  check('A keeps its original heldAt under the decision', hold(ra).heldAt === heldAt)
  const t2 = await toastText()
  check('toast offers Undo', t2.includes('marked as different people') && await page.locator('[data-testid="toast-undo"]').isVisible(), t2)
  await page.waitForFunction(r => document.querySelector(`[data-testid="dup-group"][data-key*="${r}"]`)?.getAttribute('data-status') === 'decided', run, { timeout: 30000 })
  const dl = await card().locator('[data-testid="decided-line"]').textContent()
  check('decided line: "Decided {date}, {time} by {who} · Different people"', /^Decided \d{1,2} \w+, \d{2}:\d{2} by .+ · Different people$/.test(dl) && dl.includes(ADMIN), dl)
  const nows = await card().locator('[data-testid="now"]').allTextContents()
  check('each profile says what it is now', nows.length === 2 && nows.some(x => x === 'Now: Different person · visible') && nows.some(x => x === 'Now: Different person · hidden'), nows.join(' | '))
  await page.mouse.move(5, 5)
  await card().scrollIntoViewIfNeeded()
  await shot('04-decided')
  await card().locator('[data-testid="undo-group"]').click()
  ra = await waitRow(A.id, r => !hold(r).verdict, 'undo-group A')
  rb = await waitRow(B.id, r => !hold(r).verdict, 'undo-group B')
  check('Undo this decision: A back to HELD, original heldAt, hidden again', ra.is_discoverable === false && hold(ra).heldAt === heldAt && !hold(ra).reviewedAt && !('decidedBy' in hold(ra)), JSON.stringify(ra.duplicate_hold))
  check('Undo this decision: B hidden as before, no record', rb.is_discoverable === false && rb.duplicate_hold === null)

  // 3. Close a half-decided group: B same, then Keep A · close the group.
  console.log('\n  3. Keep A visible · close the group, then Undo')
  await rest(`candidate_profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: JSON.stringify({ is_discoverable: true, duplicate_hold: null }) })
  await rest(`candidate_profiles?user_id=eq.${B.id}`, { method: 'PATCH', body: JSON.stringify({ is_discoverable: true, duplicate_hold: null }) })
  await open('test')
  await prof(B.id).locator('[data-testid="hide"]').click()
  await waitRow(B.id, r => hold(r).verdict === 'same', 'same before keep')
  await page.waitForFunction(r => document.querySelector(`[data-testid="dup-group"][data-key*="${r}"]`)?.getAttribute('data-status') === 'half', run, { timeout: 30000 })
  check('half decided: "Different people" is not offered', (await card().locator('[data-testid="different"]').count()) === 0)
  const keepLabel = await card().locator('[data-testid="keep-close"]').textContent()
  check('the group button reads "Keep A visible · close the group"', keepLabel === 'Keep A visible · close the group', keepLabel)
  const sugg = await card().locator('[data-testid="suggestion"]').textContent()
  check('the suggestion names A and the date B was hidden', sugg.includes('keep A.') && sugg.includes(`hidden as the same person on ${fmtDay(new Date().toISOString())}`), sugg)
  await card().locator('[data-testid="keep-close"]').click()
  ra = await waitRow(A.id, r => hold(r).verdict === 'kept', 'kept')
  rb = (await readRows([B.id]))[0]
  check('A: verdict kept, still visible, decidedBy recorded', hold(ra).verdict === 'kept' && ra.is_discoverable === true && hold(ra).decidedBy === ADMIN && hold(ra).visibleBefore === true)
  check('B: untouched by Keep (still same, still hidden)', hold(rb).verdict === 'same' && rb.is_discoverable === false)
  await page.waitForFunction(r => document.querySelector(`[data-testid="dup-group"][data-key*="${r}"]`)?.getAttribute('data-status') === 'decided', run, { timeout: 30000 })
  const nows3 = await card().locator('[data-testid="now"]').allTextContents()
  check('decided: "Kept · visible" and "Hidden · same person"', nows3.includes('Now: Kept · visible') && nows3.includes('Now: Hidden · same person'), nows3.join(' | '))
  await card().locator('[data-testid="undo-group"]').click()
  ra = await waitRow(A.id, r => !hold(r).verdict, 'undo kept A')
  rb = await waitRow(B.id, r => !hold(r).verdict, 'undo kept B')
  check('Undo: A unchanged visible, B visible again (its visibleBefore), both records cleared', ra.is_discoverable === true && rb.is_discoverable === true && ra.duplicate_hold === null && rb.duplicate_hold === null)

  check('no decision request reached any profile but this run’s throwaways', refused.length === 0, refused.join(', '))
  note(`decision requests sent: ${posts.join(' · ')}`)

  // ── states ──
  console.log('\n  states')
  emptyWaiting = true
  await open('waiting')
  check('nothing waiting: "No duplicates waiting" (manufactured: the response was rewritten to empty)', await page.getByText('No duplicates waiting').isVisible())
  await shot('05-empty')
  emptyWaiting = false
  failList = true
  await page.goto(`${BASE}/admin/duplicates`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => /The duplicates didn.t load/.test(document.body.innerText), null, { timeout: 60000 })
  const failed = await page.evaluate(() => ({ counts: document.querySelectorAll('[data-testid^="count-"]').length, sub: document.querySelector('[data-testid="dup-sub"]')?.textContent, groups: document.querySelectorAll('[data-testid="dup-group"]').length, zero: /\b0 groups\b/.test(document.body.innerText) }))
  check('failed: "The duplicates didn’t load", no counts, no groups, never a 0', failed.counts === 0 && failed.groups === 0 && !failed.zero && failed.sub === 'The count didn’t load', JSON.stringify(failed))
  await shot('06-failed')
  failList = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.waitForFunction(() => !/The duplicates didn.t load/.test(document.body.innerText) && !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
  check('Try again brings the page back', (await page.locator('[data-testid^="count-"]').count()) > 0)
} catch (e) {
  bad++; console.log('  FAIL the drive stopped: ' + (e?.message || e))
} finally {
  // ── real rows unchanged ──
  try {
    if (realBefore) {
      const now = await rest(`candidate_profiles?select=user_id,is_discoverable,duplicate_hold&user_id=in.(${realBefore.map(r => r.id).join(',')})`)
      const m = new Map(now.map(r => [r.user_id, r]))
      const changed = realBefore.filter(r => m.get(r.id)?.is_discoverable !== r.disc || JSON.stringify(m.get(r.id)?.duplicate_hold) !== r.hold)
      check(`Kyriaki's and Rodrigue's ${realBefore.length} profiles are exactly as they were`, changed.length === 0, changed.map(r => r.id.slice(0, 8)).join(','))
    }
  } catch (e) { bad++; console.log('  FAIL could not re-read the real rows: ' + e.message) }
  // ── teardown, counted ──
  try {
    if (made.length) {
      const list = made.join(',')
      const dep = async () => ({
        candidate_profiles: (await rest(`candidate_profiles?select=user_id&user_id=in.(${list})`)).length,
        employees: (await rest(`employees?select=user_id&user_id=in.(${list})`)).length,
        notifications: (await rest(`notifications?select=id&user_id=in.(${list})`)).length,
        fixture_accounts: (await rest(`fixture_accounts?select=user_id&user_id=in.(${list})`)).length,
      })
      note(`dependents before the delete: ${JSON.stringify(await dep())}`)
      for (const id of made) await authAdmin('DELETE', `users/${id}`)
      const after = await dep()
      const users = await Promise.all(made.map(id => fetch(`${SB}/auth/v1/admin/users/${id}`, { headers: H }).then(r => r.status)))
      check('teardown: every throwaway and dependent gone', Object.values(after).every(n => n === 0) && users.every(s => s === 404), `${JSON.stringify(after)} · auth ${users.join(',')}`)
      const census = (await rest(`candidate_profiles?select=user_id&full_name=ilike.zz*`)).length
      check('census: no "Zz" candidates left', census === 0, String(census))
    }
  } catch (e) { bad++; console.log('  FAIL teardown: ' + e.message + ` (ids: ${made.join(',')})`) }
  await browser.close()
  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exit(bad ? 1 : 0)
}
