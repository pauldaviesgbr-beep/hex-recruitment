import { NextRequest, NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { fetchAll, listAllAuthUsers } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { realApplications, type AppRow, type JobRow } from '@/lib/adminMetrics'
import {
  parseHold, markReviewed, markUndone, holdState, nameMatchKey, unkeyableReason,
} from '@/lib/duplicateHold'
import {
  splitGroups, groupStatus, formedAt, letterOrder, LETTERS, visibility, suggestion,
  differentMakesVisible, type Facts,
} from '@/lib/adminDuplicates'
import { computeCompleteness } from '@/lib/profileCompleteness'
import { providerLabel } from '@/lib/authProviders'

export const dynamic = 'force-dynamic'

// /admin/duplicates (admin round 4, 9 Dec 2026): the groups, read from the
// rows, and the decisions.
//
// NOTHING IS EVER DELETED. "Same person" leaves the row hidden and stamped; the
// row stays for the record and for any employer who has already messaged it.
// NOTHING IS EVER HIDDEN RETROACTIVELY by this page except by an explicit
// "Same person", and the hold at signup and the 7-day release are untouched:
// lib/applyDuplicateHold.ts and app/api/cron/duplicate-release are not
// changed by round 4.
//
// What round 4 changed in the decisions, each on Paul's answer of 9 Dec:
//   · every decision records who made it (decidedBy) and is_discoverable at
//     that moment (visibleBefore), and Undo puts visibleBefore back exactly;
//   · "Different people" makes visible ONLY profiles the duplicate check itself
//     hid (held, or 'same'). A profile hidden for any other reason keeps its
//     visibility — it used to force every profile in the group visible;
//   · a half-decided group closes with 'kept' on the remaining profile, and
//     "Different people" is refused there (undo the hidden one first);
//   · a decision applies to the group AS SHOWN: test accounts and real people
//     are grouped separately, so a click on a test group cannot touch a real
//     candidate who happens to share the name.

type Db = ReturnType<typeof createAdminClient>
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** The group's heading: the oldest profile's name, tidied (a name in capitals reads as a title). */
function displayName(rows: { full_name: string | null; created_at: string }[]): string {
  const raw = ([...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.full_name || '')
    .replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim()
  if (raw && raw === raw.toUpperCase() && /[A-Z]/.test(raw)) return raw.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, p, c) => p + c.toUpperCase())
  return raw || 'No name given'
}

async function load(db: Db) {
  const [test, cands, cvs, jobs, apps, convs, msgs, users] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<any>(db, 'candidate_profiles', '*'),
    fetchAll<{ user_id: string }>(db, 'candidate_cvs', 'user_id'),
    fetchAll<JobRow>(db, 'jobs', 'id, employer_id, is_recruiter_posting, status, filled_application_id'),
    fetchAll<AppRow>(db, 'job_applications', 'id, job_id, candidate_id, status, viewed_at, applied_at'),
    fetchAll<{ id: string; participant_1: string | null; participant_2: string | null }>(db, 'conversations', 'id, participant_1, participant_2'),
    // "Employer messaged them" counts only messages an EMPLOYER sent. Applying
    // opens a conversation and posts an automatic message as the candidate,
    // so "has a conversation" would say yes for nearly everybody.
    fetchAll<{ conversation_id: string }>(db, 'messages', 'conversation_id', q => q.eq('sender_role', 'employer')),
    listAllAuthUsers(db),
  ])
  const real = realApplications(apps, new Map(jobs.map(j => [j.id, j])), test.has)
  const appCount = new Map<string, number>()
  real.forEach(a => { if (a.candidate_id) appCount.set(a.candidate_id, (appCount.get(a.candidate_id) || 0) + 1) })
  const empConv = new Set(msgs.map(m => m.conversation_id))
  const messaged = new Set<string>()
  convs.forEach(c => { if (empConv.has(c.id)) { if (c.participant_1) messaged.add(c.participant_1); if (c.participant_2) messaged.add(c.participant_2) } })
  return {
    test, cands, cvBuilt: new Set(cvs.map(c => c.user_id)), appCount, messaged,
    users: new Map(users.map(u => [u.id, u])),
  }
}
type L = Awaited<ReturnType<typeof load>>

function buildGroup(g: { key: string; rows: any[] }, L: L, now: Date, isTest: boolean) {
  const ordered = letterOrder(g.rows)
  const profiles = ordered.map((r, i) => {
    const hold = parseHold(r.duplicate_hold)
    const u = L.users.get(r.user_id) as any
    const vis = visibility(r, now, fmt)
    return {
      userId: r.user_id as string,
      letter: LETTERS[i] || String(i + 1),
      name: (r.full_name as string | null) || null,
      email: (r.email as string | null) || null,
      joined: r.created_at as string,
      signedUpWith: providerLabel(u),
      jobTitle: ((r.job_title as string | null) || '').trim() || null,
      pct: computeCompleteness(r, 'candidate').percent,
      cv: (r.cv_url ? 'file' : L.cvBuilt.has(r.user_id) ? 'built' : 'none') as 'file' | 'built' | 'none',
      applications: L.appCount.get(r.user_id) || 0,
      lastSignIn: (u?.last_sign_in_at as string | null) || null,
      messaged: L.messaged.has(r.user_id),
      visible: !!r.is_discoverable,
      visibility: vis,
      state: holdState(hold, true),
      verdict: hold.verdict,
      reviewedAt: hold.reviewedAt,
      // undefined (never recorded) and null both arrive as null; the page says "not recorded".
      decidedBy: hold.decidedBy ?? null,
      visibleBefore: typeof hold.visibleBefore === 'boolean' ? hold.visibleBefore : null,
    }
  })
  const facts: Facts[] = profiles.map(p => ({
    user_id: p.userId, letter: p.letter, email: p.email, joined: p.joined, pct: p.pct,
    hasCv: p.cv !== 'none', applications: p.applications, messaged: p.messaged,
    visible: p.visible, verdict: p.verdict, reviewedAt: p.reviewedAt,
  }))
  const status = groupStatus(g.rows)
  const decidedRows = profiles.filter(p => p.reviewedAt).sort((a, b) => (a.reviewedAt || '').localeCompare(b.reviewedAt || ''))
  const last = decidedRows[decidedRows.length - 1]
  return {
    key: g.key,
    name: displayName(g.rows),
    formedAt: formedAt(g.rows),
    status,
    test: isTest,
    profiles,
    suggestion: status === 'decided' ? null : suggestion(facts, fmt),
    decision: last ? {
      at: last.reviewedAt!,
      by: last.decidedBy,
      kind: decidedRows.some(p => p.verdict === 'different') ? 'different' as const : 'same' as const,
    } : null,
  }
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdmin(req)
  if (!auth.authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  try {
    const db = createAdminClient()
    const L = await load(db)
    const now = new Date()
    const { real, test } = splitGroups(L.cands, L.test.has)
    const realGroups = real.map(g => buildGroup(g, L, now, false))
    const byOld = (a: { formedAt: string }, b: { formedAt: string }) => a.formedAt.localeCompare(b.formedAt)
    const waiting = realGroups.filter(g => g.status === 'waiting' || g.status === 'half').sort(byOld)
    const decided = realGroups.filter(g => g.status === 'decided' || g.status === 'released')
      .sort((a, b) => (b.decision?.at || b.formedAt).localeCompare(a.decision?.at || a.formedAt))
    const testGroups = test.map(g => buildGroup(g, L, now, true)).sort(byOld)

    // Can't be checked: real people only. The property half (a name we cannot
    // key) is computed live, the event half (a lookup that errored) is read
    // from the row — the same split the page has always made.
    const unchecked = L.cands
      .filter(c => !L.test.has(c.user_id))
      .map(c => {
        const h = parseHold(c.duplicate_hold)
        const failed = !!h.notCheckedAt && h.notCheckedReason === 'lookup-failed'
        const reason = failed ? 'lookup-failed' : nameMatchKey(c.full_name) ? null : unkeyableReason(c.full_name)
        return reason ? {
          userId: c.user_id as string, name: (c.full_name as string | null) || null, email: (c.email as string | null) || null,
          joined: c.created_at as string, reason, at: failed ? h.notCheckedAt : null,
        } : null
      })
      .filter(Boolean)
      .sort((a: any, b: any) => (b.at || b.joined).localeCompare(a.at || a.joined))

    return NextResponse.json({
      now: now.toISOString(),
      counts: { waiting: waiting.length, decided: decided.length, test: testGroups.length, unchecked: unchecked.length },
      views: { waiting, decided, test: testGroups, unchecked },
    })
  } catch (e: any) {
    console.error('[admin/duplicates]', e?.message)
    return NextResponse.json({ error: 'The duplicates could not be read' }, { status: 500 })
  }
}

type Action = 'same' | 'different' | 'kept' | 'undo' | 'undo-group'
const ACTIONS: Action[] = ['same', 'different', 'kept', 'undo', 'undo-group']

/**
 * POST { userId, verdict: 'same' | 'different' | 'kept' | 'undo' | 'undo-group' }
 *
 *   same        that profile: hidden, verdict 'same'
 *   different   every profile in the group: verdict 'different'; visible again
 *               ONLY where the duplicate check itself had hidden it
 *   kept        that profile: verdict 'kept', visibility untouched — closes a
 *               half-decided group
 *   undo        the scope of the decision: both rows for 'different', the one
 *               row for 'same' or 'kept'
 *   undo-group  every decided profile in the group (the Decided view's button)
 *
 * Undo puts the record back to unresolved (held again with its ORIGINAL start
 * if it was held) and restores visibleBefore exactly when it was recorded.
 * When it was not (decisions before 9 Dec 2026), visibility is left alone and
 * the response says so.
 */
export async function POST(req: NextRequest) {
  const auth = await verifyAdmin(req)
  if (!auth.authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const admin = auth.email || null

  const body = await req.json().catch(() => ({} as any))
  const userId = typeof body?.userId === 'string' ? body.userId : null
  const action = ACTIONS.includes(body?.verdict) ? body.verdict as Action : null
  if (!userId || !action) return NextResponse.json({ error: `need userId and verdict: ${ACTIONS.join(' | ')}` }, { status: 400 })

  const db = createAdminClient()
  const [test, cands] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<any>(db, 'candidate_profiles', 'user_id, full_name, is_discoverable, duplicate_hold'),
  ])
  const row = cands.find(c => c.user_id === userId)
  if (!row) return NextResponse.json({ error: 'no such candidate' }, { status: 404 })

  // A NULL KEY IS NOT A KEY, AND null === null IS TRUE. Without this, a
  // decision on an unkeyable row would select every OTHER unkeyable row as
  // "the group". The page cannot produce it; the route still refuses it.
  const key = nameMatchKey(row.full_name)
  if (!key) return NextResponse.json({ error: 'this profile has no match key, so it cannot be part of a duplicate group' }, { status: 400 })

  // The group AS SHOWN: same key, and the same side of the test line.
  const side = test.has(userId)
  const group = cands.filter(c => nameMatchKey(c.full_name) === key && test.has(c.user_id) === side)
  if (group.length < 2) return NextResponse.json({ error: 'this profile is not in a group' }, { status: 409 })
  const hold = parseHold(row.duplicate_hold)
  const at = new Date()
  const record = (r: any) => ({ decidedBy: admin, visibleBefore: typeof r.is_discoverable === 'boolean' ? r.is_discoverable : null })
  const write = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await db.from('candidate_profiles').update(patch).eq('user_id', id)
    if (error) throw new Error(error.message)
  }

  try {
    if (action === 'same') {
      if (hold.reviewedAt) return NextResponse.json({ error: 'This profile already has a decision. Undo it first.' }, { status: 409 })
      await write(userId, { duplicate_hold: markReviewed(hold, 'same', at, record(row)), is_discoverable: false })
      console.log(`[duplicates] ${admin} marked ${userId} "same" — hidden (key "${key}")`)
      return NextResponse.json({ ok: true, action, userId })
    }

    if (action === 'kept') {
      if (hold.reviewedAt) return NextResponse.json({ error: 'This profile already has a decision. Undo it first.' }, { status: 409 })
      if (!group.some(c => c.user_id !== userId && parseHold(c.duplicate_hold).verdict === 'same')) {
        return NextResponse.json({ error: 'Keep closes a half-decided group. This group has no profile hidden as the same person.' }, { status: 409 })
      }
      await write(userId, { duplicate_hold: markReviewed(hold, 'kept', at, record(row)) })
      console.log(`[duplicates] ${admin} kept ${userId} — group closed (key "${key}")`)
      return NextResponse.json({ ok: true, action, userId })
    }

    if (action === 'different') {
      if (group.some(c => parseHold(c.duplicate_hold).verdict === 'same')) {
        return NextResponse.json({ error: 'Part of this group is already decided as the same person. Undo that profile first.' }, { status: 409 })
      }
      let madeVisible = 0
      for (const c of group) {
        const h = parseHold(c.duplicate_hold)
        const show = differentMakesVisible(h)
        if (show && !c.is_discoverable) madeVisible++
        await write(c.user_id, { duplicate_hold: markReviewed(h, 'different', at, record(c)), ...(show ? { is_discoverable: true } : {}) })
      }
      console.log(`[duplicates] ${admin} resolved the group as "different" — ${group.length} rows, ${madeVisible} made visible (key "${key}")`)
      return NextResponse.json({ ok: true, action, rows: group.length, madeVisible })
    }

    // undo / undo-group
    const targets = action === 'undo-group'
      ? group.filter(c => parseHold(c.duplicate_hold).reviewedAt)
      : !hold.reviewedAt ? []
      : hold.verdict === 'different' ? group.filter(c => parseHold(c.duplicate_hold).verdict === 'different')
      : [row]
    if (targets.length === 0) return NextResponse.json({ error: 'There is no decision here to undo.' }, { status: 409 })
    let restored = 0, unknown = 0
    for (const c of targets) {
      const h = parseHold(c.duplicate_hold)
      const vb = typeof h.visibleBefore === 'boolean' ? h.visibleBefore : null
      if (vb === null) unknown++; else restored++
      await write(c.user_id, { duplicate_hold: markUndone(h), ...(vb === null ? {} : { is_discoverable: vb }) })
    }
    console.log(`[duplicates] ${admin} undid ${targets.length} decision(s) on key "${key}" — visibility restored ${restored}, not recorded ${unknown}`)
    return NextResponse.json({ ok: true, action, rows: targets.length, visibilityRestored: restored, visibilityNotRecorded: unknown })
  } catch (e: any) {
    console.error('[duplicates] write failed', e?.message)
    return NextResponse.json({ error: 'The decision could not be saved. Nothing after the failure was written; reload to see where it stopped.' }, { status: 500 })
  }
}
