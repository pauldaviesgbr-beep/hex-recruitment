// ADMIN REVIEWS (admin round 6, 11 Dec 2026): WHAT EACH REVIEW IS, AS PURE RULES.
//
// No database here: app/api/admin/reviews loads the rows, these decide what
// they mean, and scripts/prove-admin-reviews.ts feeds them rows and asserts
// each rule. ONE FUNCTION FOR A VIEW'S LIST AND ITS COUNT: `inView` decides
// membership, and the saved-view counts and the list both call it.
//
// Paul's answers of 11 Dec 2026 (round 6 corrections):
//   1  Empty card: "Candidates can review a company that has a live advert on
//      Thrive." The rule itself is unchanged.
//   2  No permanent delete from admin. Hide and restore replace it.
//   3  Flagged = Thrive's own "flag for later", with an optional note. Nothing
//      says a candidate or employer reported it.
//   5  Byline: "Posted {date} by a candidate · their description: {job title},
//      {current/former employee}", or just "Posted {date} by a candidate".
//   7  Test = the reviewer is a test account OR the company is a test
//      employer's (lib/adminTestAccounts).

export const REVIEW_VIEWS = ['all', 'flagged', 'published', 'hidden', 'test'] as const
export type ReviewView = typeof REVIEW_VIEWS[number]
export const REVIEW_VIEW_LABEL: Record<ReviewView, string> = {
  all: 'All', flagged: 'Flagged', published: 'Published', hidden: 'Hidden', test: 'Test accounts',
}
export const DEFAULT_REVIEW_VIEW: ReviewView = 'all'

export const HIDE_REASONS = ['personal_details', 'abusive', 'not_about_employer', 'spam', 'other'] as const
export type HideReason = typeof HIDE_REASONS[number]
export const HIDE_REASON_LABEL: Record<HideReason, string> = {
  personal_details: 'Personal details (names a person)',
  abusive: 'Abusive or threatening',
  not_about_employer: 'Not about the employer',
  spam: 'Spam',
  other: 'Other',
}
/** The short form used under a row: "Hidden · not about the employer". */
export const HIDE_REASON_SHORT: Record<HideReason, string> = {
  personal_details: 'personal details',
  abusive: 'abusive or threatening',
  not_about_employer: 'not about the employer',
  spam: 'spam',
  other: 'other',
}

export interface ReviewRow {
  id: string
  reviewer_id: string | null
  company_name: string
  employer_id: string | null
  overall_rating: number
  review_title: string | null
  pros: string | null
  cons: string | null
  job_title: string | null
  employment_status: string | null
  is_flagged: boolean | null
  hidden_at: string | null
  hidden_reason: string | null
  hidden_note: string | null
  hidden_by: string | null
  created_at: string
}

export type ReviewStatus = 'hidden' | 'flagged' | 'published'

/** Hidden wins over flagged: a hidden review is off every public page whatever its flag says. */
export function statusOf(r: Pick<ReviewRow, 'hidden_at' | 'is_flagged'>): ReviewStatus {
  if (r.hidden_at) return 'hidden'
  if (r.is_flagged) return 'flagged'
  return 'published'
}

/** THE rule for every saved view. Test reviews appear only under "Test accounts". */
export function inView(f: { status: ReviewStatus; test: boolean }, v: ReviewView): boolean {
  if (v === 'test') return f.test
  if (f.test) return false
  switch (v) {
    case 'all': return true
    case 'flagged': return f.status === 'flagged'
    case 'published': return f.status === 'published'
    case 'hidden': return f.status === 'hidden'
  }
}

/** Test (Q9): the reviewer is ours, or the company is one of our test employers'. */
export function isTestReview(r: Pick<ReviewRow, 'reviewer_id' | 'employer_id' | 'company_name'>, t: { has: (id: string | null | undefined) => boolean; companyHas: (name: string | null | undefined) => boolean }): boolean {
  return t.has(r.reviewer_id) || t.has(r.employer_id) || t.companyHas(r.company_name)
}

/**
 * The average a candidate could see: reviews that are NOT hidden (published or
 * flagged — a flag does not take a review off the public page), test reviews
 * left out. Null with no reviews: never "0.0".
 */
export function averageOf(rows: { overall_rating: number; status: ReviewStatus; test: boolean }[]): { avg: number | null; from: number } {
  const counted = rows.filter(r => !r.test && r.status !== 'hidden' && r.overall_rating >= 1 && r.overall_rating <= 5)
  if (!counted.length) return { avg: null, from: 0 }
  return { avg: counted.reduce((n, r) => n + r.overall_rating, 0) / counted.length, from: counted.length }
}

/** "3", "3.5", "4.3": one decimal at most, and no trailing ".0". */
export function formatAverage(x: number): string {
  const r = Math.round(x * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** The body of a review, pros then cons, as one string: what the preview is cut from. The title is shown separately. */
export function reviewText(r: Pick<ReviewRow, 'review_title' | 'pros' | 'cons'>): string {
  return [r.pros, r.cons].filter(Boolean).join(' ')
}

/** The list sends previews, never whole reviews. About 50 characters, ellipsised. */
export const PREVIEW_CHARS = 50
export function previewOf(text: string | null | undefined): string {
  const flat = (text || '').replace(/\s+/g, ' ').trim()
  if (flat.length <= PREVIEW_CHARS) return flat
  const cut = flat.slice(0, PREVIEW_CHARS)
  const sp = cut.lastIndexOf(' ')
  return (sp > PREVIEW_CHARS * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, '') + '…'
}

/** Q7: "{job title}, {current/former employee}", or null when they left it blank. */
export function descriptionOf(r: Pick<ReviewRow, 'job_title' | 'employment_status'>): string | null {
  const title = (r.job_title || '').trim()
  const status = r.employment_status === 'current' ? 'current employee' : r.employment_status === 'former' ? 'former employee' : ''
  const parts = [title, status].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

// ── filters ─────────────────────────────────────────────────────────────────

export const POSTED_LABEL: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
export interface ReviewFilters { q?: string | null; employer?: string | null; rating?: string | null; posted?: string | null }

function within(iso: string | null, bucket: string, now: Date): boolean {
  if (!iso) return false
  const days = (now.getTime() - Date.parse(iso)) / 86400000
  if (Number.isNaN(days)) return false
  if (bucket === 'older') return days > 90
  const n = parseInt(bucket)
  return n > 0 && days <= n
}

/** Search and chips, in code: nothing the person types reaches a query string. */
export function matchesFilters(r: Pick<ReviewRow, 'company_name' | 'overall_rating' | 'created_at' | 'review_title' | 'pros' | 'cons'>, flt: ReviewFilters, now: Date): boolean {
  const q = (flt.q || '').trim().toLowerCase()
  if (q && ![r.company_name, r.review_title, r.pros, r.cons].some(s => (s || '').toLowerCase().includes(q))) return false
  if (flt.employer && r.company_name !== flt.employer) return false
  if (flt.rating && String(r.overall_rating) !== flt.rating) return false
  if (flt.posted && !within(r.created_at, flt.posted, now)) return false
  return true
}
