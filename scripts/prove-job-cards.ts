// npm run jobcards:prove
//
// THE TEXT-LED JOB CARDS (design_handoff_job_cards_text_led, 16 Oct 2026;
// design 25, 15 Nov 2026: no images anywhere jobs appear, website and app).
// Filesystem only. It IMPORTS the card model rather than restating it.
//
// The check that matters most is the CLASS check at the bottom: every file that
// draws a job for a candidate is listed, and none may render an image, a logo
// or a banner. A surface added later that draws a job must be added to the list
// — the list is exact, not a floor.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readdirSync, statSync } from 'node:fs'
import * as jobCard from '../lib/jobCard'
import { appliedChipDate, companyInitial, isNewJob, jobCardModel, jobPay, jobPayText, NEW_WITHIN_DAYS, postedDayMonth, primaryEmploymentType, shortRecruiterName } from '../lib/jobCard'
import { shiftPay, shiftPlace, formatWhen, byStartDate, type TempPost } from '../lib/tempWork'
import { appPay } from '../lib/appApi'
// @ts-ignore — a plain .mjs (shared with the drive); tsx loads it as-is
import { tabOf } from '../lib/jobAdTabs.mjs'

const ROOT = join(__dirname, '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

let failed = 0, ran = 0
const check = (name: string, got: () => unknown, want: unknown) => {
  ran++
  let v: unknown
  try { v = got() } catch (err) { console.log(`FAIL  ${name}\n        threw: ${(err as Error).message}`); failed++; return }
  const a = JSON.stringify(v), b = JSON.stringify(want)
  if (a !== b) { console.log(`FAIL  ${name}\n        want ${b}\n        got  ${a}`); failed++ } else console.log(`ok    ${name}`)
}

// ── PAY: amount bold, period in words, nothing when there is no pay ────────
check('annual pay in thousands, en dash, "a year"', () => jobPayText(jobPay({ salaryMin: 50000, salaryMax: 60000, salaryPeriod: 'year' })), '£50k–£60k a year')
check('hourly pay keeps its pence, "an hour"', () => jobPayText(jobPay({ salaryMin: 16.95, salaryMax: 16.95, salaryPeriod: 'hour' })), '£16.95 an hour')
check('NO PAY → no pay line at all (never "Competitive")', () => jobPay({ salaryMin: 0, salaryMax: 0, salaryPeriod: 'year' }), null)
check('above zero, not merely present: a literal 0 is no pay', () => [jobPay({ salaryMin: null, salaryMax: 0 }), jobPayText(jobPay({ salaryMin: 0, salaryMax: 32000, salaryPeriod: 'year' }))], [null, '£32k a year'])
check('two figures that print the same are one figure: never "£42k–£42k"', () => jobPayText(jobPay({ salaryMin: 42000, salaryMax: 42050, salaryPeriod: 'year' })), '£42k a year')
// Design 26 follow-up: CARD PAY MUST NOT ROUND. £41,800 printed "£42k" on the
// card beside "£41,800 a year" on the advert. One decimal when not a whole
// thousand, truncated (never rounded up), and the app reads the same rule.
check('card pay never rounds: "£41.8k", "£41.8k–£48k", whole thousands stay "£42k", and nothing rounds UP to a whole thousand', () => [
  jobPayText(jobPay({ salaryMin: 41800, salaryMax: 41800, salaryPeriod: 'year' })),
  jobPayText(jobPay({ salaryMin: 41800, salaryMax: 48000, salaryPeriod: 'year' })),
  jobPayText(jobPay({ salaryMin: 42000, salaryMax: 42000, salaryPeriod: 'year' })),
  jobPayText(jobPay({ salaryMin: 41960, salaryMax: 41960, salaryPeriod: 'year' })),
  jobPayText(jobPay({ salaryMin: 41800, salaryMax: 42000, salaryPeriod: 'year' })),
  // Agreed (design 26, round 3): under £100 above a thousand reads as the
  // thousand — "£41k", never "£41.0k".
  jobPayText(jobPay({ salaryMin: 41050, salaryMax: 41050, salaryPeriod: 'year' })),
], ['£41.8k a year', '£41.8k–£48k a year', '£42k a year', '£41.9k a year', '£41.8k–£42k a year', '£41k a year'])
check('the app\'s pay (lib/appApi appPay) follows the same rule, through the same function', () => [
  appPay({ salary_min: 41800, salary_max: 48000, salary_type: 'annual' }).payShort,
  appPay({ salary_min: 42000, salary_max: 42000, salary_type: 'annual' }).payShort,
  /payThousands/.test(noComments(read('lib/appApi.ts'))) && !/toFixed\(0\)\}k/.test(noComments(read('lib/appApi.ts'))),
], ['£41.8k–£48k', '£42k', true])
check('a draft with no period yet shows the figure and claims no period', () => jobPayText(jobPay({ salaryMin: 30000, salaryMax: 30000, salaryPeriod: null })), '£30,000')

// ── THE CARD MODEL (round 3b): ONE model, read by both sizes ───────────────
const NOW = new Date('2026-12-06T12:00:00Z')
const job = {
  id: 'j1', title: 'Head Chef Events', company: 'Goldenkeys Recruitment', salaryMin: 50000, salaryMax: 60000, salaryPeriod: 'year',
  location: 'London', area: 'London E9', employmentType: ['Full-time', 'Permanent'], postedAt: 'Today', postedDate: '2026-12-06', tags: [], benefits: null,
} as any
check('the card model carries the spec\'s fields: short pay, full pay, label, place, contract, age, "via" without "Recruitment", the tile letter, NEW', () => {
  const m = jobCardModel(job, NOW)
  return [m.title, jobPayText(m.pay), jobPayText(m.payFull), m.payLabel, m.place, m.contract, m.age, m.byLine, m.initial, m.isNew, m.serviceCharge]
}, ['Head Chef Events', '£50k–£60k a year', '£50,000–£60,000 a year', 'Pay, per year', 'London E9', 'Full-time, Permanent', 'Today', 'via Goldenkeys', 'G', true, false])
// Round 3c: the tile is ONE letter, with no exceptions list ("GR" read as nothing).
check('the tile is the first letter of the name: G, H, T; punctuation skipped; nothing gives a dot', () =>
  [companyInitial('Goldenkeys Recruitment'), companyInitial('Host Staffing'), companyInitial('Thrive Test Employer'), companyInitial('"the ivy"'), companyInitial('')],
  ['G', 'H', 'T', 'T', '·'])
check('the employer card\'s "Posted 3 Aug" reads the calendar date, never shifted by a timezone', () =>
  [postedDayMonth('2026-08-03'), postedDayMonth('2026-12-31'), postedDayMonth(null), postedDayMonth('Today')],
  ['3 Aug', '31 Dec', null, null])
check('a direct employer is named bare; a recruiter is "via"; only a trailing " Recruitment" is dropped', () => [
  jobCardModel({ ...job, company: 'The Ivy', isRecruiterPosting: false }, NOW).byLine,
  jobCardModel({ ...job, company: 'Host Staffing' }, NOW).byLine,
  shortRecruiterName('Recruitment Partners Ltd'),
], ['The Ivy', 'via Host Staffing', 'Recruitment Partners Ltd'])
check(`NEW is the last ${NEW_WITHIN_DAYS} days, from postedDate (not the humanised age): 0–6 days yes, 7 no, none no, future no`, () =>
  ['2026-12-06', '2026-11-30', '2026-11-29', null, '2026-12-08'].map(d => isNewJob(d, NOW)), [true, true, false, false, false])
check('"incl. service charge" is EARNED (lib/salaryQualifier), and never on a card with no pay', () => {
  const folded = { ...job, salaryMin: 52000, salaryMax: 52000, benefits: ['£45,000 per annum plus £7,000 service charge.'] }
  return [jobCardModel(folded, NOW).serviceCharge, jobCardModel({ ...folded, salaryMin: 0, salaryMax: 0 }, NOW).serviceCharge, jobCardModel({ ...folded, benefits: ['£45,000 to £50,000 plus up to a £4,000 bonus'] }, NOW).serviceCharge]
}, [true, false, false])
check('the applied chip dates in UK time, short month, upper case', () => [appliedChipDate('2026-12-02T10:00:00Z'), appliedChipDate('2026-06-30T23:30:00Z'), appliedChipDate(null)], ['2 DEC', '1 JUL', null])

// ── THE COMPONENT ──────────────────────────────────────────────────────────
const cardTsx = noComments(read('components/JobCard.tsx'))
const cardCss = noComments(read('components/JobCard.module.css'))
const rule = (name: string) => (cardCss.match(new RegExp(`(^|\\n)\\.${name}\\s*\\{[^}]*\\}`)) || [''])[0]
check('one component, two sizes, both reading the shared model; no formatter of its own', () =>
  [(cardTsx.match(/jobCardModel\(job\)/g) || []).length, /formatJobSalary|formatMoney|function formatSalary/.test(cardTsx)], [2, false])
check('the old components are GONE (JobRow, JobCardLink, JobTypeCard, FeaturedJobs, SaveJobButton)', () =>
  ['components/JobRow.tsx', 'components/JobCardLink.tsx', 'components/JobTypeCard.tsx', 'components/FeaturedJobs.tsx', 'components/SaveJobButton.tsx'].filter(f => existsSync(join(ROOT, f))), [])
check('compact title: 600 17 (19 from 768), deep blue, and NEVER clamped or cut', () => ({
  t17: /font-size:\s*17px/.test(rule('title')) && /font-weight:\s*600/.test(rule('title')) && /#1E3A8A/i.test(rule('title')),
  t19: /@media \(min-width: 768px\) \{\s*\.title \{ font-size: 19px;/.test(cardCss),
  noClamp: !/line-clamp|text-overflow|white-space:\s*nowrap/.test(rule('title')),
}), { t17: true, t19: true, noClamp: true })
// Round 3c: the large home card (the one clamp) is gone, so NOTHING clamps.
check('NO title is clamped anywhere: no line-clamp in the card, and no home variant left', () =>
  [(cardCss.match(/line-clamp/g) || []).length, /largeHome|\bvariant\??:|variant=/.test(cardCss + cardTsx)], [0, false])
check('the pay box: #E8EEFB, padding 4 9, figure 700 16 tabular; the qualifier is its own quiet span', () => [
  /background:\s*#E8EEFB/i.test(rule('pay')) && /padding:\s*4px 9px/.test(rule('pay')),
  /font-size:\s*16px/.test(rule('payFig')) && /font-weight:\s*700/.test(rule('payFig')) && /tabular-nums/.test(rule('payFig')),
  /\{m\.serviceCharge && <span className=\{styles\.payQ\}>incl\. service charge<\/span>\}/.test(cardTsx),
], [true, true, true])
check('chips: NEW yellow, APPLIED outlined, SHORTLISTED navy; one slot, in that priority (shortlisted, applied, new)', () => {
  const sc = cardTsx.slice(cardTsx.indexOf('function StateChip'), cardTsx.indexOf('function Bookmark'))
  return [
    /background:\s*#FFE500/i.test(rule('chipNew')), /inset 0 0 0 1\.5px #0F172A/.test(rule('chipApplied')), /background:\s*#0F172A/i.test(rule('chipShort')),
    sc.indexOf('>SHORTLISTED<') > -1 && sc.indexOf('>SHORTLISTED<') < sc.indexOf('APPLIED') && sc.indexOf('APPLIED') < sc.indexOf('>NEW<'),
  ]
}, [true, true, true, true])
check('THE TAP TARGETS: the card is an <article>, the title link is stretched over it, the bookmark is a 44x44 <button> ABOVE it that stops the click', () => [
  /<article\b/.test(cardTsx) && !/<Link[^>]*className=\{`\$\{styles\.card/.test(cardTsx),
  /\.link::after \{[^}]*position:\s*absolute;\s*inset:\s*0/.test(cardCss),
  /width:\s*44px/.test(rule('save')) && /height:\s*44px/.test(rule('save')) && /position:\s*relative/.test(rule('save')) && /z-index:\s*1/.test(rule('save')),
  /className=\{styles\.save\}[\s\S]{0,200}aria-pressed=\{!!saved\}[\s\S]{0,300}e\.stopPropagation\(\)/.test(cardTsx),
  /position:\s*relative/.test(rule('textAction')) && /z-index:\s*1/.test(rule('textAction')),
], [true, true, true, true, true])
// Round 3c: no footer row. "Not interested" sits at the right end of the meta
// line, and its 44px tap area spills into the padding so it adds no height.
check('"Not interested": 600 14px, 44px tall, negative vertical margins (adds no height), never wraps, focus ring inside; the meta text takes the rest', () => [
  // The vertical margin is the meta line's own height: 44 + 2 x (0.675em - 22px) = 18.9 = 14 x 1.35.
  /height:\s*44px/.test(rule('textAction')) && /margin:\s*calc\(0\.675em - 22px\) -4px calc\(0\.675em - 22px\) 0/.test(rule('textAction')) && /line-height:\s*1\.35/.test(rule('meta')) && /font-size:\s*14px/.test(rule('meta')),
  /font-size:\s*14px/.test(rule('textAction')) && /font-weight:\s*600/.test(rule('textAction')) && /white-space:\s*nowrap/.test(rule('textAction')) && /flex:\s*none/.test(rule('textAction')),
  /\.textAction:focus-visible \{[^}]*outline-offset:\s*-4px/.test(cardCss),
  /display:\s*flex/.test(rule('metaWithAction')) && /flex:\s*1 1 0/.test(rule('metaText')) && /min-width:\s*0/.test(rule('metaText')),
  /footer/i.test(cardCss) || /footerNote|footerAction/.test(cardTsx),
], [true, true, true, true, false])
check('the employer\'s own advert: "Posted {date} · N applicants · N views", counts 600 navy, and no "via"', () => {
  const cc = cardTsx.slice(cardTsx.indexOf('function CompactCard'), cardTsx.indexOf('function Pin'))
  const own = cc.slice(cc.indexOf('if (ownerStats)'), cc.indexOf('} else {'))
  return [/Posted \{posted\}/.test(own), (own.match(/styles\.ownerCount/g) || []).length, /byLine|meta\b/.test(own),
    /font-weight:\s*600/.test(rule('ownerCount')) && /#0F172A/i.test(rule('ownerCount'))]
}, [true, 2, false, true])
check('the tile letter: 17px on the 40px tile, 19px on the 44px one', () => [
  /width:\s*40px/.test(rule('tile')) && /font-size:\s*17px/.test(rule('tile')),
  /\.large \.tile \{ width: 44px; height: 44px; border-radius: 11px; font-size: 19px; \}/.test(cardCss),
], [true, true])
check('the list: 8px between cards; one 760 column from 768 (no box around it)', () => [
  /gap:\s*8px/.test(rule('list')),
  /@media \(min-width: 768px\) \{\s*\.list \{ max-width: 760px;/.test(cardCss),
  /border/.test(rule('list')),
], [true, true, false])
check('large: stacked on a phone; two columns with the pay panel on the right from 768; 38px title from 1024', () => [
  /\.lgPayWide \{ display: none; \}/.test(cardCss),
  /@media \(min-width: 768px\) \{[\s\S]*?\.large \.lgPayWide \{ display: block;/.test(cardCss),
  /@media \(min-width: 1024px\) \{[\s\S]*?\.large \.lgTitle \{ font-size: 38px;/.test(cardCss),
], [true, true, true])

// ── WHERE IT IS USED ───────────────────────────────────────────────────────
check('every list of jobs draws THE card, in its list, and nothing draws the old ones', () =>
  ['app/jobs/page.tsx', 'app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx', 'app/jobs/recommended/page.tsx', 'app/saved-jobs/page.tsx', 'app/temp-work/page.tsx', 'app/HomeClient.tsx', 'app/dashboard/page.tsx', 'app/employer/dashboard/page.tsx', 'app/post-job/page.tsx', 'app/job/[id]/page.tsx']
    .filter(f => { const s = noComments(read(f)); return !/<JobCard\b/.test(s) || /<JobRow\b|<JobCardLink\b|<JobTypeCard\b|<FeaturedJobs\b|<SaveJobButton\b/.test(s) }), [])
check('the board, the list-and-detail pages and Saved lay cards in jobCardListClass, and the board has no photo grid', () => [
  ['app/jobs/page.tsx', 'app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx', 'app/jobs/recommended/page.tsx', 'app/saved-jobs/page.tsx', 'app/temp-work/page.tsx'].filter(f => !/jobCardListClass/.test(read(f))),
  /className=\{styles\.jobsGrid\}/.test(read('app/jobs/page.tsx')),
], [[], false])
check('every list a candidate can save from offers the bookmark (board, city, sector, Recommended, Saved)', () =>
  ['app/jobs/page.tsx', 'app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx', 'app/jobs/recommended/page.tsx', 'app/saved-jobs/page.tsx'].filter(f => !/onToggleSave=/.test(noComments(read(f)))), [])
check('the job page header IS the large card; the home grid is the COMPACT card, filling its cell, with the bookmark (round 3c)', () => {
  const home = noComments(read('app/HomeClient.tsx'))
  const grid = home.slice(home.indexOf('styles.homeGrid'))
  return [
    /<JobCard[\s\S]{0,80}size="large"/.test(noComments(read('app/job/[id]/page.tsx'))),
    /size="large"|variant=|CardApply|View job/.test(home),
    /<JobCard[\s\S]{0,80}\bfill\b[\s\S]{0,120}onToggleSave=/.test(grid),
    /height:\s*100%/.test(rule('fill')) && /align-content:\s*start/.test(rule('fill')) && /\.fill \.title \{ align-self: start; \}/.test(cardCss),
  ]
}, [true, false, true, true])
check('the job page: no Quick Info and no sidebar at any width; one column; Job Details without Pay or Job type; advert text capped at 760', () => {
  const page = noComments(read('app/job/[id]/page.tsx')), css = noComments(read('app/job/[id]/page.module.css'))
  return [
    /Quick Info|quickInfo|styles\.sidebar/.test(page + css),
    /\.contentGrid \{\s*display: block;\s*\}/.test(css) && !/grid-template-columns: 1fr 320px/.test(css),
    /detailLabel\}>Pay<|detailLabel\}>Job type</.test(page),
    /detailLabel\}>Shift & schedule<[\s\S]*detailLabel\}>Work location</.test(page),
    /\.section > \* \{ max-width: 760px; \}/.test(css) && /\.jobFooter > \* \{ max-width: 760px; \}/.test(css),
  ]
}, [false, true, false, true, true])
check('the dashboards: "Not interested" is a meta-line text button (no ×, no footer); the employer card passes its counts as ownerStats', () => {
  const dash = noComments(read('app/dashboard/page.tsx')), emp = noComments(read('app/employer/dashboard/page.tsx'))
  return [/metaAction=\{<CardTextAction[\s\S]{0,120}>Not interested<\/CardTextAction>\}/.test(dash), /recDismiss|&times;|footerAction|footerNote/.test(dash + emp + read('app/dashboard/page.module.css')),
    /ownerStats=\{\{ applicants: job\.application_count \|\| 0, views: job\.views \|\| 0 \}\}/.test(emp)]
}, [true, false, true])

// ── THE CLASS CHECK: no job surface renders an image ───────────────────────
// Exact list of the files that draw a job for a candidate and are DONE. Every
// surface finished on this branch is added here; the rest are named in
// PENDING so the gap is visible rather than forgotten.
// What RENDERS an image — an element, an image component, a background, or the
// banner resolver — not a field name: the apply flow passes companyLogo as the
// new conversation's avatar, which is messaging data, not a picture of the job.
const IMAGE = /<img\b|<Image\b|<SignedImage|<CompanyLogo|<BrandedJobFallback|backgroundImage|background-image|resolveJobBanner\(/
const DONE = [
  // round 3b: ONE card, compact and large, replaces JobRow, JobCardLink,
  // JobTypeCard, FeaturedJobs and SaveJobButton (all deleted)
  'components/JobCard.tsx',
  // step 2: the advert views
  'app/job/[id]/page.tsx', 'app/jobs/page.tsx', 'components/JobDetailModal.tsx', 'components/ApplyNowModal.tsx',
  // step 3: the list-and-detail pages, now 1b rows
  'app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx', 'app/jobs/recommended/page.tsx', 'app/saved-jobs/page.tsx',
  // round 2 (design 26): the shared Save, the Shifts feed and its shift row,
  // the employer's manage view and its card, and the home page's role cards
  'components/ShiftRow.tsx', 'app/temp-work/page.tsx',
  'components/ManageCard.tsx', 'app/temp-work/manage/page.tsx', 'app/page.tsx', 'app/HomeClient.tsx',
  // design 26, C: the employer's job ads
  'app/my-jobs/page.tsx',
]

// ── THE SHIFT ROW (design 26, round 2, B) ──────────────────────────────────
// Imports the rules (lib/tempWork) rather than restating them.
const shift = { hourly_rate: 130, rate_type: 'day', location_area: 'Manchester', postcode: 'm2 4ab', is_ongoing: false, date_from: '2026-11-25', date_to: '2026-11-27', start_time: '11:00:00', end_time: '23:00:00' } as unknown as TempPost
check('shift pay is bold-able text with the period in words; a literal 0 is no pay', () =>
  [shiftPay(shift), shiftPay({ hourly_rate: 12.5, rate_type: 'hour' } as any), shiftPay({ hourly_rate: 0, rate_type: 'hour' } as any)],
  [{ amount: '£130', period: 'a day' }, { amount: '£12.50', period: 'an hour' }, null])
check('the place is the town then the postcode\'s outward part ("Manchester M2")', () => shiftPlace(shift), 'Manchester M2')
check('the shift row\'s date line: no weekday, en dash, "Ongoing, flexible" — and the email/Shifts-box form is unchanged', () => [
  formatWhen(shift, { weekday: false, ongoing: 'Ongoing, flexible' }),
  formatWhen({ ...shift, date_to: null, start_time: '10:00:00', end_time: '17:00:00', date_from: '2026-11-30' } as any, { weekday: false, ongoing: 'Ongoing, flexible' }),
  formatWhen({ ...shift, is_ongoing: true } as any, { weekday: false, ongoing: 'Ongoing, flexible' }),
  formatWhen({ ...shift, date_to: null, start_time: '10:00:00', end_time: '17:00:00', date_from: '2026-11-30' } as any),
], ['25–27 Nov · 11:00–23:00', '30 Nov · 10:00–17:00', 'Ongoing, flexible', 'Mon 30 Nov · 10:00–17:00'])
check('posted shifts sort by start date, soonest first; ongoing ones after the dated', () => {
  const p = (id: string, date_from: string | null, is_ongoing = false) => ({ id, date_from, is_ongoing, created_at: '2026-11-01T00:00:00Z' }) as unknown as TempPost
  return [p('late', '2026-12-05'), p('ongoing', null, true), p('soon', '2026-11-20')].sort(byStartDate).map(x => x.id)
}, ['soon', 'late', 'ongoing'])
check('the Shifts feed: ONE list, two labelled groups, open shifts only, examples on test builds only, shift rows not photo cards', () => {
  const tw = noComments(read('app/temp-work/page.tsx'))
  return [
    /className=\{jobCardListClass\}/.test(tw),
    /Posted shifts · \{shiftList\.length\}/.test(tw) && /Short-term jobs · \{jobList\.length\}/.test(tw),
    /\.eq\('status', 'open'\)/.test(tw) && !/status\.eq\.filled/.test(tw),
    /const usingExamples = previewAllowed &&/.test(tw),
    /<ShiftRow\b/.test(tw) && !/<FeedCard\b/.test(tw),
  ]
}, [true, true, true, true, true])
check('"I\'m available" is outlined, not yellow; once tapped, navy with a yellow tick', () => {
  const css = noComments(read('components/ShiftRow.module.css'))
  const btn = (css.match(/\.availBtn\s*\{[^}]*\}/) || [''])[0], on = (css.match(/\.availOn\s*\{[^}]*\}/) || [''])[0]
  return [/inset 0 0 0 1\.5px #0F172A/.test(btn), /FFE500|primary-yellow/i.test(btn), /background:\s*#0F172A/.test(on)]
}, [true, false, true])
check('the employer\'s manage card ships with Mark filled and Close only (Edit, Duplicate, Post again hidden until built)', () => {
  const mg = noComments(read('app/temp-work/manage/page.tsx'))
  return [/<ManageCard\b/.test(mg), /'Mark filled'/.test(mg), /'Close'/.test(mg), /Edit shift|Duplicate|Post again/.test(mg), /\{m\.needed\} · \{avail\.length\} available/.test(mg)]
}, [true, true, true, false, true])
check('no advert view or card says "Competitive salary" or builds its own "per year" pay text', () =>
  DONE.filter(f => { const s = noComments(read(f)); return /'Competitive salary'|per year`|per hour`/.test(s) }), [])

// ── ROUND 2 ANSWERS (design 26, second reply) ──────────────────────────────
check('the home card\'s one type is picked by meaning: Temporary, Part-time, Full-time, Fixed-term, Contract; Flexible only alone', () =>
  [['Flexible', 'Temporary'], ['Full-time', 'Permanent'], ['Flexible'], ['Flexible', 'Permanent'], ['Full-time', 'Part-time'], ['Contract', 'Fixed-term'], []].map(t => primaryEmploymentType(t)),
  ['Temporary', 'Full-time', 'Flexible', 'Permanent', 'Part-time', 'Fixed-term', null])
check('the advert pages show whole figures; cards and rows keep the short form', () => [
  jobPayText(jobPay({ salaryMin: 42000, salaryMax: 48000, salaryPeriod: 'year' }, { full: true })),
  jobPayText(jobPay({ salaryMin: 17.85, salaryMax: 20, salaryPeriod: 'hour' }, { full: true })),
  jobPayText(jobPay({ salaryMin: 42000, salaryMax: 48000, salaryPeriod: 'year' })),
], ['£42,000–£48,000 a year', '£17.85–£20 an hour', '£42k–£48k a year'])
check('every advert view asks for the full form, and none for the short one', () => {
  const ADVERTS = ['app/job/[id]/page.tsx', 'app/jobs/page.tsx', 'components/JobDetailModal.tsx', 'app/saved-jobs/page.tsx', 'app/jobs/recommended/page.tsx', 'app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx']
  // Round 3c: the job page's ONLY pay is the large card's panel (Quick Info and
  // the Job Details Pay row are gone), which reads payFull from jobCardModel —
  // so for that page "asks for the full form" means "draws the large card".
  const asksFull = (f: string, s: string) => /jobPay\(\w+, \{ full: true \}\)/.test(s) || (f === 'app/job/[id]/page.tsx' && /<JobCard[\s\S]{0,80}size="large"/.test(s) && /payFull: jobPay\(job, \{ full: true \}\)/.test(noComments(read('lib/jobCard.ts'))))
  return ADVERTS.filter(f => { const s = noComments(read(f)); return !asksFull(f, s) || /jobPay\((job|selectedJob)\)/.test(s) })
}, [])
check('pay is required: no "hide salary" option or tag on post-job, its preview uses the shared formatter, and formatJobSalary is gone', () => {
  const pj = noComments(read('app/post-job/page.tsx'))
  return [/hideSalary|Pay on application|'Competitive salary'/.test(pj), /jobPay\(draftJob, \{ full: true \}\)/.test(pj), 'formatJobSalary' in jobCard]
}, [false, true, false])
// The phrase anywhere a stranger can meet it — page copy, a prompt, a fallback —
// not only in the files this branch touched. Comments are allowed to name it.
check('"Competitive" appears in no string anywhere in app, components or lib', () => {
  const walk = (dir: string): string[] => readdirSync(join(ROOT, dir)).flatMap(n => {
    const rel = `${dir}/${n}`
    return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : /\.(ts|tsx)$/.test(n) ? [rel] : []
  })
  const files = ['app', 'components', 'lib'].flatMap(walk)
  return { scanned: files.length > 200, hits: files.filter(f => /['"`][^'"`\n]*\bCompetitive\b/.test(noComments(read(f)))) }
}, { scanned: true, hits: [] })
// ── JOB ADS, /my-jobs (design 26, C) ───────────────────────────────────────
check('the three tabs partition every status: paused is live; closed is archived; filled is filled', () =>
  (['active', 'paused', 'filled', 'closed', 'archived'] as const).map(s => tabOf(s)),
  ['live', 'live', 'filled', 'archived', 'archived'])
check('/my-jobs: Live · Filled · Archived on the shared ManageCard, counts from the same list, no applicant-stage tabs, no FeedCard, no images', () => {
  const mj = noComments(read('app/my-jobs/page.tsx'))
  return [
    /<ManageCard\b/.test(mj) && !/<FeedCard\b/.test(mj),
    /(\['live', 'filled', 'archived'\] as const)/.test(mj) && /c\[tabOf\(j\.status\)/.test(mj) && /\.filter\(j => tabOf\(j\.status\) === activeTab\)/.test(mj),
    /key: 'interviewing'|key: 'offers'|key: 'hired'|detailedOffers|rawInterviews/.test(mj),
    IMAGE.test(mj),
    />Job ads<\/h1>/.test(mj) && /aria-label=\{searchOpen \? 'Close search' : 'Search job ads'\}/.test(mj),
  ]
}, [true, true, false, false, true])
check('/my-jobs: no pay shows "Add the pay" ON A LIVE AD ONLY (opening the editor on the pay field), and the quick editor requires pay', () => {
  const mj = noComments(read('app/my-jobs/page.tsx')), qe = noComments(read('components/QuickEditJobModal.tsx'))
  return [
    /Add the pay/.test(mj) && /setEditFocus\('pay'\)/.test(mj) && /focusField=\{editFocus\}/.test(mj),
    // round 3: filled and archived cards leave the pay out
    /\{!pay && isLiveTab && </.test(mj),
    /payRef/.test(qe) && /!\(values\.salaryMin > 0\)/.test(qe),
  ]
}, [true, true, true])
// Design 26, round 3. "Post again" (the shift card's word) starts a COPY in
// the post-job form — the old Reuse inserted it onto the board behind a
// confirm box, skipping the pay rule. "Make live again" revives the SAME ad.
check('/my-jobs: filled and archived ads say "Post again", which opens a copy in the form; nothing on the page inserts an advert; "Make live again", never "Reuse" or "Reactivate"', () => {
  const mj = noComments(read('app/my-jobs/page.tsx'))
  return [
    /label: 'Post again', onClick: \(\) => handlePostAgain\(job\)/.test(mj) && /router\.push\(`\/post-job\?copy=\$\{job\.id\}`\)/.test(mj),
    /\.from\('jobs'\)\s*\.insert\(/.test(mj),
    /label: 'Make live again'/.test(mj),
    /label: '(Reuse|Reactivate)'/.test(mj),
  ]
}, [true, false, true, false])
check('post-job ?copy=: this employer\'s own ad only, a NEW advert (fresh reference, no expiry), never the saved draft, applied once', () => {
  const pj = noComments(read('app/post-job/page.tsx'))
  return [
    /const copyId = searchParams\.get\('edit'\) \? null : searchParams\.get\('copy'\)/.test(pj),
    /\.eq\('id', copyId\)\.eq\('employer_id', ownerId\)/.test(pj),
    // a fresh reference, and no expiry ANYWHERE in the form: the Expiry Date field
    // and its payload line were removed 8 Dec 2026 (adverts never expire)
    /jobReference: '',\s*company: prev\.company/.test(pj) && !/expires(At|Date)/.test(pj),
    /if \(!stepped \|\| restored \|\| copyId\) return/.test(pj),
    /if \(asCopy\) setCopySource\(null\)/.test(pj),
    // a copy never switches the form into edit mode
    /if \(editId\) \{\s*setIsEditMode\(true\)/.test(pj),
    // a stored 0 fills an EMPTY pay box (the form then asks), never "0"
    /salaryMin: jobToEdit\.salaryMin && jobToEdit\.salaryMin > 0 \? String\(jobToEdit\.salaryMin\) : ''/.test(pj) && !/salaryMin: jobToEdit\.salaryMin\?\.toString\(\)/.test(pj),
    // a copy is not autosaved, so it never claims to be: no "Saving as you go",
    // no "Save & finish later"
    /: copyId\s*\?\s*\{ kind: 'saving', text: 'Copy · not saved yet' \}/.test(pj) && /\{copyId \? 'Cancel' : <>Save &amp; finish later<\/>\}/.test(pj),
  ]
}, [true, true, true, true, true, true, true, true])
check('the manage card\'s ⋯: a danger item goes LAST, red #B42318, below a divider; Remove ad is the danger item', () => {
  const mc = noComments(read('components/ManageCard.tsx')), css = noComments(read('components/ManageCard.module.css')), mj = noComments(read('app/my-jobs/page.tsx'))
  return [
    /\[\.\.\.menu\.filter\(a => !a\.danger\), \.\.\.menu\.filter\(a => a\.danger\)\]/.test(mc) && /role="separator"/.test(mc),
    /\.menuDanger\s*\{\s*color:\s*#B42318;?\s*\}/.test(css) && /\.menuSep\s*\{[^}]*background:\s*#EEF0F4/.test(css),
    /label: 'Remove ad', onClick: \(\) => setRemoveTarget\(job\), danger: true/.test(mj),
  ]
}, [true, true, true])
check('from 768 a quiet (filled / archived) card\'s action column takes the card\'s #F6F7F9 tint', () =>
  /@media \(min-width: 768px\)\s*\{[^@]*\.card:not\(\[data-live\]\):has\(> \.actions\) \.action\s*\{\s*background:\s*#F6F7F9/.test(noComments(read('components/ManageCard.module.css'))), true)
// THE COUNTDOWN IS GONE (8 Dec 2026): adverts never expire, so "N days left"
// would be a claim nothing honours. This check used to assert the countdown
// existed for employer postings; it now asserts it exists for nobody.
check('/my-jobs: no "days left" countdown on any advert (adverts never expire); "new" is the Applicants list\'s own stage', () => {
  const mj = noComments(read('app/my-jobs/page.tsx'))
  return [/days? left|daysLeft/.test(mj), /stageOf\(status\) === 'new'/.test(mj), /\/applied\?job=\$\{job\.id\}/.test(mj)]
}, [false, true, true])
check('the manage card puts its actions inline at the right from 768 (design 26, C: laptop)', () =>
  /@media \(min-width: 768px\)\s*\{[^@]*\.card:has\(> \.actions\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 150px/.test(noComments(read('components/ManageCard.module.css'))), true)

check('withdrawing: nothing is written during the 5-second Undo; the page going away writes it with keepalive; "I\'m available" inside the window is the Undo', () => {
  const tw = noComments(read('app/temp-work/page.tsx'))
  const fn = tw.slice(tw.indexOf('const withdrawInterest = '), tw.indexOf('// THE PAGE GOING AWAY') > -1 ? tw.indexOf('const withdrawInterest = ') + 1200 : undefined)
  return [
    /const UNDO_MS = 5000/.test(tw),
    /from\('temp_interest'\)/.test(fn),
    /keepalive: true/.test(tw) && /addEventListener\('pagehide'/.test(tw),
    /if \(pendingRef\.current\?\.postId === post\.id\) \{ closeUndo\(false\); return \}/.test(tw),
  ]
}, [true, false, true, true])
check('the list-and-detail pages draw their lists with THE card, not their own', () =>
  ['app/jobs/sector/[sector]/page.tsx', 'app/jobs/[city]/page.tsx', 'app/jobs/recommended/page.tsx', 'app/saved-jobs/page.tsx']
    .filter(f => { const s = noComments(read(f)); return !/<JobCard\b/.test(s) || /styles\.listCardLogo/.test(s) }), [])
// Design 26 (round 2), kept in round 3b: the match % is the grey chip
// "99% match" at the end of the meta line — not in the right column, not
// yellow — and with no Save the card's right padding equals the left (16). (Until 15 Nov it was an absolutely
// positioned yellow chip laid over the title.)
check('Recommended\'s match % is the grey "N% match" chip on the meta line, and a card with no Save pads its right like its left', () => {
  const rec = noComments(read('app/jobs/recommended/page.tsx'))
  const chip = rule('tagChip'), noSave = rule('noSave')
  return [
    /tag=\{showMatchPercent\(job\) \? `\$\{job\.matchPercentage\}% match`/.test(rec), /aside=/.test(rec), /listCardMatch/.test(rec + read('app/jobs/recommended/page.module.css')),
    /background:\s*#EEF0F4/i.test(chip) && /font-size:\s*13px/.test(chip) && !/FFE500|primary-yellow/i.test(chip),
    /padding-right:\s*16px/.test(noSave),
  ]
}, [true, false, false, true, true])
// THE ONE EXCEPTION (6 Dec 2026, Paul's decision): the recruiter's logo in the
// LARGE card's badge. It is cut out of JobCard.tsx before the class check runs,
// and the checks below pin it to exactly that place — one <img>, inside
// RecruiterBadge, which only LargeCard renders. The compact card stays text-only.
const fnBody = (src: string, name: string) => {
  const start = src.indexOf(`function ${name}(`)
  if (start < 0) return ''
  const next = src.slice(start + 1).search(/\n(export )?(default )?function /)
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next)
}
const cardSrc = noComments(read('components/JobCard.tsx'))
const badgeBody = fnBody(cardSrc, 'RecruiterBadge')
const withoutBadge = (f: string) => f === 'components/JobCard.tsx' ? cardSrc.replace(badgeBody, '') : noComments(read(f))
check('no image, logo or banner in any finished job surface (the large card\'s badge excepted, below)', () => DONE.filter(f => IMAGE.test(withoutBadge(f))), [])
check('the badge exception is exactly one <img>, inside RecruiterBadge, rendered only by LargeCard; the compact card has none', () => [
  badgeBody.length > 0,
  (cardSrc.match(/<img\b/g) || []).length, (badgeBody.match(/<img\b/g) || []).length,
  (cardSrc.match(/<RecruiterBadge\b/g) || []).length, /<RecruiterBadge\b/.test(fnBody(cardSrc, 'LargeCard')),
  IMAGE.test(fnBody(cardSrc, 'CompactCard')),
], [true, 1, 1, 1, true, false])
check('the badge never inlines base64: recruiterLogoUrl passes https only, and the large card reads it', () => [
  jobCard.recruiterLogoUrl('https://x.supabase.co/storage/v1/object/public/job-banners/goldenkeys/logo-icon.png'),
  jobCard.recruiterLogoUrl('data:image/png;base64,iVBORw0KGgo='), jobCard.recruiterLogoUrl('http://insecure.example/l.png'),
  jobCard.recruiterLogoUrl(''), jobCard.recruiterLogoUrl(null),
  jobCardModel({ ...job, companyLogo: 'data:image/png;base64,AAAA' }, NOW).logo, jobCardModel({ ...job, companyLogo: 'https://x.co/l.png' }, NOW).logo,
], ['https://x.supabase.co/storage/v1/object/public/job-banners/goldenkeys/logo-icon.png', null, null, null, null, null, 'https://x.co/l.png'])
check('the badge falls back to the letter tile: tile drawn underneath, onError -> failed, fixed-size square in every state', () => {
  const css = cardCss
  return [
    /<span className=\{styles\.tile\} aria-hidden="true">\{initial\}<\/span>/.test(badgeBody), /onError=\{\(\) => setState\('failed'\)\}/.test(badgeBody),
    /alt=\{company\}/.test(badgeBody), /object-fit:\s*contain/.test(rule('badgeLogo')), /padding:\s*4px/.test(rule('badgeLogo')),
    /border:\s*1px solid #DFE3EA/i.test(rule('badgeLogo')), /width:\s*40px/.test(rule('badge')) && /height:\s*40px/.test(rule('badge')),
    /\.large \.badge \{ width: 44px; height: 44px; border-radius: 11px; \}/.test(css),
  ]
}, [true, true, true, true, true, true, true, true])
check('ZERO-GUARD: the image pattern still finds an image where one is known to be', () => IMAGE.test(noComments(read('components/FeedCard.tsx'))), true)

// ── PHASE 3, THE APP CARD (SwiftUI; filesystem only — nothing here compiles
// Swift, which only the iOS pipeline can do) ────────────────────────────────
const swiftHome = read('ios/App/App/ThriveHome.swift'), swiftViews = read('ios/App/App/ThriveNativeViews.swift'), swiftApi = read('ios/App/App/ThriveAPI.swift')
const swiftNoComments = (s: string) => s.replace(/\/\/.*$/gm, '')
const swiftBody = (src: string, name: string) => {
  const i = src.indexOf(`struct ${name}`)
  if (i < 0) return ''
  const j = src.slice(i + 1).search(/\n(struct|enum|extension|func|final class|class) /)
  return j < 0 ? src.slice(i) : src.slice(i, i + 1 + j)
}
const denseRow = swiftNoComments(swiftBody(swiftHome, 'DenseJobRow'))
check('app: the compact card (DenseJobRow) never clamps its title — no lineLimit anywhere in it', () => [denseRow.length > 0, /lineLimit/.test(denseRow)], [true, false])
check('app: the card\'s colours are the website\'s: #1E3A8A titles, #E8EEFB pay box, #FFE500 NEW', () => [
  /deepBlue = Color\(red: 30\/255, green: 58\/255, blue: 138\/255\)/.test(swiftViews), /payBox = Color\(red: 232\/255, green: 238\/255, blue: 251\/255\)/.test(swiftViews),
  /yellow = Color\(red: 1, green: 229\/255, blue: 0\)/.test(swiftViews), /foregroundColor\(job\.isClosed \? TC\.ink2 : TC\.deepBlue\)/.test(denseRow), /\.background\(TC\.payBox\)/.test(denseRow),
], [true, true, true, true, true])
check('app: the bookmark is its own 44pt button calling toggleSave, which keeps the light haptic and the offline set', () => {
  const store = read('ios/App/App/ThriveStore.swift')
  const toggle = store.slice(store.indexOf('func toggleSave('), store.indexOf('func syncPending('))
  return [/BookmarkButton\(store: store, job: job, tint: TC\.deepBlue\)/.test(denseRow), /store\.toggleSave\(job\)/.test(swiftBody(swiftViews, 'BookmarkButton')), /frame\(width: 44, height: 44\)/.test(swiftBody(swiftViews, 'BookmarkButton')),
    /UIImpactFeedbackGenerator\(style: \.light\)\.impactOccurred\(\)/.test(toggle), /saved\.insert\(SavedItem/.test(toggle), /writeCache\(\)/.test(toggle)]
}, [true, true, true, true, true, true])
check('app: NEW reads isNewWeek (7 days), falling back to isNew only for a job cached by build 30; build 30\'s isNew is untouched', () => [
  /var cardIsNew: Bool \{ isNewWeek \?\? isNew \}/.test(swiftApi), /let isNew: Bool\n/.test(swiftApi), /let isNewWeek: Bool\?/.test(swiftApi),
  /job\.cardIsNew/.test(swiftNoComments(swiftBody(swiftViews, 'CardChip'))), /job\.isNew\b/.test(swiftNoComments(swiftBody(swiftViews, 'CardChip'))),
  /isNew: posted \? Date\.now\(\) - new Date\(posted\)\.getTime\(\) < 48 \* 3_600_000 : false/.test(read('lib/appApi.ts')),
], [true, true, true, true, false, true])
check('app: the new fields are optional, so a copy cached by build 30 still decodes', () => [/let serviceCharge: Bool\?/.test(swiftApi), /let card: AppCard\?/.test(swiftApi)], [true, true])
check('app: the recruiter badge draws the letter tile first and the logo only on success — never an empty square', () => {
  const b = swiftNoComments(swiftBody(swiftViews, 'RecruiterBadgeView'))
  return [b.length > 0, /RoundedRectangle\(cornerRadius: radius\)\.fill\(TC\.navy\)/.test(b), /Text\(initial\)/.test(b), /if case \.success\(let image\) = phase/.test(b),
    /scaledToFit\(\)/.test(b) && /padding\(4\)/.test(b) && /strokeBorder\(TC\.border, lineWidth: 1\)/.test(b), /lowercased\(\)\.hasPrefix\("https:\/\/"\)/.test(swiftApi)]
}, [true, true, true, true, true, true])
check('app: the job detail head is the large card\'s top half (JobLargeHead), white, and the old navy header is gone', () => {
  const d = swiftNoComments(swiftBody(swiftViews, 'JobDetailScreen'))
  return [/JobLargeHead\(store: store, job: job, pad: hSize == \.regular\)/.test(d), /light: true/.test(d), /\.background\(TC\.navy\)/.test(d), /store\.darkStatusBar = true/.test(d)]
}, [true, true, false, true])
check('app: the unused SwiftUI JobCard is gone (3b decision 7)', () => /struct JobCard: View/.test(swiftViews), false)

console.log(`\n${ran - failed}/${ran} passed`)
if (failed) { console.error(`${failed} FAILED`); process.exit(1) }
