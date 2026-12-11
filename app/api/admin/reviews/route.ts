import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { fetchAll } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import {
  REVIEW_VIEWS, DEFAULT_REVIEW_VIEW, HIDE_REASONS, statusOf, inView, isTestReview, averageOf,
  matchesFilters, previewOf, reviewText, descriptionOf,
  type ReviewView, type ReviewRow, type ReviewStatus,
} from '@/lib/adminReviews'

export const dynamic = 'force-dynamic'

// ADMIN REVIEWS (admin round 6, 11 Dec 2026) — ONE PASS FOR THE LIST AND ITS
// COUNTS; FIVE NARROW WRITES.
//
// ADMIN NEVER CHANGES A REVIEW'S WORDS AND NEVER DELETES ONE (Paul, Q2). The
// writes below touch only is_flagged and the four hidden_* columns, and every
// one of them adds a row to review_moderation_events, the history. The old
// "remove" action is gone: a call to it is refused (scripts/prove-admin-reviews
// asserts this file never deletes a review and never names a word column in a
// write).
//
// HIDING TAKES A REVIEW OFF EVERY PUBLIC PAGE AT ONCE because every public read
// is a browser query under the SELECT policy, which drops hidden_at is not null
// (migration: admin round 6). No average is stored anywhere. HIDING NOTIFIES
// NOBODY: nothing here sends an email or writes a notification.
//
// THE LIST SENDS PREVIEWS, NEVER WHOLE REVIEWS. Full text leaves this route
// only for one review, when the panel asks for it.

const PER_PAGE = 25
type Db = ReturnType<typeof createAdminClient>

const COLS = 'id, reviewer_id, company_name, employer_id, overall_rating, review_title, pros, cons, job_title, employment_status, ' +
  'is_flagged, hidden_at, hidden_reason, hidden_note, hidden_by, created_at'

interface Event { id: string; review_id: string; action: 'flag' | 'keep' | 'hide' | 'restore'; reason: string | null; note: string | null; actor_id: string | null; at: string }

async function load(db: Db) {
  const [test, reviews, events] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<ReviewRow>(db, 'company_reviews', COLS),
    fetchAll<Event>(db, 'review_moderation_events', 'id, review_id, action, reason, note, actor_id, at'),
  ])
  const byReview = new Map<string, Event[]>()
  for (const e of events) { const a = byReview.get(e.review_id); if (a) a.push(e); else byReview.set(e.review_id, [e]) }
  byReview.forEach(a => a.sort((x, y) => x.at.localeCompare(y.at) || x.id.localeCompare(y.id)))
  const facts = new Map<string, { status: ReviewStatus; test: boolean }>()
  for (const r of reviews) facts.set(r.id, { status: statusOf(r), test: isTestReview(r, test) })
  return { reviews, byReview, facts }
}
type Loaded = Awaited<ReturnType<typeof load>>

/** The flag that is in force: the newest 'flag' event after the last 'keep'. */
function currentFlag(evs: Event[] | undefined): Event | null {
  let flag: Event | null = null
  for (const e of evs || []) { if (e.action === 'flag') flag = e; else if (e.action === 'keep') flag = null }
  return flag
}

function toRow(r: ReviewRow, L: Loaded) {
  const f = L.facts.get(r.id)!
  const flag = f.status === 'flagged' ? currentFlag(L.byReview.get(r.id)) : null
  return {
    id: r.id,
    company: r.company_name,
    rating: r.overall_rating,
    title: r.review_title || null,
    preview: previewOf(reviewText(r)),
    status: f.status,
    test: f.test,
    flagNote: flag?.note || null,
    hiddenReason: f.status === 'hidden' ? r.hidden_reason : null,
    hiddenNote: f.status === 'hidden' ? r.hidden_note : null,
    hiddenAt: r.hidden_at,
    postedAt: r.created_at,
    reviewerId: r.reviewer_id,
  }
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient(token)
  const id = sp.get('reviewId')
  if (id) return detail(db, id)

  try {
    const L = await load(db)
    const now = new Date()
    const asked = sp.get('view') || DEFAULT_REVIEW_VIEW
    const view = ((REVIEW_VIEWS as readonly string[]).includes(asked) ? asked : DEFAULT_REVIEW_VIEW) as ReviewView
    const counts = Object.fromEntries(REVIEW_VIEWS.map(v => [v, L.reviews.filter(r => inView(L.facts.get(r.id)!, v)).length])) as Record<ReviewView, number>
    const average = averageOf(L.reviews.map(r => ({ overall_rating: r.overall_rating, ...L.facts.get(r.id)! })))

    const flt = { q: sp.get('q'), employer: sp.get('employer'), rating: sp.get('rating'), posted: sp.get('posted') }
    const inThisView = L.reviews.filter(r => inView(L.facts.get(r.id)!, view))
    const rows = inThisView.filter(r => matchesFilters(r, flt, now))

    const sort = sp.get('sort') || 'posted'
    const dir = sp.get('dir') === 'asc' ? 1 : sp.get('dir') === 'desc' ? -1 : (sort === 'employer' ? 1 : -1)
    const key = (r: ReviewRow): string | number =>
      sort === 'employer' ? r.company_name.toLowerCase() : sort === 'rating' ? r.overall_rating : r.created_at
    rows.sort((a, b) => {
      const ka = key(a), kb = key(b)
      const cmp = typeof ka === 'number' && typeof kb === 'number' ? ka - kb : String(ka).localeCompare(String(kb))
      return cmp * dir || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)
    })

    const tally = new Map<string, number>()
    inThisView.forEach(r => tally.set(r.company_name, (tally.get(r.company_name) || 0) + 1))

    const all = sp.get('all') === '1'
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
    const shown = Math.min(page, totalPages)
    return NextResponse.json({
      view,
      rows: (all ? rows : rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)).map(r => toRow(r, L)),
      total: rows.length,
      page: shown,
      totalPages,
      perPage: PER_PAGE,
      counts,
      everyReview: L.reviews.length,
      // Null with no reviews: the page shows no average at all, never "0.0".
      average: { value: average.avg, from: average.from },
      options: { employers: Array.from(tally.entries()).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([k]) => k) },
    })
  } catch (e: any) {
    console.error('[admin/reviews]', e?.message)
    return NextResponse.json({ error: 'The reviews could not be read' }, { status: 500 })
  }
}

/** One review for the panel: the full words, untouched, its flag and its history. */
async function detail(db: Db, id: string) {
  try {
    const L = await load(db)
    const r = L.reviews.find(x => x.id === id)
    if (!r) return NextResponse.json({ error: 'Review not found' }, { status: 404 })
    const evs = L.byReview.get(r.id) || []
    const flag = L.facts.get(r.id)!.status === 'flagged' ? currentFlag(evs) : null

    // Who did each admin action: the admin's email, read from auth by id.
    const actorIds = Array.from(new Set([...evs.map(e => e.actor_id), r.hidden_by].filter(Boolean) as string[]))
    const email = new Map<string, string>()
    for (const a of actorIds) {
      const { data } = await db.auth.admin.getUserById(a)
      if (data?.user?.email) email.set(a, data.user.email)
    }

    // Open employer: the Thrive account that owns this company, if exactly one does.
    let employerAccountId: string | null = r.employer_id
    if (!employerAccountId) {
      const { data, error } = await db.from('employer_profiles').select('user_id').ilike('company_name', r.company_name.replace(/[%_\\]/g, m => `\\${m}`))
      if (error) throw error
      if ((data || []).length === 1) employerAccountId = data![0].user_id
    }

    return NextResponse.json({
      review: {
        ...toRow(r, L),
        pros: r.pros,
        cons: r.cons,
        description: descriptionOf(r),
        hiddenBy: r.hidden_by ? email.get(r.hidden_by) || null : null,
        employerAccountId,
      },
      flag: flag ? { note: flag.note, at: flag.at, by: flag.actor_id ? email.get(flag.actor_id) || null : null } : null,
      history: evs.map(e => ({ id: e.id, action: e.action, reason: e.reason, note: e.note, at: e.at, by: e.actor_id ? email.get(e.actor_id) || null : null })),
    })
  } catch (e: any) {
    console.error('[admin/reviews detail]', e?.message)
    return NextResponse.json({ error: 'The review could not be read' }, { status: 500 })
  }
}

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })
const isUuid = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)

export async function POST(req: Request) {
  const { authorized, token, userId } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const body = await req.json().catch(() => null)
  if (!body) return bad('No request body')
  const db = createAdminClient(token)
  const reviewId = body.reviewId
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : ''

  // The history row. The change itself has already landed when this runs, so a
  // failure here is reported as exactly that, never as "nothing changed".
  const record = async (action: Event['action'], reason: string | null, n: string | null) => {
    const { error } = await db.from('review_moderation_events').insert({ review_id: reviewId, action, reason, note: n || null, actor_id: userId || null })
    if (error) {
      console.error('[admin/reviews history]', error.message)
      return NextResponse.json({ error: 'The change was saved, but its line in the history wasn’t. Check the review before trying again.' }, { status: 500 })
    }
    return null
  }

  try {
    switch (body.action) {
      case 'remove':
      case 'delete':
        // Q2: reviews are never deleted from admin. Hide replaces it.
        return bad('Reviews can’t be deleted from admin. Hide it instead; the words are kept and it can be restored.', 405)

      case 'flag': {
        if (!isUuid(reviewId)) return bad('No review chosen')
        const { data, error } = await db.from('company_reviews').update({ is_flagged: true })
          .eq('id', reviewId).is('hidden_at', null).eq('is_flagged', false).select('id')
        if (error) throw error
        if (!data?.length) return bad('That review is already flagged or hidden, so nothing was changed.', 409)
        return (await record('flag', null, note)) || NextResponse.json({ flagged: 1 })
      }
      case 'keep': {
        if (!isUuid(reviewId)) return bad('No review chosen')
        const { data, error } = await db.from('company_reviews').update({ is_flagged: false })
          .eq('id', reviewId).eq('is_flagged', true).select('id')
        if (error) throw error
        if (!data?.length) return bad('That review isn’t flagged, so nothing was changed.', 409)
        return (await record('keep', null, null)) || NextResponse.json({ kept: 1 })
      }
      case 'hide': {
        if (!isUuid(reviewId)) return bad('No review chosen')
        if (!(HIDE_REASONS as readonly string[]).includes(body.reason)) return bad('Choose a reason')
        if (body.reason === 'other' && !note) return bad('Add a short note for “Other”')
        const hiddenAt = new Date().toISOString()
        const { data, error } = await db.from('company_reviews')
          .update({ hidden_at: hiddenAt, hidden_reason: body.reason, hidden_note: body.reason === 'other' ? note : null, hidden_by: userId || null })
          .eq('id', reviewId).is('hidden_at', null).select('id, hidden_at')
        if (error) throw error
        if (!data?.length) return bad('That review is already hidden, so nothing was changed.', 409)
        // Undo sends this exact time back, so only THIS hide can be undone.
        return (await record('hide', body.reason, body.reason === 'other' ? note : null)) || NextResponse.json({ hidden: 1, hiddenAt: data[0].hidden_at })
      }
      case 'undo_hide':
      case 'restore': {
        if (!isUuid(reviewId)) return bad('No review chosen')
        let q = db.from('company_reviews').update({ hidden_at: null, hidden_reason: null, hidden_note: null, hidden_by: null })
          .eq('id', reviewId).not('hidden_at', 'is', null)
        // The 10-second Undo puts back only the hide it followed; a later change wins.
        if (body.action === 'undo_hide') {
          if (typeof body.hiddenAt !== 'string') return bad('Nothing to undo')
          q = q.eq('hidden_at', body.hiddenAt)
        }
        const { data, error } = await q.select('id')
        if (error) throw error
        if (!data?.length) return bad(body.action === 'undo_hide' ? 'That review has changed since, so nothing was undone.' : 'That review isn’t hidden, so nothing was changed.', 409)
        return (await record('restore', body.action === 'undo_hide' ? 'undo' : null, null)) || NextResponse.json({ restored: 1 })
      }
      default:
        return bad(`Unknown action: ${body.action}`)
    }
  } catch (e: any) {
    console.error('[admin/reviews action]', e?.message)
    return NextResponse.json({ error: 'The action failed. Nothing was confirmed as changed.' }, { status: 500 })
  }
}
