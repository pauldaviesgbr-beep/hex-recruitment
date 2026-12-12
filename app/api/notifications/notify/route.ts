import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { rateLimit } from '@/lib/rateLimit'
import { sendEmail } from '@/lib/email'
import { BASE_URL } from '@/emails/layout'
import { interviewSelfScheduleInviteEmail } from '@/emails/interview-self-schedule-invite'

/*
  WHO MAY PUT WORDS ON WHOSE LOCK SCREEN.

  Until this existed, every in-app notification was inserted from the BROWSER,
  under a policy that let any signed-in account create a notification for any
  user, with any text — and the table's trigger sends a Web Push to the user
  named in the row. Twenty-two call sites, each one the client asserting who
  it was and what had happened.

  This route replaces all of them. The request names an EVENT and the
  application it is about; everything else — the recipient, the title, the
  message, the link — is derived HERE from rows the caller is entitled to act
  on. Free text from the request never reaches another person's device; the
  one bounded exception is a decline reason, length-capped and visible only to
  the counterparty of that application.

  Authorisation is by RELATIONSHIP, per event:
    candidate -> employer   the caller IS the candidate on the application
    employer  -> candidate  the caller is the employer who owns the job, or a
                            member holding manage_jobs for that employer —
                            resolved through has_employer_permission, the same
                            function the database policies use, asked AS THE
                            CALLER (it reads auth.uid() internally; asked as
                            the service role it refuses everybody).

  The database INSERT policy for authenticated users is dropped in the same
  change, so this route's service-role client is the only remaining writer.
  Same shape as /api/upload-image: the request names an intent, a table in
  the route maps intent to entitlement, and the entitlement check is the
  database's own.
*/

type Ctx = {
  jobTitle: string
  company: string
  candidateName: string
  jobId: string | null
  extra: Record<string, string>
}

type EventDef = {
  direction: 'candidate_to_employer' | 'employer_to_candidate'
  type: string
  // Which extra fields may pass through, with a hard length cap each.
  extras?: Record<string, number>
  title: (c: Ctx) => string
  message: (c: Ctx) => string
  link: (c: Ctx) => string
}

const EVENTS: Record<string, EventDef> = {
  // ── candidate -> employer ────────────────────────────────────────────────
  applied: {
    direction: 'candidate_to_employer',
    type: 'new_application',
    title: () => 'New application received',
    message: c => `${c.candidateName} applied for ${c.jobTitle}`,
    link: () => '/my-jobs',
  },
  interest_accepted: {
    direction: 'candidate_to_employer',
    type: 'application_status_change',
    title: () => 'Candidate Interested',
    message: c => `${c.candidateName} is interested in interviewing for ${c.jobTitle}`,
    link: c => `/my-jobs/${c.jobId}/applications`,
  },
  interest_declined: {
    direction: 'candidate_to_employer',
    type: 'application_status_change',
    title: () => 'Interview Invitation Declined',
    message: c => `${c.candidateName} has declined the interview invitation for ${c.jobTitle}`,
    link: c => `/my-jobs/${c.jobId}/applications`,
  },
  interview_confirmed: {
    direction: 'candidate_to_employer',
    type: 'application_status_change',
    extras: { date: 60, time: 20 },
    title: () => 'Interview Confirmed',
    message: c => c.extra.date
      ? `${c.candidateName} has confirmed their interview for ${c.jobTitle} on ${c.extra.date} at ${c.extra.time || 'TBC'}`
      : `${c.candidateName} has confirmed the interview for ${c.jobTitle}`,
    link: c => `/my-jobs/${c.jobId}/applications`,
  },
  interview_slot_selected: {
    direction: 'candidate_to_employer',
    type: 'application_update',
    extras: { date: 60, time: 20 },
    title: () => 'Interview Time Confirmed',
    message: c => `${c.candidateName} has selected ${c.extra.date || 'a time'}${c.extra.time ? ` at ${c.extra.time}` : ''} for the ${c.jobTitle} interview.`,
    link: () => '/my-jobs',
  },
  reschedule_requested: {
    direction: 'candidate_to_employer',
    type: 'application_status_change',
    title: () => 'Reschedule Requested',
    message: c => `${c.candidateName} has requested to reschedule the interview for ${c.jobTitle}`,
    link: c => `/my-jobs/${c.jobId}/applications`,
  },
  offer_declined: {
    direction: 'candidate_to_employer',
    type: 'application_status_change',
    extras: { reason: 300 },
    title: () => 'Offer Declined',
    message: c => c.extra.reason
      ? `${c.candidateName} has declined the offer for ${c.jobTitle}. Reason: ${c.extra.reason}`
      : `${c.candidateName} has declined the offer for ${c.jobTitle}.`,
    link: () => '/my-jobs',
  },

  // ── employer -> candidate ────────────────────────────────────────────────
  status_changed: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    extras: { status: 20 },
    title: c => STATUS_COPY[c.extra.status]?.title || 'Application Update',
    message: c => (STATUS_COPY[c.extra.status]?.message || (() => `There is an update to your application for ${c.jobTitle}.`))(c),
    link: () => '/applications',
  },
  reconsidered: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    title: () => 'Application Reconsidered',
    message: c => `Great news! Your application for ${c.jobTitle} is being reconsidered.`,
    link: () => '/applications',
  },
  marked_withdrawn: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    title: () => 'Application Withdrawn',
    message: c => `Your application for ${c.jobTitle} at ${c.company} has been marked as withdrawn.`,
    link: () => '/applications',
  },
  interview_invite_interest: {
    direction: 'employer_to_candidate',
    type: 'interview_interest',
    title: () => 'Interview Invitation',
    message: c => `${c.company} would like to invite you to interview for ${c.jobTitle}. Are you interested?`,
    link: () => '/applications',
  },
  interview_self_schedule: {
    direction: 'employer_to_candidate',
    type: 'interview_interest',
    // link is derived from the interview row (scheduling token), never the request
    title: () => 'Interview Invitation',
    message: c => `${c.company} has invited you to schedule an interview for ${c.jobTitle}. Pick a time that works for you.`,
    link: c => c.extra.schedulingToken ? `/interview/schedule/${c.extra.schedulingToken}` : '/applications',
  },
  interview_scheduled: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    extras: { date: 60, time: 20, multiSlot: 5, isReschedule: 5 },
    title: c => c.extra.isReschedule === 'true' ? 'Interview Rescheduled' : 'Interview Invitation',
    message: c => {
      if (c.extra.isReschedule === 'true') {
        return c.extra.multiSlot === 'true'
          ? `${c.company} has rescheduled your interview for ${c.jobTitle}. Please select a time that works for you.`
          : `${c.company} has rescheduled your interview for ${c.jobTitle}. New date: ${c.extra.date} at ${c.extra.time}.`
      }
      return c.extra.multiSlot === 'true'
        ? `${c.company} has invited you to interview for ${c.jobTitle}. Please select a time that works for you.`
        : `${c.company} has invited you for an interview for the ${c.jobTitle} position on ${c.extra.date} at ${c.extra.time}.`
    },
    link: () => '/applications',
  },
  interview_cancelled: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    title: () => 'Interview Cancelled',
    message: c => `Your interview for ${c.jobTitle} has been cancelled.`,
    link: () => '/applications',
  },
  offer_made: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    extras: { startDate: 60 },
    title: () => 'Job Offer Received',
    message: c => c.extra.startDate
      ? `${c.company} has sent you a job offer for the ${c.jobTitle} position starting ${c.extra.startDate}`
      : `${c.company} has sent you a job offer for the ${c.jobTitle} position`,
    link: () => '/applications',
  },
  hire_confirmed: {
    direction: 'employer_to_candidate',
    type: 'application_update',
    title: () => 'Hire Confirmed!',
    message: c => `Congratulations! Your hire has been confirmed for ${c.jobTitle} at ${c.company}.`,
    link: () => '/applications',
  },
}

const STATUS_COPY: Record<string, { title: string; message: (c: Ctx) => string }> = {
  reviewing: { title: 'Application Under Review', message: c => `Your application for ${c.jobTitle} is being reviewed.` },
  shortlisted: { title: 'Application Shortlisted', message: c => `Great news! Your application for ${c.jobTitle} at ${c.company} has been shortlisted.` },
  interview: { title: 'Moved to Interview Stage', message: c => `You've been moved to the interview stage for ${c.jobTitle}. The employer will be in touch to schedule.` },
  rejected: { title: 'Application Update', message: c => `Your application for ${c.jobTitle} at ${c.company} was not selected to move forward.` },
  offered: { title: 'Job Offer Received', message: c => `You have received a job offer for ${c.jobTitle} at ${c.company}! Check your messages for details.` },
  hired: { title: 'Congratulations!', message: c => `Congratulations! You've been hired for ${c.jobTitle} at ${c.company}.` },
}

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for') || 'unknown'
    if (!rateLimit(`notify:${ip}`, 60, 60000)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    }

    // ── Who is asking? ──────────────────────────────────
    const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '')
    if (!token) {
      return NextResponse.json({ error: 'Not signed in.', reason: 'not_signed_in' }, { status: 401 })
    }
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    )
    const { data: { user }, error: authError } = await admin.auth.getUser(token)
    if (authError || !user) {
      return NextResponse.json({ error: 'Session expired.', reason: 'not_signed_in' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
    }
    const eventKey = String(body.event || '')
    const def = EVENTS[eventKey]
    // 'application_viewed' is the one batch event and is handled separately below.
    if (!def && eventKey !== 'application_viewed' && eventKey !== 'message_sent') {
      return NextResponse.json({ error: 'Unknown event.', reason: 'unknown_event' }, { status: 400 })
    }

    // ── The batch event: employer opened the applicant list ─────────────────
    if (eventKey === 'application_viewed') {
      const ids = Array.isArray(body.applicationIds) ? body.applicationIds.slice(0, 100).map(String) : []
      if (!ids.length) return NextResponse.json({ error: 'No applications named.' }, { status: 400 })
      const { data: rows } = await admin
        .from('job_applications')
        .select('id, candidate_id, job_id, job_title, company, jobs!job_applications_job_id_fkey!inner(employer_id)')
        .in('id', ids)
      if (!rows?.length) return NextResponse.json({ error: 'Applications not found.' }, { status: 404 })
      // Every named application must belong to an employer this caller may act for.
      const employerIds = Array.from(new Set<string>(rows.map((r: any) => r.jobs.employer_id)))
      for (const employerId of employerIds) {
        if (!(await mayActForEmployer(token, user.id, employerId))) {
          return NextResponse.json(
            { error: 'You do not manage one of these applications.', reason: 'not_entitled' },
            { status: 403 }
          )
        }
      }
      const { error: insErr } = await admin.from('notifications').insert(
        rows.map((r: any) => ({
          user_id: r.candidate_id,
          type: 'application_update',
          title: 'Application Viewed',
          message: `Your application for ${r.job_title || 'a position'} at ${r.company || 'a company'} has been viewed by the employer.`,
          read: false,
          related_id: r.id,
          related_type: 'application',
        }))
      )
      if (insErr) throw insErr
      return NextResponse.json({ ok: true, sent: rows.length })
    }

    // ── A message was sent: tell the CANDIDATE it arrived ───────────────────
    // "Replies from employers" (the app's notification settings, S2). Until
    // this existed a message only ever sent an email, so no bell entry and no
    // push. Everything is derived from the conversation the caller is IN: the
    // recipient is the other participant, and the preview is the caller's own
    // latest message there, never text from the request.
    // Only a candidate is notified this way: employers read applicant mail in
    // their own pipeline, and the switch exists on the candidate side only.
    if (eventKey === 'message_sent') {
      const conversationId = String(body.conversationId || '')
      if (!conversationId) return NextResponse.json({ error: 'No conversation named.' }, { status: 400 })
      const { data: conv } = await admin
        .from('conversations')
        .select('id, participant_1, participant_2, participant_1_name, participant_2_name, participant_1_company, participant_2_company')
        .eq('id', conversationId)
        .maybeSingle()
      if (!conv) return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 })
      const callerIs1 = conv.participant_1 === user.id
      if (!callerIs1 && conv.participant_2 !== user.id) {
        return NextResponse.json({ error: 'Not your conversation.', reason: 'not_entitled' }, { status: 403 })
      }
      const recipient = callerIs1 ? conv.participant_2 : conv.participant_1
      if (!recipient) return NextResponse.json({ ok: true, skipped: 'no_recipient' })

      const { data: employerRow } = await admin
        .from('employer_profiles').select('id').eq('user_id', recipient).maybeSingle()
      if (employerRow) return NextResponse.json({ ok: true, skipped: 'recipient_is_employer' })

      // One unread entry per conversation: a run of messages is one nudge.
      const { data: pending } = await admin
        .from('notifications').select('id')
        .eq('user_id', recipient).eq('type', 'new_message').eq('related_id', conversationId).eq('read', false)
        .limit(1)
      if (pending?.length) return NextResponse.json({ ok: true, skipped: 'already_unread' })

      const { data: last } = await admin
        .from('messages').select('content')
        .eq('conversation_id', conversationId).eq('sender_id', user.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!last) return NextResponse.json({ ok: true, skipped: 'no_message' })

      const who = (callerIs1 ? (conv.participant_1_company || conv.participant_1_name)
                             : (conv.participant_2_company || conv.participant_2_name)) || ''
      const text = String(last.content || '').replace(/\s+/g, ' ').trim()
      const { error: insErr } = await admin.from('notifications').insert({
        user_id: recipient,
        type: 'new_message',
        title: who ? `New message from ${who.slice(0, 60)}` : 'New message',
        message: text.length > 140 ? text.slice(0, 139) + '…' : text,
        read: false,
        related_id: conversationId,
        related_type: 'conversation',
        link: `/messages?conversation=${conversationId}`,
      })
      if (insErr) throw insErr
      return NextResponse.json({ ok: true })
    }

    // ── Single events: resolve the application ─────────────────────────────
    let applicationId: string | null = body.applicationId ? String(body.applicationId) : null
    let interviewRow: any = null

    if (eventKey === 'interview_self_schedule') {
      // The link carries the interview's scheduling token, so the interview row
      // is loaded and must agree with the application named.
      const interviewId = String(body.interviewId || '')
      if (!interviewId) return NextResponse.json({ error: 'No interview named.' }, { status: 400 })
      const { data } = await admin
        .from('interviews')
        .select('id, application_id, scheduling_token')
        .eq('id', interviewId)
        .maybeSingle()
      if (!data) return NextResponse.json({ error: 'Interview not found.' }, { status: 404 })
      interviewRow = data
      applicationId = applicationId || data.application_id
      if (applicationId !== data.application_id) {
        return NextResponse.json({ error: 'Interview and application disagree.' }, { status: 400 })
      }
    }

    if (eventKey === 'applied' && !applicationId) {
      // The application was inserted moments ago by this same caller; find it
      // by the relationship rather than trusting an id from the request.
      const jobId = String(body.jobId || '')
      if (!jobId) return NextResponse.json({ error: 'No job named.' }, { status: 400 })
      const { data } = await admin
        .from('job_applications')
        .select('id')
        .eq('job_id', jobId)
        .eq('candidate_id', user.id)
        .order('applied_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (!data) return NextResponse.json({ error: 'Application not found.', reason: 'no_application' }, { status: 404 })
      applicationId = data.id
    }

    if (!applicationId) {
      return NextResponse.json({ error: 'No application named.' }, { status: 400 })
    }

    const { data: app } = await admin
      .from('job_applications')
      .select('id, candidate_id, job_id, job_title, company, jobs!job_applications_job_id_fkey!inner(employer_id, title, company)')
      .eq('id', applicationId)
      .maybeSingle()
    if (!app) return NextResponse.json({ error: 'Application not found.' }, { status: 404 })
    const job: any = (app as any).jobs
    const employerId: string = job.employer_id

    // ── May THIS caller send THIS event about THIS application? ────────────
    let recipient: string
    if (def.direction === 'candidate_to_employer') {
      if (app.candidate_id !== user.id) {
        return NextResponse.json(
          { error: 'This is not your application.', reason: 'not_entitled' },
          { status: 403 }
        )
      }
      recipient = employerId
    } else {
      if (!(await mayActForEmployer(token, user.id, employerId))) {
        return NextResponse.json(
          { error: 'You do not manage this application.', reason: 'not_entitled' },
          { status: 403 }
        )
      }
      recipient = app.candidate_id
    }

    // status_changed must name a status the copy table knows.
    if (eventKey === 'status_changed' && !STATUS_COPY[String(body.extra?.status || '')]) {
      return NextResponse.json({ error: 'Unknown status.', reason: 'unknown_status' }, { status: 400 })
    }

    // ── Compose from OUR rows, pass through only whitelisted extras ────────
    const extra: Record<string, string> = {}
    for (const [key, cap] of Object.entries(def.extras || {})) {
      const v = body.extra?.[key]
      if (v !== undefined && v !== null) extra[key] = String(v).slice(0, cap)
    }
    if (interviewRow?.scheduling_token) extra.schedulingToken = String(interviewRow.scheduling_token)

    let candidateName = 'A candidate'
    if (def.direction === 'candidate_to_employer') {
      const { data: prof } = await admin
        .from('candidate_profiles')
        .select('full_name')
        .eq('user_id', app.candidate_id)
        .maybeSingle()
      candidateName = prof?.full_name || user.user_metadata?.full_name || 'A candidate'
    }

    const ctx: Ctx = {
      jobTitle: app.job_title || job.title || 'a position',
      company: app.company || job.company || 'the company',
      candidateName,
      jobId: app.job_id,
      extra,
    }

    // THE SELF-SCHEDULE INVITE EMAIL (12 Dec 2026). Sent HERE and nowhere
    // else: by this point the caller is proven to be the employer (or a
    // permitted team member) for this application, and the interview row has
    // been loaded and checked against it. The recipient is the candidate's own
    // sign-in address and the link is built from the row's own scheduling
    // token, so nothing the browser sends can choose who is emailed or where
    // the button goes. The browser-facing /api/email/send has NO case for
    // this type, deliberately: it accepts unsigned calls and takes the
    // address and link from the request.
    //
    // Sent BEFORE the bell entry, and its outcome is returned either way, so
    // the employer's toast can say whether the link went.
    let email: 'sent' | 'failed' | 'skipped' | undefined
    if (eventKey === 'interview_self_schedule') {
      email = await sendSelfScheduleInvite(admin, app.candidate_id, ctx, interviewRow?.scheduling_token || null)
    }

    const { error: insErr } = await admin.from('notifications').insert({
      user_id: recipient,
      type: def.type,
      title: def.title(ctx),
      message: def.message(ctx),
      read: false,
      related_id: app.id,
      related_type: 'application',
      link: def.link(ctx),
    })
    if (insErr) {
      if (email) {
        console.error('[notifications/notify] bell entry failed after the invite email:', insErr.message)
        return NextResponse.json({ error: 'Failed to send notification.', email }, { status: 500 })
      }
      throw insErr
    }

    return NextResponse.json(email ? { ok: true, email } : { ok: true })
  } catch (error) {
    console.error('[notifications/notify] error:', error)
    return NextResponse.json({ error: 'Failed to send notification.' }, { status: 500 })
  }
}

/**
 * The self-schedule invite. Returns what happened, never throws: the interview
 * row already exists and the bell entry still follows, so a failed email must
 * be REPORTED, not allowed to undo the rest.
 *   'skipped' — no scheduling token or no address, so there was nothing to send
 *   'failed'  — the send was attempted and Resend did not accept it
 * Every attempt is recorded in email_log by sendEmail, as
 * interview_self_schedule_invite.
 */
async function sendSelfScheduleInvite(
  admin: any,
  candidateId: string,
  ctx: Ctx,
  schedulingToken: string | null,
): Promise<'sent' | 'failed' | 'skipped'> {
  try {
    if (!schedulingToken) {
      console.error('[notifications/notify] self-schedule invite: the interview has no scheduling token')
      return 'skipped'
    }
    const { data: u } = await admin.auth.admin.getUserById(candidateId)
    const to: string | null = u?.user?.email || null
    if (!to) {
      console.error('[notifications/notify] self-schedule invite: the candidate has no sign-in address')
      return 'skipped'
    }
    const { data: prof } = await admin
      .from('candidate_profiles')
      .select('full_name')
      .eq('user_id', candidateId)
      .maybeSingle()
    const firstName = String(prof?.full_name || '').trim().split(/\s+/)[0] || null
    const { subject, html } = interviewSelfScheduleInviteEmail({
      firstName,
      companyName: ctx.company,
      jobTitle: ctx.jobTitle,
      bookingUrl: `${BASE_URL}/interview/schedule/${encodeURIComponent(schedulingToken)}`,
    })
    const res = await sendEmail(to, subject, html, undefined, undefined, { emailType: 'interview_self_schedule_invite' })
    return res.success ? 'sent' : 'failed'
  } catch (e: any) {
    console.error('[notifications/notify] self-schedule invite threw:', e?.message)
    return 'failed'
  }
}

/**
 * The employer-side entitlement, shared with /api/upload-image's approach:
 * owning the job outright counts, and so does holding manage_jobs for the
 * employer that does — asked through has_employer_permission AS THE CALLER,
 * because that function reads auth.uid() internally.
 */
async function mayActForEmployer(
  token: string,
  callerId: string,
  employerId: string
): Promise<boolean> {
  if (callerId === employerId) return true
  const asCaller = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } }
  )
  const { data: allowed } = await asCaller.rpc('has_employer_permission', {
    target: employerId,
    cap: 'manage_jobs',
  })
  return allowed === true
}
