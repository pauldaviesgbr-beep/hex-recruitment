// ADMIN RESET — DRIVEN ON A PREVIEW, NOT READ.
//
//   npx tsx scripts/drive-admin-reset.ts <preview-url> [screenshot-dir] [prefix]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account or Marcus Hale. IT CREATES NOTHING:
// the census (counts and newest rows) is taken before and after, and asserted.
//
// On every admin page with a toolbar, at 1280 and 390, the way a person does it:
// open the page and keep what it shows; type a search; pick a filter; go to page
// 2 where there is one; press Reset. Then, well after the delayed write that used
// to bring the filters back: the address is the bare view, and the WHOLE page
// reads exactly as it did when first opened (every row, count and label), and
// Back returns the filtered page. At 1280 it also runs each page from a view that
// isn't its default, where the address must keep ?view= and nothing else.
//
// Reviews has no rows today, so it shows one empty card and no toolbar until an
// address carries a filter. There the filter comes from the address, not a click.
import { chromium, type Page } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: npx tsx scripts/drive-admin-reset.ts <url> [dir] [prefix]'); process.exit(2) }
const SHOTS = process.argv[3] || null, PREFIX = process.argv[4] || 'after'
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY, PASS = env.TEST_EMPLOYER_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, PASS, BYPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const ADMIN = 'pauldavies.gbr+employer@gmail.com'

let bad = 0, ran = 0
const check = (label: string, ok: boolean, detail = '') => { ran++; if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(80) + ' ' + detail) }
const note = (s: string) => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (t: string) => Number(((await fetch(`${SB}/rest/v1/${t}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const newest = async (t: string) => ((await (await fetch(`${SB}/rest/v1/${t}?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json())[0] || {}).created_at || null
const census = async () => ({
  jobs: await countOf('jobs'), applications: await countOf('job_applications'), messages: await countOf('messages'), reviews: await countOf('company_reviews'),
  emails: await countOf('email_log'), emailNewest: await newest('email_log'), pushes: await countOf('push_log'),
  notifications: await countOf('notifications'), notifNewest: await newest('notifications'), employers: await countOf('employer_profiles'), candidates: await countOf('candidate_profiles'),
})

// pick: the filters to try, best first; the first that leaves a second page is used, else the first with any rows.
const SPANS = [['90d', 'Last 90 days'], ['30d', 'Last 30 days'], ['7d', 'Last 7 days']]
const dates = (key: string, button: string) => SPANS.map(([v, l]) => [key, button, v, l])
const PAGES = [
  { name: 'Applications', path: '/admin/applications', api: 'applications', def: 'all', other: 'not-opened', q: 'a', pick: dates('applied', 'Applied') },
  { name: 'Delivery', path: '/admin/delivery', api: 'emails', def: 'all', other: 'candidates', q: 'a', pick: dates('sent', 'Sent') },
  { name: 'Jobs', path: '/admin/jobs', api: 'jobs', def: 'live', other: 'all', q: 'e', pick: dates('posted', 'Posted') },
  { name: 'Messages', path: '/admin/messages', api: 'messages', def: 'no-reply', other: 'all', q: 'a', pick: dates('started', 'Started') },
  { name: 'Reviews', path: '/admin/reviews', api: 'reviews', def: 'all', other: 'published', q: 'a', pick: dates('posted', 'Posted') },
  { name: 'Users', path: '/admin/users', api: 'users', def: 'candidates', other: 'all', q: 'a', pick: dates('joined', 'Joined') },
  { name: 'Waitlist', path: '/admin/waitlist', api: 'waitlist', def: 'seats', other: 'test', q: 'a', pick: dates('joined', 'Joined') },
]
const SEARCH = 'main input[type="search"]'
const address = (p: Page) => { const u = new URL(p.url()); return u.pathname + (u.search ? '?' + Array.from(u.searchParams.entries()).sort().map(([k, v]) => `${k}=${v}`).join('&') : '') }
const text = (p: Page) => p.evaluate(() => (document.querySelector('main') as HTMLElement).innerText.replace(/\s+/g, ' ').trim())

async function main() {
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const browser = await chromium.launch()
  try {
    for (const width of [1280, 390]) {
      const cx = await browser.newContext({ viewport: { width, height: 900 }, extraHTTPHeaders: { 'x-vercel-protection-bypass': BYPASS } })
      const page = await cx.newPage()
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      let token = '', inFlight = 0
      page.on('request', r => { if (/\/api\/admin\//.test(r.url())) { inFlight++; const a = r.headers().authorization; if (a) token = a } })
      const done = (r: { url(): string }) => { if (/\/api\/admin\//.test(r.url())) inFlight-- }
      page.on('requestfinished', done); page.on('requestfailed', done)
      // Settled: the page has its list (or says it failed), nothing is in flight, and two reads 400ms apart agree.
      const settle = async () => {
        let last = '', same = 0
        for (let i = 0; i < 100; i++) {
          await page.waitForTimeout(400)
          const ready = await page.evaluate(() => !!document.querySelector('main h1') && !document.querySelector('main [class*="skl"]'))
          const now = ready && inFlight <= 0 ? address(page) + '|' + await text(page) : ''
          same = now && now === last ? same + 1 : 0
          last = now
          if (same >= 2) return
        }
        throw new Error('the page never settled: ' + page.url().replace(BASE, ''))
      }
      const open = async (path: string) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded' }); await settle() }

      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('#login-email', { timeout: 60000 })
      await page.fill('#login-email', ADMIN); await page.fill('#login-password', PASS); await page.press('#login-password', 'Enter')
      await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })

      for (const p of PAGES) for (const view of width === 1280 ? [p.def, p.other] : [p.def]) {
        const L = `${width} ${p.name}${view === p.def ? '' : ` (${view})`}`
        const bare = p.path + (view === p.def ? '' : `?view=${view}`)
        try {
          await open(bare)
          const first = await text(page)
          check(`${L}: opened with its list`, !/didn’t load/.test(first) && first.length > 40, `${first.length} characters`)
          const toolbar = await page.locator(SEARCH).count()

          // Which filter leaves something to page through? Asked of the page's own API.
          const tries: { key: string; button: string; value: string; label: string; total: number; pages: number }[] = []
          for (const [key, button, value, label] of p.pick) {
            const r = await page.request.get(`${BASE}/api/admin/${p.api}?view=${view}&q=${p.q}&${key}=${value}`, { headers: { authorization: token } })
            const j = await r.json()
            tries.push({ key, button, value, label, total: j.total, pages: j.totalPages })
          }
          const f = tries.find(t => t.pages > 1) || tries.find(t => t.total > 0) || tries[0]

          if (!toolbar) { await open(`${p.path}?${view === p.def ? '' : `view=${view}&`}${f.key}=${f.value}`) }
          await page.locator(SEARCH).click()
          await page.keyboard.type(p.q, { delay: 60 })
          await page.waitForFunction(q => new URLSearchParams(location.search).get('q') === q, p.q, { timeout: 20000 })
          await settle()
          if (toolbar) {
            if (width < 768) await page.locator('main button', { hasText: /^\s*Filters/ }).first().click()
            await page.locator('main button:visible', { hasText: new RegExp(`^\\s*${f.button}\\s*$`) }).first().click()
            await page.locator('main [role="menu"] button:visible', { hasText: f.label }).first().click()
            await page.waitForFunction(([k, v]) => new URLSearchParams(location.search).get(k) === v, [f.key, f.value], { timeout: 20000 })
            await settle()
          }
          let paged = false
          if (f.pages > 1) {
            await page.locator('main button[aria-label="Next page"]:visible').first().click()
            await page.waitForFunction(() => new URLSearchParams(location.search).get('page') === '2', null, { timeout: 20000 })
            await settle(); paged = true
          }
          const filtered = { address: address(page), text: await text(page) }
          check(`${L}: the search and filter narrowed the page`, /[?&]q=/.test(filtered.address) && filtered.address.includes(`${f.key}=${f.value}`) && filtered.text !== first && (await page.locator('[data-testid^="chip-"]').count()) === 1,
            `${filtered.address.replace(p.path, '')} · ${f.total} found${paged ? ' · on page 2' : ' · one page'}${toolbar ? '' : ' · filter from the address'}`)
          const shot = p.name === 'Jobs' && view === p.def
          if (SHOTS && shot) await page.screenshot({ path: `${SHOTS}/${PREFIX}-jobs-${width}-1-filtered.png` })

          await page.locator('main button:visible', { hasText: /^Reset$/ }).first().click()
          await page.waitForTimeout(1500)
          await settle()
          if (SHOTS && shot) await page.screenshot({ path: `${SHOTS}/${PREFIX}-jobs-${width}-2-after-reset.png` })
          check(`${L}: Reset returns the bare address`, address(page) === bare, address(page))
          const chips = await page.locator('[data-testid^="chip-"]').count()
          const box = await page.locator(SEARCH).count() ? await page.locator(SEARCH).inputValue() : ''
          check(`${L}: no chip, no search, no Reset button left`, chips === 0 && box === '' && !(await page.locator('main button:visible', { hasText: /^Reset/ }).count()), `${chips} chips · box "${box}"`)
          // On a phone the Filters panel was opened on the way and stays open, so compare without its own buttons.
          if (width < 768 && toolbar && (await page.locator('main button[aria-expanded="true"]', { hasText: /^\s*Filters/ }).count())) await page.locator('main button', { hasText: /^\s*Filters/ }).first().click()
          const now = await text(page)
          check(`${L}: the whole page reads as it did when first opened`, now === first, now === first ? '' : `differs: …${now.slice(Math.max(0, now.split('').findIndex((ch, i) => ch !== first[i]) - 20)).slice(0, 80)}…`)

          await page.goBack()
          await page.waitForTimeout(800)
          const here = page.url().startsWith(BASE + '/admin/')
          if (here) await settle()
          if (here && width < 768 && (await page.locator('main button[aria-expanded="false"]', { hasText: /^\s*Filters/ }).count()) && toolbar) await page.locator('main button', { hasText: /^\s*Filters/ }).first().click()
          const back = here ? address(page) : 'left the admin'
          check(`${L}: Back returns the filtered page`, back === filtered.address && (await text(page)) === filtered.text, back.replace(p.path, ''))
        } catch (e: any) {
          check(`${L}: the drive got to the end`, false, e.message.split('\n')[0])
        }
      }
      check(`${width}: no script errors on any page`, errors.length === 0, errors.slice(0, 2).join(' | '))
      await cx.close()
    }
  } finally { await browser.close() }
  const after = await census()
  note(`census after:  ${JSON.stringify(after)}`)
  check('census unchanged', JSON.stringify(after) === JSON.stringify(before))
  console.log(bad ? `\n${bad} of ${ran} FAILED` : `\nall ${ran} passed`)
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL ' + e.message); process.exitCode = 1 })
