// THE RULES BEHIND /admin/waitlist (admin round 8, 13 Dec 2026). READ-ONLY.
//
// Pure functions, so the API, the proof and the drive all apply the SAME rule
// rather than three restatements of it (a measurement of a rule must import
// the rule).
//
// WHO HOLDS A FOUNDING SEAT: an employer profile that is approved and is not a
// test account. That is exactly what count_founding_spots_claimed() counts
// (approved, not is_test, not is_house, not in fixture_accounts), and the
// shared test-account helper is the same union. So the Founding seats view's
// length must EQUAL the function's answer; the API refuses to answer if it
// does not (Paul, 13 Dec 2026: "Founding seats view = the function's count,
// exactly").
//
// SEAT ORDER IS WORKED OUT, NOT STORED. Nothing records a seat number. A seat
// is given when the profile is approved and its free subscription written:
// at signup for a business address, when Paul clicks the approval link for a
// personal one. So the seat time is the later of the signup and the
// subscription row, and ties fall back to the full timestamp and then the id.
//
// WAITING is the waitlist form's rows AND employer profiles the approval link
// set to 'waitlisted' because the cap was reached (Paul's Q4), oldest first,
// one combined list, one count.

export const WAITLIST_VIEWS = ['seats', 'waiting', 'test'] as const
export type WaitlistView = typeof WAITLIST_VIEWS[number]
export const FOUNDING_CAP_LABEL = 100

export interface EmployerFacts {
  userId: string
  company: string | null
  contact: string | null
  email: string | null
  approval: string | null
  test: boolean
  house: boolean
  signedUpAt: string
  subscriptionAt: string | null
  lastSignInAt: string | null
  live: number
  other: number
  applications: number
}
export interface FormEntry { id: string; name: string | null; company: string | null; email: string; type: string | null; created_at: string }

export type AdvertState = 'live' | 'nolive' | 'none'
export const advertState = (e: { live: number; other: number }): AdvertState => (e.live > 0 ? 'live' : e.other > 0 ? 'nolive' : 'none')
export const advertWords = (e: { live: number; other: number }) =>
  e.live > 0 ? `${e.live} live` : e.other > 0 ? 'No live adverts' : 'None yet'

/** When the seat was given: the later of signup and the free subscription row. */
export function seatAt(e: Pick<EmployerFacts, 'signedUpAt' | 'subscriptionAt'>): string {
  const a = Date.parse(e.signedUpAt), b = e.subscriptionAt ? Date.parse(e.subscriptionAt) : NaN
  return !Number.isNaN(b) && b > a ? e.subscriptionAt! : e.signedUpAt
}

export const isSeatHolder = (e: EmployerFacts) => e.approval === 'approved' && !e.test

/** The seat holders in seat order, numbered 1..n. */
export function seatHolders(all: EmployerFacts[]): (EmployerFacts & { seat: number; seatAt: string })[] {
  return all.filter(isSeatHolder)
    .map(e => ({ ...e, seatAt: seatAt(e) }))
    .sort((x, y) => Date.parse(x.seatAt) - Date.parse(y.seatAt) || x.userId.localeCompare(y.userId))
    .map((e, i) => ({ ...e, seat: i + 1 }))
}

export type WaitingRow =
  | { source: 'form'; id: string; company: string | null; contact: string | null; email: string; at: string; type: string | null }
  | { source: 'cap'; id: string; company: string | null; contact: string | null; email: string | null; at: string; emp: EmployerFacts }

/** The waitlist form AND profiles held after the cap, oldest first, numbered. */
export function waiting(all: EmployerFacts[], forms: FormEntry[]): (WaitingRow & { place: number })[] {
  const rows: WaitingRow[] = [
    ...forms.map(f => ({ source: 'form' as const, id: f.id, company: f.company, contact: f.name, email: f.email, at: f.created_at, type: f.type })),
    ...all.filter(e => e.approval === 'waitlisted' && !e.test)
      .map(e => ({ source: 'cap' as const, id: e.userId, company: e.company, contact: e.contact, email: e.email, at: e.signedUpAt, emp: e })),
  ]
  return rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id)).map((r, i) => ({ ...r, place: i + 1 }))
}

/** Test accounts (the house account among them), oldest first. */
export const testAccounts = (all: EmployerFacts[]) =>
  all.filter(e => e.test).sort((a, b) => Date.parse(a.signedUpAt) - Date.parse(b.signedUpAt) || a.userId.localeCompare(b.userId))

// ── filters ──────────────────────────────────────────────────────────────────
export const JOINED: Record<string, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', older: 'Over 90 days ago' }
export const ADVERTS: Record<AdvertState, string> = { live: 'Live', nolive: 'No live adverts', none: 'None yet' }

export function withinJoined(at: string, key: string | null, now = Date.now()): boolean {
  if (!key || !(key in JOINED)) return true
  const days = (now - Date.parse(at)) / 86400000
  if (key === 'older') return days > 90
  return days <= Number(key.replace('d', ''))
}
export function matchesText(q: string | null, ...fields: (string | null | undefined)[]): boolean {
  const s = (q || '').trim().toLowerCase()
  if (!s) return true
  return fields.some(f => (f || '').toLowerCase().includes(s))
}
