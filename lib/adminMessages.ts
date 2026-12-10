// ADMIN MESSAGES (admin round 5, 9 Dec 2026): WHAT EACH CONVERSATION AND EACH
// MESSAGE IS, AS PURE RULES.
//
// No database here: app/api/admin/messages loads the rows, these decide what
// they mean, and scripts/prove-admin-messages.ts feeds them rows and asserts
// each rule. ONE FUNCTION FOR A VIEW'S LIST AND ITS COUNT: `inView` decides
// membership, and the saved-view counts and the list both call it.
//
// THE AUTOMATIC MESSAGE. Applying posts "Hi, I've just applied for…" AS the
// candidate (app/jobs/page.tsx, components/ApplyNowModal.tsx). Those words are
// Thrive's, not theirs. The rule, exact on 163 of 163 live messages (phase 1):
// the FIRST message in the thread, sent by the candidate participant (by
// sender_id, never sender_role: one fixture message says 'employee'), whose
// text equals the template rebuilt from the conversation's own advert title
// and company. Shift interest posts "I'm available for {shift}." and a
// withdrawal posts "{name} is no longer available for {shift}." as the
// candidate; Paul's Q3 makes both automatic too. A typed note is real.
//
// Paul's answers of 9 Dec 2026:
//   Q1  No reply from employer = every conversation with no employer message.
//   Q2  An employer's decline, interview, offer and hire messages are replies:
//       anything the employer participant sent counts.
//   Q3  Shift system lines are automatic; a typed note is real.
//   Q4  Advert title cut at the en dash, except where the same candidate has
//       more than one conversation with the same employer: then in full.
//   Q6  The CSV carries no message text.
//   Q7  An erased candidate's conversation stays in All and No reply, reading
//       "Erased candidate"; the tombstone is erased, never a test account.

export const MSG_VIEWS = ['all', 'no-reply', 'replied', 'real', 'test'] as const
export type MsgView = typeof MSG_VIEWS[number]
export const MSG_VIEW_LABEL: Record<MsgView, string> = {
  all: 'All',
  'no-reply': 'No reply from employer',
  replied: 'Employer replied',
  real: 'Real messages',
  test: 'Test accounts',
}
export const DEFAULT_VIEW: MsgView = 'no-reply'

export interface ConvRow {
  id: string
  participant_1: string
  participant_2: string
  participant_1_role: string | null
  participant_2_role: string | null
  participant_1_name: string | null
  participant_2_name: string | null
  participant_1_company: string | null
  participant_2_company: string | null
  related_job_id: string | null
  related_job_title: string | null
  related_temp_post_id: string | null
  created_at: string | null
}
export interface MsgRow { id: string; conversation_id: string; sender_id: string; sender_role: string | null; content: string; created_at: string | null }

/** The two sides of a conversation. `candidate` is null only if neither role says so. */
export interface Sides { candidate: string | null; employer: string | null; candName: string | null; empName: string | null; company: string | null }

export function sidesOf(c: ConvRow, jobEmployer?: string | null): Sides {
  const p = [
    { id: c.participant_1, role: c.participant_1_role, name: c.participant_1_name, company: c.participant_1_company },
    { id: c.participant_2, role: c.participant_2_role, name: c.participant_2_name, company: c.participant_2_company },
  ]
  let emp = p.find(x => x.role === 'employer')
  let cand = p.find(x => x.role === 'candidate' && x !== emp)
  // Roles are complete on every live row (phase 1). The fallback is the advert's
  // owner, so an odd role can never put the employer on the candidate side.
  if (!emp && jobEmployer) emp = p.find(x => x.id === jobEmployer)
  if (!cand) cand = p.find(x => x !== emp)
  return {
    candidate: cand?.id ?? null,
    employer: emp?.id ?? null,
    candName: cand?.name?.trim() || null,
    empName: emp?.name?.trim() || null,
    company: emp?.company?.trim() || null,
  }
}

const TAIL = " I'm very interested in this opportunity and would love to discuss it further. Please feel free to review my profile and CV. Thank you!"
/** The apply template, character for character (app/jobs/page.tsx:778, components/ApplyNowModal.tsx:234). */
export const applyTemplate = (title: string | null, company: string | null) =>
  `Hi, I've just applied for the ${title} position at ${company}.${TAIL}`
export const shiftAvailable = (title: string | null) => `I'm available for ${title}.`
const shiftWithdrawnSuffix = (title: string | null) => ` is no longer available for ${title}.`

export type MsgKind = 'automatic' | 'candidate' | 'employer' | 'deleted' | 'other'
export type AutoKind = 'apply' | 'shift-available' | 'shift-withdrawn'
export interface Classified { m: MsgRow; kind: MsgKind; auto: AutoKind | null }

export const DELETED_TEXT = '[deleted]'

/**
 * Every message in one conversation, in order, with its kind. `company` is the
 * employer side's company as stored on the conversation, falling back to the
 * advert's — the same pair the apply flow wrote into the template.
 */
export function classifyThread(c: ConvRow, msgs: MsgRow[], sides: Sides, tombstone: string, jobCompany?: string | null): Classified[] {
  const ordered = [...msgs].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id))
  const title = c.related_job_title
  const companies = [sides.company, jobCompany].filter((x, i, a) => x && a.indexOf(x) === i) as string[]
  return ordered.map((m, i) => {
    if (m.content === DELETED_TEXT || m.sender_id === tombstone) return { m, kind: 'deleted', auto: null }
    const fromCand = !!sides.candidate && m.sender_id === sides.candidate
    if (fromCand && i === 0 && companies.some(co => m.content === applyTemplate(title, co))) return { m, kind: 'automatic', auto: 'apply' }
    if (fromCand && c.related_temp_post_id && m.content === shiftAvailable(title)) return { m, kind: 'automatic', auto: 'shift-available' }
    if (fromCand && c.related_temp_post_id && m.content.endsWith(shiftWithdrawnSuffix(title))) return { m, kind: 'automatic', auto: 'shift-withdrawn' }
    if (fromCand) return { m, kind: 'candidate', auto: null }
    if (sides.employer && m.sender_id === sides.employer) return { m, kind: 'employer', auto: null }
    return { m, kind: 'other', auto: null }
  })
}

export interface ConvFacts {
  sides: Sides
  thread: Classified[]
  automatic: number
  realCandidate: number
  realEmployer: number
  deleted: number
  other: number
  /** The first message (when they applied), or the conversation's own date when none was saved. */
  startedAt: string | null
  /** The newest message, or the start when there is none. last_message_at is not trusted (phase 1). */
  lastActiveAt: string | null
  firstEmployerAt: string | null
  erasedCandidate: boolean
  test: boolean
}

export function convFacts(c: ConvRow, msgs: MsgRow[], o: { isTest: (id: string | null | undefined) => boolean; tombstone: string; jobEmployer?: string | null; jobCompany?: string | null }): ConvFacts {
  const sides = sidesOf(c, o.jobEmployer)
  const thread = classifyThread(c, msgs, sides, o.tombstone, o.jobCompany)
  const n = (k: MsgKind) => thread.filter(t => t.kind === k).length
  const first = thread[0]?.m.created_at || null
  const last = thread.length ? thread[thread.length - 1].m.created_at : null
  const erasedCandidate = sides.candidate === o.tombstone
  // Q7: the tombstone is erased, not test. A test account on either REAL side is test.
  const test = [c.participant_1, c.participant_2].some(id => id !== o.tombstone && o.isTest(id))
  return {
    sides, thread,
    automatic: n('automatic'), realCandidate: n('candidate'), realEmployer: n('employer'), deleted: n('deleted'), other: n('other'),
    startedAt: first || c.created_at,
    lastActiveAt: last || first || c.created_at,
    firstEmployerAt: thread.find(t => t.kind === 'employer')?.m.created_at || null,
    erasedCandidate, test,
  }
}

/** THE rule for every saved view. Test accounts appear only under "Test accounts". */
export function inView(f: Pick<ConvFacts, 'test' | 'realEmployer' | 'realCandidate'>, v: MsgView): boolean {
  if (v === 'test') return f.test
  if (f.test) return false
  switch (v) {
    case 'all': return true
    case 'no-reply': return f.realEmployer === 0
    case 'replied': return f.realEmployer > 0
    case 'real': return f.realCandidate + f.realEmployer > 0
  }
}

/** Whole days since an ISO time, never negative. */
export function daysSince(iso: string | null, now: Date): number {
  if (!iso) return 0
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86400000))
}

/** The server cuts real previews; automatic messages never get one. */
export const PREVIEW_CHARS = 60
export function previewOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= PREVIEW_CHARS) return flat
  const cut = flat.slice(0, PREVIEW_CHARS)
  const sp = cut.lastIndexOf(' ')
  return (sp > PREVIEW_CHARS * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, '') + '…'
}

export type LastLine =
  | { kind: 'automatic'; auto: AutoKind; at: string | null }
  | { kind: 'candidate' | 'employer'; preview: string; at: string | null }
  | { kind: 'deleted'; at: string | null }
  | { kind: 'none' }

/** What the "Last message" cell may show. Never the text of an automatic message. */
export function lastLine(f: Pick<ConvFacts, 'thread'>): LastLine {
  const t = f.thread[f.thread.length - 1]
  if (!t) return { kind: 'none' }
  if (t.kind === 'automatic') return { kind: 'automatic', auto: t.auto as AutoKind, at: t.m.created_at }
  if (t.kind === 'candidate' || t.kind === 'employer') return { kind: t.kind, preview: previewOf(t.m.content), at: t.m.created_at }
  if (t.kind === 'deleted') return { kind: 'deleted', at: t.m.created_at }
  // 'other': a sender who is neither participant. None exist; shown as deleted text, never quoted.
  return { kind: 'deleted', at: t.m.created_at }
}

/**
 * Q4: the advert title cut at the en dash, unless this candidate has more than
 * one conversation with this employer — then the full title, so the rows can be
 * told apart. `key` is candidate|employer.
 */
export function pairKey(s: Pick<Sides, 'candidate' | 'employer'>): string { return `${s.candidate}|${s.employer}` }

// ── filters ─────────────────────────────────────────────────────────────────

export const WHEN_LABEL: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
export interface MsgFilters { q?: string | null; employer?: string | null; started?: string | null; active?: string | null }
export interface FilterFacts { candidate: string | null; employer: string | null; startedAt: string | null; lastActiveAt: string | null }

function within(iso: string | null, bucket: string, now: Date): boolean {
  if (!iso) return false
  const days = (now.getTime() - Date.parse(iso)) / 86400000
  if (Number.isNaN(days)) return false
  if (bucket === 'older') return days > 90
  const n = parseInt(bucket)
  return n > 0 && days <= n
}

/** Search and chips, in code: nothing the person types reaches a query string. */
export function matchesFilters(f: FilterFacts, flt: MsgFilters, now: Date): boolean {
  const q = (flt.q || '').trim().toLowerCase()
  if (q && ![f.candidate, f.employer].some(s => (s || '').toLowerCase().includes(q))) return false
  if (flt.employer && (f.employer || '') !== flt.employer) return false
  if (flt.started && !within(f.startedAt, flt.started, now)) return false
  if (flt.active && !within(f.lastActiveAt, flt.active, now)) return false
  return true
}
