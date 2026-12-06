// npx tsx scripts/drive-job-cards-round-3b.ts <preview-url> [out-dir]
//
// DRIVES THE ROUND 3B JOB CARD (design_handoff_job_cards_round_3b) on a
// deployment and writes the handoff's twelve screenshots. Every PASS/FAIL comes
// from a measurement; the run exits 1 if any failed, 2 if it cannot run.
//
// WHAT IT WRITES, AND WHY IT IS SAFE:
//   · saved_jobs, on the CANDIDATE FIXTURE only (pauldavies.gbr+candidate@):
//     the bookmark is toggled and toggled back on /jobs/london. The fixture's
//     saved count is asserted unchanged afterwards.
//   · Nothing else. The click tests run on /jobs/london because that page
//     records no views or clicks; the board's bookmark logs a save_click
//     against a real advert, so it is never clicked here.
//   · Saved (07, 08) is MANUFACTURED in the browser: the fixture's saves are
//     all archived and /saved-jobs draws only live adverts as cards, so two
//     live adverts are added to the browser's copy of the responses.
//   · The employer dashboard's cards are shown in a MANUFACTURED state: every
//     Test Employer advert is filled, so the dashboard has no live adverts to
//     draw. The browser's copy of the jobs response is rewritten filled ->
//     active. No row changes and nothing is published; the output says so.

import { chromium, type Page, type BrowserContext } from 'playwright'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { salaryIncludesServiceCharge } from '../lib/salaryQualifier'
// @ts-ignore — plain .mjs helper shared by the drives
import { signInAsFixture } from './lib/browser-sign-in.mjs'

const BASE = (process.argv[2] || '').replace(/\/$/, '')
const OUT = process.argv[3] || 'C:/Users/pauld/Downloads/build-check-job-cards-round-3b/build-screenshots'
if (!BASE) { console.error('SKIP  pass the deployment URL — this script never guesses a target'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET || process.env.VERCEL_AUTOMATION_BYPASS_SECRET
const SB = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!BYPASS || !SB || !KEY || !env.TEST_ACCOUNT_PASSWORD || !env.TEST_EMPLOYER_PASSWORD) { console.error('SKIP  missing bypass secret, Supabase or fixture passwords in .env.local'); process.exit(2) }
mkdirSync(OUT, { recursive: true })

const CANDIDATE = { email: 'pauldavies.gbr+candidate@gmail.com', id: 'e8ad7a0b-6632-4a6f-b8e7-3d7fa6db0984' }
const EMPLOYER = { email: 'pauldavies.gbr+employer@gmail.com' }
const BONUS_DECOY = '4e844892'
const NO_PAY = '25900774-121c-4b98-b4f4-57279864479f'

const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }
const rest = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}

let failed = 0, ran = 0
const check = (name: string, pass: boolean, detail = '') => { ran++; if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`) }
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn() } catch (e) { ran++; failed++; console.log(`FAIL  ${name} threw: ${(e as Error).message.split('\n')[0]}`) }
}

const host = new URL(BASE).hostname
async function newCtx(browser: import('playwright').Browser, width: number, height = 900): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 2,
    extraHTTPHeaders: { 'x-vercel-protection-bypass': BYPASS!, 'x-vercel-set-bypass-cookie': 'true' },
  })
  await ctx.addInitScript({ content: 'globalThis.__name = globalThis.__name || ((f) => f)' })
  // A returning visitor: consent given, so the banner covers nothing. Asserted below, not assumed.
  await ctx.addCookies([{ name: 'hex_cookie_consent', value: encodeURIComponent(JSON.stringify({ essential: true, functional: true, analytics: false })), domain: host, path: '/' }])
  return ctx
}

// ── what a card looks like to a person, measured in the page ────────────────
type CardInfo = { id: string; title: string; h: number; lines: number; pay: boolean; q: boolean; chip: string | null; clamped: boolean; top: number; bottom: number }
const readCards = (page: Page, scope = 'body') => page.evaluate((scope) => {
  const root = document.querySelector(scope) || document.body
  const cards = Array.from(root.querySelectorAll('article')).filter(a => {
    const h = a.querySelector('h1,h2,h3'); return !!h && !!h.querySelector('a[href^="/job/"]')
  })
  return cards.map(a => {
    const h = a.querySelector('h1,h2,h3') as HTMLElement
    const link = h.querySelector('a[href^="/job/"]') as HTMLAnchorElement
    const cs = getComputedStyle(h)
    const spans = Array.from(a.querySelectorAll('span'))
    const chip = spans.map(s => s.textContent!.trim()).find(t => /^(NEW|SHORTLISTED|APPLIED( \d{1,2} [A-Z]{3})?)$/.test(t)) || null
    const r = a.getBoundingClientRect()
    return {
      id: link.getAttribute('href')!.split('/job/')[1].split(/[?#]/)[0],
      title: link.textContent!.trim(),
      h: +r.height.toFixed(2),
      lines: Math.round(h.getBoundingClientRect().height / parseFloat(cs.lineHeight)),
      pay: spans.some(s => getComputedStyle(s).backgroundColor === 'rgb(232, 238, 251)'),
      q: spans.some(s => s.textContent!.trim() === 'incl. service charge'),
      chip,
      clamped: cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '' || cs.textOverflow === 'ellipsis' || h.scrollHeight > h.clientHeight + 1,
      top: r.top + scrollY, bottom: r.bottom + scrollY,
    }
  })
}, scope) as Promise<CardInfo[]>

const byLines = (cards: CardInfo[]) => {
  const g: Record<number, number[]> = {}
  for (const c of cards) (g[c.lines] ||= []).push(c.h)
  return Object.entries(g).map(([l, hs]) => `${l} line${l === '1' ? '' : 's'}: ${hs.length} cards, ${Array.from(new Set(hs)).sort((a, b) => a - b).join('/')}px`).join('; ')
}

async function shotRange(page: Page, file: string, top: number, bottom: number, pad = 12) {
  const vw = page.viewportSize()!.width
  await page.screenshot({ path: join(OUT, file), fullPage: true, clip: { x: 0, y: Math.max(0, top - pad), width: vw, height: bottom - top + pad * 2 } })
  console.log(`      wrote ${file}`)
}

async function settleBoard(page: Page) {
  // False while the answer is missing: the count must be printed AND match the cards drawn.
  await page.waitForFunction(() => {
    const m = document.body.innerText.match(/\b([1-9]\d*)\s+jobs\b/)
    const n = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]')).length
    return !!m && n > 0 && n === Number(m[1]) && !/Loading roles/.test(document.body.innerText)
  }, null, { timeout: 90000 })
  await page.evaluate(() => document.fonts.ready)
  return Number((await page.evaluate(() => document.body.innerText.match(/\b([1-9]\d*)\s+jobs\b/)![1])))
}

async function main() {
  const t0 = Date.now()
  const live: any[] = await rest('jobs?select=id,title,salary_min,salary_max,benefits&status=eq.active')
  const earned = new Set(live.filter(r => (Number(r.salary_min) > 0 || Number(r.salary_max) > 0) && salaryIncludesServiceCharge(r)).map(r => r.id))
  const dbTitle = new Map(live.map(r => [r.id, String(r.title).trim()]))
  console.log(`database: ${live.length} live adverts, ${earned.size} earn "incl. service charge"`)
  const savedBefore = (await rest(`saved_jobs?select=id&candidate_id=eq.${CANDIDATE.id}`)).length
  console.log(`candidate fixture saved jobs before the run: ${savedBefore}`)

  const browser = await chromium.launch()
  try {
    // ── 1. THE BOARD, signed out, three widths ─────────────────────────────
    for (const [w, h] of [[390, 844], [820, 1180], [1280, 900]] as const) {
      await step(`/jobs at ${w}`, async () => {
        const ctx = await newCtx(browser, w, h); const page = await ctx.newPage()
        await page.goto(`${BASE}/jobs`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        const n = await settleBoard(page)
        const banner = await page.evaluate(() => /Reject non-essential/i.test(document.body.innerText))
        check(`${w}: the seeded consent took (no cookie banner)`, !banner)
        const cards = await readCards(page)
        console.log(`      board says ${n} jobs; ${cards.length} cards drawn`)
        console.log(`      heights at ${w}: ${byLines(cards)}`)
        check(`${w}: every card drawn (${cards.length}) matches the count (${n}) and the database (${live.length})`, cards.length === n && n === live.length)
        const cut = cards.filter(c => c.clamped || c.title !== dbTitle.get(c.id))
        check(`${w}: NO title cut, clamped or different from its database title`, cut.length === 0, cut.slice(0, 3).map(c => `${c.title} ≠ ${dbTitle.get(c.id)}`).join(' | '))
        if (w === 390) {
          const qCards = cards.filter(c => c.q)
          check(`"incl. service charge" on exactly the ${earned.size} earned adverts`, qCards.length === earned.size && qCards.every(c => earned.has(c.id)), `${qCards.length} on the board`)
          check('...on 61, as the handoff expects', qCards.length === 61, String(qCards.length))
          const decoy = cards.find(c => c.id.startsWith(BONUS_DECOY))
          check(`not on ${BONUS_DECOY} (a bonus, not a service charge)`, !!decoy && !decoy.q, decoy ? decoy.title : 'card not found')
          const nopay = cards.find(c => c.id === NO_PAY)
          check('the no-pay advert has no pay box', !!nopay && !nopay.pay, nopay?.title || 'card not found')
          const noPayAnywhere = cards.filter(c => !c.pay).map(c => c.id)
          console.log(`      cards with no pay box: ${noPayAnywhere.length} (${noPayAnywhere.map(i => i.slice(0, 8)).join(', ')})`)
          const news = cards.filter(c => c.chip === 'NEW')
          console.log(`      NEW chips today (7 days): ${news.length} — ${news.map(c => c.title).join(' | ')}`)
          check('signed out, no APPLIED or SHORTLISTED chip appears', cards.every(c => c.chip === null || c.chip === 'NEW'))
          await shotRange(page, '01-compact-board-390.png', cards[0].top, cards[5].bottom)
          if (nopay) await shotRange(page, '11-no-pay-390.png', nopay.top, nopay.bottom, 16)
        }
        if (w === 1280) await shotRange(page, '02-compact-board-1280.png', cards[0].top, cards[5].bottom)
        await ctx.close()
      })
    }

    // ── 2. A CITY PAGE and /temp-work, signed out, three widths ────────────
    for (const [w, h] of [[390, 844], [820, 1180], [1280, 900]] as const) {
      for (const path of ['/jobs/london', '/temp-work']) {
        await step(`${path} at ${w}`, async () => {
          const ctx = await newCtx(browser, w, h); const page = await ctx.newPage()
          await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 90000 })
          await page.waitForFunction(() => !/Loading/.test(document.querySelector('main')?.textContent || 'Loading') && document.querySelectorAll('main h1').length > 0, null, { timeout: 60000 })
          await page.waitForTimeout(1500)
          await page.evaluate(() => document.fonts.ready)
          const cards = await readCards(page)
          const cut = cards.filter(c => c.clamped || (dbTitle.has(c.id) && c.title !== dbTitle.get(c.id)))
          console.log(`      ${path} at ${w}: ${cards.length} cards; ${byLines(cards)}`)
          if (path === '/jobs/london') check(`${path} at ${w}: cards render`, cards.length > 0, String(cards.length))
          check(`${path} at ${w}: no title cut`, cut.length === 0)
          await ctx.close()
        })
      }
    }

    // ── 3. HOME, signed out: the cards and the reserve ─────────────────────
    for (const [w, h] of [[390, 844], [820, 1180], [1280, 900]] as const) {
      await step(`home at ${w}`, async () => {
        const ctx = await newCtx(browser, w, h); const page = await ctx.newPage()
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        // Settled = the cards AND the live-roles sentence have landed (the hero line is gated on the count).
        await page.waitForFunction(() => {
          const visible = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)
          return visible.length >= 3 && /\b\d+ roles\b/.test(document.body.innerText)
        }, null, { timeout: 90000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(500)
        const m = await page.evaluate(() => {
          const visible = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)
          const section = visible[0].closest('section')!
          const r = section.getBoundingClientRect()
          return { cards: visible.length, rendered: +r.height.toFixed(2), reserve: getComputedStyle(section).minHeight, top: r.top + scrollY, bottom: r.bottom + scrollY,
            titles: visible.map(a => a.querySelector('h3')!.textContent!.trim()) }
        })
        const shift = +(m.rendered - parseFloat(m.reserve)).toFixed(2)
        console.log(`      home at ${w}: ${m.cards} visible cards; section rendered ${m.rendered}px against a reserve of ${m.reserve} → cold-load shift ${shift}px`)
        check(`home at ${w}: the reserve holds the settled roles (shift ≤ 1px, and not over-reserved by more than 2px)`, shift <= 1 && shift >= -2, `${shift}px`)
        if (w === 390) await shotRange(page, '05-home-newest-390.png', m.top, m.bottom, 0)
        if (w === 1280) await shotRange(page, '06-home-newest-1280.png', m.top, m.bottom, 0)
        await ctx.close()
      })
    }

    // ── 4. THE JOB PAGE: an advert with a service charge ────────────────────
    const scJob = live.find(r => earned.has(r.id))!
    console.log(`job page advert: ${scJob.id.slice(0, 8)} "${scJob.title}"`)
    for (const [w, h, file] of [[390, 844, '03-large-job-header-390.png'], [820, 1180, '10-job-header-820.png'], [1280, 900, '04-large-job-header-1280.png']] as const) {
      await step(`job page at ${w}`, async () => {
        const ctx = await newCtx(browser, w, h); const page = await ctx.newPage()
        await page.goto(`${BASE}/job/${scJob.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        await page.waitForFunction(() => {
          const h1 = document.querySelector('article h1')
          const apply = Array.from(document.querySelectorAll('article button, article a')).find(b => /^(Apply|Applied)$/.test(b.textContent!.trim()))
          return !!h1 && !!apply
        }, null, { timeout: 90000 })
        await page.evaluate(() => document.fonts.ready)
        const r = await page.evaluate(() => {
          const art = document.querySelector('article:has(h1)')!
          const vis = (el: Element) => (el as HTMLElement).checkVisibility?.() ?? true
          const applies = Array.from(document.querySelectorAll('button, a')).filter(b => /^Apply( now)?$/i.test(b.textContent!.trim()) && vis(b) && b.getBoundingClientRect().height > 0)
          const bar = document.querySelector('[data-header-apply-visible]')
          return {
            h1: art.querySelector('h1')!.textContent!.trim(),
            h1Size: getComputedStyle(art.querySelector('h1')!).fontSize,
            panel: /Includes service charge, as the advert says/.test(art.textContent || ''),
            visibleApplies: applies.length,
            barVisible: bar ? vis(bar) && getComputedStyle(bar).display !== 'none' : null,
            articleH: +art.getBoundingClientRect().height.toFixed(1),
          }
        })
        console.log(`      ${w}: h1 ${r.h1Size}, header card ${r.articleH}px, visible Apply controls ${r.visibleApplies}, phone bar visible: ${r.barVisible}`)
        check(`job page at ${w}: the h1 is the database title, uncut`, r.h1 === String(scJob.title).trim())
        check(`job page at ${w}: the pay panel says "Includes service charge, as the advert says"`, r.panel)
        check(`job page at ${w}: exactly ONE Apply on screen (the sidebar card is gone; the phone bar is hidden while the header Apply shows)`, r.visibleApplies === 1, String(r.visibleApplies))
        check(`job page at ${w}: title size`, r.h1Size === ({ 390: '27px', 820: '32px', 1280: '38px' } as any)[w], r.h1Size)
        await page.screenshot({ path: join(OUT, file) }); console.log(`      wrote ${file}`)
        if (w === 390) {
          const tagged = await page.evaluate(() => { const b = document.querySelector('[data-header-apply-visible]'); b?.setAttribute('data-drive-bar', '1'); return !!b })
          check('job page at 390: the phone Apply bar exists and is hidden while the header Apply shows', tagged && r.barVisible === false)
          await page.evaluate(() => window.scrollTo(0, 1600))
          await page.waitForFunction(() => !document.querySelector('[data-drive-bar]')?.hasAttribute('data-header-apply-visible'), null, { timeout: 10000 }).catch(() => {})
          await page.waitForTimeout(300)
          const barNow = await page.evaluate(() => { const b = document.querySelector('[data-drive-bar]') as HTMLElement | null; return b ? getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().height > 0 : null })
          check('job page at 390: once the header Apply scrolls off, the phone Apply bar appears', barNow === true, String(barNow))
        }
        await ctx.close()
      })
    }

    // ── 5. SIGNED OUT: the bookmark opens sign-up ──────────────────────────
    await step('signed-out bookmark', async () => {
      const ctx = await newCtx(browser, 390, 844); const page = await ctx.newPage()
      await page.goto(`${BASE}/jobs/london`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForSelector('article button[aria-pressed]', { timeout: 60000 })
      await page.locator('article button[aria-pressed]').first().click()
      await page.waitForURL(/\/register\/employee/, { timeout: 15000 }).catch(() => {})
      const u = new URL(page.url())
      check('signed out, the bookmark opens sign-up and remembers where you were', u.pathname === '/register/employee' && u.searchParams.get('redirect') === '/jobs/london', page.url().replace(BASE, ''))
      await ctx.close()
    })

    // ── 6. SIGNED IN AS THE CANDIDATE FIXTURE: taps, keys, Saved, dashboard ─
    await step('candidate', async () => {
      const ctx = await newCtx(browser, 390, 844); const page = await ctx.newPage()
      await signInAsFixture(page, { base: BASE, email: CANDIDATE.email, password: env.TEST_ACCOUNT_PASSWORD })

      const openCity = async () => {
        await page.goto(`${BASE}/jobs/london`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        await page.waitForSelector('article button[aria-pressed]', { timeout: 60000 })
        await page.waitForTimeout(1200) // the saved ids load after the cards; the bookmark state must be the real one before it is read
      }
      const state = () => page.evaluate(() => ({
        url: location.pathname + location.search,
        current: Array.from(document.querySelectorAll('article')).findIndex(a => a.getAttribute('aria-current') === 'true'),
        dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).filter(d => !/Ask Thrive|cookie/i.test((d.getAttribute('aria-label') || '') + (d.textContent || '').slice(0, 200)) && (d as HTMLElement).getBoundingClientRect().height > 0).length,
      }))
      const opened = (before: any, after: any, idx: number) => after.url !== before.url || after.current === idx || after.dialogs > before.dialogs

      // Bookmark by mouse: toggles, opens nothing.
      await openCity()
      const cards = page.locator('article:has(h3 a[href^="/job/"])')
      const b1 = cards.nth(1).locator('button[aria-pressed]')
      const s0 = await state(), p0 = await b1.getAttribute('aria-pressed')
      await b1.click(); await page.waitForTimeout(800)
      const s1 = await state(), p1 = await b1.getAttribute('aria-pressed')
      check('mouse: the bookmark toggles…', p0 !== p1, `${p0} → ${p1}`)
      check('…and opens nothing (same URL, no card selected, no panel)', !opened(s0, s1, 1), JSON.stringify(s1))
      await b1.click(); await page.waitForTimeout(800)
      check('mouse: a second tap puts it back', (await b1.getAttribute('aria-pressed')) === p0)

      // Title opens it.
      await openCity()
      let s = await state()
      await cards.nth(2).locator('h3 a').click(); await page.waitForTimeout(1000)
      check('mouse: the title opens the advert', opened(s, await state(), 2), JSON.stringify(await state()))

      // Empty space opens it: a point in the bottom-right padding, which the stretched link covers.
      await openCity()
      s = await state()
      await cards.nth(3).scrollIntoViewIfNeeded()
      const pt = await cards.nth(3).evaluate(a => { const r = a.getBoundingClientRect(); return { x: r.right - 40, y: r.bottom - 5 } })
      const hit = await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el?.closest('h3 a') ? 'title link' : `${el?.tagName}.${(el as HTMLElement)?.className}` }, pt)
      check('the empty corner of a card IS the title link (stretched ::after)', hit === 'title link', hit)
      await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(1000)
      check('mouse: an empty part of the card opens the advert', opened(s, await state(), 3))

      // Keyboard: Tab from the title reaches the bookmark; Space toggles it; Shift+Tab, Enter opens.
      await openCity()
      await cards.nth(1).locator('h3 a').focus()
      await page.keyboard.press('Tab')
      const focused = await page.evaluate(() => { const a = document.activeElement as HTMLElement; return { label: a.getAttribute('aria-label'), pressed: a.getAttribute('aria-pressed'), inCard: !!a.closest('article'), ring: getComputedStyle(a).outlineStyle !== 'none' && getComputedStyle(a).outlineWidth !== '0px' } })
      check('keyboard: Tab from the title lands on its bookmark', focused.inCard && /^Save(d)?$/.test(focused.label || ''), JSON.stringify(focused))
      check('keyboard: the bookmark shows a focus ring', focused.ring)
      const c1 = await cards.nth(1).boundingBox()
      await page.screenshot({ path: join(OUT, '09-bookmark-focus-390.png'), clip: { x: 0, y: Math.max(0, c1!.y - 60), width: 390, height: c1!.height + 120 } }); console.log('      wrote 09-bookmark-focus-390.png')
      s = await state()
      await page.keyboard.press('Space'); await page.waitForTimeout(800)
      const k1 = await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed'))
      check('keyboard: Space toggles the bookmark and opens nothing', k1 !== focused.pressed && !opened(s, await state(), 1), `${focused.pressed} → ${k1}`)
      await page.keyboard.press('Space'); await page.waitForTimeout(800)
      check('keyboard: Space again puts it back', (await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed'))) === focused.pressed)
      await page.keyboard.press('Shift+Tab')
      s = await state()
      await page.keyboard.press('Enter'); await page.waitForTimeout(1000)
      check('keyboard: Enter on the title opens the advert', opened(s, await state(), 1))

      const savedMid = (await rest(`saved_jobs?select=id&candidate_id=eq.${CANDIDATE.id}`)).length
      check('the bookmark taps left the fixture\'s saved jobs as they were', savedMid === savedBefore, `${savedBefore} → ${savedMid}`)

      // Saved jobs — MANUFACTURED IN THE BROWSER ONLY. All three of the
      // fixture's saves are archived, and /saved-jobs draws only LIVE adverts as
      // cards (closed saves go in their own list), so no fixture state can show
      // an applied or shortlisted saved card — including Decision 6's plan of
      // saving the fixture's shortlisted Test Employer advert, which is filled.
      // The browser's copies of two responses gain two live adverts; nothing is
      // written to the database.
      const mA = live[0].id, mS = live[1].id
      const extend = (rowsToAdd: object[]) => async (route: import('playwright').Route) => {
        const res = await route.fetch()
        let rows: unknown
        try { rows = JSON.parse(await res.text()) } catch { return route.fulfill({ response: res }) }
        if (Array.isArray(rows)) rows.push(...rowsToAdd)
        await route.fulfill({ response: res, body: JSON.stringify(rows) })
      }
      await page.route('**/rest/v1/saved_jobs?**', extend([{ job_id: mA, saved_at: '2026-12-05T10:00:00Z' }, { job_id: mS, saved_at: '2026-12-04T10:00:00Z' }]))
      await page.route('**/rest/v1/job_applications?**', extend([{ job_id: mA, status: 'interview', created_at: '2026-12-02T10:00:00Z' }, { job_id: mS, status: 'shortlisted', created_at: '2026-12-01T10:00:00Z' }]))
      console.log('      Saved at 390 is MANUFACTURED in the browser: two live adverts shown as saved, one applied 2 Dec, one shortlisted')
      await page.goto(`${BASE}/saved-jobs`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(({ a, b }) => !!document.querySelector(`article h3 a[href^="/job/${a}"]`) && !!document.querySelector(`article h3 a[href^="/job/${b}"]`)
        && Array.from(document.querySelectorAll('article span')).some(x => /^SHORTLISTED$/.test(x.textContent!.trim())), { a: mA, b: mS }, { timeout: 60000 })
      await page.evaluate(() => document.fonts.ready)
      const sc = await readCards(page)
      const ap = sc.find(c => c.id === mA), sh = sc.find(c => c.id === mS)
      check('Saved: an applied advert carries "APPLIED 2 DEC" (from the application\'s created_at, UK time)', ap?.chip === 'APPLIED 2 DEC', String(ap?.chip))
      check('Saved: a shortlisted advert carries SHORTLISTED (over Applied)', sh?.chip === 'SHORTLISTED', String(sh?.chip))
      check('Saved: the saved cards show their bookmark filled', await page.evaluate(() => Array.from(document.querySelectorAll('article button[aria-pressed]')).every(b => b.getAttribute('aria-pressed') === 'true')))
      console.log(`      Saved at 390: ${sc.length} cards; ${byLines(sc)}`)
      if (ap && sh) await shotRange(page, '07-saved-applied-390.png', Math.min(ap.top, sh.top), Math.max(ap.bottom, sh.bottom))
      if (sh) await shotRange(page, '08-shortlisted-390.png', sh.top, sh.bottom, 16)
      await page.unroute('**/rest/v1/saved_jobs?**')
      await page.unroute('**/rest/v1/job_applications?**')

      // The candidate dashboard's recommendation cards.
      await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(() => Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]')).length >= 1, null, { timeout: 60000 })
      await page.waitForTimeout(800)
      const dc = (await readCards(page)).filter(c => c.h > 0)
      const hiddenDash = (await readCards(page)).length - dc.length
      const notInterested = await page.evaluate(() => Array.from(document.querySelectorAll('article button')).filter(b => b.textContent!.trim() === 'Not interested').length)
      console.log(`      candidate dashboard at 390: ${dc.length} visible cards (+${hiddenDash} rendered but hidden at this width), ${notInterested} "Not interested"; ${byLines(dc)}`)
      check('candidate dashboard: compact cards with "Not interested" on each', dc.length > 0 && notInterested === dc.length + hiddenDash)
      await page.screenshot({ path: join(OUT, '_12a-candidate.png'), fullPage: true, clip: { x: 0, y: Math.max(0, dc[0].top - 50), width: 390, height: Math.min(1100, dc[dc.length - 1].bottom - dc[0].top + 62) } })
      await ctx.close()
    })

    // ── 7. THE EMPLOYER DASHBOARD — MANUFACTURED: filled shown as active ────
    await step('employer dashboard', async () => {
      const ctx = await newCtx(browser, 390, 844); const page = await ctx.newPage()
      await signInAsFixture(page, { base: BASE, email: EMPLOYER.email, password: env.TEST_EMPLOYER_PASSWORD })
      await page.route('**/rest/v1/jobs?**', async route => {
        const res = await route.fetch()
        const body = (await res.text()).replace(/"status":"filled"/g, '"status":"active"')
        await route.fulfill({ response: res, body })
      })
      await page.goto(`${BASE}/employer/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(() => Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href]')).length >= 1, null, { timeout: 60000 })
      await page.waitForTimeout(800)
      const ec = await page.evaluate(() => Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href]')).map(a => {
        const r = a.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY, h: +r.height.toFixed(2), foot: /\d+ applicants? · \d+ views?/.test(a.textContent || ''), edit: (a.querySelector('h3 a') as HTMLAnchorElement).getAttribute('href') }
      }))
      console.log(`      employer dashboard at 390 (MANUFACTURED: Test Employer's filled adverts shown as active in the browser only): ${ec.length} cards, heights ${ec.map(c => c.h).join('/')}`)
      check('employer dashboard: compact cards with the "N applicants · N views" footer, linking to the editor', ec.length > 0 && ec.every(c => c.foot && /^\/post-job\?edit=/.test(c.edit || '')))
      await page.screenshot({ path: join(OUT, '_12b-employer.png'), fullPage: true, clip: { x: 0, y: Math.max(0, ec[0].top - 50), width: 390, height: Math.min(1100, ec[ec.length - 1].bottom - ec[0].top + 62) } })
      await ctx.close()
      // Both dashboards side by side, one image.
      const a = sharp(join(OUT, '_12a-candidate.png')), b = sharp(join(OUT, '_12b-employer.png'))
      const [ma, mb] = await Promise.all([a.metadata(), b.metadata()])
      const height = Math.max(ma.height!, mb.height!), gap = 40
      await sharp({ create: { width: ma.width! + mb.width! + gap, height, channels: 3, background: '#F6F7F9' } })
        .composite([{ input: join(OUT, '_12a-candidate.png'), left: 0, top: 0 }, { input: join(OUT, '_12b-employer.png'), left: ma.width! + gap, top: 0 }])
        .png().toFile(join(OUT, '12-dashboards-390.png'))
      console.log('      wrote 12-dashboards-390.png (candidate left, employer right)')
    })

    // ── 8. POSITIVE CONTROL: a page this branch did not touch ──────────────
    await step('positive control', async () => {
      const ctx = await newCtx(browser, 390, 844); const page = await ctx.newPage()
      await page.goto(`${BASE}/privacy-policy`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(() => /Privacy/i.test(document.querySelector('h1')?.textContent || ''), null, { timeout: 60000 }).catch(() => {})
      const h1 = await page.evaluate(() => document.querySelector('h1')?.textContent?.trim() || '')
      check('positive control: /privacy-policy (untouched) still renders its h1', /Privacy/i.test(h1), h1)
      await ctx.close()
    })
  } finally {
    await browser.close()
  }
  console.log(`\n${ran - failed}/${ran} passed  (${((Date.now() - t0) / 1000).toFixed(0)}s)`)
  process.exitCode = failed ? 1 : 0
}

main().catch(e => { console.error(e); process.exitCode = 1 })
