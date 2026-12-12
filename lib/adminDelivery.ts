// ADMIN DELIVERY (admin round 7, 11 Dec 2026): WHAT EACH SEND IS, AS PURE RULES.
//
// No database here: app/api/admin/emails and app/api/admin/push load the rows,
// these decide what they mean, and scripts/prove-admin-delivery.ts feeds them
// rows and asserts each rule. ONE FUNCTION FOR A VIEW'S LIST AND ITS COUNT.
//
// THE PAGE IS READ-ONLY. Nothing here, in the two routes or in the console
// sends, re-sends or deletes anything (the proof asserts it of the routes).
//
// Paul's answers of 11 Dec 2026 (round 7):
//   1  Candidate / Employer: by account where the address matches one
//      (case-blind), by email type where it doesn't. Unmatched = "Unknown".
//   2  Emails to Thrive (report_alert, founding_signup, deletion_request,
//      feedback_received) are their own view, left out of All and out of the
//      header, decided BY TYPE FIRST, even when the address is a test account.
//   3  Any type ending _test is a test send, as well as the helper's accounts.
//   4  People are counted case-blind.
//   5  The refused closing line is worked out from the type, never assumed.
//   6  raw = "Other notice"; anything not in the table = "Other email". A raw
//      snake_case type is never shown.

// ── email ───────────────────────────────────────────────────────────────────

export const EMAIL_VIEWS = ['all', 'refused', 'candidates', 'employers', 'thrive', 'test'] as const
export type EmailView = typeof EMAIL_VIEWS[number]
export const EMAIL_VIEW_LABEL: Record<EmailView, string> = {
  all: 'All', refused: 'Refused', candidates: 'To candidates', employers: 'To employers', thrive: 'To Thrive', test: 'Test accounts',
}

export type Audience = 'candidate' | 'employer' | 'thrive' | 'either' | 'test'
/** Every type the code can write, with its plain label and who it goes to. */
export const EMAIL_TYPES: Record<string, { label: string; to: Audience }> = {
  roundup: { label: 'Weekly roles roundup', to: 'candidate' },
  roundup_test: { label: 'Roundup · test send', to: 'test' },
  job_digest: { label: 'Job digest', to: 'candidate' },
  job_digest_test: { label: 'Job digest · test send', to: 'test' },
  application_to_employer: { label: 'New application', to: 'employer' },
  new_application: { label: 'New application', to: 'employer' },
  application_confirmation: { label: 'Application confirmed', to: 'candidate' },
  application_status: { label: 'Application update', to: 'candidate' },
  decline_notice: { label: 'Not taken forward', to: 'candidate' },
  candidate_welcome: { label: 'Welcome', to: 'candidate' },
  welcome: { label: 'Welcome', to: 'employer' },
  activation_day1: { label: 'Getting started · day 1', to: 'employer' },
  activation_day3: { label: 'Getting started · day 3', to: 'employer' },
  activation_day7: { label: 'Getting started · day 7', to: 'employer' },
  activation_day14: { label: 'Getting started · day 14', to: 'employer' },
  activation_day30: { label: 'Getting started · day 30', to: 'employer' },
  founding_approved: { label: 'Account approved', to: 'employer' },
  job_post_reminder: { label: 'Finish your advert', to: 'employer' },
  team_invite: { label: 'Team invite', to: 'employer' },
  team_invite_code: { label: 'Team code', to: 'employer' },
  team_member_update: { label: 'Team access changed', to: 'employer' },
  new_message: { label: 'New message', to: 'either' },
  raw: { label: 'Other notice', to: 'either' },
  temp_interest: { label: 'Shift interest', to: 'either' },
  temp_notify: { label: 'Shift update', to: 'either' },
  interview_scheduled: { label: 'Interview booked', to: 'either' },
  interview_rescheduled: { label: 'Interview moved', to: 'either' },
  interview_confirmed: { label: 'Interview confirmed', to: 'candidate' },
  interview_confirmed_employer: { label: 'Interview confirmed', to: 'employer' },
  interview_cancelled: { label: 'Interview cancelled', to: 'either' },
  interview_self_schedule_invite: { label: 'Interview invite', to: 'candidate' },
  discoverability_notice: { label: 'Visibility notice', to: 'candidate' },
  discoverability_notice_test: { label: 'Visibility notice · test send', to: 'test' },
  discoverability_correction: { label: 'Visibility correction', to: 'candidate' },
  waitlist_confirmation: { label: 'Waitlist confirmed', to: 'either' },
  password_reset: { label: 'Password reset', to: 'either' },
  email_verification: { label: 'Confirm your email', to: 'either' },
  report_alert: { label: 'Content reported', to: 'thrive' },
  founding_signup: { label: 'Founding signup to review', to: 'thrive' },
  deletion_request: { label: 'Deletion request', to: 'thrive' },
  feedback_received: { label: 'Feedback received', to: 'thrive' },
}
export const OTHER_EMAIL = 'Other email'

/** The plain label. Never the stored string: anything not in the table is "Other email". */
export function emailLabel(type: string | null | undefined): string {
  return (type && Object.prototype.hasOwnProperty.call(EMAIL_TYPES, type)) ? EMAIL_TYPES[type].label : OTHER_EMAIL
}

/** Q2: decided by type, before anything else. */
export const isStaffType = (type: string) => EMAIL_TYPES[type]?.to === 'thrive'
/** Q3: a test send by its type. */
export const isTestType = (type: string) => /_test$/.test(type)

export type Kind = 'candidate' | 'employer' | 'thrive' | 'test' | 'unknown'
export interface EmailFacts { bucket: 'thrive' | 'test' | 'real'; kind: Kind; success: boolean }

/**
 * Where one email belongs.
 *   accountKind: the kind of the account its address matches, or null when no
 *   account matches. accountTest: that account is one of ours (the helper).
 */
export function emailFacts(row: { email_type: string; success: boolean }, accountKind: 'candidate' | 'employer' | null, accountTest: boolean): EmailFacts {
  const t = row.email_type || 'unknown'
  if (isStaffType(t)) return { bucket: 'thrive', kind: 'thrive', success: row.success }
  if (isTestType(t) || accountTest) return { bucket: 'test', kind: 'test', success: row.success }
  let kind: Kind = 'unknown'
  if (accountKind) kind = accountKind
  else {
    const to = EMAIL_TYPES[t]?.to
    if (to === 'candidate' || to === 'employer') kind = to
  }
  return { bucket: 'real', kind, success: row.success }
}

/** THE rule for every email view. All = neither To Thrive nor Test accounts. */
export function inEmailView(f: EmailFacts, v: EmailView): boolean {
  if (v === 'thrive') return f.bucket === 'thrive'
  if (v === 'test') return f.bucket === 'test'
  if (f.bucket !== 'real') return false
  switch (v) {
    case 'all': return true
    case 'refused': return !f.success
    case 'candidates': return f.kind === 'candidate'
    case 'employers': return f.kind === 'employer'
  }
}

/** What the provider said, parsed: the message, and its name and status code for small print. Never the raw JSON. */
export function providerReason(error: string | null | undefined): { message: string; name: string | null; status: number | null } | null {
  const raw = (error || '').trim()
  if (!raw) return null
  try {
    const j = JSON.parse(raw)
    if (j && typeof j === 'object') {
      const message = typeof j.message === 'string' && j.message.trim() ? j.message.trim() : null
      if (message) return { message, name: typeof j.name === 'string' ? j.name : null, status: typeof j.statusCode === 'number' ? j.statusCode : null }
      return null
    }
  } catch { /* not JSON: our own text */ }
  return { message: raw, name: null, status: null }
}

/**
 * Q5, worked out from what the code does with a refused email of this type:
 *   activation_day*   the daily cron skips only ACCEPTED ones, so it tries again
 *   candidate_welcome  /api/email/send skips only an ACCEPTED welcome, and the
 *                      welcome fires on sign-in, so the next sign-in tries again
 *   everything else    sent once, from one event; nothing re-sends it
 */
export function retryLine(type: string): string {
  if (/^activation_day\d+$/.test(type)) return 'The email was not sent. The daily job tries again.'
  if (type === 'candidate_welcome') return 'The email was not sent. Thrive tries again the next time they sign in.'
  return 'The email was not sent, and Thrive didn’t try again.'
}

// ── push ────────────────────────────────────────────────────────────────────

export const PUSH_VIEWS = ['all', 'delivered', 'nodevice', 'refused', 'test'] as const
export type PushView = typeof PUSH_VIEWS[number]
export const PUSH_VIEW_LABEL: Record<PushView, string> = {
  all: 'All', delivered: 'Delivered', nodevice: 'No device', refused: 'Refused', test: 'Test accounts',
}
export type PushResult = 'delivered' | 'nodevice' | 'refused'
/** sent = delivered; no_tokens = no device; provider_error, not_found, opted_out (and anything unrecognised) = refused. */
export function pushResult(outcome: string, success: boolean): PushResult {
  if (outcome === 'sent' && success) return 'delivered'
  if (outcome === 'no_tokens') return 'nodevice'
  return 'refused'
}
export const PUSH_REASON: Record<string, string> = {
  provider_error: 'The push service refused it',
  not_found: 'The notification no longer existed',
  opted_out: 'They’d turned this kind off',
}
export const pushReason = (outcome: string) => PUSH_REASON[outcome] || 'Not delivered, for a reason Thrive doesn’t recognise'

export const PUSH_TYPES: Record<string, string> = {
  new_application: 'New application',
  application_update: 'Application update',
  application_status_change: 'Application status changed',
  new_message: 'New message',
  temp_comment: 'Shift comment',
  system: 'System notice',
}
export const OTHER_PUSH = 'Other notification'
export const pushLabel = (type: string | null | undefined) =>
  (type && Object.prototype.hasOwnProperty.call(PUSH_TYPES, type)) ? PUSH_TYPES[type] : OTHER_PUSH

export interface PushFacts { test: boolean; result: PushResult }
export function inPushView(f: PushFacts, v: PushView): boolean {
  if (v === 'test') return f.test
  if (f.test) return false
  return v === 'all' || f.result === v
}

// ── shared ──────────────────────────────────────────────────────────────────

export const SENT_LABEL: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
export function withinSent(iso: string | null, bucket: string, now: Date): boolean {
  if (!iso) return false
  const days = (now.getTime() - Date.parse(iso)) / 86400000
  if (Number.isNaN(days)) return false
  if (bucket === 'older') return days > 90
  const n = parseInt(bucket)
  return n > 0 && days <= n
}

/** "3 Dec, 15:57" in UK time (with the year when it isn't this UK year); `seconds` adds ":04". */
export function ukDateTime(iso: string | null | undefined, opts: { seconds?: boolean; now?: Date } = {}): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = (x: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(x).map(p => [p.type, p.value]))
  const p = parts(d), n = parts(opts.now || new Date())
  const month = p.month === 'Sep' ? 'Sept' : p.month
  const date = `${p.day} ${month}${p.year !== n.year ? ` ${p.year}` : ''}`
  return `${date}, ${p.hour}:${p.minute}${opts.seconds ? `:${p.second}` : ''}`
}

/** Search in code: nothing the person types reaches a query string. */
export function matchesText(fields: (string | null | undefined)[], q: string | null | undefined): boolean {
  const t = (q || '').trim().toLowerCase()
  return !t || fields.some(s => (s || '').toLowerCase().includes(t))
}
