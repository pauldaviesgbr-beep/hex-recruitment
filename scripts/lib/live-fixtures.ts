// LIVE-PROOF FIXTURES MUST NOT OUTLIVE A RUN — EVEN A RUN THAT DIES.
//
// Written 8 Dec 2026, after two network drops during a push left two fixture
// accounts in production — one of them carrying an application that sat at the
// top of /admin/applications and moved the total from 180 to 181.
//
// THE TEARDOWN HAD A `finally`. THAT WAS NOT THE FAULT. Two things were:
//
//   1. Every delete in it was `.then(() => {}, () => {})` — a failed delete was
//      swallowed, so with the network down nothing was removed and nothing said so.
//   2. The checks that followed asked "is the row gone?" by reading it back and
//      treating NO DATA as gone. A read that FAILED also returns no data, so the
//      run printed "cleanup: the fixture candidate is gone" in green over a
//      fixture that was still there. Absence of an answer was read as an answer.
//
// And a `finally` cannot help at all when the process is killed outright.
//
// So three things, and every live proof uses all three:
//
//   persist()   a write retried with backoff, whose failure is RETURNED, never eaten
//   readGone()  'gone' only when a read SUCCEEDED and found nothing; a failed read
//               is 'unknown', which a check must treat as a failure
//   sweep       each proof removes ITS OWN stale fixtures at the start of a run, so
//               whatever a dead run left is gone by the next one
//
// THE SWEEP ONLY TAKES WHAT IS STALE. `verify` and the pre-push hook can run at
// the same time, and a sweep that deleted a sibling's live fixture would turn
// that sibling red mid-run (this project has done exactly that once, with a
// marker-based backstop). Every fixture carries its run's Date.now() stamp, and
// a fixture counts as stale only once its run must be over: a run takes seconds,
// STALE_AFTER_MS is ten minutes.

import type { SupabaseClient } from '@supabase/supabase-js'

/** Override only to demonstrate the sweep, never in verify. */
export const STALE_AFTER_MS = Number(process.env.PROOF_STALE_AFTER_MS ?? 10 * 60 * 1000)

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const BACKOFF = [1000, 2000, 4000, 8000]   // five tries over about 15 seconds

const msg = (e: any) => (e?.message || String(e)).slice(0, 200)

/** A write, retried until it reports no error. Returns null on success or the
 *  last error message. The caller decides what a failure means — it is never
 *  silent. */
export async function persist(fn: () => PromiseLike<{ error: any }>): Promise<string | null> {
  let last = 'not attempted'
  for (let i = 0; i <= BACKOFF.length; i++) {
    try {
      const r = await fn()
      if (!r?.error) return null
      last = msg(r.error)
    } catch (e) { last = msg(e) }
    if (i < BACKOFF.length) await sleep(BACKOFF[i])
  }
  return last
}

export type GoneState = 'gone' | 'present' | `unknown: ${string}`

/** Is the row gone? Only a read that SUCCEEDED and found nothing says so. */
export async function readGone(fn: () => PromiseLike<{ data: any; error: any }>): Promise<GoneState> {
  let last = 'not attempted'
  for (let i = 0; i <= BACKOFF.length; i++) {
    try {
      const r = await fn()
      if (!r?.error) return r.data && (!Array.isArray(r.data) || r.data.length) ? 'present' : 'gone'
      last = msg(r.error)
    } catch (e) { last = msg(e) }
    if (i < BACKOFF.length) await sleep(BACKOFF[i])
  }
  return `unknown: ${last}`
}

/** Delete an auth user. "Already gone" counts as success. */
export async function deleteAuthUser(admin: SupabaseClient, id: string): Promise<string | null> {
  return persist(async () => {
    const r = await admin.auth.admin.deleteUser(id)
    if (r.error && ((r.error as any).status === 404 || /not.?found/i.test(r.error.message))) return { error: null }
    return r
  })
}

/** Is the auth user gone? A 404 is gone; any other error is unknown. */
export async function authUserGone(admin: SupabaseClient, id: string): Promise<GoneState> {
  return readGone(async () => {
    const r = await admin.auth.admin.getUserById(id)
    if (r.error && ((r.error as any).status === 404 || /not.?found/i.test(r.error.message))) return { data: null, error: null }
    return { data: r.data?.user ?? null, error: r.error }
  })
}

/** The run stamp embedded in a fixture marker: the last run of 13 digits. */
export function stampOf(s: string | null | undefined): number | null {
  const m = String(s ?? '').match(/(\d{13})(?!.*\d{13})/)
  return m ? Number(m[1]) : null
}

export const isStale = (stamp: number | null, now = Date.now()) => stamp != null && now - stamp > STALE_AFTER_MS

/** Every auth user whose email matches, read in pages. Throws if it cannot read,
 *  because a sweep that silently saw nothing would be the original fault again. */
export async function authUsersMatching(admin: SupabaseClient, re: RegExp): Promise<{ id: string; email: string }[]> {
  const out: { id: string; email: string }[] = []
  for (let page = 1; page < 50; page++) {
    let users: any[] | null = null, last = ''
    for (let i = 0; i <= BACKOFF.length && users === null; i++) {
      const r = await admin.auth.admin.listUsers({ page, perPage: 1000 }).catch(e => ({ data: null, error: e }))
      if (!r.error && r.data) users = r.data.users
      else { last = msg(r.error); if (i < BACKOFF.length) await sleep(BACKOFF[i]) }
    }
    if (users === null) throw new Error('could not list auth users: ' + last)
    for (const u of users) if (u.email && re.test(u.email)) out.push({ id: u.id, email: u.email })
    if (users.length < 1000) break
  }
  return out
}

/** Rows of a table whose marker column matches, for the sweep. Throws on a
 *  failed read for the same reason. */
export async function rowsMatching(admin: SupabaseClient, table: string, select: string, column: string, likePattern: string, re: RegExp): Promise<any[]> {
  let last = ''
  for (let i = 0; i <= BACKOFF.length; i++) {
    const r = await admin.from(table).select(select).like(column, likePattern).limit(500)
    if (!r.error) return (r.data || []).filter((row: any) => re.test(String(row[column] ?? '')))
    last = msg(r.error)
    if (i < BACKOFF.length) await sleep(BACKOFF[i])
  }
  throw new Error(`could not read ${table}: ${last}`)
}

/** One line per sweep, so a run says what it found as well as what it removed. */
export function sweepReport(label: string, found: number, removed: number, failures: string[]) {
  return found === 0
    ? `  sweep (${label}): no stale fixtures from earlier runs`
    : `  sweep (${label}): ${found} stale fixture row(s) from earlier runs, ${removed} removed` +
      (failures.length ? ` — COULD NOT REMOVE: ${failures.join('; ')}` : '')
}

// ── APPLICATIONS NEED THEIR OWN MARKER ─────────────────────────────────────
// An erasure nulls job_applications.candidate_id, so once a run is past its
// erasure step a dead run's application can no longer be found by its
// candidate. `job_title` is a denormalised copy the erasure plan does not
// touch, so every live proof writes this marker there, and the sweep finds the
// row by it whatever state the run died in.
export const appMarker = (stamp: number) => `Proof fixture ${stamp}`
const APP_MARKER_RE = /^Proof fixture (\d{13})$/

/** Remove stale marked applications left by any dead live-proof run. */
export async function sweepMarkedApplications(admin: SupabaseClient): Promise<string> {
  const rows = (await rowsMatching(admin, 'job_applications', 'id, job_title', 'job_title', 'Proof fixture %', APP_MARKER_RE))
    .filter(r => isStale(stampOf(r.job_title)))
  const failures: string[] = []
  let removed = 0
  for (const r of rows) {
    const e = await persist(() => admin.from('job_applications').delete().eq('id', r.id))
    if (e) failures.push(`${r.job_title}: ${e}`); else { removed++; console.log(`  sweep removed: application ${r.id} (${r.job_title})`) }
  }
  return sweepReport('marked applications', rows.length, removed, failures)
}
