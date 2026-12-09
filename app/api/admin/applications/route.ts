import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { fetchAll } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { computeCompleteness } from '@/lib/profileCompleteness'
import { extractPath } from '@/lib/storagePath'
import { isResponse, type AppRow, type JobRow } from '@/lib/adminMetrics'
import { applicationIsWaiting } from '@/lib/insightsOverview'
import { importOwners, jobSource, jobState, archiveReasonText, type AdminJobRow } from '@/lib/adminJobs'
import {
  APP_VIEWS, LEGACY_FILTER, buildCtx, inView, isTestApp, appBadge, badgeText, matchesFilters, isNotOpenedView,
  daysSince, timeline, QUEUE_SINCE, type AppView, type AppFacts,
} from '@/lib/adminApplications'

export const dynamic = 'force-dynamic'

// ADMIN APPLICATIONS (admin round 3, 8 Dec 2026) — ONE PASS FOR THE LIST AND
// ITS COUNTS, AND NOTHING THAT WRITES.
//
// Every application, advert and candidate is loaded once; the saved-view
// counts and the list are both decided by lib/adminApplications inView(), so a
// count and the rows it opens cannot disagree. "Not opened since 1 Oct" is the
// Overview's unopenedSinceOct(realApplications(...)).
//
// THERE IS NO POST. Changing an application's status stays the employer's job,
// so admin only looks and exports (the design, and Paul's brief).

const PER_PAGE = 25
type Db = ReturnType<typeof createAdminClient>

interface FullApp extends AppRow { job_title: string | null; cv_url: string | null; cover_letter: string | null }
interface Cand { user_id: string; full_name: string | null; email: string | null; cv_url: string | null }

const JOB_COLS = 'id, title, company, location, status, posted_at, created_at, views, category, employer_id, ' +
  'is_recruiter_posting, source_url, archive_reason, archive_note, filled_application_id'

// THE CV IS SIGNED HERE, NOT IN THE BROWSER. Signing in the browser uses the
// signed-in admin's own session, which need not reach the CV bucket, and a
// link that fails to sign renders nothing at all — the button just vanished
// in the first drive. The admin client signs it; a failure is said out loud.
async function signCv(db: Db, raw: string | null): Promise<string | null> {
  if (!raw) return null
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  if (raw.startsWith('http') && !raw.includes(base)) return raw
  const path = extractPath(raw)
  if (!path) return null
  const { data, error } = await db.storage.from('profiles').createSignedUrl(path, 3600)
  return error || !data?.signedUrl ? null : data.signedUrl
}

async function load(db: Db) {
  const [test, jobs, apps, cands, cvs] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<AdminJobRow>(db, 'jobs', JOB_COLS),
    fetchAll<FullApp>(db, 'job_applications', 'id, job_id, candidate_id, status, viewed_at, applied_at, job_title, cv_url'),
    fetchAll<Cand>(db, 'candidate_profiles', 'user_id, full_name, email, cv_url'),
    fetchAll<{ user_id: string }>(db, 'candidate_cvs', 'user_id'),
  ])
  const jobsById = new Map<string, JobRow>(jobs.map(j => [j.id, j as unknown as JobRow]))
  const fullJob = new Map(jobs.map(j => [j.id, j]))
  const ctx = buildCtx(apps, jobsById, test.has)
  const owners = importOwners(jobs)
  const candBy = new Map(cands.map(c => [c.user_id, c]))
  const built = new Set(cvs.map(c => c.user_id))
  return { apps, jobs, fullJob, ctx, owners, candBy, built }
}
type Loaded = Awaited<ReturnType<typeof load>>

function facts(a: FullApp, L: Loaded): AppFacts {
  const j = L.fullJob.get(a.job_id)
  const c = a.candidate_id ? L.candBy.get(a.candidate_id) : undefined
  return {
    name: (c?.full_name || '').trim() || null,
    title: j?.title || a.job_title || null,
    company: j?.company || null,
    source: j ? jobSource(j, L.owners) : 'imported',
  }
}

function toRow(a: FullApp, L: Loaded, now: Date) {
  const f = facts(a, L)
  const c = a.candidate_id ? L.candBy.get(a.candidate_id) : undefined
  const cvUrl = a.candidate_id ? (a.cv_url || c?.cv_url || null) : null
  return {
    id: a.id,
    candidateId: a.candidate_id,
    erased: !a.candidate_id,
    name: f.name,
    email: c?.email || null,
    hasCv: !!cvUrl || (!!a.candidate_id && L.built.has(a.candidate_id)),
    cvUrl,
    test: isTestApp(a, L.ctx),
    jobId: a.job_id,
    title: f.title,
    company: f.company,
    source: f.source,
    appliedAt: a.applied_at,
    viewedAt: a.viewed_at,
    status: a.status,
    badge: appBadge(a),
    badgeText: badgeText(a),
    // Days waiting, only while it really is waiting (Q3: never for an erased candidate).
    waitDays: a.candidate_id && applicationIsWaiting(a) ? daysSince(a.applied_at, now) : null,
  }
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient(token)
  const appId = sp.get('appId')
  if (appId && sp.get('cv') === '1') return cvLink(db, appId)
  if (appId) return detail(db, appId)

  try {
    const L = await load(db)
    const now = new Date()
    const asked = sp.get('view') || LEGACY_FILTER[sp.get('filter') || ''] || 'all'
    const view = ((APP_VIEWS as readonly string[]).includes(asked) ? asked : 'all') as AppView
    const counts = Object.fromEntries(APP_VIEWS.map(v => [v, L.apps.filter(a => inView(a, v, L.ctx)).length])) as Record<AppView, number>

    const flt = { q: sp.get('q'), employer: sp.get('employer'), source: sp.get('source'), applied: sp.get('applied'), status: sp.get('status') }
    const inThisView = L.apps.filter(a => inView(a, view, L.ctx))
    const rows = inThisView.filter(a => matchesFilters(a, facts(a, L), flt, now))

    const sort = sp.get('sort') || 'applied'
    const dir = sp.get('dir') === 'asc' ? 1 : sp.get('dir') === 'desc' ? -1 : (sort === 'applied' && isNotOpenedView(view) ? 1 : -1)
    rows.sort((a, b) => {
      const cmp = sort === 'candidate' ? (facts(a, L).name || '~').localeCompare(facts(b, L).name || '~')
        : sort === 'opened' ? (a.viewed_at || '').localeCompare(b.viewed_at || '')
        : a.applied_at.localeCompare(b.applied_at)
      return cmp * dir || a.id.localeCompare(b.id)
    })

    // Filter choices come from the view the person is in, most common first.
    const tally = (pick: (a: FullApp) => string | null) => {
      const m = new Map<string, number>()
      inThisView.forEach(a => { const k = pick(a); if (k) m.set(k, (m.get(k) || 0) + 1) })
      return Array.from(m.entries()).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([k]) => k)
    }

    const all = sp.get('all') === '1'
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
    const shown = Math.min(page, totalPages)
    return NextResponse.json({
      view,
      rows: (all ? rows : rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)).map(a => toRow(a, L, now)),
      total: rows.length,
      page: shown,
      totalPages,
      perPage: PER_PAGE,
      counts,
      options: {
        employers: tally(a => facts(a, L).company),
        sources: tally(a => facts(a, L).source),
        statuses: tally(a => { const b = appBadge(a); return b === 'erased' || b === 'other' ? null : b }),
      },
    })
  } catch (e: any) {
    console.error('[admin/applications]', e?.message)
    return NextResponse.json({ error: 'The applications could not be read' }, { status: 500 })
  }
}

/** The row's "View CV": one signed link, nothing else. */
async function cvLink(db: Db, appId: string) {
  try {
    const { data: a, error } = await db.from('job_applications').select('candidate_id, cv_url').eq('id', appId).maybeSingle()
    if (error) throw error
    if (!a || !a.candidate_id) return NextResponse.json({ error: 'No CV' }, { status: 404 })
    let raw = a.cv_url as string | null
    if (!raw) {
      const { data: p } = await db.from('candidate_profiles').select('cv_url').eq('user_id', a.candidate_id).maybeSingle()
      raw = (p?.cv_url as string | null) || null
    }
    const url = await signCv(db, raw)
    if (!url) return NextResponse.json({ error: 'The CV could not be opened' }, { status: 404 })
    return NextResponse.json({ url })
  } catch (e: any) {
    console.error('[admin/applications cv]', e?.message)
    return NextResponse.json({ error: 'The CV could not be opened' }, { status: 500 })
  }
}

async function detail(db: Db, appId: string) {
  try {
    const { data: a0, error } = await db.from('job_applications')
      .select('id, job_id, candidate_id, status, viewed_at, applied_at, job_title, cv_url, cover_letter')
      .eq('id', appId).maybeSingle()
    if (error) throw error
    if (!a0) return NextResponse.json({ error: 'Application not found' }, { status: 404 })
    const a = a0 as FullApp
    const now = new Date()
    const [L, evRes, profRes] = await Promise.all([
      load(db),
      db.from('application_status_events').select('from_status, to_status, occurred_at').eq('application_id', appId).order('occurred_at', { ascending: true }),
      a.candidate_id ? db.from('candidate_profiles').select('*').eq('user_id', a.candidate_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ])
    if (evRes.error) throw evRes.error
    if (profRes.error) throw profRes.error
    const row = toRow(a, L, now)
    const job = L.fullJob.get(a.job_id) || null

    // The candidate block, computed the way Users computes it.
    let candidate = null
    if (a.candidate_id) {
      const p = profRes.data as any
      const theirs = L.apps.filter(x => x.candidate_id === a.candidate_id)
      candidate = {
        completeness: p ? computeCompleteness(p, 'candidate').percent : null,
        hasCv: row.hasCv,
        hasPhoto: !!(p?.profile_picture_url || p?.dashboard_photo_url),
        applied: theirs.length,
        heardBack: theirs.filter(isResponse).length,
      }
    }

    // The advert block. Applications are REAL ones (Q8), so they sit beside
    // the not-opened count, which is real too.
    let advert = null
    if (job) {
      const realOnJob = L.apps.filter(x => x.job_id === job.id && L.ctx.realIds.has(x.id))
      // Every application on this employer's adverts except test accounts. An
      // erased candidate's application counts: opening it was the employer's act
      // (Goldenkeys' last opening, 26 Aug, is one).
      const employerApps = L.apps.filter(x => !isTestApp(x, L.ctx) && L.fullJob.get(x.job_id)?.employer_id === job.employer_id)
      let lastOpened: string | null = null
      for (const x of employerApps) if (x.viewed_at && (!lastOpened || x.viewed_at > lastOpened)) lastOpened = x.viewed_at
      advert = {
        id: job.id,
        state: jobState(job.status),
        reason: archiveReasonText(job),
        applications: realOnJob.length,
        notOpenedSinceOct: realOnJob.filter(x => L.ctx.queueIds.has(x.id)).length,
        notOpenedBeforeOct: realOnJob.filter(x => x.applied_at < QUEUE_SINCE && applicationIsWaiting(x)).length,
        lastOpened,
        test: isTestApp(a, L.ctx),
      }
    }

    const cvSignedUrl = await signCv(db, row.cvUrl)
    return NextResponse.json({
      application: row,
      cvSignedUrl,
      // Q5: the candidate's own words, or nothing. Erasure clears it.
      coverLetter: a.candidate_id ? (a.cover_letter || '').trim() || null : null,
      timeline: timeline(a, evRes.data || [], now),
      candidate,
      advert,
    })
  } catch (e: any) {
    console.error('[admin/applications detail]', e?.message)
    return NextResponse.json({ error: 'The application could not be read' }, { status: 500 })
  }
}

