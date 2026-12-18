import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email'
import { generateDigestUnsubscribeToken } from '@/lib/jobDigestToken'
import { normalisePrefs } from '@/lib/notificationPrefs'
import { appLaunchEmail } from '@/emails/app-launch'

// "THRIVE IS NOW ON IPHONE" — ONE EMAIL, ONCE, TO EXISTING CANDIDATES.
//
// Not on any schedule. Reached only by POST with the CRON_SECRET bearer, like
// the roles roundup, because the unsubscribe links are signed with
// FOUNDING_APPROVAL_SECRET and that lives on the server, not on a laptop.
//
//   { mode: 'dry-run' }                         counts, sends nothing, no addresses
//   { mode: 'test' }                            ONE copy to Paul only
//   { mode: 'send', confirm: 'SEND-APP-LAUNCH', limit?: 40 }
//
// The real send is Paul's go, every time (CLAUDE.md), and needs the confirm
// string as well as the secret.
//
// WHO GETS IT. A real candidate (is_test is not true — never an email pattern),
// with an email address, whose sign-in email is confirmed, and who has NOT
// switched off job emails (notification_preferences.email.job_digest, the same
// opt-out the digest and the roundup honour). One email per address.
//
// IN BATCHES, AND SAFE TO REPEAT. Each call sends at most `limit` (default 40,
// about 25 seconds) and skips anyone email_log already records as sent this
// type, so the send is "call it until remaining is 0", and a call that dies
// part way resumes rather than mailing anybody twice.
//
// THE UNSUBSCRIBE LINK is the digest one-click opt-out: it switches off
// job_digest, which also stops the weekly roundup. The footer says "stop job
// emails like this", which is what it does.

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://thrivecareer.co.uk'

const EMAIL_TYPE = 'app_launch'
const CONFIRM = 'SEND-APP-LAUNCH'
const TEST_TO = 'pauldavies.gbr@gmail.com'
const ZERO_USER = '00000000-0000-0000-0000-000000000000'
const DEFAULT_LIMIT = 40
const MAX_LIMIT = 60

const unsubFor = (userId: string) =>
  `${BASE_URL}/api/candidate/digest-unsubscribe?token=${generateDigestUnsubscribeToken(userId)}`

type Skip = 'test' | 'no-email' | 'unconfirmed' | 'opted-out' | 'duplicate-address' | 'already-sent'

async function audience(supabase: SupabaseClient) {
  const rows: any[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('candidate_profiles')
      .select('user_id, email, full_name, is_test, notification_preferences')
      .range(from, from + 999)
    if (error) throw new Error(`candidate_profiles: ${error.message}`)
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }

  const confirmed = new Set<string>()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(`listUsers: ${error.message}`)
    for (const u of data.users) if (u.email_confirmed_at) confirmed.add(u.id)
    if (data.users.length < 200) break
  }

  const already = new Set<string>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('email_log').select('recipient').eq('email_type', EMAIL_TYPE).eq('success', true)
      .range(from, from + 999)
    if (error) throw new Error(`email_log: ${error.message}`)
    for (const r of (data || []) as any[]) already.add(String(r.recipient).toLowerCase())
    if (!data || data.length < 1000) break
  }

  const skipped: Record<Skip, number> = {
    test: 0, 'no-email': 0, unconfirmed: 0, 'opted-out': 0, 'duplicate-address': 0, 'already-sent': 0,
  }
  const seen = new Set<string>()
  const todo: { userId: string; email: string; name: string | null }[] = []
  for (const r of rows) {
    if (r.is_test === true) { skipped.test++; continue }
    const email = String(r.email || '').trim().toLowerCase()
    if (!email) { skipped['no-email']++; continue }
    if (!confirmed.has(r.user_id)) { skipped.unconfirmed++; continue }
    const prefs: any = normalisePrefs('employee', r.notification_preferences)
    if (!prefs.email.job_digest) { skipped['opted-out']++; continue }
    if (seen.has(email)) { skipped['duplicate-address']++; continue }
    seen.add(email)
    if (already.has(email)) { skipped['already-sent']++; continue }
    todo.push({ userId: r.user_id, email, name: r.full_name })
  }

  const accounted = todo.length + Object.values(skipped).reduce((a, b) => a + b, 0)
  if (accounted !== rows.length) {
    throw new Error(`COUNT MISMATCH: ${accounted} accounted for, ${rows.length} profiles`)
  }
  return { profiles: rows.length, todo, skipped }
}

export async function POST(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  const body = await req.json().catch(() => ({} as any))
  const mode = body?.mode === 'send' || body?.mode === 'test' ? body.mode : 'dry-run'
  if (mode === 'send' && body?.confirm !== CONFIRM) {
    return NextResponse.json(
      { error: `mode 'send' also requires confirm:'${CONFIRM}' — refusing to mail real candidates without it` },
      { status: 400 },
    )
  }

  const supabase = createClient(supabaseUrl, supabaseKey)

  // Live roles, counted now. A failed count drops the number, never guesses it.
  const { count, error: countErr } = await supabase
    .from('jobs').select('id', { count: 'exact', head: true }).eq('status', 'active')
  const liveRoles = countErr ? null : count ?? null

  if (mode === 'test') {
    const unsub = unsubFor(ZERO_USER) // cannot opt anybody out
    const { subject, html } = appLaunchEmail({ candidateName: 'Paul Davies', liveRoles, unsubscribeUrl: unsub })
    const stamp = new Date().toISOString().slice(11, 19)
    const r = await sendEmail(TEST_TO, `${subject} [test ${stamp}Z]`, html, undefined, undefined,
      { unsubscribeUrl: unsub, emailType: `${EMAIL_TYPE}_test` })
    return NextResponse.json({ mode, sentTo: 'Paul only', success: r.success, error: r.error ?? null, liveRoles })
  }

  let plan
  try {
    plan = await audience(supabase)
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'audience failed' }, { status: 500 })
  }

  if (mode === 'dry-run') {
    return NextResponse.json({
      mode, profiles: plan.profiles, wouldSend: plan.todo.length, skipped: plan.skipped, liveRoles,
    })
  }

  const limit = Math.min(Math.max(Number(body?.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT)
  const batch = plan.todo.slice(0, limit)
  let sent = 0, failed = 0
  for (const p of batch) {
    const unsub = unsubFor(p.userId)
    const { subject, html } = appLaunchEmail({ candidateName: p.name, liveRoles, unsubscribeUrl: unsub })
    const r = await sendEmail(p.email, subject, html, undefined, undefined, { unsubscribeUrl: unsub, emailType: EMAIL_TYPE })
    if (r.success) sent++; else failed++
    await new Promise(res => setTimeout(res, 600)) // stay under Resend's rate limit
  }

  return NextResponse.json({
    mode, sent, failed, remaining: plan.todo.length - sent, skipped: plan.skipped, liveRoles,
  })
}
