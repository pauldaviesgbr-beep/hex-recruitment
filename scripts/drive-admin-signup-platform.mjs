// DRIVE: does /admin/users show where a candidate signed up?
//
//   node scripts/drive-admin-signup-platform.mjs <preview-url> <dir> <id:want>...
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer) and probe users left by `drive-signup-platform.mjs --keep`. Each
// <id:want> is a user id and the platform it should show (app | web). It
// reads the "Came from" cell in the list and "Signed up on" in the person
// panel FROM THE SCREEN, and a real candidate with no recorded platform must
// show no suffix and "not recorded". Read-only: it creates nothing.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'

const [BASE, DIR, ...pairs] = process.argv.slice(2)
if (!BASE || !DIR || !pairs.length) { console.log('SKIP  usage: <preview-url> <dir> <id:want>...'); process.exit(2) }
mkdirSync(DIR, { recursive: true })
const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const PASS = env.TEST_EMPLOYER_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
if (!PASS) { console.log('SKIP  missing TEST_EMPLOYER_PASSWORD'); process.exit(2) }
const ADMIN = 'pauldavies.gbr+employer@gmail.com'
let bad = 0
const check = (l, ok, d = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${l}${d ? ` — ${d}` : ''}`) }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {} })
const page = await ctx.newPage()
try {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.fill('#login-email', ADMIN); await page.fill('#login-password', PASS); await page.keyboard.press('Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })

  // The list, searched to the probes. Settled = rows present AND the search
  // term reached the API (a row count alone is true of the unsearched page).
  await page.goto(`${BASE}/admin/users?view=test&q=platprobe`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="user-row"]').length > 0
    && [...document.querySelectorAll('[data-testid="user-row"]')].every(r => /platprobe/.test(r.textContent || '')), null, { timeout: 60000 })
  await page.screenshot({ path: `${DIR}/users-list-probes.png` })
  for (const pair of pairs) {
    const [id, want] = pair.split(':')
    const label = want === 'app' ? 'App' : 'Website'
    const cell = await page.$eval(`[data-testid="user-row"][data-user-id="${id}"]`, r => r.textContent || '').catch(() => null)
    check(`list row ${id.slice(0, 8)} shows "· ${label}"`, !!cell && cell.includes(`· ${label}`), JSON.stringify((cell || '').slice(0, 140)))
    check(`list row ${id.slice(0, 8)} does not show the other one`, !!cell && !cell.includes(`· ${want === 'app' ? 'Website' : 'App'}`))
    // ON THE SAME LINE AS THE METHOD, measured. The first build passed every
    // text check above with "· App" dropped onto its own grey line, because a
    // shared `.two span { display: block }` outranked the suffix's own rule.
    const geo = await page.$eval(`[data-testid="user-row"][data-user-id="${id}"]`, r => {
      const s = [...r.querySelectorAll('span')].find(x => /^\s*·\s/.test(x.textContent || ''))
      if (!s) return null
      const b = s.closest('b'); const sb = s.getBoundingClientRect(), bb = b.getBoundingClientRect()
      return { display: getComputedStyle(s).display, dTop: Math.round(sb.top - bb.top), bH: Math.round(bb.height) }
    })
    check(`list row ${id.slice(0, 8)}: suffix sits on the method's line`, !!geo && geo.display === 'inline' && geo.dTop <= 3 && geo.bH <= 20, JSON.stringify(geo))
  }

  // The person panel for each.
  for (const pair of pairs) {
    const [id, want] = pair.split(':')
    await page.goto(`${BASE}/admin/users/${id}?view=test&q=platprobe`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="signup-platform"]', { timeout: 60000 })
    const t = await page.$eval('[data-testid="signup-platform"]', e => e.textContent || '')
    const wantText = want === 'app' ? 'The iPhone/iPad app' : 'The website'
    check(`panel ${id.slice(0, 8)} says "Signed up on ${wantText}"`, t.includes('Signed up on') && t.includes(wantText), JSON.stringify(t))
    await page.screenshot({ path: `${DIR}/panel-${want}-${id.slice(0, 8)}.png` })
  }

  // A real candidate from before today: no suffix, "not recorded".
  await page.goto(`${BASE}/admin/users?view=candidates`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="user-row"]').length > 0, null, { timeout: 60000 })
  const plain = await page.$$eval('[data-testid="user-row"]', rs => rs.map(r => r.textContent || ''))
  const withSuffix = plain.filter(t => /· (App|Website)/.test(t)).length
  check('real candidates (none recorded yet) show no platform suffix', withSuffix === 0, `${withSuffix} of ${plain.length} rows`)
  const firstId = await page.$eval('[data-testid="user-row"]', r => r.getAttribute('data-user-id'))
  await page.goto(`${BASE}/admin/users/${firstId}?view=candidates`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="signup-platform"]', { timeout: 60000 })
  const nr = await page.$eval('[data-testid="signup-platform"]', e => e.textContent || '')
  check('and their panel says "not recorded"', /not recorded/.test(nr), JSON.stringify(nr))
  await page.screenshot({ path: `${DIR}/panel-not-recorded.png` })
} finally {
  await browser.close()
}
console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exit(bad ? 1 : 0)
