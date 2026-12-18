// THE WEEKLY HOST STAFFING IMPORT — runs every Tuesday after the Goldenkeys import
// (.github/workflows/goldenkeys-import.yml).
//
// WHY IT EXISTS. The 5 Nov 2026 reconcile promised a weekly Host run "alongside
// the Goldenkeys import". It was never built, so nothing touched Host for six
// weeks: by 18 Dec 2026 all 25 live Host adverts were offline on Caterer and 22
// real applications had gone to them. This is that weekly run.
//
// Caterer is Host's source of truth (Adrian, 11 Sept 2026) and Adrian agreed on
// 5 Nov 2026 that we take the roles from it. The rules for a Host row are in
// docs/host-refresh-note.md; this script applies them mechanically:
//
//   salary   base at the bottom, the advert's OWN stated package at the top
//            (base + tronc / service / bonus / commission). Never a total we
//            computed, never overtime. No base stated -> the OTE at both ends.
//   area     resolved from the town AND the postcode district (lib/areas.ts),
//            postcode stored as the district only. Agency roles are not pinned.
//   rtw      only where the advert itself lists right to work in the UK.
//   contract only what Caterer's header states. Not stated -> empty, not a guess.
//
// WHAT IT DOES
//   1. Reads Host's two Caterer company pages (614335 main, 1374941 agency) and
//      REFUSES TO WRITE if a page's own heading count disagrees with the adverts
//      found on it, or if nothing at all is found. A broken read must never
//      archive the whole of Host.
//   2. Archives an active Host row whose Caterer link is no longer listed, but
//      ONLY after opening that advert and seeing Caterer say it is offline
//      (HTTP 404/410 or "went offline"). archive_reason = gone_at_source.
//   3. Adds each listed advert not already on the board.
//   It never rewrites an advert we already hold.
//
//   npx tsx scripts/import-host.ts --dry-run    read everything, write nothing
//   npx tsx scripts/import-host.ts --apply      the Tuesday run
//   npx tsx scripts/import-host.ts --compare    extract the adverts ALREADY on the
//        board and print what this script would have stored beside what is
//        stored. Writes nothing. The way to check the extraction rules.

import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { resolveJobArea, countyName, regionName } from '../lib/areas'
import { RIGHT_TO_WORK_VALUE } from '../lib/rightToWork'

const args = new Set(process.argv.slice(2))
const MODE = ['--dry-run', '--apply', '--compare'].filter(a => args.has(a))
if (MODE.length !== 1) {
  console.error('Pass exactly one of --dry-run, --apply or --compare. There is no default: --apply writes a real employer\'s adverts.')
  process.exit(2)
}
const APPLY = MODE[0] === '--apply'
const COMPARE = MODE[0] === '--compare'

// Environment first (CI), then .env.local (a laptop). Never printed.
const fileEnv: Record<string, string> = fs.existsSync('.env.local')
  ? Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
      .filter(l => l && !l.startsWith('#') && l.includes('='))
      .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
  : {}
const env = (k: string) => process.env[k] || fileEnv[k] || ''
for (const k of ['FIRECRAWL_API_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (!env(k)) { console.error(`Missing ${k}.`); process.exit(2) }
}
const FC_KEY = env('FIRECRAWL_API_KEY')
const supa = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

const EMPLOYER_ID = '53d6d318-9c2e-43f1-a5a0-5178bf9a3b18'
const COMPANY = 'Host Staffing'
const BANNERS = 'https://aaljufxcniacfggqiuls.supabase.co/storage/v1/object/public/job-banners/host-staffing/'
const LOGO = BANNERS + 'logo-icon.png'
// BOTH accounts. On 5 Nov the first count read only the agency one and said 5.
const ACCOUNTS = [
  { name: 'main', url: 'https://www.caterer.com/jobs/host-staffing?cmpId=614335&cmp=1' },
  { name: 'agency', url: 'https://www.caterer.com/jobs/host-staffing?cmpId=1374941&cmp=1' },
]

// ── firecrawl (v2) ──────────────────────────────────────────────────────────
// maxAge: 0 — v2 serves a cached copy up to 2 days old by default, and a stale
// listing would hide closed and new roles alike.
type FcData = { markdown?: string; links?: (string | { url: string })[]; json?: any; metadata?: { title?: string; statusCode?: number } }
async function fc(url: string, formats: unknown[], tries = 3): Promise<FcData | null> {
  for (let t = 1; t <= tries; t++) {
    try {
      const r = await fetch('https://api.firecrawl.dev/v2/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${FC_KEY}` },
        body: JSON.stringify({ url, formats, maxAge: 0, timeout: 60000, onlyMainContent: false }),
      })
      if (r.status === 402) throw new Error('Firecrawl says the account is out of credits (402).')
      if (r.status === 429) { await sleep(4000 * t); continue }
      const j = await r.json()
      if (j?.data) return j.data as FcData
    } catch (e: any) {
      if (/out of credits/.test(e?.message)) throw e
      if (t === tries) { console.error(`  firecrawl failed: ${url} — ${e?.message}`); return null }
    }
    await sleep(1500 * t)
  }
  return null
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const linkUrls = (d: FcData) => (d.links || []).map(l => (typeof l === 'string' ? l : l.url)).filter(Boolean)
const advertKey = (u: string) => u.split('?')[0].split('#')[0]

async function credits(): Promise<number | null> {
  try {
    const r = await fetch('https://api.firecrawl.dev/v2/team/credit-usage', { headers: { Authorization: `Bearer ${FC_KEY}` } })
    const j = await r.json()
    return typeof j?.data?.remainingCredits === 'number' ? j.data.remainingCredits : null
  } catch { return null }
}

// ── 1. what Host has live on Caterer ───────────────────────────────────────
async function enumerate(): Promise<Set<string>> {
  const live = new Set<string>()
  for (const acct of ACCOUNTS) {
    const found = new Set<string>()
    let pages = 1
    for (let p = 1; p <= pages && p <= 10; p++) {
      const url = p === 1 ? acct.url : `${acct.url}&page=${p}`
      const d = await fc(url, ['links', 'markdown'])
      if (!d) throw new Error(`REFUSING: could not read Host's ${acct.name} Caterer page (${url}). Nothing written.`)
      const md = d.markdown || ''
      const pg = md.match(/Page\s+(\d+)\s+of\s+(\d+)/i)
      if (pg) pages = Number(pg[2])
      for (const l of linkUrls(d)) if (/\/job\/[^/]+\/host-staffing-job\d+/.test(l)) found.add(advertKey(l))
      // The page's own count is the check on our read. "10 Host Staffing jobs".
      const head = md.match(/(\d+)\s+Host Staffing jobs?/i)
      if (p === 1 && head && pages === 1 && Number(head[1]) !== found.size) {
        throw new Error(`REFUSING: Host's ${acct.name} page says ${head[1]} jobs but ${found.size} advert links were read. Nothing written.`)
      }
      console.log(`  ${acct.name}: page ${p} of ${pages}${head ? ` · heading says ${head[1]}` : ''} · ${found.size} adverts so far`)
    }
    found.forEach(u => live.add(u))
  }
  if (live.size === 0) {
    throw new Error('REFUSING: no Host adverts found on either Caterer account. A real zero is possible, but archiving every Host advert on one empty read is not a risk worth taking. Check Caterer by hand. Nothing written.')
  }
  return live
}

// Caterer's own answer about one advert: is it offline?
async function confirmedOffline(url: string): Promise<boolean | null> {
  const d = await fc(url, ['markdown'])
  if (!d) return null
  const code = d.metadata?.statusCode
  if (code === 404 || code === 410) return true
  if (/This listing went offline|no longer (available|accepting)/i.test(d.markdown || '')) return true
  return false
}

// ── 2. one advert -> one row ────────────────────────────────────────────────
const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    role: { type: 'string', description: 'The job role only, e.g. "Chef de Partie", "Head Chef", "Agency Pastry Sous Chef". Use the advert BODY, not the listing headline, where they differ.' },
    descriptor: { type: 'string', description: 'A short phrase (max 8 words) that distinguishes this vacancy: venue type and one key fact, e.g. "Countryside Gastro Pub, Live-In Available". No pay figures, no £ signs.' },
    summary: { type: 'string', description: 'One or two plain sentences describing the job, taken from the advert, ending with the pay exactly as the advert states it. No hype words that are not in the advert.' },
    salary_type: { type: 'string', enum: ['annual', 'hourly'] },
    base_min: { type: ['number', 'null'], description: 'The lowest GUARANTEED basic salary (annual) or basic hourly rate EXCLUDING holiday pay. Excludes tronc, service charge, bonus, commission and overtime. Null if the advert names no basic figure (e.g. only "OTE £45,000").' },
    base_max: { type: ['number', 'null'], description: 'The highest basic salary/rate if the basic is a range (e.g. "£34,500-£36,000 DOE" -> 36000), otherwise equal to base_min. Null if no basic is named.' },
    stated_total: { type: ['number', 'null'], description: 'A single total package / OTE / "£42K package" figure that the ADVERT ITSELF STATES, made up of basic plus tronc, service charge, bonus or commission. Null if the advert states no single total, or if the only uplift is overtime. Never calculate one yourself.' },
    total_is_overtime: { type: 'boolean', description: 'True if the advert\'s headline or total figure is reached by working overtime / extra hours rather than tronc, service, bonus or commission.' },
    hourly_max_including_holiday: { type: ['number', 'null'], description: 'For hourly roles only: the highest hourly rate INCLUDING holiday pay as the advert states it (e.g. "£20.97 (£23.50 inclusive of holiday)" -> 23.50). Null otherwise.' },
    right_to_work_required: { type: 'boolean', description: 'True ONLY if the advert explicitly lists "Right to work in the UK" (usually in a Licence/Certifications section). Do not infer it.' },
  },
  required: ['role', 'descriptor', 'summary', 'salary_type', 'right_to_work_required'],
}

// Caterer markdown -> the house text style (paragraphs, • bullets, no links).
function cleanBody(markdown: string): string {
  const md = markdown.split(/\r?\n/)
  const h1 = md.findIndex(l => /^# /.test(l))
  const end = md.findIndex((l, i) => i > h1 && /^\* \* \*|^These jobs were popular|^#### /.test(l))
  const lines = md.slice(h1 + 1, end < 0 ? undefined : end).map(l => l.trim())
    .filter(l => !/\]\(https:\/\/www\.caterer\.com\/jobs-at\//.test(l) && !/^\[!\[|^!\[/.test(l))
  const norm = (l: string) => l.replace(/\\\|/g, '|').replace(/\\\*/g, '*').replace(/\*\*/g, '')
    .replace(/(^|\s)_([^_]+)_(?=\s|$|[.,])/g, '$1$2').replace(/^\\- /, '• ').replace(/^- Ø /, '• ')
    .replace(/^- ·?/, '• ').replace(/·/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()
  const paras: string[] = []; let cur: string[] = []
  const flush = () => { if (cur.length) { paras.push(cur.join('\n')); cur = [] } }
  for (const raw of lines) {
    if (!raw) { flush(); continue }
    const l = norm(raw); if (!l) continue
    if (l.startsWith('• ')) { if (cur.length && !cur[cur.length - 1].startsWith('• ')) flush(); cur.push(l) }
    else { flush(); paras.push(l) }
  }
  flush()
  if (paras.length && /Published:/.test(paras[0])) paras.shift()
  const isBullets = (p: string) => p.split('\n').every(x => x.startsWith('• '))
  for (let i = paras.length - 1; i > 0; i--) if (isBullets(paras[i]) && isBullets(paras[i - 1])) { paras[i - 1] += '\n' + paras[i]; paras.splice(i, 1) }
  while (paras.length > 1 && paras.filter(p => p === paras[paras.length - 1]).length > 1) paras.pop()
  return paras.join('\n\n')
}

// Caterer's header line under the title: "- Permanent; On-site", "- Temporary contract; On-site", "- On-site".
// ONLY the header block straight under the title: a body that mentions "contract
// catering" must not make a permanent job Temporary (it did, in --compare).
function headerBlock(markdown: string): string[] {
  const md = markdown.split(/\r?\n/)
  const h1 = md.findIndex(l => /^# /.test(l))
  const out: string[] = []
  for (let i = h1 + 1; i < md.length && out.length < 8; i++) {
    const l = md[i].trim()
    if (!l) continue
    if (!l.startsWith('- ')) break
    out.push(l)
  }
  return out
}
function contractOf(markdown: string): string[] {
  const head = headerBlock(markdown)
  if (head.some(l => /^- Permanent\b/i.test(l))) return ['Full-time', 'Permanent']
  if (head.some(l => /^- (Temporary|Contract)\b/i.test(l))) return ['Flexible', 'Temporary']
  return [] // not stated: absent stays absent
}
// A figure we store must be one the advert prints. "42,000", "£42,000", "42K", "£42k".
function printed(markdown: string, n: number | null): boolean {
  if (n == null) return false
  const t = markdown.replace(/\\/g, '')
  const whole = Number.isInteger(n)
  const forms = whole
    ? [n.toLocaleString('en-GB'), String(n), ...(n % 1000 === 0 ? [`${n / 1000}k`, `${n / 1000}K`] : [])]
    : [n.toFixed(2)]
  return forms.some(f => new RegExp(`(^|[^\\d.,])£?${f.replace(/[.]/g, '\\.')}(?![\\d,]|\\.\\d)`).test(t))
}

// "… in Bermondsey, South East London (SE1)" / "… in Upton, Andover (SP11)" / "… in London"
function placeOf(title: string) {
  const m = title.replace(/\s*\|\s*Host Staffing\s*$/i, '').match(/ in ([^|]+)$/)
  const parts = (m ? m[1] : '').split(',').map(s => s.trim()).filter(Boolean)
  const district = (m?.[1].match(/\(([A-Z]{1,2}\d[A-Z\d]?)\)/) || [])[1] || null
  const strip = (s: string) => s.replace(/\s*\([^)]*\)\s*/g, '').trim()
  const place = strip(parts[0] || 'London')
  const town = strip(parts[1] || parts[0] || 'London')
  const city = /london/i.test(town) || /london/i.test(place) ? 'London' : town
  return { place, town, city, district }
}

function bannerFor(text: string): string {
  const t = text.toLowerCase()
  const rules: [RegExp, string][] = [
    [/pastry|patisserie|bak/, 'bakery-pastry.jpg'],
    [/sushi|japanese/, 'chef-portrait.jpg'],
    [/pizza/, 'wood-fired-pizza.jpg'],
    [/sommelier|wine/, 'wine-pour.jpg'],
    [/bar manager|bartender|mixolog/, 'bar-apron.jpg'],
    [/pub|inn\b|country/, 'country-pub-dining.jpg'],
    [/event|canap|banquet|private dining/, 'canapes-wine.jpg'],
    [/grill/, 'grill-chef.jpg'],
    [/corporate|contract catering|staff dining|retail/, 'kitchen-pass.jpg'],
  ]
  for (const [re, f] of rules) if (re.test(t)) return f
  return 'chef-plating.jpg'
}

type Built = { ok: true; row: Record<string, any>; notes: string } | { ok: false; why: string }

async function build(url: string): Promise<Built> {
  const d = await fc(url, ['markdown', { type: 'json', schema: EXTRACT_SCHEMA }])
  if (!d) return { ok: false, why: 'could not read the advert' }
  const md = d.markdown || ''
  const x = d.json || {}
  const title = d.metadata?.title || ''
  if (/This listing went offline/i.test(md)) return { ok: false, why: 'already offline' }

  // Salary, by the note's cases.
  let min: number | null = null, max: number | null = null, salaryCase = ''
  const type: 'annual' | 'hourly' = x.salary_type === 'hourly' ? 'hourly' : 'annual'
  const num = (v: any) => (typeof v === 'number' && v > 0 ? v : null)
  // Every figure must be printed in the advert itself; an extracted number that
  // is not on the page is the model's arithmetic, and we never publish that.
  // The advert only: the page also lists OTHER companies' jobs and salaries
  // under "These jobs were popular", and a figure from there must not count.
  const lines = md.split(/\r?\n/)
  const h1 = lines.findIndex(l => /^# /.test(l))
  const endAd = lines.findIndex((l, i) => i > h1 && /^\* \* \*|^These jobs were popular|^#### /.test(l))
  const advertOnly = lines.slice(Math.max(0, h1), endAd < 0 ? undefined : endAd).join('\n')
  const lit = (v: any) => { const n = num(v); return n != null && printed(advertOnly, n) ? n : null }
  const bMin = lit(x.base_min), bMax = lit(x.base_max) ?? bMin, total = lit(x.stated_total)
  const dropped = ['base_min', 'base_max', 'stated_total'].filter(k => num(x[k]) != null && lit(x[k]) == null)
  if (dropped.length) salaryCase = `ignored figures not printed in the advert: ${dropped.map(k => `${k}=${x[k]}`).join(', ')}; `
  const hourlyHead = headerBlock(md).join(' ').match(/From £([\d.]+) to £([\d.]+) per hour/i)
  if (type === 'hourly') {
    // Caterer's own headline range is the convention (HS-023, HS-085).
    if (hourlyHead) { min = Number(hourlyHead[1]); max = Number(hourlyHead[2]); salaryCase += 'hourly: Caterer headline range' }
    else { min = bMin; max = lit(x.hourly_max_including_holiday) ?? bMax; salaryCase += 'hourly: lowest basic rate to highest rate inc holiday' }
  } else if (bMin == null && total != null && !x.total_is_overtime) {
    min = max = total; salaryCase += 'A: no base stated, OTE at both ends'
  } else if (bMin != null && total != null && !x.total_is_overtime && total >= (bMax ?? bMin)) {
    min = bMin; max = total; salaryCase += min === max ? 'single figure' : 'base to the advert\'s own stated package'
  } else if (bMin != null) {
    min = bMin; max = bMax; salaryCase += x.total_is_overtime ? 'C: overtime excluded, base only' : 'B/plain: base (range) only'
  }
  if (min == null || max == null || max < min || (type === 'annual' && (min < 10000 || max > 250000)) || (type === 'hourly' && (min < 8 || max > 100))) {
    return { ok: false, why: `pay could not be read safely (base ${x.base_min}–${x.base_max}, total ${x.stated_total}, type ${type})` }
  }

  // Role only (no "- Mon to Fri" tails); descriptor without pay phrases.
  const role = String(x.role || '').split(/\s[-–]\s/)[0].trim()
  const desc = String(x.descriptor || '').split(',').map(p => p.trim())
    .filter(p => p && !/£|\bOTE\b|\b\d+\s?k\b|salary|package/i.test(p)).join(', ')
  if (!role || /£/.test(role + desc)) return { ok: false, why: `title could not be built (role "${role}", descriptor "${desc}")` }
  const jobTitle = desc ? `${role} – ${desc}` : role

  const contract = contractOf(md)
  const agency = contract.includes('Temporary') || /agency/i.test(role + ' ' + title)
  const pl = placeOf(title)
  // Agency client kitchens move around London: the pin is not the workplace.
  const location = agency ? pl.city : pl.place
  const postcode = agency ? null : pl.district
  // London is the board's "Greater London" (county greater-london), as every
  // existing Host London row holds it. Elsewhere the town is checked against the
  // postcode district by the site's own resolver.
  const inLondon = pl.city === 'London'
  const area = inLondon
    ? { county: 'greater-london', region: 'london', method: 'london' }
    : await resolveJobArea({ location: pl.town, area: pl.district || '' })
  const areaLabel = (area.county && countyName(area.county)) || (area.region && regionName(area.region)) || null

  const body = cleanBody(md)
  if (body.length < 300) return { ok: false, why: `advert text too short to publish (${body.length} chars)` }

  const row = {
    employer_id: EMPLOYER_ID,
    company: COMPANY,
    company_logo_url: LOGO,
    company_banner_url: BANNERS + bannerFor(`${jobTitle} ${body.slice(0, 600)}`),
    title: jobTitle,
    description: String(x.summary || '').trim() || body.slice(0, 280),
    full_description: body,
    location,
    area: areaLabel,
    area_county: area.county,
    area_region: area.region,
    country: 'GB',
    full_location: postcode ? { city: pl.city, postcode, addressLine1: '' } : null,
    salary_min: min,
    salary_max: max,
    salary_type: type,
    employment_type: contract,
    work_location: 'In person',
    category: 'hospitality',
    source_url: url,
    work_authorization: RIGHT_TO_WORK_VALUE(!!x.right_to_work_required),
    is_recruiter_posting: true,
    status: 'active',
  }
  return { ok: true, row, notes: `${salaryCase}; area ${area.method}${area.county ? ' ' + area.county : ''}` }
}

const money = (r: any) => r.salary_type === 'hourly'
  ? `£${Number(r.salary_min).toFixed(2)}–£${Number(r.salary_max).toFixed(2)}/hr`
  : `£${Number(r.salary_min).toLocaleString('en-GB')}–£${Number(r.salary_max).toLocaleString('en-GB')}`

// ── run ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\nHOST IMPORT — ${new Date().toISOString()}  [${MODE[0].slice(2).toUpperCase()}]`)
  const before = await credits()
  console.log(`Firecrawl credits: ${before ?? 'unknown'}`)
  if (before != null && before < 100) throw new Error(`REFUSING: only ${before} Firecrawl credits left. Nothing written.`)

  const { data: rows, error } = await supa.from('jobs')
    .select('id, job_reference, title, status, source_url, salary_min, salary_max, salary_type, area, location, work_authorization, employment_type')
    .eq('company', COMPANY)
  if (error) throw error
  const active = (rows || []).filter(r => r.status === 'active')
  console.log(`On the board: ${active.length} active Host adverts`)

  console.log('\nReading Host\'s Caterer accounts')
  const live = await enumerate()
  console.log(`Live on Caterer: ${live.size}`)

  if (COMPARE) {
    console.log('\nCOMPARE — what this script would store, beside what is stored. Nothing written.')
    for (const r of active.filter(r => r.source_url && live.has(advertKey(r.source_url)))) {
      const b = await build(r.source_url!)
      if (!b.ok) { console.log(`  ${r.job_reference}  CANNOT BUILD: ${b.why}`); continue }
      const s = b.row
      const same = (a: any, c: any) => (a === c ? 'same' : 'DIFFERS')
      console.log(`  ${r.job_reference}  ${r.title}`)
      console.log(`      title   stored "${r.title}"\n              script "${s.title}"`)
      console.log(`      pay     stored ${money(r)}  script ${money(s)}  ${same(money(r), money(s))}   (${b.notes})`)
      console.log(`      place   stored ${r.location}, ${r.area}  script ${s.location}, ${s.area}  ${same(`${r.location}, ${r.area}`, `${s.location}, ${s.area}`)}`)
      console.log(`      rtw     stored ${(r.work_authorization || []).length > 0}  script ${s.work_authorization.length > 0}  ${same((r.work_authorization || []).length > 0, s.work_authorization.length > 0)}`)
      console.log(`      contract stored ${(r.employment_type || []).join('/') || '-'}  script ${s.employment_type.join('/') || '-'}`)
    }
    return
  }

  // Dead: on the board, not listed. Confirm each with Caterer before archiving.
  const gone = active.filter(r => r.source_url && !live.has(advertKey(r.source_url)))
  const noLink = active.filter(r => !r.source_url)
  if (noLink.length) console.warn(`WARNING: ${noLink.length} active Host rows have no Caterer link and cannot be reconciled: ${noLink.map(r => r.job_reference).join(', ')}`)
  console.log(`\nNot listed any more: ${gone.length}`)
  let archived = 0
  for (const r of gone) {
    const off = await confirmedOffline(r.source_url!)
    if (off !== true) { console.warn(`  KEPT ${r.job_reference} ${r.title} — not listed, but Caterer did not confirm it offline (${off === null ? 'could not read it' : 'page still live'})`); continue }
    if (APPLY) {
      const { data, error: e } = await supa.from('jobs').update({ status: 'archived', archive_reason: 'gone_at_source' })
        .eq('id', r.id).eq('company', COMPANY).eq('status', 'active').select('id')
      if (e) throw e
      if (data?.length !== 1) throw new Error(`archive of ${r.job_reference} touched ${data?.length} rows`)
    }
    archived++
    console.log(`  ${APPLY ? '' : '[dry] '}archived ${r.job_reference} ${r.title}`)
  }

  // New: listed, and no Host row of any status carries the link.
  const known = new Map((rows || []).filter(r => r.source_url).map(r => [advertKey(r.source_url!), r]))
  const fresh = Array.from(live).filter(u => !known.has(u))
  const returned = Array.from(live).filter(u => known.get(u)?.status && known.get(u)!.status !== 'active')
  if (returned.length) console.warn(`WARNING: ${returned.length} listed adverts match an ARCHIVED Host row and were not re-added automatically: ${returned.map(u => known.get(u)!.job_reference).join(', ')}`)
  console.log(`\nNew on Caterer: ${fresh.length}`)

  const maxRef = Math.max(0, ...(rows || []).map(r => Number((r.job_reference || '').replace(/^HS-/, '')) || 0))
  let next = maxRef + 1, inserted = 0
  const skipped: string[] = []
  for (const u of fresh) {
    const b = await build(u)
    if (!b.ok) { skipped.push(`${u} — ${b.why}`); console.warn(`  SKIPPED ${u}\n          ${b.why}`); continue }
    const row: Record<string, any> = { ...b.row, job_reference: `HS-${String(next).padStart(3, '0')}` }
    if (APPLY) {
      const { error: e } = await supa.from('jobs').insert(row)
      if (e) throw e
    }
    next++; inserted++
    console.log(`  ${APPLY ? '' : '[dry] '}${row.job_reference}  ${row.title}`)
    console.log(`          ${row.location}, ${row.area ?? '(area unresolved)'}${row.full_location ? ' (' + row.full_location.postcode + ')' : ''} · ${money(row)} · ${row.employment_type.join('/') || 'contract not stated'} · right to work: ${row.work_authorization.length ? 'stated' : 'not stated'}`)
    console.log(`          ${b.notes}`)
  }

  // Read back from the database, not from our own counters.
  const { count } = await supa.from('jobs').select('*', { count: 'exact', head: true }).eq('company', COMPANY).eq('status', 'active')
  const expected = active.length - archived + inserted
  const after = await credits()
  console.log(`\n${APPLY ? '' : '[DRY RUN] '}Host: ${active.length} -> ${APPLY ? count : expected} active · archived ${archived} · added ${inserted} · skipped ${skipped.length} · credits used ${before != null && after != null ? before - after : '?'}`)
  if (APPLY && count !== expected) throw new Error(`read-back: ${count} active Host adverts, expected ${expected}`)
  if (skipped.length) {
    // A skipped advert is a live Host role missing from the board: say so with a red run.
    console.error(`\n${skipped.length} live Host advert(s) were NOT added and need a person:\n  ${skipped.join('\n  ')}`)
    process.exitCode = 1
  }
}

main().catch(e => { console.error(e?.message || e); process.exitCode = 1 })
