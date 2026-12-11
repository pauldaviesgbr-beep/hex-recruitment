// POST /api/reviews/respond — the employer's public reply to a review of them.
//
// WHY A ROUTE. The reply used to be a browser UPDATE of company_reviews. The
// table's update rule only lets the REVIEWER change a review, so the employer's
// write matched no row and PostgREST answered success: "Respond to this review"
// cleared its box and saved nothing. Opening the column to employers instead
// would have meant a second update policy, so this writes with the server key
// after checking the caller owns the company, and touches only the two reply
// columns. The reviewer can no longer write them at all (column grants,
// supabase/migrations/20261211080922_reviews_update_own_words_only.sql).
//
// WHO IS THE OWNER. The same rule the company page uses to show the Respond
// button: the caller owns an employer_profiles row whose company name is the
// review's company name (compared case-insensitively, exactly, not as a LIKE),
// or the review names the caller as its employer_id.
//
// ONCE. The page offers Respond only while there is no reply, so the route
// refuses a second one (409) rather than silently overwriting it.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

const MAX_LEN = 2000

export async function POST(req: NextRequest) {
  const header = req.headers.get('authorization') || ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return NextResponse.json({ error: 'signed_out' }, { status: 401 })

  let userId: string | null = null
  try {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } })
    const { data } = await anon.auth.getUser(token)
    userId = data.user?.id ?? null
  } catch {
    // No binding: an auth error can carry the token.
  }
  if (!userId) return NextResponse.json({ error: 'signed_out' }, { status: 401 })

  let reviewId = ''
  let text = ''
  try {
    const body = await req.json()
    reviewId = String(body?.reviewId || '')
    text = String(body?.text || '').trim()
  } catch {}
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) return NextResponse.json({ error: 'bad_request' }, { status: 400 })
  if (!text) return NextResponse.json({ error: 'empty' }, { status: 400 })
  if (text.length > MAX_LEN) return NextResponse.json({ error: 'too_long', max: MAX_LEN }, { status: 400 })

  const db = getSupabaseAdmin()
  const { data: review, error: readErr } = await db
    .from('company_reviews')
    .select('id, company_name, employer_id, employer_response')
    .eq('id', reviewId)
    .maybeSingle()
  if (readErr) return NextResponse.json({ error: 'failed' }, { status: 500 })
  if (!review) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  let owner = review.employer_id === userId
  if (!owner) {
    const { data: profiles, error: pErr } = await db
      .from('employer_profiles')
      .select('company_name')
      .eq('user_id', userId)
    if (pErr) return NextResponse.json({ error: 'failed' }, { status: 500 })
    const target = String(review.company_name || '').trim().toLowerCase()
    owner = (profiles || []).some(p => String(p.company_name || '').trim().toLowerCase() === target && target !== '')
  }
  if (!owner) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  if (review.employer_response) return NextResponse.json({ error: 'already_responded' }, { status: 409 })

  const { data: saved, error: writeErr } = await db
    .from('company_reviews')
    .update({ employer_response: text, employer_response_at: new Date().toISOString() })
    .eq('id', reviewId)
    .is('employer_response', null)
    .select('id, employer_response, employer_response_at')
    .maybeSingle()
  if (writeErr) return NextResponse.json({ error: 'failed' }, { status: 500 })
  // A null here means a reply landed between the read and the write.
  if (!saved) return NextResponse.json({ error: 'already_responded' }, { status: 409 })

  return NextResponse.json({ ok: true, employerResponse: saved.employer_response, employerResponseAt: saved.employer_response_at })
}
