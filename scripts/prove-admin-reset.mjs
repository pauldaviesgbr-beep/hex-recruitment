// RESET LEAVES NOTHING BEHIND, ON EVERY ADMIN PAGE WITH A TOOLBAR.
//
//   npm run adminreset:prove
//   node scripts/prove-admin-reset.mjs [repo-root]     (another checkout, e.g. main)
//
// THE FAULT (found by the round 8 drive, 14 Dec 2026; fixed on every page 15 Dec).
// The search box wrote the address 300ms after its value changed, from the
// address as it was when the change happened. Reset emptied the box, which armed
// that write, so 300ms after Reset cleared everything the old chips came back.
//
// IT PRESSES THE BUTTON. The real page components are loaded, offline, into a
// browser with a stand-in router that commits a moment later, as Next's does.
// The search is typed, Reset is clicked, and the address, the box, the chips and
// the list the page ASKS FOR are read back well after the delayed write was due.
// Reading the source could only say the shared helper is called; a helper that
// stopped working would still be called.
//
// No database, no network, nothing written. Exit 2 = no browser on this machine.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const HERE = path.resolve(import.meta.dirname, '..')
const ROOT = path.resolve(process.argv[2] || HERE)
const require = createRequire(path.join(HERE, 'package.json'))
const ts = require('typescript')
const CONSOLE = path.join(ROOT, 'components/admin/console')

// `other` is a view that is not the page's default. `keep` is what may stay
// beside ?view=: Delivery's Email/Push switch, because a view belongs to one.
const PAGES = {
  Applications: { path: '/admin/applications', def: 'all', other: 'opened', chips: { employer: 'Acme', source: 'employer', applied: '7d', status: 'pending' } },
  Delivery: { path: '/admin/delivery', def: 'all', other: 'candidates', chips: { type: 'Welcome', sent: '30d' } },
  Jobs: { path: '/admin/jobs', def: 'live', other: 'all', chips: { company: 'Acme', source: 'employer', location: 'London', posted: '7d', sector: 'hospitality' } },
  Messages: { path: '/admin/messages', def: 'no-reply', other: 'all', chips: { employer: 'Acme', started: '7d', active: '30d' } },
  Reviews: { path: '/admin/reviews', def: 'all', other: 'published', chips: { employer: 'Acme', rating: '5', posted: '7d' } },
  Users: { path: '/admin/users', def: 'candidates', other: 'all', chips: { cv: 'yes', source: 'google', joined: '7d', status: 'active' } },
  Waitlist: { path: '/admin/waitlist', def: 'seats', other: 'test', chips: { joined: '7d', adverts: 'live' } },
}

let bad = 0, ran = 0
const check = (label, ok, detail = '') => { ran++; if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(86) + (ok ? '' : ' ' + detail)) }

// ── the list above is the whole population, and lists every chip ──
{
  const withSearch = []
  const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) walk(f)
    else if (/\.tsx$/.test(e.name) && /type="search"|>Reset</.test(readFileSync(f, 'utf8'))) withSearch.push(path.relative(ROOT, f).replace(/\\/g, '/'))
  } }
  walk(path.join(ROOT, 'app/admin')); walk(path.join(ROOT, 'components/admin'))
  const known = Object.keys(PAGES).map(p => `components/admin/console/${p}Console.tsx`).sort()
  check('every admin page with a search box or a Reset is tested here', JSON.stringify(withSearch.sort()) === JSON.stringify(known), withSearch.filter(f => !known.includes(f)).concat(known.filter(f => !withSearch.includes(f))).join(', '))
  for (const [name, p] of Object.entries(PAGES)) {
    const src = readFileSync(path.join(CONSOLE, `${name}Console.tsx`), 'utf8')
    const inSource = [...src.matchAll(/chips\.push\(\{ key: '(\w+)'/g)].map(m => m[1]).sort()
    check(`${name}: every chip the page can show is tested`, inSource.length > 0 && inSource.join() === Object.keys(p.chips).sort().join(), `page: ${inSource.join()} · here: ${Object.keys(p.chips).sort().join()}`)
  }
}

// ── the real components, transpiled and loaded without a bundler ──
const STUBS = {
  'next/navigation': `
    const R = require('react')
    const read = () => ({ pathname: location.pathname, search: location.search })
    const go = (kind, url) => setTimeout(() => { history[kind === 'push' ? 'pushState' : 'replaceState'](null, '', url); window.__log.push(kind + ' ' + url); window.dispatchEvent(new Event('nav')) }, 60)
    const router = { push: u => go('push', u), replace: u => go('replace', u) }
    const useLoc = () => { const [l, set] = R.useState(read); R.useEffect(() => { const f = () => set(read()); addEventListener('nav', f); addEventListener('popstate', f); return () => { removeEventListener('nav', f); removeEventListener('popstate', f) } }, []); return l }
    exports.useRouter = () => router
    exports.usePathname = () => useLoc().pathname
    exports.useSearchParams = () => { const s = useLoc().search; return R.useMemo(() => new URLSearchParams(s), [s]) }`,
  'next/link': `const R = require('react'); exports.__esModule = true; exports.default = p => R.createElement('a', p)`,
  '@/components/SignedLink': `const R = require('react'); exports.__esModule = true; exports.default = p => R.createElement('a', p)`,
}
const mods = new Map()
function resolve(from, spec) {
  if (STUBS[spec]) return 'stub:' + spec
  let base
  if (spec.startsWith('@/')) base = path.join(ROOT, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else return require.resolve(spec)
  for (const x of ['', '.tsx', '.ts', '.js', '/index.ts', '/index.js']) if (existsSync(base + x) && /\.\w+$/.test(base + x)) return base + x
  throw new Error(`cannot resolve ${spec} from ${from}`)
}
function add(id) {
  if (mods.has(id)) return
  mods.set(id, null)
  let code
  if (id.startsWith('stub:')) code = STUBS[id.slice(5)]
  else if (/\.css$/.test(id)) code = `exports.__esModule = true; exports.default = new Proxy({}, { get: (_, k) => String(k) })`
  else if (/\.json$/.test(id)) code = `module.exports = ${readFileSync(id, 'utf8')}`
  else {
    code = readFileSync(id, 'utf8')
    if (/\.tsx?$/.test(id)) code = ts.transpileModule(code, { fileName: id, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  }
  const map = {}
  for (const m of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) { const to = resolve(id, m[1]); map[m[1]] = to; add(to) }
  mods.set(id, { code, map })
}
const entry = path.join(CONSOLE, '__reset_entry.js')
const names = Object.keys(PAGES)
const entryCode = `
  const R = require('react'), { createRoot } = require('react-dom/client'), { AdminContext } = require('@/lib/admin-context')
  const C = { ${names.map(n => `${n}: require('./${n}Console').default`).join(', ')} }
  window.__start = name => createRoot(document.getElementById('root')).render(R.createElement(AdminContext.Provider, { value: { accessToken: 'x' } }, R.createElement(C[name])))`
STUBS['entry'] = entryCode
{
  const map = {}
  for (const m of entryCode.matchAll(/require\('([^']+)'\)/g)) { const to = resolve(entry, m[1]); map[m[1]] = to; add(to) }
  mods.set('entry', { code: entryCode, map })
}
const bundle = `window.process = { env: { NODE_ENV: 'development' } }; window.__log = []; window.__asked = [];
  window.__fixture = { rows: [], total: 60, page: 1, totalPages: 3, perPage: 25, view: 'all', everyReview: 60, everyConversation: 60, sources: ['google'],
    counts: new Proxy({}, { get: () => 60 }), unopened: { inList: 0, all: 0 }, average: { value: 4, from: 60 },
    summary: { emails: 60, accepted: 60, refused: 0, people: 9, firstAt: '2026-08-11T11:02:00Z', everyRow: 60, pushes: 60, delivered: 60, unlogged: 0, taken: 8, cap: 100, left: 92, waiting: 0 },
    options: { employers: ['Acme'], companies: ['Acme'], sources: ['employer'], statuses: ['pending'], locations: ['London'], sectors: ['hospitality'], types: ['Welcome'] } };
  window.fetch = async u => { window.__asked.push(String(u)); return { ok: true, status: 200, json: async () => window.__fixture } };
  (() => { const M = {${[...mods].map(([id, m]) => `${JSON.stringify(id)}: [function (module, exports, require) {${m.code}\n}, ${JSON.stringify(m.map)}]`).join(',\n')}};
  const cache = {}; const load = id => { if (cache[id]) return cache[id].exports; const mod = cache[id] = { exports: {} }; const [fn, map] = M[id]; fn(mod, mod.exports, s => load(map[s])); return mod.exports }; load('entry') })()`

let chromium, browser
try { ({ chromium } = require('playwright')); browser = await chromium.launch() } catch (e) {
  console.log('SKIP  no browser to press the button in: ' + String(e.message).split('\n')[0]); process.exit(2)
}
const ORIGIN = 'http://reset.test'
const SETTLE = 900 // three times the 300ms delayed write that caused the fault

async function open(name, search) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }))
  await page.goto(`${ORIGIN}${PAGES[name].path}${search}`)
  await page.addScriptTag({ content: bundle })
  await page.evaluate(n => window.__start(n), name)
  await page.waitForSelector('input[type="search"]', { timeout: 10000 }).catch(() => { throw new Error(`${name}: the page did not render. ${errors.join(' | ')}`) })
  return page
}
// Back can leave the page altogether; that is an answer to report, not a crash.
const state = page => page.evaluate(() => !window.__asked ? { address: 'LEFT THE PAGE (' + location.href + ')', box: '', chips: [], reset: 0, asked: '' } : ({
  address: location.pathname + location.search, box: document.querySelector('input[type="search"]')?.value,
  chips: [...document.querySelectorAll('[data-testid^="chip-"]')].map(e => e.getAttribute('data-testid').slice(5)).sort(),
  reset: [...document.querySelectorAll('button')].filter(b => /^Reset/.test(b.textContent.trim())).length,
  asked: (() => { const u = new URL(window.__asked[window.__asked.length - 1], location.origin); u.searchParams.delete('t'); return u.searchParams.toString() })(),
}))

try {
  for (const [name, p] of Object.entries(PAGES)) {
    const cases = [['default view', {}, ''], ['another view, sorted', { view: p.other, sort: 'name', dir: 'asc' }, `?view=${p.other}`], ['default view named in the address', { view: p.def }, '']]
    if (name === 'Delivery') cases.push(['Push, another view', { channel: 'push', view: 'nodevice' }, '?channel=push&view=nodevice'])
    for (const [label, start, want] of cases) {
      const page = await open(name, '?' + new URLSearchParams({ ...start, ...p.chips }))
      const full = await state(page)
      check(`${name}, ${label}: every chip shows before Reset`, full.chips.join() === Object.keys(p.chips).sort().join(), full.chips.join())
      await page.locator('input[type="search"]').pressSequentially('marco', { delay: 15 })
      await page.waitForFunction(() => /[?&]q=marco/.test(location.search), null, { timeout: 5000 })
      await page.locator('[data-testid="next-page"], [aria-label="Next page"]').first().click()
      await page.waitForFunction(() => /[?&]page=2/.test(location.search), null, { timeout: 5000 })
      const filtered = await state(page)
      await page.locator('button', { hasText: /^Reset$/ }).first().click()
      await page.waitForTimeout(SETTLE)
      const s = await state(page)
      const sort = x => [...new URLSearchParams(x)].sort().join('&')
      check(`${name}, ${label}: Reset leaves the bare address`, s.address.split('?')[0] === p.path && sort(s.address.split('?')[1] || '') === sort(want), `left ${s.address}`)
      check(`${name}, ${label}: the box is empty, no chip is left, Reset is gone`, s.box === '' && s.chips.length === 0 && s.reset === 0, `box "${s.box}" · chips ${s.chips.join() || 'none'} · Reset buttons ${s.reset}`)
      check(`${name}, ${label}: the list asks for the view and nothing else`, sort(s.asked) === sort({ view: start.view || p.def }), s.asked)
      await page.evaluate(() => { history.back() }).catch(() => null)
      await page.waitForTimeout(SETTLE)
      const b = await state(page)
      check(`${name}, ${label}: Back returns the filtered state, box and all`, b.address === filtered.address && b.box === 'marco' && b.chips.join() === filtered.chips.join(), `back to ${b.address}, box "${b.box}"`)
      await page.close()
    }
    // The same delayed write, met from the other side: a chip picked while the
    // search is still waiting to be written must survive it, and so must the search.
    {
      const key = Object.keys(p.chips).find(k => ['applied', 'sent', 'posted', 'started', 'joined'].includes(k))
      const page = await open(name, '')
      await page.locator(`[data-testid="add-${key}"]`).first().click({ timeout: 5000 }).catch(async () => { await page.locator('button', { hasText: /^\s*(Joined|Applied|Sent|Posted|Started)\s*$/ }).first().click() })
      await page.evaluate(() => {
        const el = document.querySelector('input[type="search"]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'marco')
        el.dispatchEvent(new Event('input', { bubbles: true }))
        setTimeout(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Last 30 days').click(), 260)
      })
      await page.waitForTimeout(SETTLE + 300)
      const s = await state(page)
      check(`${name}: a chip picked while a search is being typed keeps both`, s.address.includes('q=marco') && s.address.includes(`${key}=30d`), s.address)
      await page.close()
    }
  }
} finally { await browser.close() }

check('the run was not empty (7 pages, every case)', ran > 100, String(ran))
console.log(bad ? `\n${bad} of ${ran} FAILED` : `\nall ${ran} passed`)
process.exitCode = bad ? 1 : 0
