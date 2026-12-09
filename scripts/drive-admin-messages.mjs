// ADMIN ROUND 5 — /admin/messages DRIVEN, NOT READ.
//
//   node scripts/drive-admin-messages.mjs <preview-url> [screenshot-dir]
//
// Needs a preview built with the preview-only admin address (Thrive Test
// Employer). It never drives Paul's account, and it creates nothing.
//
// READ-ONLY IS MEASURED, NOT ASSUMED. Before anything is opened, it takes a
// fingerprint of every message (id, is_read, content), every conversation
// (id, last_message, last_message_at, participants), the notifications table
// (count, how many read, newest) and email_log (count, newest). It then opens
// several conversation panels, the CSV export and every view at every width,
// and takes the fingerprint again. The two must be identical. It also counts
// every non-GET request the page sends to our API or the database: zero.
//
// What else it asserts, each from the screen, the API or the rows:
//   · 390, 820, 1024, 1280, every view: no sideways scroll, nothing past the edge.
//   · Every view's badge = the number of rows its list holds (every page walked
//     at 1280); All + Test accounts = every conversation in the table.
//   · Message sums from the API: automatic + candidate + employer + deleted =
//     every message, and test + real = every message in the table.
//   · Page 1 of every view: no row whose last message is the apply template
//     (checked against the stored text) is quoted; every automatic row says
//     "Automatic ·" with no quote marks.
//   · Q4: where one candidate has two conversations with one employer, both
//     rows show the full title.
//   · The panel: the replied conversation reads "Replied 1 Sep", the
//     automatic bubble is dashed, labelled and carries the full template.
//   · Failed (request blocked): no counts, no 0; Try again brings it back.
//     Genuinely empty No reply, and No matches with Reset.
//   · Gate: signed out and a non-admin see "no access"; list and thread APIs
//     answer 403 for no token and for a non-admin token.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'

const BASE = process.argv[2]
if (!BASE) { console.log('SKIP  give the preview to drive: node scripts/drive-admin-messages.mjs <url> [dir]'); process.exit(2) }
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
const BYP = BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(84) + detail) }
const note = s => console.log('       ' + s)
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const restAll = async (table, cols, order = 'id') => {
  const out = []
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${SB}/rest/v1/${table}?select=${cols}&order=${order}`, { headers: { ...H, Range: `${from}-${from + 999}` } })
    if (!r.ok) throw new Error(`${table}: ${r.status}`)
    const rows = await r.json(); out.push(...rows); if (rows.length < 1000) return out
  }
}
const countOf = async (path) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const tokenFor = async (email, password) => {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  return (await r.json()).access_token || null
}

// ── the read-only fingerprint ──
async function fingerprint() {
  const h = createHash('sha256')
  const msgs = await restAll('messages', 'id,is_read,content,sender_id')
  for (const m of msgs) h.update(`${m.id}|${m.is_read}|${m.sender_id}|${m.content}\n`)
  const convs = await restAll('conversations', 'id,last_message,last_message_at,participant_1,participant_2')
  for (const c of convs) h.update(`${c.id}|${c.last_message}|${c.last_message_at}|${c.participant_1}|${c.participant_2}\n`)
  const notifications = await countOf('notifications')
  const notifRead = await countOf('notifications?read=eq.true')
  const [nNew] = await (await fetch(`${SB}/rest/v1/notifications?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json()
  const emails = await countOf('email_log')
  const [eNew] = await (await fetch(`${SB}/rest/v1/email_log?select=created_at&order=created_at.desc&limit=1`, { headers: H })).json()
  return { messages: msgs.length, unread: msgs.filter(m => !m.is_read).length, conversations: convs.length, hash: h.digest('hex').slice(0, 16), notifications, notifRead, notifNewest: nNew?.created_at || null, emails, emailNewest: eNew?.created_at || null }
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP, acceptDownloads: true })
const page = await ctx.newPage()
// Only requests sent while the page IS /admin/messages count: signing in lands on
// the employer dashboard, which writes its own seen-stamp and fires the simulator.
const writes = []
let watching = false
page.on('request', r => {
  if (!watching || !new URL(page.url()).pathname.startsWith('/admin/messages')) return
  const u = r.url()
  if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !u.includes('/auth/v1/') && (u.includes('/rest/v1/') || u.includes('/api/'))) writes.push(`${r.method()} ${u.split('?')[0]}`)
})
let failList = false, emptyNoReply = false
await page.route(url => url.pathname === '/api/admin/messages', async route => {
  const u = route.request().url()
  if (u.includes('conversationId=')) return route.continue()
  if (failList) return route.abort()
  if (emptyNoReply && /view=no-reply/.test(u)) {
    const res = await route.fetch(); const j = await res.json()
    j.counts['no-reply'] = 0; j.rows = []; j.total = 0; j.totalPages = 1; j.page = 1
    return route.fulfill({ response: res, json: j })
  }
  return route.continue()
})

const settled = () => page.waitForFunction(() => {
  if (/The conversations didn.t load/.test(document.body.innerText)) return true
  const sub = document.querySelector('[data-testid="msg-sub"]')
  return !!sub && /conversations? · test accounts left out/.test(sub.textContent || '') && !!document.querySelector('[data-testid^="count-"]')
    && (!!document.querySelector('[data-testid="msg-row"], [data-testid="msg-card"]') || /No conversations match|Every conversation has|No .* yet|No test-account/.test(document.body.innerText))
}, null, { timeout: 60000 })
const open = async (qs = '') => { await page.goto(`${BASE}/admin/messages${qs}`, { waitUntil: 'domcontentloaded' }); await settled() }
const counts = () => page.evaluate(() => {
  const els = [...document.querySelectorAll('[data-testid^="count-"]')].filter(e => e.checkVisibility())
  if (els.length) return Object.fromEntries(els.map(e => [e.getAttribute('data-testid').slice(6), Number(e.textContent)]))
  // Below 768 the views are one menu: read its label "No reply from employer · 164".
  const b = document.querySelector('[data-testid="view-menu"]'); return b ? { menu: b.textContent.trim() } : {}
})
const rowsOnPage = () => page.evaluate(() => {
  const table = [...document.querySelectorAll('[data-testid="msg-row"]')].filter(e => e.checkVisibility())
  const cards = [...document.querySelectorAll('[data-testid="msg-card"]')].filter(e => e.checkVisibility())
  return (table.length ? table : cards).map(el => ({
    id: el.getAttribute('data-conv-id'),
    last: el.querySelector('[data-testid="last"]')?.getAttribute('data-kind') || null,
    lastText: el.querySelector('[data-testid="last"] b')?.textContent || '',
    replied: el.querySelector('[data-testid="reply-status"]')?.getAttribute('data-replied') || null,
    reply: el.querySelector('[data-testid="reply-status"]')?.textContent || '',
    title: el.querySelector('[data-testid="advert-title"]')?.textContent || el.querySelector('span')?.textContent || '',
    counts: el.querySelector('[data-testid="counts-line"]')?.textContent || '',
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

const VIEWS = ['all', 'no-reply', 'replied', 'real', 'test']
let before = null
try {
  console.log(`\n/admin/messages — ${BASE}\n`)
  before = await fingerprint()
  note(`fingerprint before: ${JSON.stringify(before)}`)
  const everyConv = await countOf('conversations')

  // ── the data, independently, for the page-1 checks ──
  const allMsgs = await restAll('messages', 'id,conversation_id,sender_id,content,created_at', 'created_at,id')
  const byConv = new Map()
  for (const m of allMsgs) { if (!byConv.has(m.conversation_id)) byConv.set(m.conversation_id, []); byConv.get(m.conversation_id).push(m) }
  const isApplyTemplate = s => /^Hi, I've just applied for the .* position at .*\. I'm very interested in this opportunity/.test(s || '')

  // ── sign in ──
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.fill('#login-email', ADMIN)
  await page.fill('#login-password', PASS)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
  watching = true
  await open()
  check('the preview admin reaches /admin/messages (landed, not redirected)', new URL(page.url()).pathname === '/admin/messages')
  const sub = await page.locator('[data-testid="msg-sub"]').textContent()
  note(`header: "${sub}"`)

  // ── 1280: counts against lists, every page walked ──
  const c = await counts()
  note(`counts at 1280: ${JSON.stringify(c)}`)
  check('the default view is No reply from employer', await page.locator('[data-testid="view-no-reply"]').getAttribute('aria-selected') === 'true')
  check('All + Test accounts = every conversation in the table', c.all + c.test === everyConv, `${c.all} + ${c.test} = ${c.all + c.test} vs ${everyConv}`)
  check('No reply + Employer replied = All', c['no-reply'] + c.replied === c.all, `${c['no-reply']} + ${c.replied} vs ${c.all}`)
  check('the header says the All count', (sub || '').startsWith(`${c.all} conversation`))
  const pairCount = new Map()
  for (const v of VIEWS) {
    await open(`?view=${v}`)
    let listed = 0, pg = 1, page1 = null
    for (;;) {
      const rs = await rowsOnPage()
      if (pg === 1) page1 = rs
      listed += rs.length
      const next = page.locator('[data-testid="next-page"]').first()
      if (!(await next.count()) || await next.isDisabled()) break
      await open(`?view=${v}&page=${++pg}`)
    }
    check(`${v}: the badge ${c[v]} = the rows its list holds`, listed === c[v], `${listed} rows over ${pg} page${pg === 1 ? '' : 's'}`)
    // Page 1: no automatic message is ever quoted.
    const wrong = []
    for (const r of page1 || []) {
      const ms = byConv.get(r.id) || []
      const lastM = ms[ms.length - 1]
      const lastIsFirstTemplate = lastM && ms.length === 1 && isApplyTemplate(lastM.content)
      if (lastIsFirstTemplate && r.last !== 'automatic') wrong.push(`${r.id.slice(0, 8)} shows ${r.last}`)
      if (r.last === 'automatic' && (!/^Automatic · /.test(r.lastText) || /[“”"]/.test(r.lastText))) wrong.push(`${r.id.slice(0, 8)} "${r.lastText}"`)
      if (r.last !== 'automatic' && isApplyTemplate(r.lastText.replace(/^[“"]/, ''))) wrong.push(`${r.id.slice(0, 8)} quotes the template`)
      if (/^Hi, I've just applied/.test(r.lastText.replace(/^[“"]/, ''))) wrong.push(`${r.id.slice(0, 8)} quotes the template text`)
    }
    check(`${v}: page 1 (${(page1 || []).length} rows) quotes no automatic message`, wrong.length === 0, wrong.slice(0, 3).join(' | '))
    if (v === 'no-reply') check('no-reply: every row reads "No reply · n days"', (page1 || []).every(r => r.replied === 'no' && /^No reply · \d+ days?$/.test(r.reply)))
    if (v === 'replied') check('replied: every row reads "Replied {date}"', (page1 || []).every(r => r.replied === 'yes' && /^Replied \d{1,2} \w+/.test(r.reply)), (page1 || []).map(r => r.reply).join(' | '))
    if (v === 'no-reply') {
      // Longest wait first.
      const days = (page1 || []).map(r => Number((r.reply.match(/(\d+) day/) || [])[1]))
      check('no-reply: longest wait first', days.every((d, i) => i === 0 || d <= days[i - 1]), days.slice(0, 6).join(','))
    }
    if (v === 'all') for (const r of page1 || []) pairCount.set(r.id, r)
  }

  // ── Q4: rows from one candidate to one employer show the full title ──
  {
    const convs = await restAll('conversations', 'id,participant_1,participant_2,participant_1_role,related_job_title')
    const key = cv => cv.participant_1_role === 'candidate' ? `${cv.participant_1}|${cv.participant_2}` : `${cv.participant_2}|${cv.participant_1}`
    const n = new Map(); convs.forEach(cv => n.set(key(cv), (n.get(key(cv)) || 0) + 1))
    const multi = convs.filter(cv => n.get(key(cv)) > 1 && (cv.related_job_title || '').includes('–'))
    const sample = multi[0]
    if (!sample) note('Q4: no candidate has two conversations with one employer and an en dash title; not checkable')
    else {
      await open(`?view=all&q=`)
      // Find the sample row by walking All.
      let found = null
      for (let pg = 1; pg <= 10 && !found; pg++) {
        await open(`?view=all&page=${pg}`)
        found = (await rowsOnPage()).find(r => r.id === sample.id)
      }
      check('Q4: a candidate with two conversations with one employer shows the full advert title', !!found && found.title === sample.related_job_title, found ? `"${found.title}"` : 'row not found')
      const single = convs.find(cv => n.get(key(cv)) === 1 && (cv.related_job_title || '').includes('–'))
      let f2 = null
      for (let pg = 1; pg <= 10 && single && !f2; pg++) { await open(`?view=all&page=${pg}`); f2 = (await rowsOnPage()).find(r => r.id === single.id) }
      if (single) check('Q4: everywhere else the title is cut at the en dash', !!f2 && !f2.title.includes('–') && single.related_job_title.startsWith(f2.title), f2 ? `"${f2.title}"` : 'row not found')
    }
  }

  // ── every width, every view: nothing past the edge ──
  for (const w of [390, 820, 1024, 1280]) {
    await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 })
    for (const v of VIEWS) {
      await open(`?view=${v}`)
      const o = await overflow()
      check(`${w}px ${v}: no sideways scroll, nothing past the edge`, o.pageScroll <= 0 && o.pastCount === 0, o.past.join(' | '))
    }
    await open()
    if (w === 390) await shot('03-messages-390')
    if (w === 820) await shot('messages-820')
    if (w === 1024) await shot('messages-1024')
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await open()
  await shot('01-messages-1280')

  // ── the panel ──
  const repliedRows = await (async () => { await open('?view=replied'); return rowsOnPage() })()
  if (repliedRows[0]) {
    await page.locator(`[data-testid="msg-row"][data-conv-id="${repliedRows[0].id}"]`).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bubble"]').length > 0, null, { timeout: 60000 })
    check('the panel opens at /admin/messages/<id>', new URL(page.url()).pathname === `/admin/messages/${repliedRows[0].id}`)
    const p = await page.evaluate(() => ({
      reply: document.querySelector('[data-testid="panel-reply"]')?.textContent || '',
      kinds: [...document.querySelectorAll('[data-testid="bubble"]')].map(b => b.getAttribute('data-kind')),
      autoText: document.querySelector('[data-testid="bubble"][data-kind="automatic"] > div')?.textContent || '',
      autoBorder: (() => { const b = document.querySelector('[data-testid="bubble"][data-kind="automatic"] > div'); return b ? getComputedStyle(b).borderTopStyle : '' })(),
      textareas: document.querySelectorAll('aside textarea, aside [contenteditable="true"]').length,
      readOnly: /Read-only/.test(document.querySelector('[data-testid="conv-panel"]')?.textContent || ''),
      noReplyNote: !!document.querySelector('[data-testid="no-reply-note"]'),
    }))
    note(`replied panel: ${p.reply} · bubbles ${p.kinds.join(',')}`)
    check('the replied conversation reads "Replied 1 Sep"', /^Replied 1 Sep/.test(p.reply), p.reply)
    check('its thread has the automatic message and the employer\'s reply', p.kinds[0] === 'automatic' && p.kinds.includes('employer'))
    check('the automatic bubble is dashed, labelled AUTOMATIC, and carries the full template', p.autoBorder === 'dashed' && /^Automatic/i.test(p.autoText) && /Please feel free to review my profile and CV\. Thank you!$/.test(p.autoText), p.autoBorder)
    check('the panel says Read-only and has no reply box', p.readOnly && p.textareas === 0)
    check('no "No reply" note on a replied conversation', !p.noReplyNote)
    await shot('02-conversation-panel')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-testid="conv-panel"]'), null, { timeout: 20000 })
  } else check('a replied conversation exists to open', false)
  // Three automatic-only panels from No reply: amber note, Open application.
  await open()
  const nr = (await rowsOnPage()).slice(0, 3)
  for (const r of nr) {
    await page.goto(`${BASE}/admin/messages/${r.id}?view=no-reply`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!document.querySelector('[data-testid="no-reply-note"]') || /didn.t load/.test(document.body.innerText), null, { timeout: 60000 })
    const p = await page.evaluate(() => ({
      note: document.querySelector('[data-testid="no-reply-note"]')?.textContent || '',
      app: document.querySelector('[data-testid="panel-application"]')?.textContent || '',
      appDisabled: document.querySelector('[data-testid="panel-application"]')?.disabled,
    }))
    check(`panel ${r.id.slice(0, 8)}: amber "No reply from … yet · n days" and an application to open`, /^No reply from .+ yet · \d+ days?$/.test(p.note) && p.appDisabled === false, `${p.note} · ${p.app}`)
  }
  // The panel at 390 is full screen.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/admin/messages/${nr[0].id}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="conv-panel"]', { timeout: 60000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bubble"]').length > 0, null, { timeout: 60000 })
  const pw = await page.evaluate(() => Math.round(document.querySelector('[data-testid="conv-panel"]').getBoundingClientRect().width))
  const po = await overflow()
  check('the panel is full screen below 1280 (390)', pw === 390, `${pw}px`)
  check('the panel at 390: nothing past the edge', po.pageScroll <= 0 && po.pastCount === 0, po.past.join(' | '))
  await page.setViewportSize({ width: 1280, height: 900 })

  // ── states ──
  await open('?view=no-reply&q=zzqqxx-no-such-person')
  const nm = await page.evaluate(() => document.body.innerText)
  check('no matches: names the filter and offers Reset', /No conversations match these filters/.test(nm) && /zzqqxx-no-such-person/.test(nm) && /Reset filters/.test(nm))
  await shot('05-no-matches')
  emptyNoReply = true
  await open('?view=no-reply')
  check('genuinely empty No reply: "Every conversation has an employer reply"', /Every conversation has an employer reply/.test(await page.evaluate(() => document.body.innerText)))
  await shot('04-no-reply-empty')
  emptyNoReply = false
  failList = true
  await open('?view=no-reply')
  const failed = await page.evaluate(() => ({ text: document.body.innerText, counts: document.querySelectorAll('[data-testid^="count-"]').length, sub: document.querySelector('[data-testid="msg-sub"]')?.textContent || '' }))
  check('failed: "The conversations didn\'t load", with Try again', /The conversations didn.t load/.test(failed.text) && /Try again/.test(failed.text))
  check('failed: no counts shown, and the header shows no 0', failed.counts === 0 && !/\b0 conversations/.test(failed.sub), failed.sub)
  await shot('06-failed')
  failList = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await settled()
  check('Try again brings the list back', (await page.locator('[data-testid^="count-"]').count()) > 0)

  // ── CSV: no message text ──
  {
    await open('?view=all')
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-testid="export"]').click()])
    const p = await dl.path()
    const csv = readFileSync(p, 'utf8')
    const lines = csv.split(/\r\n/)
    note(`CSV: ${lines.length - 1} rows · ${lines[0]}`)
    check('Export CSV covers the view (All)', lines.length - 1 === c.all, `${lines.length - 1} vs ${c.all}`)
    const sampleTexts = allMsgs.map(m => (m.content || '').slice(0, 40)).filter(t => t.length >= 20)
    check('Export CSV carries no message text', !sampleTexts.some(t => csv.includes(t)) && !/just applied/i.test(csv))
  }

  // ── message sums, from the API as the admin ──
  {
    const tok = await tokenFor(ADMIN, PASS)
    const r = await fetch(`${BASE}/api/admin/messages?view=all`, { headers: { ...BYP, authorization: `Bearer ${tok}` } })
    const j = await r.json()
    const t = j.totals
    note(`API totals: real ${JSON.stringify(t.real)} · test ${JSON.stringify(t.test)} · every ${t.every}`)
    const add = x => x.automatic + x.realCandidate + x.realEmployer + x.deleted + x.other
    check('real: automatic + candidate + employer + deleted = its messages', add(t.real) === t.real.messages)
    check('test: the same sum holds', add(t.test) === t.test.messages)
    check('real + test messages = every message in the table', t.real.messages + t.test.messages === t.every && t.every === allMsgs.length, `${t.real.messages} + ${t.test.messages} vs ${allMsgs.length}`)
    const list = JSON.stringify(j.rows)
    check('the list API sends previews, never a full automatic message', !/just applied for the/.test(list) && !list.includes('Please feel free to review'))
  }
} finally {
  await browser.close()
}

// ── read-only: the fingerprint again, and the requests ──
const after = await fingerprint()
note(`fingerprint after:  ${JSON.stringify(after)}`)
check('READ-ONLY: messages, read flags, conversations, notifications and email_log all unchanged', JSON.stringify(after) === JSON.stringify(before))
check('READ-ONLY: the page sent no write request', writes.length === 0, writes.slice(0, 3).join(', '))

// ── the gate ──
{
  const b2 = await chromium.launch()
  for (const [label, email, pass] of [['signed out', null, null], ['non-admin (Drive Test)', NONADMIN, CPASS]]) {
    const cx = await b2.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
    const pg = await cx.newPage()
    const apiCalls = []
    pg.on('response', r => { if (r.url().includes('/api/admin/messages')) apiCalls.push(r.status()) })
    if (email) {
      await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await pg.waitForSelector('#login-email', { timeout: 60000 })
      await pg.fill('#login-email', email); await pg.fill('#login-password', pass); await pg.press('#login-password', 'Enter')
      await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
    }
    await pg.goto(`${BASE}/admin/messages`, { waitUntil: 'domcontentloaded' })
    await pg.waitForFunction(() => /must be logged in as an admin|does not have admin access/.test(document.body.innerText) || !!document.querySelector('[data-testid^="count-"]'), null, { timeout: 60000 })
    await pg.waitForTimeout(1500)
    const t = await pg.evaluate(() => document.body.innerText)
    check(`${label}: the gate refuses /admin/messages`, /must be logged in as an admin|does not have admin access/.test(t))
    check(`${label}: no counts, no conversations on the page`, !(await pg.locator('[data-testid^="count-"]').count()) && !(await pg.locator('[data-testid="msg-row"]').count()))
    check(`${label}: the page got no data from the messages API`, apiCalls.every(s => s === 401 || s === 403), apiCalls.join(',') || 'not asked')
    await cx.close()
  }
  await b2.close()
  const anyConv = (await (await fetch(`${SB}/rest/v1/conversations?select=id&limit=1`, { headers: H })).json())[0]?.id
  const nonTok = await tokenFor(NONADMIN, CPASS)
  for (const [label, hdr] of [['no token', {}], ['non-admin token', { authorization: `Bearer ${nonTok}` }]]) {
    const l = await fetch(`${BASE}/api/admin/messages?view=all`, { headers: { ...BYP, ...hdr } })
    const lb = await l.text()
    check(`API list, ${label}: 403 and no rows`, l.status === 403 && !lb.includes('"rows"'), `HTTP ${l.status}`)
    const d = await fetch(`${BASE}/api/admin/messages?conversationId=${anyConv}`, { headers: { ...BYP, ...hdr } })
    const db = await d.text()
    check(`API thread, ${label}: 403 and no thread`, d.status === 403 && !db.includes('"thread"'), `HTTP ${d.status}`)
  }
}

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exit(bad ? 1 : 0)
