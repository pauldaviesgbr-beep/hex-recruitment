import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { fetchAll, listAllAuthUsers, loadCore } from '@/lib/adminData'
import {
  QUEUE_SINCE, SIGNUP_TARGET, realApplications, weeklySignups, pace, funnel, placements,
  unopenedSinceOct, lastOpened, neverPostedDirect, medianHours, type CandRow, type EmployerRow,
} from '@/lib/adminMetrics'
import { parseHold } from '@/lib/duplicateHold'
import { waitingGroups } from '@/lib/adminDuplicates'
import { statusOf, isTestReview, inView, type ReviewRow } from '@/lib/adminReviews'

export const dynamic = 'force-dynamic'

// THE ADMIN OVERVIEW, ONE CARD PER SECTION.
//
// Each card asks for its own section, so one failing read fails one card and
// the others still show (the brief: a failed load is never a zero). Every
// number leaves test accounts out through lib/adminTestAccounts.ts.
//
//   ?section=tiles | signups | queue | sources | funnel | employers | badges | footnote
//
// The shell's menu badges and the queue call the SAME functions, so the
// Applications badge, the queue's number and the Applications filter's list
// cannot disagree.

type Db = ReturnType<typeof createAdminClient>

async function realCandidates(db: Db, isTest: (id: string) => boolean) {
  const [cands, cvs] = await Promise.all([
    fetchAll<any>(db, 'candidate_profiles', 'user_id, created_at, cv_url, signup_source, signup_source_basis, full_name, duplicate_hold'),
    fetchAll<{ user_id: string }>(db, 'candidate_cvs', 'user_id'),
  ])
  const cvSet = new Set(cvs.map(c => c.user_id))
  const real = cands.filter(c => !isTest(c.user_id))
  const rows: CandRow[] = real.map(c => ({
    user_id: c.user_id, created_at: c.created_at, signup_source: c.signup_source,
    hasCv: !!c.cv_url || cvSet.has(c.user_id),
  }))
  return { all: cands, real, rows }
}

async function realEmployers(db: Db, isTest: (id: string) => boolean): Promise<EmployerRow[]> {
  const emps = await fetchAll<EmployerRow>(db, 'employer_profiles', 'user_id, company_name, is_recruiter, approval_status')
  return emps.filter(e => !isTest(e.user_id) && e.approval_status !== 'rejected')
}

async function notHiringSet(db: Db): Promise<Set<string>> {
  const rows = await fetchAll<{ employer_user_id: string; not_hiring_at: string | null }>(
    db, 'admin_employer_flags', 'employer_user_id, not_hiring_at')
  return new Set(rows.filter(r => r.not_hiring_at).map(r => r.employer_user_id))
}

/** Who has posted a job advert OR a shift, ever. */
async function postedBySet(db: Db, jobs: { employer_id: string | null; is_recruiter_posting: boolean | null }[]) {
  const shifts = await fetchAll<{ employer_id: string | null }>(db, 'temp_posts', 'id, employer_id')
  const s = new Set<string>()
  jobs.forEach(j => { if (j.employer_id && !j.is_recruiter_posting) s.add(j.employer_id) })
  shifts.forEach(t => { if (t.employer_id) s.add(t.employer_id) })
  return s
}

/**
 * Duplicate groups waiting for a decision, test accounts left out BEFORE
 * grouping. Since admin round 4 this IS /admin/duplicates' Waiting view: the
 * same imported function, not a restatement of it.
 */
function duplicateGroupsWaiting(cands: any[], isTest: (id: string) => boolean): number {
  return waitingGroups(cands, isTest)
}

async function section(name: string, db: Db, url: URL) {
  const now = new Date()
  const core = await loadCore(db)
  const isTest = core.test.has
  const real = realApplications(core.apps, core.jobsById, isTest)
  // "Hired" = the recorded hire on a real filled advert (admin round 2).
  const hired = placements(core.jobs, isTest)

  switch (name) {
    case 'badges': {
      const cands = await fetchAll<any>(db, 'candidate_profiles', 'user_id, full_name, duplicate_hold')
      // The Duplicates count keeps the signups the dedup COULD NOT CHECK (a
      // lookup that errored): if the dedup breaks, groups go to zero and only
      // this keeps the badge honest. Same rule the old menu used.
      const lookupFailures = cands.filter(c => {
        if (isTest(c.user_id)) return false
        const h = parseHold(c.duplicate_hold)
        return !!h.notCheckedAt && h.notCheckedReason === 'lookup-failed'
      }).length
      return {
        applicationsUnopened: unopenedSinceOct(real).length,
        duplicateGroups: duplicateGroupsWaiting(cands, isTest),
        lookupFailures,
      }
    }

    case 'tiles': {
      const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 30))
      const since = new Date(now.getTime() - days * 86400000).toISOString()
      const [cands, seats, emps] = await Promise.all([
        realCandidates(db, isTest),
        db.rpc('count_founding_spots_claimed'),
        realEmployers(db, isTest),
      ])
      if (seats.error) throw new Error(`founding seats: ${seats.error.message}`)
      const weeks = weeklySignups(cands.rows.map(c => c.created_at), now)
      const p = pace(cands.rows.length, weeks, now)
      const f = funnel(cands.rows, real, hired)
      const live = core.jobs.filter(j => j.status === 'active')
      const empName = new Map(emps.map(e => [e.user_id, e.company_name || 'Unnamed']))
      const liveBy: Record<string, number> = {}
      live.forEach(j => {
        const k = (j.employer_id && empName.get(j.employer_id)) || j.company || 'Unknown'
        liveBy[k] = (liveBy[k] || 0) + 1
      })
      const everPostedByEmployers = core.jobs.filter(j => !j.is_recruiter_posting && j.employer_id && !isTest(j.employer_id)).length
      return {
        days,
        signups: { total: cands.rows.length, inWindow: cands.rows.filter(c => c.created_at >= since).length, slowing: p.slowing, recentAvg: p.recentAvg },
        response: { got: f.gotResponse, of: f.applied, waiting: f.applied - f.gotResponse, hired: f.hired },
        board: { live: live.length, byCompany: Object.entries(liveBy).map(([company, n]) => ({ company, n })).sort((a, b) => b.n - a.n), everPostedByEmployers },
        seats: { taken: Number(seats.data) || 0, of: 100 },
      }
    }

    case 'signups': {
      const cands = await realCandidates(db, isTest)
      const weeks = weeklySignups(cands.rows.map(c => c.created_at), now)
      return { weeks, pace: pace(cands.rows.length, weeks, now), target: SIGNUP_TARGET }
    }

    case 'queue': {
      const [cands, emps, notHiring, reviews, reports] = await Promise.all([
        fetchAll<any>(db, 'candidate_profiles', 'user_id, full_name, duplicate_hold'),
        realEmployers(db, isTest),
        notHiringSet(db),
        // The same rule as the Reviews console's Flagged view (admin round 6):
        // flagged, not hidden, test reviews left out.
        db.from('company_reviews').select('id, reviewer_id, employer_id, company_name, is_flagged, hidden_at').eq('is_flagged', true),
        fetchAll<{ reporter_id: string | null; status: string | null }>(db, 'content_reports', 'id, reporter_id, status'),
      ])
      if (reviews.error) throw new Error(`reviews: ${reviews.error.message}`)
      const unopened = unopenedSinceOct(real)
      const byCompany: Record<string, number> = {}
      const empName = new Map(emps.map(e => [e.user_id, e.company_name || 'Unnamed']))
      unopened.forEach(a => {
        const job = core.jobsById.get(a.job_id)
        const k = (job?.employer_id && empName.get(job.employer_id)) || job?.company || 'Unknown'
        byCompany[k] = (byCompany[k] || 0) + 1
      })
      const posted = await postedBySet(db, core.jobs)
      const never = neverPostedDirect(emps, posted, notHiring, isTest)
      const openReports = reports.filter(r => r.status === 'open' && !isTest(r.reporter_id)).length
      return {
        since: QUEUE_SINCE,
        unopened: {
          count: unopened.length,
          byCompany: Object.entries(byCompany).map(([company, n]) => ({ company, n })).sort((a, b) => b.n - a.n),
          lastOpened: lastOpened(real),
        },
        neverPosted: never.map(e => ({ id: e.user_id, company: e.company_name || 'Unnamed' })),
        duplicateGroups: duplicateGroupsWaiting(cands, isTest),
        flagged: {
          reviews: ((reviews.data || []) as Pick<ReviewRow, 'reviewer_id' | 'employer_id' | 'company_name' | 'is_flagged' | 'hidden_at'>[])
            .filter(r => inView({ status: statusOf(r), test: isTestReview(r, core.test) }, 'flagged')).length,
          reports: openReports,
        },
        checkedAt: now.toISOString(),
      }
    }

    case 'sources': {
      const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 30))
      const since = new Date(now.getTime() - days * 86400000).toISOString()
      const cands = await realCandidates(db, isTest)
      const inWindow = cands.real.filter((c: any) => c.created_at >= since)
      const by: Record<string, number> = {}
      let notRecorded = 0
      inWindow.forEach((c: any) => {
        const s = (c.signup_source || '').trim()
        if (!s || s.toLowerCase() === 'unknown') notRecorded++
        else by[s] = (by[s] || 0) + 1
      })
      return {
        days,
        total: inWindow.length,
        sources: Object.entries(by).map(([source, n]) => ({ source, n })).sort((a, b) => b.n - a.n),
        notRecorded,
      }
    }

    case 'footnote': {
      // Imported listings: every advert Thrive published on an agency's
      // behalf, ever. "Retired" is the archived ones (the weekly reconcile
      // archives a vacancy that is gone from the agency's own site).
      const imported = core.jobs.filter(j => j.is_recruiter_posting)
      return {
        imported: imported.length,
        retired: imported.filter(j => j.status === 'archived').length,
        applications: real.length,
      }
    }

    case 'funnel': {
      const cands = await realCandidates(db, isTest)
      return { all: funnel(cands.rows, real, hired), sinceOct: funnel(cands.rows, real, hired, QUEUE_SINCE), since: QUEUE_SINCE }
    }

    case 'employers': {
      const [emps, notHiring, users] = await Promise.all([
        realEmployers(db, isTest), notHiringSet(db), listAllAuthUsers(db),
      ])
      const posted = await postedBySet(db, core.jobs)
      const lastIn = new Map(users.map(u => [u.id, u.last_sign_in_at || null]))
      // "Listings imported by Thrive" is a fact about the ADVERTS, not the agency flag:
      // Collins King are an agency who post through the form themselves.
      const importedFor = new Set(core.jobs.filter(j => j.is_recruiter_posting && j.employer_id).map(j => j.employer_id as string))
      const stats = new Map<string, { received: number; opened: number; lags: number[] }>()
      real.forEach(a => {
        const emp = core.jobsById.get(a.job_id)?.employer_id
        if (!emp) return
        const s = stats.get(emp) || { received: 0, opened: 0, lags: [] }
        s.received++
        if (a.viewed_at) {
          s.opened++
          s.lags.push((new Date(a.viewed_at).getTime() - new Date(a.applied_at).getTime()) / 3600000)
        }
        stats.set(emp, s)
      })
      const rows = emps.map(e => {
        const s = stats.get(e.user_id) || { received: 0, opened: 0, lags: [] }
        const status = notHiring.has(e.user_id) ? 'not-hiring' : posted.has(e.user_id) ? 'posted' : importedFor.has(e.user_id) ? 'imported' : 'never-posted'
        return {
          id: e.user_id,
          company: e.company_name || 'Unnamed',
          kind: e.is_recruiter ? 'Agency' : 'Direct',
          status,
          lastSignIn: lastIn.get(e.user_id) || null,
          received: s.received,
          opened: s.opened,
          medianHoursToOpen: medianHours(s.lags),
          notHiring: notHiring.has(e.user_id),
        }
      })
      // WHO NEEDS A NUDGE FIRST: direct employers who never posted, then the
      // most unopened applications, then the stalest sign-in.
      const rank = (r: typeof rows[number]) => (r.status === 'never-posted' ? 0 : r.status === 'not-hiring' ? 3 : 1)
      rows.sort((a, b) =>
        rank(a) - rank(b) ||
        (b.received - b.opened) - (a.received - a.opened) ||
        (a.lastSignIn || '').localeCompare(b.lastSignIn || ''))
      return { rows }
    }
  }
  throw new Error(`unknown section "${name}"`)
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const url = new URL(req.url)
  const name = url.searchParams.get('section') || ''
  try {
    const db = createAdminClient(token)
    return NextResponse.json(await section(name, db, url))
  } catch (e: any) {
    // A failure is a failure: the card says nothing was read. Never a zero.
    console.error(`[admin/overview:${name}]`, e?.message)
    return NextResponse.json({ error: 'Could not read this section' }, { status: 500 })
  }
}

// MARK AN EMPLOYER "NOT HIRING" (or undo it). Paul's friends who signed up as
// a favour: the queue stops nagging, nothing is hidden or deleted, and the
// mark lives in an admin-only table the employer can never read.
export async function POST(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const employerId = String(body.employerId || '')
  const notHiring = Boolean(body.notHiring)
  if (!/^[0-9a-f-]{36}$/.test(employerId)) return NextResponse.json({ error: 'Bad employer id' }, { status: 400 })
  const db = createAdminClient(token)
  const { data: emp } = await db.from('employer_profiles').select('user_id').eq('user_id', employerId).maybeSingle()
  if (!emp) return NextResponse.json({ error: 'No such employer' }, { status: 404 })
  const { error } = await db.from('admin_employer_flags').upsert(
    { employer_user_id: employerId, not_hiring_at: notHiring ? new Date().toISOString() : null, updated_at: new Date().toISOString() },
    { onConflict: 'employer_user_id' },
  )
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  return NextResponse.json({ ok: true, notHiring })
}
