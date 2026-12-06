// npx tsx scripts/drive-production-job-cards.ts <production-url> [out-dir]
//
// AFTER THE JOB CARDS ROUND 3 MERGE: drives the board, a job page and the home
// page on PRODUCTION at 390 and 1280, signed out. Every PASS/FAIL comes from a
// measurement; exits 1 if any failed, 2 if it cannot run.
//
// It first asks the SERVED STYLESHEET which build it is looking at — a READY
// deployment record is a fact about a build, not about what the domain serves.
//
// WHAT IT WRITES: nothing in the database. Opening the job page counts one
// anonymous view per width on one live advert, as every visit does; reported.
//
// The job page's LARGE card words the qualifier in full ("Includes service
// charge, as the advert says"); only the compact cards say "incl. service charge".

import { chromium, type Page, type Browser } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { salaryIncludesServiceCharge } from '../lib/salaryQualifier'

const BASE = (process.argv[2] || '').replace(/\/$/, '')
const OUT = process.argv[3] || 'C:/Users/pauld/Downloads/build-check-job-cards-production/screenshots'
if (!BASE) { console.error('SKIP  pass the production URL — this script never guesses a target'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SB || !KEY) { console.error('SKIP  missing Supabase URL or key in .env.local'); process.exit(2) }
mkdirSync(OUT, { recursive: true })

const rest = async (path: string) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}

let failed = 0, ran = 0
const check = (name: string, pass: boolean, detail = '') => { ran++; if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`) }
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn() } catch (e) { ran++; failed++; console.log(`FAIL  ${name} threw: ${(e as Error).message.split('\n')[0]}`) }
}

async function newPage(browser: Browser, width: number, height: number): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })
  await ctx.addInitScript({ content: 'globalThis.__name = globalThis.__name || ((f) => f)' })
  await ctx.addCookies([{ name: 'hex_cookie_consent', value: encodeURIComponent(JSON.stringify({ essential: true, functional: true, analytics: false })), domain: new URL(BASE).hostname, path: '/' }])
  return ctx.newPage()
}

// Things true of any page: no sideways scroll, no cookie banner covering it,
// and the named element is what paints at its own centre (not behind the header).
const pageFacts = (page: Page, sel: string) => page.evaluate((sel) => {
  const el = document.querySelector(sel) as HTMLElement | null
  let painted: boolean | null = null
  if (el) {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2)
    painted = !!hit && (el === hit || el.contains(hit))
  }
  return { sideways: document.documentElement.scrollWidth - innerWidth, banner: /Reject non-essential/i.test(document.body.innerText), painted }
}, sel)

const visibleCards = `Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)`

const readCards = (page: Page) => page.evaluate((expr) => {
  const cards = (eval(expr) as HTMLElement[])
  return cards.map(a => {
    const h3 = a.querySelector('h3') as HTMLElement, cs = getComputedStyle(h3), r = a.getBoundingClientRect()
    return {
      id: (h3.querySelector('a') as HTMLAnchorElement).getAttribute('href')!.split('/job/')[1],
      title: h3.textContent!.trim(), x: Math.round(r.left), h: +r.height.toFixed(2),
      clamped: (cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '') || cs.textOverflow === 'ellipsis' || h3.scrollHeight > h3.clientHeight + 1,
      q: /incl\. service charge/i.test(a.textContent || ''),
      bookmark: !!a.querySelector('button[aria-pressed]'),
      viewJob: /View job/.test(a.textContent || ''),
    }
  })
}, visibleCards)

async function main() {
  const t0 = Date.now()
  const live: any[] = await rest('jobs?select=id,title,salary_min,salary_max,benefits,company&status=eq.active')
  const dbTitle = new Map(live.map(r => [r.id, String(r.title).trim()]))
  const earned = new Set(live.filter(r => (Number(r.salary_min) > 0 || Number(r.salary_max) > 0) && salaryIncludesServiceCharge(r)).map(r => r.id))
  console.log(`database: ${live.length} live adverts, ${earned.size} earn "incl. service charge"`)
  check('the database has live adverts to measure against', live.length > 0, String(live.length))

  // ── 0. WHICH BUILD IS SERVED: read the stylesheet, not the deployment record ─
  await step('served build', async () => {
    const html = await (await fetch(`${BASE}/`)).text()
    const hrefs = Array.from(html.matchAll(/href="([^"]+\.css[^"]*)"/g)).map(m => m[1])
    let css = ''
    for (const h of Array.from(new Set(hrefs))) css += await (await fetch(new URL(h, BASE).toString())).text()
    console.log(`served stylesheets: ${new Set(hrefs).size}, ${css.length} bytes`)
    check('served CSS carries the new 1024-1199 reserve (min-height:466px)', /min-height:\s*466px/.test(css))
    check('served CSS no longer carries the old one (min-height:584px)', !/min-height:\s*584px/.test(css))
  })

  const browser = await chromium.launch()
  try {
    for (const [w, h] of [[390, 844], [1280, 900]] as const) {
      // ── 1. HOME ─────────────────────────────────────────────────────────────
      await step(`home at ${w}`, async () => {
        const page = await newPage(browser, w, h)
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        // Settled = role cards AND the live-roles sentence have landed (the line is gated on the count).
        await page.waitForFunction((expr) => (eval(expr) as HTMLElement[]).length >= 3 && /\b\d+ roles\b/.test(document.body.innerText), visibleCards, { timeout: 90000 })
        await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500)
        const cards = await readCards(page)
        const sec = await page.evaluate((expr) => {
          const section = (eval(expr) as HTMLElement[])[0].closest('section') as HTMLElement
          const reserve = parseFloat(getComputedStyle(section).minHeight)
          const prev = section.style.minHeight; section.style.minHeight = '0px'
          const natural = section.getBoundingClientRect().height; section.style.minHeight = prev
          return { reserve, natural: +natural.toFixed(2) }
        }, visibleCards)
        const cols = new Set(cards.map(c => c.x)).size
        const want = w === 390 ? { cols: 1, cards: 3 } : { cols: 3, cards: 6 }
        const f = await pageFacts(page, 'article h3')
        console.log(`      ${w}: ${cols} column(s), ${cards.length} cards, heights ${cards.map(c => c.h).join('/')}; section natural ${sec.natural} vs reserve ${sec.reserve}`)
        check(`home ${w}: ${want.cols} column(s) and ${want.cards} cards`, cols === want.cols && cards.length === want.cards, `${cols} / ${cards.length}`)
        check(`home ${w}: compact cards (bookmark, no View job button)`, cards.every(c => c.bookmark && !c.viewJob))
        check(`home ${w}: no title clamped or different from the database`, cards.every(c => !c.clamped && c.title === dbTitle.get(c.id)), cards.filter(c => c.clamped || c.title !== dbTitle.get(c.id)).map(c => c.title).join(' | '))
        check(`home ${w}: no cold-load shift (content fits the reserve)`, sec.natural <= sec.reserve, `natural ${sec.natural}, reserve ${sec.reserve}`)
        check(`home ${w}: no sideways scroll`, f.sideways <= 0, `${f.sideways}px`)
        check(`home ${w}: no cookie banner`, !f.banner)
        await page.screenshot({ path: join(OUT, `home-${w}.png`) })
        await page.context().close()
      })

      // ── 2. THE BOARD ────────────────────────────────────────────────────────
      await step(`/jobs at ${w}`, async () => {
        const page = await newPage(browser, w, h)
        await page.goto(`${BASE}/jobs`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        // False while the answer is missing: the count printed AND equal to the cards drawn.
        await page.waitForFunction((expr) => {
          const m = document.body.innerText.match(/\b([1-9]\d*)\s+jobs\b/)
          const n = (eval(expr) as HTMLElement[]).length
          return !!m && n > 0 && n === Number(m[1]) && !/Loading roles/.test(document.body.innerText)
        }, visibleCards, { timeout: 90000 })
        await page.evaluate(() => document.fonts.ready)
        const n = Number(await page.evaluate(() => document.body.innerText.match(/\b([1-9]\d*)\s+jobs\b/)![1]))
        const cards = await readCards(page)
        const qCards = cards.filter(c => c.q)
        const f = await pageFacts(page, 'article h3')
        console.log(`      ${w}: board says ${n} jobs; ${cards.length} cards drawn; ${qCards.length} say "incl. service charge"`)
        check(`/jobs ${w}: cards drawn = count printed = live in the database`, cards.length === n && n === live.length, `${cards.length} / ${n} / ${live.length}`)
        check(`/jobs ${w}: no title clamped or different from the database`, cards.every(c => !c.clamped && c.title === dbTitle.get(c.id)), cards.filter(c => c.clamped || c.title !== dbTitle.get(c.id)).slice(0, 3).map(c => c.title).join(' | '))
        check(`/jobs ${w}: "incl. service charge" on exactly the ${earned.size} earned adverts`, qCards.length === earned.size && qCards.every(c => earned.has(c.id)), String(qCards.length))
        check(`/jobs ${w}: the first card's title paints (not behind the header)`, f.painted === true)
        check(`/jobs ${w}: no sideways scroll`, f.sideways <= 0, `${f.sideways}px`)
        await page.screenshot({ path: join(OUT, `board-${w}.png`) })
        await page.context().close()
      })
    }

    // ── 3. A JOB PAGE ──────────────────────────────────────────────────────────
    const gk = live.find(r => earned.has(r.id) && /^Goldenkeys/.test(r.company || ''))
    check('found a live Goldenkeys advert to open', !!gk)
    if (gk) {
      console.log(`job page advert: ${gk.id.slice(0, 8)} "${gk.title}" (${gk.company})`)
      for (const [w, h] of [[390, 844], [1280, 900]] as const) {
        await step(`job page at ${w}`, async () => {
          const page = await newPage(browser, w, h)
          await page.goto(`${BASE}/job/${gk.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 })
          await page.waitForFunction(() => !!document.querySelector('article h1') && /Job Details/.test(document.body.innerText)
            && Array.from(document.querySelectorAll('article button')).some(b => /^(Apply|Applied)$/.test(b.textContent!.trim())), null, { timeout: 90000 })
          await page.evaluate(() => document.fonts.ready)
          const r = await page.evaluate(() => {
            const vis = (el: Element) => (el as HTMLElement).checkVisibility?.() ?? true
            const art = document.querySelector('article:has(h1)')!
            const tile = art.querySelector('span[aria-hidden="true"]') as HTMLElement
            const applies = Array.from(document.querySelectorAll('button, a')).filter(b => /^Apply( now)?$/i.test(b.textContent!.trim()) && vis(b) && b.getBoundingClientRect().height > 0)
            const details = Array.from(document.querySelectorAll('h2')).find(h => h.textContent!.trim() === 'Job Details')!.parentElement!
            const sections = Array.from(details.parentElement!.children) as HTMLElement[]
            const widest = Math.max(...sections.flatMap(s => Array.from(s.children).map(c => c.getBoundingClientRect().width)))
            return { h1: art.querySelector('h1')!.textContent!.trim(), quick: /Quick Info/.test(document.body.innerText), applies: applies.length, tile: tile?.textContent,
              widest: +widest.toFixed(1), headerW: +art.getBoundingClientRect().width.toFixed(1), boxW: +details.parentElement!.getBoundingClientRect().width.toFixed(1),
              pay: /£/.test(art.textContent || ''), qualifier: /Includes service charge, as the advert says/.test(art.textContent || '') }
          })
          const f = await pageFacts(page, 'article h1')
          console.log(`      ${w}: h1 "${r.h1}"; tile "${r.tile}"; ${r.applies} Apply; header ${r.headerW}px, advert box ${r.boxW}px, text widest ${r.widest}px`)
          check(`job ${w}: the title is the database title`, r.h1 === String(gk.title).trim(), r.h1)
          check(`job ${w}: the title paints (not behind the header)`, f.painted === true)
          check(`job ${w}: pay shows, with "Includes service charge, as the advert says" (this advert earns it)`, r.pay && r.qualifier)
          check(`job ${w}: no Quick Info, exactly one Apply, tile "G"`, !r.quick && r.applies === 1 && r.tile === 'G', `${r.quick} ${r.applies} ${r.tile}`)
          check(`job ${w}: one column, text capped at 760px`, Math.abs(r.boxW - r.headerW) < 1 && r.widest <= 760.5, `${r.boxW}/${r.headerW}, ${r.widest}`)
          check(`job ${w}: no sideways scroll`, f.sideways <= 0, `${f.sideways}px`)
          await page.screenshot({ path: join(OUT, `job-${w}.png`) })
          await page.context().close()
        })
      }
    }
  } finally {
    await browser.close()
  }
  console.log(`\n${ran - failed} of ${ran} passed   (${((Date.now() - t0) / 1000).toFixed(1)}s)  — job page views counted: 2 anonymous`)
  process.exitCode = failed ? 1 : 0
}

main().catch(e => { console.error(e); process.exitCode = 2 })
