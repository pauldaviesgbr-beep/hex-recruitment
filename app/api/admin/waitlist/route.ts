import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { EMPLOYER_COHORT_CAP } from '@/lib/constants/cohort'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { fetchAll, listAllAuthUsers } from '@/lib/adminData'
import {
  WAITLIST_VIEWS, seatHolders, waiting, testAccounts, advertState, withinJoined, matchesText,
  type WaitlistView, type EmployerFacts, type FormEntry,
} from '@/lib/adminWaitlist'

// Admin queries live data — must not be statically prerendered.
export const dynamic = 'force-dynamic'

// ADMIN WAITLIST (admin round 8, 13 Dec 2026). READ-ONLY.
//
// THE SEAT COUNT IS THE HOMEPAGE'S: count_founding_spots_claimed(), the one
// function the public counter, the signup gate, Overview and the approval link
// all read. The Founding seats list is built here from the rows with the same
// rule (lib/adminWaitlist), and if the two ever disagree this route REFUSES to
// answer rather than show a list that doesn't add up to its own header.
//
// THIS ROUTE NEVER WRITES. scripts/prove-admin-waitlist asserts it carries no
// insert, update, delete, upsert, rpc other than the count, or send.

const PER_PAGE = 25
interface Prof { user_id: string; company_name: string | null; contact_name: string | null; approval_status: string | null; created_at: string }

async function load(db: ReturnType<typeof createAdminClient>) {
  const [test, profs, subs, jobs, apps, forms, users, count] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<Prof>(db, 'employer_profiles', 'user_id, company_name, contact_name, approval_status, created_at'),
    fetchAll<{ id: string; user_id: string; created_at: string }>(db, 'employer_subscriptions', 'id, user_id, created_at'),
    fetchAll<{ id: string; employer_id: string | null; status: string | null }>(db, 'jobs', 'id, employer_id, status'),
    fetchAll<{ id: string; job_id: string; candidate_id: string | null }>(db, 'job_applications', 'id, job_id, candidate_id'),
    fetchAll<FormEntry>(db, 'waitlist', 'id, name, company, email, type, created_at'),
    listAllAuthUsers(db),
    db.rpc('count_founding_spots_claimed'),
  ])
  if (count.error || typeof count.data !== 'number') throw new Error('founding seat count failed')
  const user = new Map(users.map(u => [u.id, u]))
  const subAt = new Map<string, string>()
  for (const s of subs) if (!subAt.has(s.user_id) || s.created_at < subAt.get(s.user_id)!) subAt.set(s.user_id, s.created_at)
  const jobOwner = new Map<string, string>()
  const live = new Map<string, number>(), other = new Map<string, number>(), applications = new Map<string, number>()
  for (const j of jobs) {
    if (!j.employer_id) continue
    jobOwner.set(j.id, j.employer_id)
    const m = j.status === 'active' ? live : other
    m.set(j.employer_id, (m.get(j.employer_id) || 0) + 1)
  }
  // Applications received, applications from test accounts left out (the rule every admin number follows).
  for (const a of apps) {
    const owner = jobOwner.get(a.job_id)
    if (!owner || test.has(a.candidate_id)) continue
    applications.set(owner, (applications.get(owner) || 0) + 1)
  }
  const facts: EmployerFacts[] = profs.map(p => ({
    userId: p.user_id,
    company: p.company_name,
    contact: p.contact_name,
    email: user.get(p.user_id)?.email || null,
    approval: p.approval_status,
    test: test.has(p.user_id),
    house: false,
    signedUpAt: p.created_at,
    subscriptionAt: subAt.get(p.user_id) || null,
    lastSignInAt: user.get(p.user_id)?.last_sign_in_at || null,
    live: live.get(p.user_id) || 0,
    other: other.get(p.user_id) || 0,
    applications: applications.get(p.user_id) || 0,
  }))
  // The house flag, read from the profile itself (the helper only says "test").
  const house = await db.from('employer_profiles').select('user_id').eq('is_house', true)
  if (house.error) throw new Error('house lookup failed')
  const houseIds = new Set((house.data || []).map((r: { user_id: string }) => r.user_id))
  for (const f of facts) f.house = houseIds.has(f.userId)

  const seats = seatHolders(facts)
  if (seats.length !== count.data) throw new Error(`seat list (${seats.length}) disagrees with the seat count (${count.data})`)
  return { facts, seats, waiting: waiting(facts, forms), test: testAccounts(facts), taken: count.data as number }
}
type Loaded = Awaited<ReturnType<typeof load>>

function rowsFor(view: WaitlistView, L: Loaded) {
  if (view === 'seats') return L.seats.map(e => ({
    id: e.userId, source: 'seat' as const, seat: e.seat, place: null, company: e.company, contact: e.contact, email: e.email,
    joinedAt: e.signedUpAt, adverts: { live: e.live, other: e.other }, house: false, type: null,
  }))
  if (view === 'waiting') return L.waiting.map(w => ({
    id: w.id, source: w.source, seat: null, place: w.place, company: w.company, contact: w.contact, email: w.email,
    joinedAt: w.at, adverts: w.source === 'cap' ? { live: w.emp.live, other: w.emp.other } : null, house: false,
    type: w.source === 'form' ? w.type : null,
  }))
  return L.test.map(e => ({
    id: e.userId, source: 'test' as const, seat: null, place: null, company: e.company, contact: e.contact, email: e.email,
    joinedAt: e.signedUpAt, adverts: { live: e.live, other: e.other }, house: e.house, type: null,
  }))
}

export async function GET(req: Request) {
  const { authorized } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient()
  try {
    const L = await load(db)
    const id = sp.get('id')
    if (id) {
      const emp = L.facts.find(e => e.userId === id)
      const seat = L.seats.find(e => e.userId === id)
      const wait = L.waiting.find(w => w.id === id)
      if (emp) {
        return NextResponse.json({
          detail: {
            id: emp.userId, kind: seat ? 'seat' : emp.test ? 'test' : wait ? 'cap' : 'other',
            seat: seat?.seat ?? null, seatAt: seat?.seatAt ?? null, place: wait?.place ?? null,
            company: emp.company, contact: emp.contact, email: emp.email, approval: emp.approval, house: emp.house,
            signedUpAt: emp.signedUpAt, live: emp.live, other: emp.other, applications: emp.applications,
            lastSignInAt: emp.lastSignInAt,
          },
          cap: EMPLOYER_COHORT_CAP,
        })
      }
      if (wait && wait.source === 'form') {
        return NextResponse.json({
          detail: {
            id: wait.id, kind: 'form', seat: null, seatAt: null, place: wait.place, company: wait.company, contact: wait.contact,
            email: wait.email, approval: null, house: false, signedUpAt: wait.at, live: 0, other: 0, applications: 0,
            lastSignInAt: null, type: wait.type,
          },
          cap: EMPLOYER_COHORT_CAP,
        })
      }
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const view = (WAITLIST_VIEWS as readonly string[]).includes(sp.get('view') || '') ? (sp.get('view') as WaitlistView) : 'seats'
    const q = sp.get('q'), joined = sp.get('joined'), adverts = view === 'waiting' ? null : sp.get('adverts')
    const all = rowsFor(view, L)
    const filtered = all.filter(r =>
      matchesText(q, r.company, r.contact, r.email) &&
      withinJoined(r.joinedAt, joined) &&
      (!adverts || (r.adverts ? advertState(r.adverts) === adverts : false)))
    const counts = { seats: L.seats.length, waiting: L.waiting.length, test: L.test.length }
    const summary = { taken: L.taken, cap: EMPLOYER_COHORT_CAP, left: Math.max(0, EMPLOYER_COHORT_CAP - L.taken), waiting: L.waiting.length }
    if (sp.get('all') === '1') return NextResponse.json({ view, rows: filtered, total: filtered.length })
    const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
    const page = Math.min(totalPages, Math.max(1, Number(sp.get('page')) || 1))
    return NextResponse.json({
      view, rows: filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE), total: filtered.length, page, totalPages, perPage: PER_PAGE,
      counts, summary,
    })
  } catch {
    // The message can carry row data; the page only needs to know it failed.
    return NextResponse.json({ error: 'The waitlist did not load' }, { status: 500 })
  }
}
