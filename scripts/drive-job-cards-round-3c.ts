// npx tsx scripts/drive-job-cards-round-3c.ts <preview-url> [out-dir] [old-build-url]
//
// DRIVES THE ROUND 3C TWEAKS (design_handoff_job_cards_round_3c) on a
// deployment and writes the handoff's screenshots. Every PASS/FAIL comes from a
// measurement; the run exits 1 if any failed, 2 if it cannot run.
//
// [old-build-url] (default https://thrivecareer.co.uk, the build WITHOUT 3c) is
// read for ONE thing: the employer dashboard's old footer numbers, so the new
// meta line's counts are compared against what the old build printed for the
// same adverts — two deployments, same account, same hour.
//
// WHAT IT WRITES, AND WHY IT IS SAFE:
//   · Nothing in the database. "Not interested" writes only the browser's own
//     localStorage (thrive_dismissed_jobs) in a throwaway browser context.
//   · The employer dashboard is shown in a MANUFACTURED state, on both builds:
//     every Test Employer advert is filled, so the browser's copy of the jobs
//     response is rewritten filled -> active. No row changes.
//   · One click on a home card opens a live advert, which counts an anonymous
//     view on it (as every drive of the job page does). It is reported.

import { chromium, type Page, type BrowserContext } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { salaryIncludesServiceCharge } from '../lib/salaryQualifier'
// @ts-ignore — plain .mjs helper shared by the drives
import { signInAsFixture } from './lib/browser-sign-in.mjs'

const BASE = (process.argv[2] || '').replace(/\/$/, '')
const OUT = process.argv[3] || 'C:/Users/pauld/Downloads/build-check-job-cards-round-3c/build-screenshots'
const OLD = (process.argv[4] || 'https://thrivecareer.co.uk').replace(/\/$/, '')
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

const CANDIDATE = { email: 'pauldavies.gbr+candidate@gmail.com' }
const EMPLOYER = { email: 'pauldavies.gbr+employer@gmail.com' }

const H = { apikey: KEY, Authorization: `Bearer ${KEY}` }
const rest = async (path: string) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: H })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}

let failed = 0, ran = 0
const check = (name: string, pass: boolean, detail = '') => { ran++; if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`) }
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn() } catch (e) { ran++; failed++; console.log(`FAIL  ${name} threw: ${(e as Error).message.split('\n')[0]}`) }
}

async function newCtx(browser: import('playwright').Browser, base: string, width: number, height = 900): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 2,
    extraHTTPHeaders: base === BASE ? { 'x-vercel-protection-bypass': BYPASS!, 'x-vercel-set-bypass-cookie': 'true' } : {},
  })
  await ctx.addInitScript({ content: 'globalThis.__name = globalThis.__name || ((f) => f)' })
  await ctx.addCookies([{ name: 'hex_cookie_consent', value: encodeURIComponent(JSON.stringify({ essential: true, functional: true, analytics: false })), domain: new URL(base).hostname, path: '/' }])
  return ctx
}

async function shotRange(page: Page, file: string, top: number, bottom: number, pad = 12) {
  const vw = page.viewportSize()!.width
  await page.screenshot({ path: join(OUT, file), fullPage: true, clip: { x: 0, y: Math.max(0, top - pad), width: vw, height: bottom - top + pad * 2 } })
  console.log(`      wrote ${file}`)
}

// Settled = the role cards AND the live-roles sentence have landed (the hero
// line is gated on the count). False while either is missing.
async function settleHome(page: Page) {
  await page.waitForFunction(() => {
    const visible = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)
    return visible.length >= 3 && /\b\d+ roles\b/.test(document.body.innerText)
  }, null, { timeout: 90000 })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
}

const readHome = (page: Page) => page.evaluate(() => {
  const visible = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)
  const section = visible[0].closest('section')!
  const r = section.getBoundingClientRect()
  const cards = visible.map(a => {
    const h3 = a.querySelector('h3') as HTMLElement, cs = getComputedStyle(h3), cr = a.getBoundingClientRect()
    return {
      id: (h3.querySelector('a') as HTMLAnchorElement).getAttribute('href')!.split('/job/')[1],
      title: h3.textContent!.trim(), x: Math.round(cr.left), top: +cr.top.toFixed(2), h: +cr.height.toFixed(2), titleTop: +h3.getBoundingClientRect().top.toFixed(2),
      clamped: (cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '') || cs.textOverflow === 'ellipsis' || h3.scrollHeight > h3.clientHeight + 1,
      bookmark: !!a.querySelector('button[aria-pressed]'), large: !!a.querySelector('h3 ~ div button') && /View job/.test(a.textContent || ''),
    }
  })
  const gap = cards.length > 1 ? +(cards[1].x - cards[0].x - (cards[0] && (visible[0].getBoundingClientRect().width))).toFixed(2) : null
  // A min-height section can never render SHORTER than its reserve, so its
  // rendered height alone cannot show over-reserving. Lift the reserve for one
  // read to get the NATURAL (settled content) height, then put it back.
  const reserve = getComputedStyle(section).minHeight
  const prev = section.style.minHeight
  section.style.minHeight = '0px'
  const natural = +section.getBoundingClientRect().height.toFixed(2)
  section.style.minHeight = prev
  return { rendered: +r.height.toFixed(2), natural, reserve, top: r.top + scrollY, bottom: r.bottom + scrollY, cards, gap }
})

async function main() {
  const t0 = Date.now()
  const live: any[] = await rest('jobs?select=id,title,salary_min,salary_max,benefits,company&status=eq.active')
  const dbTitle = new Map(live.map(r => [r.id, String(r.title).trim()]))
  console.log(`database: ${live.length} live adverts`)
  const browser = await chromium.launch()
  try {
    // ── 1. HOME, signed out: columns, cards, reserve ────────────────────────
    const SHOTS: Record<number, string> = { 1024: '01-home-newest-1024.png', 1280: '01-home-newest-1280.png', 820: '01b-home-newest-820.png', 390: '01c-home-newest-390.png' }
    const COLS: Record<number, number> = { 390: 1, 820: 2, 1024: 2, 1280: 3 }
    const measured: string[] = []
    for (const [w, h] of [[390, 844], [820, 1180], [1024, 900], [1280, 900], [360, 800], [414, 896], [768, 1024], [769, 1024], [1023, 900], [1100, 900], [1199, 900], [1200, 900]] as const) {
      await step(`home at ${w}`, async () => {
        const ctx = await newCtx(browser, BASE, w, h); const page = await ctx.newPage()
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 90000 })
        await settleHome(page)
        const m = await readHome(page)
        // shift > 0: the roles push the page down on arrival. shift < 0: space left under the grid.
        const shift = +(m.natural - parseFloat(m.reserve)).toFixed(2)
        const cols = new Set(m.cards.map(c => c.x)).size
        measured.push(`${w}: natural ${m.natural}px, reserve ${m.reserve}, shift ${shift}px`)
        console.log(`      home at ${w}: ${m.cards.length} cards in ${cols} column(s); card heights ${m.cards.map(c => c.h).join('/')}; section natural ${m.natural}px (rendered ${m.rendered}) against ${m.reserve} → cold-load shift ${shift}px`)
        if (w in COLS) {
          check(`home at ${w}: ${COLS[w]} column(s), ${w < 769 ? 3 : w < 1200 ? 4 : 6} cards`, cols === COLS[w] && m.cards.length === (w < 769 ? 3 : w < 1200 ? 4 : 6), `${cols} cols, ${m.cards.length} cards`)
          check(`home at ${w}: the compact card (bookmark, no "View job"), no title clamped or different from the database`,
            m.cards.every(c => c.bookmark && !c.large && !c.clamped && c.title === dbTitle.get(c.id)))
          check(`home at ${w}: the reserve holds the settled roles (shift ≤ 1px, over-reserved by no more than 2px)`, shift <= 1 && shift >= -2, `${shift}px`)
          if (cols > 1) {
            const rows = new Map<number, typeof m.cards>()
            for (const c of m.cards) rows.set(Math.round(c.top), [...(rows.get(Math.round(c.top)) || []), c])
            const even = Array.from(rows.values()).every(r => new Set(r.map(c => c.h)).size === 1 && new Set(r.map(c => c.titleTop)).size === 1)
            check(`home at ${w}: cards in a row are the same height with titles level (stretch, content at the top)`, even)
            if (m.gap !== null) check(`home at ${w}: 12px between columns`, Math.abs(m.gap - 12) < 0.6, `${m.gap}px`)
          }
          if (SHOTS[w]) await shotRange(page, SHOTS[w], m.top, m.bottom, 0)
        }
        if (w === 1280) {
          // The whole card is the link: a click in an empty part of the first card opens the advert.
          const first = m.cards[0]
          // :visible — the phone list's copy of the same card is in the DOM, hidden.
          const art = page.locator('article:visible').filter({ has: page.locator(`h3 a[href="/job/${first.id}"]`) }).first()
          const box = (await art.boundingBox())!
          const hit = await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el?.closest('a')?.getAttribute('href') || el?.tagName || null }, { x: box.x + box.width - 30, y: box.y + box.height - 10 })
          check('home at 1280: an empty corner of the card IS the advert link', hit === `/job/${first.id}`, String(hit))
          await page.mouse.click(box.x + box.width - 30, box.y + box.height - 10)
          await page.waitForURL(u => u.pathname === `/job/${first.id}`, { timeout: 30000 }).catch(() => {})
          check('home at 1280: clicking the card opens the advert', new URL(page.url()).pathname === `/job/${first.id}`, page.url())
          console.log(`      (that click counted one anonymous view on ${first.id.slice(0, 8)})`)
        }
        if (w === 390) {
          // Signed out, the bookmark asks you to sign up and remembers the home page; it opens nothing.
          await page.locator('article:visible button[aria-pressed]').first().click()
          await page.waitForURL(u => u.pathname.startsWith('/register'), { timeout: 30000 }).catch(() => {})
          const u = new URL(page.url())
          check('home at 390: signed out, the bookmark opens sign-up (not the advert) and remembers the home page', u.pathname === '/register/employee' && u.searchParams.get('redirect') === '/', `${u.pathname}${u.search}`)
        }
        await ctx.close()
      })
    }
    console.log('      RESERVE MEASUREMENTS:\n        ' + measured.join('\n        '))

    // ── 2. THE JOB PAGE: no Quick Info, one Apply, Job Details, one-letter tile ─
    const earned = new Set(live.filter(r => (Number(r.salary_min) > 0 || Number(r.salary_max) > 0) && salaryIncludesServiceCharge(r)).map(r => r.id))
    const gk = live.find(r => earned.has(r.id) && /^Goldenkeys/.test(r.company || ''))!
    console.log(`job page advert: ${gk.id.slice(0, 8)} "${gk.title}" (${gk.company})`)
    for (const [w, h, file] of [[390, 844, '04c-job-header-390.png'], [820, 1180, '04b-job-header-820.png'], [1280, 900, '04-job-header-1280.png']] as const) {
      await step(`job page at ${w}`, async () => {
        const ctx = await newCtx(browser, BASE, w, h); const page = await ctx.newPage()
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
          const labels = Array.from(details.querySelectorAll('span')).map(s => s.textContent!.trim()).filter(t => ['Pay', 'Job type', 'Shift & schedule', 'Work location'].includes(t))
          const sections = Array.from(details.parentElement!.children) as HTMLElement[]
          const widest = Math.max(...sections.flatMap(s => Array.from(s.children).map(c => c.getBoundingClientRect().width)))
          const headerW = art.getBoundingClientRect().width, boxW = details.parentElement!.getBoundingClientRect().width
          return { quick: /Quick Info/.test(document.body.innerText), applies: applies.length, tile: tile.textContent, tileFont: getComputedStyle(tile).fontSize, tileW: tile.getBoundingClientRect().width, labels, widest: +widest.toFixed(1), headerW: +headerW.toFixed(1), boxW: +boxW.toFixed(1),
            asideCount: document.querySelectorAll('main aside').length }
        })
        console.log(`      ${w}: tile "${r.tile}" ${r.tileFont} on ${r.tileW}px; Job Details rows: ${r.labels.join(', ')}; advert text widest ${r.widest}px; header ${r.headerW}px, advert box ${r.boxW}px`)
        check(`job page at ${w}: no Quick Info`, !r.quick)
        check(`job page at ${w}: exactly one Apply on screen`, r.applies === 1, String(r.applies))
        check(`job page at ${w}: Job Details has Shift & schedule and Work location, without Pay or Job type`, r.labels.join('|') === 'Shift & schedule|Work location', r.labels.join('|'))
        check(`job page at ${w}: the tile is one letter, "G" for Goldenkeys, at ${w < 1024 ? '17px on 40' : '19px on 44'}`, r.tile === 'G' && r.tileFont === (w < 1024 ? '17px' : '19px') && Math.round(r.tileW) === (w < 1024 ? 40 : 44), `${r.tile} ${r.tileFont} ${r.tileW}`)
        check(`job page at ${w}: one column — the advert box is as wide as the header`, Math.abs(r.boxW - r.headerW) < 1, `${r.boxW} vs ${r.headerW}`)
        check(`job page at ${w}: the advert text is capped at 760px`, r.widest <= 760.5, `${r.widest}px`)
        if (w === 390) await page.screenshot({ path: join(OUT, file) })
        else await page.screenshot({ path: join(OUT, file) })
        console.log(`      wrote ${file}`)
        await ctx.close()
      })
    }

    // ── 3. THE CANDIDATE DASHBOARD: "Not interested" on the meta line ───────
    await step('candidate dashboard', async () => {
      const ctx = await newCtx(browser, BASE, 390, 844); const page = await ctx.newPage()
      await signInAsFixture(page, { base: BASE, email: CANDIDATE.email, password: env.TEST_ACCOUNT_PASSWORD })
      await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(() => Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0).length >= 1, null, { timeout: 60000 })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(800)
      const d = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]') && a.getBoundingClientRect().height > 0)
        return cards.map(a => {
          const btn = Array.from(a.querySelectorAll('button')).find(b => b.textContent!.trim() === 'Not interested') as HTMLElement | undefined
          const meta = btn?.parentElement as HTMLElement | undefined
          const r = a.getBoundingClientRect(), br = btn?.getBoundingClientRect()
          const withH = r.height
          // Measure the same card WITHOUT the button: take it out, read, put it back.
          let withoutH = -1
          if (btn && meta) { const next = btn.nextSibling; btn.remove(); withoutH = a.getBoundingClientRect().height; meta.insertBefore(btn, next) }
          const lines = meta ? Array.from(meta.children).map(c => c.getBoundingClientRect()) : []
          // The button's own contribution: the meta row must be no taller than its text.
          const textEl = meta?.firstElementChild as HTMLElement | undefined
          const metaH = meta ? +meta.getBoundingClientRect().height.toFixed(2) : 0
          const textH = textEl ? +textEl.getBoundingClientRect().height.toFixed(2) : 0
          const lh = textEl ? parseFloat(getComputedStyle(textEl).lineHeight) || 18.9 : 18.9
          return { id: (a.querySelector('h3 a') as HTMLAnchorElement).getAttribute('href')!.split('/job/')[1], top: r.top + scrollY, bottom: r.bottom + scrollY,
            metaH, textH, textLines: Math.round(textH / lh),
            withH: +withH.toFixed(2), withoutH: +withoutH.toFixed(2), btnH: br ? +br.height.toFixed(2) : 0, btnWraps: btn ? btn.getBoundingClientRect().height > 45 || getComputedStyle(btn).whiteSpace !== 'nowrap' : true,
            btnRight: br ? +(r.right - br.right).toFixed(1) : null, onMeta: !!meta && lines.length === 2, footerRule: Array.from(a.querySelectorAll('div')).some(x => getComputedStyle(x).borderTopStyle === 'solid' && getComputedStyle(x).borderTopWidth !== '0px') }
        })
      })
      console.log(`      candidate dashboard at 390: ${d.length} visible cards; heights with/without the button: ${d.map(c => `${c.withH}/${c.withoutH}`).join(', ')}; button heights ${d.map(c => c.btnH).join('/')}`)
      check('candidate dashboard: every card has "Not interested" on its meta line, and no footer row or divider', d.length > 0 && d.every(c => c.onMeta && !c.footerRule))
      check('candidate dashboard: its tap area is at least 44px tall', d.every(c => c.btnH >= 44), d.map(c => c.btnH).join('/'))
      console.log(`      meta row vs its text: ${d.map(c => `${c.metaH}/${c.textH} (${c.textLines} line${c.textLines === 1 ? '' : 's'})`).join(', ')}`)
      check('candidate dashboard: the button itself adds NO height — the meta row is exactly as tall as its text', d.every(c => Math.abs(c.metaH - c.textH) < 0.5), d.map(c => `${c.metaH}/${c.textH}`).join(', '))
      // Measured, not asserted: where the meta text wraps BESIDE the button (the
      // design's own screenshot 02 shows this), the card is taller than it would
      // be with no button. Reported as numbers so the design can rule on it.
      const wrapped = d.filter(c => Math.abs(c.withH - c.withoutH) >= 0.5)
      console.log(`      cards whose meta text wraps beside the button: ${wrapped.length} of ${d.length} (${wrapped.map(c => `+${(c.withH - c.withoutH).toFixed(2)}px`).join(', ') || 'none'})`)
      check('candidate dashboard: where the meta text does NOT wrap, the card is exactly as tall with and without the button', d.filter(c => c.textLines === 1).every(c => Math.abs(c.withH - c.withoutH) < 0.5),
        d.filter(c => c.textLines === 1).map(c => `${c.withH}/${c.withoutH}`).join(', '))
      check('candidate dashboard: the button never wraps', d.every(c => !c.btnWraps))
      await page.screenshot({ path: join(OUT, '02-candidate-dashboard-390.png'), fullPage: true, clip: { x: 0, y: Math.max(0, d[0].top - 16), width: 390, height: Math.min(1400, d[d.length - 1].bottom - d[0].top + 32) } })
      console.log('      wrote 02-candidate-dashboard-390.png')
      // Still works: tapping it removes that card and opens nothing.
      const url0 = page.url(), target = d[0].id
      await page.locator('article').filter({ has: page.locator(`h3 a[href="/job/${target}"]`) }).first().getByRole('button', { name: /Not interested/ }).click()
      await page.waitForFunction((id) => !document.querySelector(`article h3 a[href="/job/${id}"]`), target, { timeout: 10000 }).catch(() => {})
      const gone = await page.evaluate((id) => !document.querySelector(`article h3 a[href="/job/${id}"]`), target)
      const stored = await page.evaluate(() => localStorage.getItem('thrive_dismissed_jobs') || '')
      check('candidate dashboard: "Not interested" still works — the card goes, it is remembered on this device, and nothing opens', gone && stored.includes(target) && page.url() === url0, `gone ${gone}, stored ${stored.includes(target)}`)
      await ctx.close()
    })

    // ── 4. THE EMPLOYER DASHBOARD — MANUFACTURED on BOTH builds ─────────────
    const readEmployer = async (base: string, shot?: string) => {
      const ctx = await newCtx(browser, base, 390, 844); const page = await ctx.newPage()
      await signInAsFixture(page, { base, email: EMPLOYER.email, password: env.TEST_EMPLOYER_PASSWORD })
      await page.route('**/rest/v1/jobs?**', async route => {
        const res = await route.fetch()
        await route.fulfill({ response: res, body: (await res.text()).replace(/"status":"filled"/g, '"status":"active"') })
      })
      await page.goto(`${base}/employer/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      // Keyed on the EDITOR LINK, not on <article>: the old build (main) draws
      // a JobTypeCard with the link inside a div, the new one an <article> with
      // a title link. From the link, walk up to the nearest ancestor that holds
      // the counts — the card, whatever its markup.
      await page.addScriptTag({ content: `window.__cardsOf = () => Array.from(document.querySelectorAll('a[href^="/post-job?edit="]')).map(l => { let c = l; for (let i = 0; i < 6 && c && !/\\d+ applicants? · \\d+ views?/.test((c.textContent || '').replace(/\\s+/g, ' ')); i++) c = c.parentElement; return c }).filter((c, i, all) => c && all.indexOf(c) === i)` })
      await page.waitForFunction(() => ((window as any).__cardsOf() as Element[]).length >= 1, null, { timeout: 60000 })
      await page.waitForTimeout(1500)
      const ec = await page.evaluate(() => ((window as any).__cardsOf() as HTMLElement[]).map(a => {
        const r = a.getBoundingClientRect()
        const text = (a.textContent || '').replace(/\s+/g, ' ')
        const counts = text.match(/(\d+) applicants? · (\d+) views?/)
        const strong = Array.from(a.querySelectorAll('span')).filter(s => /^\d+ (applicants?|views?)$/.test(s.textContent!.trim())).map(s => `${getComputedStyle(s).fontWeight} ${getComputedStyle(s).color}`)
        const metaLine = Array.from(a.querySelectorAll('div')).map(x => x.textContent!.replace(/\s+/g, ' ').trim()).find(t => /applicants? · \d+ views?$/.test(t)) || ''
        return { edit: (a.matches('a') ? a : a.querySelector('a[href^="/post-job?edit="]'))!.getAttribute('href')!, top: r.top + scrollY, bottom: r.bottom + scrollY, h: +r.height.toFixed(2),
          applicants: counts ? Number(counts[1]) : null, views: counts ? Number(counts[2]) : null, metaLine, strong, bookmark: !!a.querySelector('button[aria-pressed]'), via: /\bvia\b/.test(text),
          footerRule: Array.from(a.querySelectorAll('div')).some(x => getComputedStyle(x).borderTopStyle === 'solid' && getComputedStyle(x).borderTopWidth !== '0px') }
      }))
      if (shot && ec.length) {
        await page.screenshot({ path: join(OUT, shot), fullPage: true, clip: { x: 0, y: Math.max(0, ec[0].top - 16), width: 390, height: Math.min(1400, ec[ec.length - 1].bottom - ec[0].top + 32) } })
        console.log(`      wrote ${shot}`)
      }
      await ctx.close()
      return ec
    }
    await step('employer dashboard', async () => {
      const now = await readEmployer(BASE, '03-employer-dashboard-390.png')
      const before = await readEmployer(OLD)
      console.log(`      employer dashboard at 390 (MANUFACTURED on both builds: Test Employer's filled adverts shown as active in the browser only)`)
      for (const c of now) console.log(`        new: "${c.metaLine}"  (${c.h}px)`)
      for (const c of before) console.log(`        old footer (${OLD}): ${c.applicants} applicants · ${c.views} views  for ${c.edit}`)
      check('employer dashboard: cards render', now.length > 0, String(now.length))
      check('employer dashboard: the meta line reads "Posted {date} · N applicants · N views"', now.every(c => /^Posted \d{1,2} [A-Z][a-z]{2} · \d+ applicants? · \d+ views?$/.test(c.metaLine)), now.map(c => c.metaLine).join(' | '))
      check('employer dashboard: the two counts are 600 navy', now.every(c => c.strong.length === 2 && c.strong.every(s => s === '600 rgb(15, 23, 42)')), now.map(c => c.strong.join(',')).join(' | '))
      check('employer dashboard: no bookmark, no "via", no footer row', now.every(c => !c.bookmark && !c.via && !c.footerRule))
      const pairs = now.map(c => [c, before.find(b => b.edit === c.edit)] as const)
      check(`employer dashboard: every advert's counts match the old build's footer (${OLD})`, pairs.length > 0 && pairs.every(([n, b]) => !!b && n.applicants === b.applicants && n.views === b.views),
        pairs.map(([n, b]) => `${n.applicants}/${n.views} vs ${b?.applicants}/${b?.views}`).join(', '))
    })

    // ── 5. POSITIVE CONTROL: a page this branch did not touch ──────────────
    await step('positive control', async () => {
      const ctx = await newCtx(browser, BASE, 390, 844); const page = await ctx.newPage()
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
