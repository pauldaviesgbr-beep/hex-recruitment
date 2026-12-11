// ADMIN REVIEWS (admin round 6): THE RULES, PROVEN ON ROWS, AND THE "NEVER
// EDIT, NEVER DELETE" PROMISE, PROVEN ON THE FILES. No database, no network.
//
// Each rule check asks a question with different answers in the two states it
// separates. File checks strip comments first: this codebase's comments quote
// the very code they warn against (CLAUDE.md, 12 Sept 2026).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  REVIEW_VIEWS, statusOf, inView, isTestReview, averageOf, formatAverage, previewOf, reviewText, descriptionOf, matchesFilters,
  type ReviewRow, type ReviewView,
} from '../lib/adminReviews'

let failed = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

const T = {
  has: (id: string | null | undefined) => id === 'cand-test' || id === 'emp-test',
  companyHas: (n: string | null | undefined) => (n || '').trim().toLowerCase() === 'thrive test employer',
}
const rev = (id: string, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id, reviewer_id: 'cand-' + id, company_name: 'Goldenkeys', employer_id: null, overall_rating: 4,
  review_title: null, pros: 'Good team and a fair rota, managers who listen.', cons: 'Long Saturdays in the summer.',
  job_title: 'Chef de partie', employment_status: 'former', is_flagged: false,
  hidden_at: null, hidden_reason: null, hidden_note: null, hidden_by: null, created_at: '2026-12-01T09:00:00Z', ...over,
})
const published = rev('pub', { overall_rating: 5 })
const flagged = rev('flag', { is_flagged: true, overall_rating: 2 })
const hidden = rev('hid', { hidden_at: '2026-12-05T09:00:00Z', hidden_reason: 'spam', overall_rating: 1 })
// Hidden AND flagged: hidden wins, it is off every public page.
const hiddenFlagged = rev('hidflag', { is_flagged: true, hidden_at: '2026-12-06T09:00:00Z', hidden_reason: 'abusive', overall_rating: 1 })
const byTestCand = rev('testcand', { reviewer_id: 'cand-test', overall_rating: 1 })
// Q9: a real-looking reviewer, about OUR test employer's company (any case, any spaces) is a test review.
const aboutTestCo = rev('testco', { company_name: '  THRIVE test Employer ', overall_rating: 1 })
const all = [published, flagged, hidden, hiddenFlagged, byTestCand, aboutTestCo]
const facts = (r: ReviewRow) => ({ status: statusOf(r), test: isTestReview(r, T) })
const ids = (v: ReviewView) => all.filter(r => inView(facts(r), v)).map(r => r.id).sort()

// 1. Status.
check(statusOf(published) === 'published' && statusOf(flagged) === 'flagged' && statusOf(hidden) === 'hidden', 'status: published, flagged, hidden')
check(statusOf(hiddenFlagged) === 'hidden', 'a flagged review that is hidden reads Hidden (hidden wins)')

// 2. Views: each count is its own list, and test reviews only in their own.
check(JSON.stringify(ids('all')) === JSON.stringify(['flag', 'hid', 'hidflag', 'pub']), `All is every non-test review: ${ids('all')}`)
check(JSON.stringify(ids('flagged')) === JSON.stringify(['flag']), 'Flagged: flagged and not hidden')
check(JSON.stringify(ids('published')) === JSON.stringify(['pub']), 'Published: neither flagged nor hidden')
check(JSON.stringify(ids('hidden')) === JSON.stringify(['hid', 'hidflag']), 'Hidden: every hidden review, whatever its flag')
check(JSON.stringify(ids('test')) === JSON.stringify(['testcand', 'testco']), 'Q9: test = test reviewer OR a test employer\'s company')
check(ids('all').length + ids('test').length === all.length, 'All + Test accounts = every review in the table')
check(ids('flagged').length + ids('published').length + ids('hidden').length === ids('all').length, 'Flagged + Published + Hidden = All')
check(REVIEW_VIEWS.length === 5, 'five saved views')

// 3. The average: what a candidate could see. No hidden, no test, never 0.0.
const avg = averageOf(all.map(r => ({ overall_rating: r.overall_rating, ...facts(r) })))
check(avg.from === 2 && avg.avg === (5 + 2) / 2, `average from the published and flagged (not hidden, not test): ${avg.avg} from ${avg.from}`)
check(averageOf([]).avg === null && averageOf([]).from === 0, 'no reviews: no average at all (null), never 0')
check(averageOf([{ overall_rating: 3, status: 'hidden', test: false }]).avg === null, 'every review hidden: no average')
check(formatAverage(3) === '3' && formatAverage(3.5) === '3.5' && formatAverage(4.333) === '4.3' && formatAverage(4.96) === '5', 'one decimal at most, no trailing .0')

// 4. Preview and byline.
const long = 'Kitchen was understaffed every shift and the sous chef shouted at new starters most days.'
const p = previewOf(long)
check(p.length <= 51 && p.endsWith('…') && long.startsWith(p.slice(0, -1)), `the list preview is cut at about 50: "${p}"`)
check(previewOf('Short.') === 'Short.', 'a short review is shown whole')
check(reviewText(rev('x', { pros: 'A', cons: 'B' })) === 'A B', 'the preview is cut from pros then cons')
check(descriptionOf(rev('d')) === 'Chef de partie, former employee', 'Q7 byline: job title, current/former employee')
check(descriptionOf(rev('d2', { job_title: null, employment_status: null })) === null, 'Q7: blank description gives no byline tail')
check(descriptionOf(rev('d3', { job_title: '  ', employment_status: 'current' })) === 'current employee', 'Q7: status alone when the job title is blank')

// 5. Filters, in code.
const now = new Date('2026-12-11T12:00:00Z')
check(matchesFilters(published, { q: 'GOLDEN' }, now) && matchesFilters(published, { q: 'fair rota' }, now) && !matchesFilters(published, { q: 'host' }, now), 'search matches employer or review text, case-insensitive')
check(!matchesFilters(published, { q: "%' or 1=1" }, now), 'search is matched in code: a quote or % is just text')
check(matchesFilters(published, { rating: '5' }, now) && !matchesFilters(published, { rating: '4' }, now), 'Rating chip is exact')
check(matchesFilters(published, { posted: '30d' }, now) && !matchesFilters(published, { posted: '7d' }, now), 'Posted buckets')
check(matchesFilters(published, { employer: 'Goldenkeys' }, now) && !matchesFilters(published, { employer: 'Host' }, now), 'Employer chip is an exact company')

// 6. Never edit, never delete: on the files.
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const route = strip(readFileSync(join(process.cwd(), 'app/api/admin/reviews/route.ts'), 'utf8'))
check(/export async function POST/.test(route) && /\.update\(/.test(route), 'control: the route\'s POST and its updates are found (the scan reads the right file)')
check(!/\.delete\(/.test(route), 'Q2: the reviews API never deletes')
check(/case 'remove':[\s\S]{0,80}case 'delete':[\s\S]{0,200}405/.test(route), 'Q2: a remove or delete call is refused with 405')
const updates = route.match(/\.update\(\{[^}]*\}\)/g) || []
check(updates.length >= 4, `control: ${updates.length} update payloads read`)
check(updates.every(u => !/\b(pros|cons|review_title|overall_rating|company_name|reviewer_id|job_title)\b/.test(u)), 'no update payload names a word, rating or identity column')
check(updates.every(u => /\b(is_flagged|hidden_at)\b/.test(u)), 'every update touches only the flag or the hidden columns')
check(!/\.or\(`/.test(route), 'no search text is interpolated into a PostgREST filter')
check(!/send(Email|Mail)|resend|notifications'/.test(route), 'hiding sends no email and writes no notification')
const page = strip(readFileSync(join(process.cwd(), 'components/admin/console/ReviewsConsole.tsx'), 'utf8'))
check(/useAdminFetch/.test(page), 'control: the console is found')
check(!/\.from\(/.test(page), 'the console never touches the database directly')
check(!/0\.0/.test(page), 'no "0.0" anywhere in the console')
check(!/Reported by|reported it/i.test(page), 'Q3: nothing says a candidate or employer reported a review')
check(!/Remove Review|'remove'|"remove"/.test(page), 'Q2: no remove action in the console')
check(!/<textarea/i.test(page) && !/contentEditable/.test(page), 'the panel has no box to edit the words')
const csv = page.slice(page.indexOf('function downloadCsv'), page.indexOf('function Dropdown'))
check(csv.length > 100 && !/\bpreview\b|\bpros\b|\bcons\b|\.title\b/.test(csv), 'Export CSV carries no review words')

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
