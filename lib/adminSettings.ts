// ADMIN SETTINGS (admin round 9, 14 Dec 2026): WHAT THE PAGE SHOWS, AS PURE RULES.
//
// No database here: app/api/admin/settings loads the rows, these decide what
// they mean, and scripts/prove-admin-settings.ts feeds them rows and asserts
// each rule. THE PAGE IS READ-ONLY and so is everything here.
//
// "EMAILS THRIVE SENDS" IS NOT A LIST ANYONE TYPES. It is Delivery's own
// table (lib/adminDelivery EMAIL_TYPES), one row per LABEL, counted with
// Delivery's own functions (emailFacts, inEmailView, withinSent), so every
// row's 30-day count is the number Delivery shows for that label over the same
// 30 days, and every row links to Delivery filtered to that label. Until round
// 9 the page carried a hand-typed list of eight, one of which ("Trial ending")
// never existed in the code. The proof fails if a typed list comes back.
//
// Paul's answers of 14 Dec 2026 (round 9):
//   1  One row per Delivery label. Test sends (types ending _test) are left
//      out, and so are the three types nothing in the code sends; then one
//      fixed sign-in row.
//   2  Rows link to /admin/delivery?view=all|thrive&type=<Label>; the To
//      Thrive labels open view=thrive.
//   3  Getting started is five rows (day 1, 3, 7, 14, 30), as Delivery names them.
//   4  Kinds that can't fire today say so, with the reason below; no "Trial
//      ending" row at all (billing is off and nothing in the code sends it).
//   7  "Other notice" stays, "To both".
// Design corrections, same day: order is sent-in-30-days (most first), then
// sent-before (most recent first, "0 / 30 days", still linked), then not sent
// yet (can fire, then can't fire), then the sign-in row.

import {
  EMAIL_TYPES, emailLabel, inEmailView, withinSent, isTestType,
  type EmailFacts,
} from './adminDelivery'

/**
 * Types nothing in the code sends. Each still has a Delivery label so an old
 * row would still read properly there; here they make no row of their own.
 * (scripts/prove-email-types.ts: no caller requests new_application;
 * password_reset and email_verification are sent by Supabase Auth, not by us.)
 */
export const NOT_SENT_BY_CODE = ['new_application', 'password_reset', 'email_verification'] as const

/**
 * Types the code CAN'T send today, with the reason, as Paul approved the words.
 * Found in round 9 phase 1, from vercel.json and each route:
 *   job_digest                 the daily cron calls the route without
 *                              ?mode=send&confirm=SEND, so every run only checks
 *   job_post_reminder          its cron route is not in vercel.json
 *   discoverability_notice     a one-off campaign route, not in vercel.json
 *   discoverability_correction a one-off campaign route, not in vercel.json
 * Recorded, not changed (Paul, round 9 Q5): nothing here touches vercel.json.
 */
export const CANNOT_FIRE: Record<string, string> = {
  job_digest: 'the daily run only checks',
  job_post_reminder: 'not scheduled',
  discoverability_notice: 'one-off, not scheduled',
  discoverability_correction: 'one-off, not scheduled',
}

/** The one fixed row: Supabase Auth's own emails never reach email_log. */
export const SIGN_IN_ROW = {
  label: 'Password reset · Email confirmation',
  audience: 'everyone',
  note: 'Sent by the sign-in system, not logged',
} as const

export type SettingsAudience = 'candidates' | 'employers' | 'both' | 'Thrive'
export type EmailState = 'recent' | 'before' | 'never'

export interface SettingsEmailRow {
  label: string
  audience: SettingsAudience
  /** Which Delivery view holds it: To Thrive labels live in their own view. */
  view: 'all' | 'thrive'
  state: EmailState
  /** Rows in that view with this label, ever (Delivery's rule). */
  total: number
  /** Rows in that view with this label in the last 30 days (Delivery's withinSent '30d'). */
  last30: number
  lastSentAt: string | null
  /** Null when the kind can fire; the approved reason when it can't. */
  cannotFire: string | null
  /** /admin/delivery?view=…&type=<Label>; null for "Not sent yet". */
  href: string | null
}

/** Every label the page lists, with the stored types behind it. Test sends and NOT_SENT_BY_CODE are left out. */
export function settingsKinds(): Map<string, string[]> {
  const kinds = new Map<string, string[]>()
  for (const type of Object.keys(EMAIL_TYPES)) {
    if (isTestType(type) || EMAIL_TYPES[type].to === 'test') continue
    if ((NOT_SENT_BY_CODE as readonly string[]).includes(type)) continue
    const label = emailLabel(type)
    kinds.set(label, [...(kinds.get(label) || []), type])
  }
  return kinds
}

function audienceOf(types: string[]): SettingsAudience {
  const to = new Set(types.map(t => EMAIL_TYPES[t].to))
  if (to.has('thrive')) return 'Thrive'
  if (to.has('either') || (to.has('candidate') && to.has('employer'))) return 'both'
  return to.has('employer') ? 'employers' : 'candidates'
}

export function deliveryHref(view: 'all' | 'thrive', label: string): string {
  return `/admin/delivery?${new URLSearchParams({ view, type: label }).toString()}`
}

/**
 * The rows, in Paul's order. `log` is every email_log row with the facts
 * Delivery derives for it (lib/adminDelivery emailFacts), so this counts
 * exactly what Delivery counts.
 */
export function settingsEmailRows(
  log: { email_type: string; created_at: string; facts: EmailFacts }[],
  now: Date,
): SettingsEmailRow[] {
  const rows: SettingsEmailRow[] = []
  for (const [label, types] of Array.from(settingsKinds().entries())) {
    const audience = audienceOf(types)
    const view = audience === 'Thrive' ? 'thrive' : 'all'
    let total = 0, last30 = 0
    let lastSentAt: string | null = null
    for (const r of log) {
      if (emailLabel(r.email_type) !== label || !inEmailView(r.facts, view)) continue
      total++
      if (withinSent(r.created_at, '30d', now)) last30++
      if (!lastSentAt || r.created_at > lastSentAt) lastSentAt = r.created_at
    }
    // A label can't fire only when EVERY type behind it can't.
    const reasons = types.map(t => CANNOT_FIRE[t] ?? null)
    const cannotFire = reasons.every(Boolean) ? reasons[0] : null
    const state: EmailState = last30 > 0 ? 'recent' : total > 0 ? 'before' : 'never'
    rows.push({ label, audience, view, state, total, last30, lastSentAt, cannotFire: state === 'never' ? cannotFire : null, href: state === 'never' ? null : deliveryHref(view, label) })
  }
  const rank = (r: SettingsEmailRow) => r.state === 'recent' ? 0 : r.state === 'before' ? 1 : r.cannotFire ? 3 : 2
  return rows.sort((a, b) =>
    rank(a) - rank(b) ||
    (a.state === 'recent' ? b.last30 - a.last30 : 0) ||
    (a.state !== 'never' ? (b.lastSentAt || '').localeCompare(a.lastSentAt || '') : 0) ||
    a.label.localeCompare(b.label))
}

/** "Not sent yet", or "Not sent yet · <reason>" for a kind that can't fire. */
export function notSentText(row: Pick<SettingsEmailRow, 'cannotFire'>): string {
  return row.cannotFire ? `Not sent yet · ${row.cannotFire}` : 'Not sent yet'
}

// ── sectors and tags ────────────────────────────────────────────────────────

export interface Pill { name: string; count: number }

/**
 * Count values across adverts, most used first, then A to Z. The caller passes
 * only LIVE, NON-TEST adverts (the Jobs page's own 'live' view), so a sector or
 * tag found only on test or archived adverts doesn't appear.
 */
export function countPills(values: (string | null | undefined)[][]): Pill[] {
  const m = new Map<string, number>()
  for (const vs of values) {
    // An advert counts once per value, even if a tag were stored twice on it.
    for (const v of Array.from(new Set(vs.map(x => (x || '').trim()).filter(Boolean)))) m.set(v, (m.get(v) || 0) + 1)
  }
  return Array.from(m.entries()).map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** Tags shown before "Show all": 16 from the tablet up, 8 on a phone. */
export const TAGS_SHOWN = { wide: 16, phone: 8 } as const

export const SETTINGS_CARDS = ['admins', 'emails', 'sectors', 'tags'] as const
export type SettingsCard = typeof SETTINGS_CARDS[number]
