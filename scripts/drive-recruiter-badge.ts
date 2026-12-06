// npx tsx scripts/drive-recruiter-badge.ts <deployment-url> [out-dir]
//
// THE RECRUITER BADGE (6 Dec 2026, Paul's decision): the large card on the job
// page shows the recruiter's logo in a fixed square, falling back to the
// one-letter tile. Drives it at 390 and 1280 and writes the screenshots.
// Every PASS/FAIL comes from a measurement; exits 1 if any failed, 2 if it
// cannot run.
//
// WHAT IT WRITES: nothing in the database. Each job page opened counts one
// anonymous view on that live advert, as every visit does; the total is
// printed. The FALLBACK state is MANUFACTURED in the browser by refusing the
// logo request (page.route abort) — today every live advert has a logo.

import { chromium, type Browser, type Page } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = (process.argv[2] || '').replace(/\/$/, '')
const OUT = process.argv[3] || 'C:/Users/pauld/Downloads/build-check-recruiter-badge/screenshots'
if (!BASE) { console.error('SKIP  pass the deployment URL — this script never guesses a target'); process.exit(2) }

const env: Record<string, string> = {}
for (const line of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
const SB = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SB || !KEY) { console.error('SKIP  missing Supabase URL or key in .env.local'); process.exit(2) }
const isPreview = /vercel\.app$/.test(new URL(BASE).hostname)
if (isPreview && !BYPASS) { console.error('SKIP  a preview needs VERCEL_AUTOMATION_BYPASS_SECRET'); process.exit(2) }
const HEADERS: Record<string, string> = isPreview ? { 'x-vercel-protection-bypass': BYPASS!, 'x-vercel-set-bypass-cookie': 'true' } : {}
mkdirSync(OUT, { recursive: true })

const rest = async (path: string) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}

let failed = 0, ran = 0, views = 0
const check = (name: string, pass: boolean, detail = '') => { ran++; if (!pass) failed++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`) }
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn() } catch (e) { ran++; failed++; console.log(`FAIL  ${name} threw: ${(e as Error).message.split('\n')[0]}`) }
}

async function newPage(browser: Browser, width: number, height: number): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, extraHTTPHeaders: HEADERS })
  await ctx.addInitScript({ content: 'globalThis.__name = globalThis.__name || ((f) => f)' })
  await ctx.addCookies([{ name: 'hex_cookie_consent', value: encodeURIComponent(JSON.stringify({ essential: true, functional: true, analytics: false })), domain: new URL(BASE).hostname, path: '/' }])
  return ctx.newPage()
}

// Settled = the large card's title is drawn AND its badge has decided (logo
// loaded, or the letter tile is all there is). False while either is missing.
async function settleJob(page: Page) {
  await page.waitForFunction(() => {
    const b = document.querySelector('article:has(h1) [data-badge]') as HTMLElement | null
    return !!document.querySelector('article h1') && !!b
  }, null, { timeout: 90000 })
  await page.evaluate(() => document.fonts.ready)
}

const readBadge = (page: Page) => page.evaluate(() => {
  const b = document.querySelector('article:has(h1) [data-badge]') as HTMLElement
  const img = b.querySelector('img') as HTMLImageElement | null
  const tile = b.querySelector('span[aria-hidden="true"]') as HTMLElement
  const r = b.getBoundingClientRect()
  const cs = img ? getComputedStyle(img) : null
  return {
    state: b.dataset.badge, w: +r.width.toFixed(2), h: +r.height.toFixed(2),
    imgSrc: img?.getAttribute('src') || null, imgAlt: img?.alt ?? null, imgLoaded: !!img && img.complete && img.naturalWidth > 0,
    imgOpacity: cs?.opacity ?? null, imgFit: cs?.objectFit ?? null, imgPad: cs?.paddingTop ?? null, imgBorder: cs ? `${cs.borderTopWidth} ${cs.borderTopColor}` : null, imgBg: cs?.backgroundColor ?? null, imgRadius: cs?.borderTopLeftRadius ?? null,
    tileText: tile?.textContent || null, tileVisible: !!tile && getComputedStyle(tile).visibility === 'visible',
    titleTop: +(document.querySelector('article h1') as HTMLElement).getBoundingClientRect().top.toFixed(2),
    brokenImgs: Array.from(document.querySelectorAll('article:has(h1) img')).filter(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth === 0).length,
  }
})

async function main() {
  const t0 = Date.now()
  const live: any[] = await rest('jobs?select=id,title,company,company_logo_url&status=eq.active')
  const gk = live.find(r => /^Goldenkeys/.test(r.company || ''))
  const host = live.find(r => /^Host/.test(r.company || ''))
  const noLogo = live.filter(r => !/^https:\/\//.test(r.company_logo_url || ''))
  console.log(`database: ${live.length} live adverts; ${noLogo.length} without an https logo`)
  check('found a live Goldenkeys and a live Host advert', !!gk && !!host)
  if (!gk || !host) return

  // ── 0. THE SERVED HTML CARRIES NO BASE64 LOGO ─────────────────────────────
  await step('served HTML', async () => {
    // A plain fetch runs no script, so it counts no view.
    // Bypass header only: the set-bypass-cookie header answers with a redirect
    // that sets a cookie, which a plain fetch follows round in a loop.
    const html = await (await fetch(`${BASE}/job/${gk.id}`, { headers: isPreview ? { 'x-vercel-protection-bypass': BYPASS! } : {} })).text()
    const dataUris = (html.match(/data:image\/[a-z]+;base64,/gi) || []).length
    console.log(`      /job/${gk.id.slice(0, 8)} HTML: ${html.length} bytes, ${dataUris} base64 image(s)`)
    check('the job page HTML carries no base64 image', dataUris === 0, String(dataUris))
  })

  const browser = await chromium.launch()
  try {
    for (const [w, h] of [[390, 844], [1280, 900]] as const) {
      const size = w < 1024 ? 40 : 44
      // ── 1. GOLDENKEYS: the logo ───────────────────────────────────────────
      await step(`Goldenkeys job page at ${w}`, async () => {
        const page = await newPage(browser, w, h)
        const logoRequests: string[] = []
        // The recruiter's logo URL exactly: Thrive's own lockup is also under /logo/.
        page.on('request', req => { if (req.url() === gk.company_logo_url) logoRequests.push(req.url()) })
        await page.goto(`${BASE}/job/${gk.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 }); views++
        await settleJob(page)
        await page.waitForFunction(() => (document.querySelector('article:has(h1) [data-badge]') as HTMLElement).dataset.badge === 'logo', null, { timeout: 30000 }).catch(() => {})
        const b = await readBadge(page)
        console.log(`      ${w}: badge ${b.state} ${b.w}x${b.h}; img ${b.imgSrc}; fit ${b.imgFit}, padding ${b.imgPad}, border ${b.imgBorder}, bg ${b.imgBg}, radius ${b.imgRadius}; logo requests ${logoRequests.length}`)
        check(`GK ${w}: the badge shows the logo, loaded`, b.state === 'logo' && b.imgLoaded && b.imgOpacity === '1')
        check(`GK ${w}: the logo is the advert's storage URL (https, not base64)`, b.imgSrc === gk.company_logo_url, String(b.imgSrc))
        check(`GK ${w}: alt text is the recruiter's name`, b.imgAlt === gk.company, String(b.imgAlt))
        check(`GK ${w}: a ${size}px square`, b.w === size && b.h === size, `${b.w}x${b.h}`)
        check(`GK ${w}: white, 1px #DFE3EA border, contain, 4px padding, radius ${size === 40 ? 10 : 11}px`,
          b.imgBg === 'rgb(255, 255, 255)' && b.imgBorder === '1px rgb(223, 227, 234)' && b.imgFit === 'contain' && b.imgPad === '4px' && b.imgRadius === `${size === 40 ? 10 : 11}px`)
        check(`GK ${w}: the letter tile under it is hidden`, !b.tileVisible)
        check(`GK ${w}: ONE request for the logo`, logoRequests.length === 1, logoRequests.join(' '))
        await page.screenshot({ path: join(OUT, `job-header-logo-${w}.png`) })
        await page.context().close()
      })

      // ── 2. NOTHING MOVES WHEN THE LOGO ARRIVES (logo held back 2.5s) ──────
      await step(`no shift at ${w}`, async () => {
        const page = await newPage(browser, w, h)
        await page.route(/logo-icon\.png/, async route => { await new Promise(r => setTimeout(r, 2500)); await route.continue() })
        await page.goto(`${BASE}/job/${gk.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 }); views++
        await settleJob(page)
        const before = await readBadge(page)
        await page.waitForFunction(() => (document.querySelector('article:has(h1) [data-badge]') as HTMLElement).dataset.badge === 'logo', null, { timeout: 30000 })
        const after = await readBadge(page)
        console.log(`      ${w}: while loading: ${before.state}, tile "${before.tileText}" visible ${before.tileVisible}, ${before.w}x${before.h}, title at ${before.titleTop}; loaded: ${after.state}, ${after.w}x${after.h}, title at ${after.titleTop}`)
        check(`${w}: while the logo loads, the letter tile shows (never an empty box)`, before.state === 'letter' && before.tileVisible && before.tileText === 'G')
        check(`${w}: the square and the title do not move when the logo arrives`, before.w === after.w && before.h === after.h && before.titleTop === after.titleTop, `${before.titleTop} -> ${after.titleTop}`)
        await page.context().close()
      })

      // ── 3. FALLBACK, MANUFACTURED: the logo request is refused ────────────
      await step(`fallback at ${w}`, async () => {
        const page = await newPage(browser, w, h)
        await page.route(/logo-icon\.png/, route => route.abort())
        await page.goto(`${BASE}/job/${gk.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 }); views++
        await settleJob(page)
        await page.waitForFunction(() => !document.querySelector('article:has(h1) [data-badge] img'), null, { timeout: 30000 }).catch(() => {})
        const b = await readBadge(page)
        console.log(`      ${w}: ${b.state}, tile "${b.tileText}" visible ${b.tileVisible}, img ${b.imgSrc}, broken imgs ${b.brokenImgs}, ${b.w}x${b.h}`)
        check(`${w} (manufactured: logo refused): the letter tile, no broken image, same square`, b.state === 'letter' && b.tileVisible && b.tileText === 'G' && b.imgSrc === null && b.brokenImgs === 0 && b.w === size)
        await page.screenshot({ path: join(OUT, `job-header-fallback-${w}.png`) })
        await page.context().close()
      })
    }

    // ── 4. HOST: its logo too, at 390 ───────────────────────────────────────
    await step('Host job page at 390', async () => {
      const page = await newPage(browser, 390, 844)
      await page.goto(`${BASE}/job/${host.id}`, { waitUntil: 'domcontentloaded', timeout: 90000 }); views++
      await settleJob(page)
      await page.waitForFunction(() => (document.querySelector('article:has(h1) [data-badge]') as HTMLElement).dataset.badge === 'logo', null, { timeout: 30000 }).catch(() => {})
      const b = await readBadge(page)
      check('Host 390: the badge shows the Host logo', b.state === 'logo' && b.imgLoaded && b.imgSrc === host.company_logo_url, String(b.imgSrc))
      await page.screenshot({ path: join(OUT, 'job-header-logo-host-390.png') })
      await page.context().close()
    })

    // ── 5. THE COMPACT CARD STAYS TEXT-ONLY ─────────────────────────────────
    await step('/jobs compact cards', async () => {
      const page = await newPage(browser, 390, 844)
      await page.goto(`${BASE}/jobs`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.waitForFunction(() => document.querySelectorAll('article h3 a[href^="/job/"]').length > 0 && /\b\d+\s+jobs\b/.test(document.body.innerText), null, { timeout: 90000 })
      const r = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('article')).filter(a => a.querySelector('h3 a[href^="/job/"]'))
        return { cards: cards.length, imgs: cards.reduce((n, a) => n + a.querySelectorAll('img').length, 0), badges: cards.filter(a => a.querySelector('[data-badge]')).length }
      })
      check('/jobs: compact cards have no image and no badge', r.cards > 0 && r.imgs === 0 && r.badges === 0, `${r.cards} cards, ${r.imgs} imgs, ${r.badges} badges`)
      await page.context().close()
    })
  } finally {
    await browser.close()
  }
  console.log(`\n${ran - failed} of ${ran} passed   (${((Date.now() - t0) / 1000).toFixed(1)}s)  — job page loads (anonymous views): ${views}`)
  process.exitCode = failed ? 1 : 0
}

main().catch(e => { console.error(e); process.exitCode = 2 })
