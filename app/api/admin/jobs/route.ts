import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { resolveAndStoreJobArea } from '@/lib/jobAreaSync'
import { fetchAll } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { realApplications, unopenedSinceOct, type AppRow, type JobRow } from '@/lib/adminMetrics'
import {
  JOB_VIEWS, ARCHIVE_REASONS, JOB_EVENTS_SINCE, importOwners, jobSource, jobState, archiveReasonText,
  appStatsByJob, appSubText, inView, matchesFilters, worstFirst, payText,
  type JobView, type AdminJobRow, type ViewCtx,
} from '@/lib/adminJobs'

export const dynamic = 'force-dynamic'

// ADMIN JOBS (admin round 2, 8 Dec 2026) — ONE PASS FOR THE LIST AND ITS COUNTS.
//
// Every advert and every application is loaded once. The saved-view counts and
// the list are both decided by lib/adminJobs inView(), so a count and the rows
// it opens cannot disagree. Not opened is the Overview's unopenedSinceOct().
//
// THE ACTIONS ARE ARCHIVE, UNDO, RESTORE AND MARK FILLED. Nothing else:
//   · no Feature (Paul, Q4): jobs.urgent is the EMPLOYER'S own "Urgent" tag
//     and candidates see it, so the console never sets it;
//   · no Fill-without-a-hire: "filled" means a hire through Thrive, so Mark
//     filled records WHICH application (jobs.filled_application_id) and leaves
//     the application's status alone, so nobody is notified and no open offer
//     is accepted by the database's status cascade;
//   · no expiry: adverts never expire.
// Every write is guarded by the status it expects (an archive only touches
// live adverts, an Undo only touches adverts still archived), so a stale
// screen cannot overwrite a newer change.

const PER_PAGE = 25
type Db = ReturnType<typeof createAdminClient>

const JOB_COLS = 'id, title, company, location, status, posted_at, created_at, views, category, employer_id, ' +
  'is_recruiter_posting, source_url, archive_reason, archive_note, filled_application_id'

async function load(db: Db) {
  const [test, jobs, apps] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<AdminJobRow>(db, 'jobs', JOB_COLS),
    fetchAll<AppRow>(db, 'job_applications', 'id, job_id, candidate_id, status, viewed_at, applied_at'),
  ])
  const jobsById = new Map<string, JobRow>(jobs.map(j => [j.id, j as unknown as JobRow]))
  const real = realApplications(apps, jobsById, test.has)
  const owners = importOwners(jobs)
  const stats = appStatsByJob(apps, real)
  const ctx: ViewCtx = { isTest: test.has, owners, stats }
  return { test, jobs, apps, real, ctx }
}

function toRow(j: AdminJobRow, ctx: ViewCtx) {
  const s = ctx.stats.get(j.id)
  return {
    id: j.id,
    title: j.title,
    company: j.company,
    location: j.location,
    postedAt: j.posted_at,
    source: jobSource(j, ctx.owners),
    state: jobState(j.status),
    status: j.status,
    reason: archiveReasonText(j),
    views: j.views || 0,
    applications: s?.total || 0,
    notOpened: s?.notOpened || 0,
    oldestUnopened: s?.oldestUnopened || null,
    sub: appSubText(s),
    sector: j.category,
    test: ctx.isTest(j.employer_id),
  }
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient(token)
  const jobId = sp.get('jobId')
  if (jobId) return detail(db, jobId)

  try {
    const { jobs, real, ctx } = await load(db)
    const now = new Date()
    const view = (JOB_VIEWS as readonly string[]).includes(sp.get('view') || '') ? sp.get('view') as JobView : 'live'
    const counts = Object.fromEntries(JOB_VIEWS.map(v => [v, jobs.filter(j => inView(j, v, ctx)).length])) as Record<JobView, number>

    const filters = {
      q: sp.get('q'), company: sp.get('company'), source: sp.get('source'),
      location: sp.get('location'), posted: sp.get('posted'), sector: sp.get('sector'),
    }
    const inThisView = jobs.filter(j => inView(j, view, ctx))
    let rows = inThisView.filter(j => matchesFilters(j, filters, ctx, now))

    const sort = sp.get('sort') || (view === 'notopened' ? 'notopened' : 'posted')
    const dir = sp.get('dir') === 'asc' ? 1 : -1
    rows.sort((a, b) => {
      if (sort === 'notopened') return worstFirst(a, b, ctx.stats)
      const sa = ctx.stats.get(a.id), sb = ctx.stats.get(b.id)
      const cmp = sort === 'title' ? (a.title || '').localeCompare(b.title || '')
        : sort === 'applications' ? (sa?.total || 0) - (sb?.total || 0)
        : sort === 'views' ? (a.views || 0) - (b.views || 0)
        : (a.posted_at || '').localeCompare(b.posted_at || '')
      return cmp * dir
    })

    // Filter choices come from the view the person is in, most common first.
    const tally = (pick: (j: AdminJobRow) => string | null) => {
      const m = new Map<string, number>()
      inThisView.forEach(j => { const k = pick(j); if (k) m.set(k, (m.get(k) || 0) + 1) })
      return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k)
    }

    const all = sp.get('all') === '1'
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
    const shown = Math.min(page, totalPages)
    const unopenedInList = rows.reduce((n, j) => n + (ctx.stats.get(j.id)?.notOpened || 0), 0)
    return NextResponse.json({
      rows: (all ? rows : rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)).map(j => toRow(j, ctx)),
      total: rows.length,
      page: shown,
      totalPages,
      perPage: PER_PAGE,
      counts,
      // The Not opened view's total of applications, from the Overview's rule.
      unopened: { inList: unopenedInList, all: unopenedSinceOct(real).length },
      options: {
        companies: tally(j => j.company),
        sources: tally(j => jobSource(j, ctx.owners)),
        locations: tally(j => j.location).slice(0, 40),
        sectors: tally(j => j.category),
      },
    })
  } catch (e: any) {
    console.error('[admin/jobs]', e?.message)
    return NextResponse.json({ error: 'The adverts could not be read' }, { status: 500 })
  }
}

async function detail(db: Db, jobId: string) {
  try {
    const { data: job, error } = await db.from('jobs')
      .select(JOB_COLS + ', salary_min, salary_max, salary_type, employment_type')
      .eq('id', jobId).maybeSingle()
    if (error) throw error
    if (!job) return NextResponse.json({ error: 'Advert not found' }, { status: 404 })
    const j = job as any
    const [{ ctx }, appsRes, eventsRes] = await Promise.all([
      load(db),
      db.from('job_applications').select('id, candidate_id, status, viewed_at, applied_at, cv_url').eq('job_id', jobId).order('applied_at', { ascending: false }),
      db.from('job_events').select('id, from_status, to_status, archive_reason, archive_note, application_id, occurred_at').eq('job_id', jobId).order('occurred_at', { ascending: true }),
    ])
    if (appsRes.error) throw appsRes.error
    if (eventsRes.error) throw eventsRes.error
    const apps = appsRes.data || []
    const candIds = apps.map(a => a.candidate_id).filter(Boolean) as string[]
    const names = new Map<string, { name: string | null; hasCv: boolean }>()
    if (candIds.length) {
      const [{ data: cands, error: cErr }, { data: cvs }] = await Promise.all([
        db.from('candidate_profiles').select('user_id, full_name, cv_url').in('user_id', candIds),
        db.from('candidate_cvs').select('user_id').in('user_id', candIds),
      ])
      if (cErr) throw cErr
      const built = new Set((cvs || []).map(c => c.user_id))
      ;(cands || []).forEach(c => names.set(c.user_id, { name: c.full_name || null, hasCv: !!c.cv_url || built.has(c.user_id) }))
    }
    const appName = (id: string | null) => {
      const a = apps.find(x => x.id === id)
      if (!a) return null
      return a.candidate_id ? (names.get(a.candidate_id)?.name || 'No name given') : 'An erased applicant'
    }
    const s = ctx.stats.get(jobId)
    return NextResponse.json({
      job: {
        ...toRow(j, ctx),
        pay: payText(j.salary_min, j.salary_max, j.salary_type),
        type: Array.isArray(j.employment_type) && j.employment_type.length ? j.employment_type.join(' · ') : null,
        onBoardSince: j.posted_at || j.created_at,
        lastApplied: s?.lastApplied || null,
        hiredName: j.filled_application_id ? appName(j.filled_application_id) : null,
        historyStarts: (j.created_at || j.posted_at || '') < JOB_EVENTS_SINCE ? JOB_EVENTS_SINCE : null,
      },
      applications: apps.map(a => ({
        id: a.id,
        candidateId: a.candidate_id,
        name: a.candidate_id ? (names.get(a.candidate_id)?.name || null) : null,
        erased: !a.candidate_id,
        appliedAt: a.applied_at,
        openedAt: a.viewed_at,
        status: a.status,
        hasCv: !!a.cv_url || (a.candidate_id ? !!names.get(a.candidate_id)?.hasCv : false),
        test: ctx.isTest(a.candidate_id),
      })),
      events: (eventsRes.data || []).map(e => ({ ...e, hiredName: e.application_id ? appName(e.application_id) : null })),
    })
  } catch (e: any) {
    console.error('[admin/jobs detail]', e?.message)
    return NextResponse.json({ error: 'The advert could not be read' }, { status: 500 })
  }
}

const bad = (msg: string) => NextResponse.json({ error: msg }, { status: 400 })

export async function POST(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const body = await req.json().catch(() => null)
  if (!body) return bad('No request body')
  const db = createAdminClient(token)
  const isUuid = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)

  try {
    switch (body.action) {
      case 'archive': {
        const ids: string[] = Array.isArray(body.jobIds) ? body.jobIds.filter(isUuid) : []
        const reason = body.reason
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : ''
        if (!ids.length) return bad('No adverts chosen')
        if (!(ARCHIVE_REASONS as readonly string[]).includes(reason)) return bad('Choose a reason')
        if (reason === 'other' && !note) return bad('Add a short note for "Other"')
        // What each advert was, so Undo can put exactly that back.
        const { data: before, error: bErr } = await db.from('jobs')
          .select('id, status, archive_reason, archive_note').in('id', ids)
        if (bErr) throw bErr
        const live = (before || []).filter(j => j.status === 'active')
        if (!live.length) return NextResponse.json({ archived: 0, skipped: ids.length, previous: [] })
        const { data: done, error } = await db.from('jobs')
          .update({ status: 'archived', archive_reason: reason, archive_note: reason === 'other' ? note : null })
          .in('id', live.map(j => j.id)).eq('status', 'active')
          .select('id')
        if (error) throw error
        const doneIds = new Set((done || []).map(d => d.id))
        return NextResponse.json({
          archived: doneIds.size,
          skipped: ids.length - doneIds.size,
          previous: live.filter(j => doneIds.has(j.id)),
        })
      }
      case 'undo_archive': {
        const prev: { id: string; status: string; archive_reason: string | null; archive_note: string | null }[] =
          Array.isArray(body.previous) ? body.previous.filter((p: any) => isUuid(p?.id) && p.status === 'active') : []
        if (!prev.length) return bad('Nothing to undo')
        let restored = 0
        for (const p of prev) {
          // Only an advert that is STILL archived goes back; a later change wins.
          const { data, error } = await db.from('jobs')
            .update({ status: p.status, archive_reason: p.archive_reason, archive_note: p.archive_note })
            .eq('id', p.id).eq('status', 'archived').select('id')
          if (error) throw error
          restored += (data || []).length
        }
        return NextResponse.json({ restored, of: prev.length })
      }
      case 'restore': {
        if (!isUuid(body.jobId)) return bad('No advert chosen')
        const { data, error } = await db.from('jobs')
          .update({ status: 'active' })
          .eq('id', body.jobId).in('status', ['archived', 'expired', 'filled'])
          .select('id')
        if (error) throw error
        if (!data?.length) return NextResponse.json({ error: 'That advert is already live, so nothing was changed.' }, { status: 409 })
        // An advert archived before preferred areas existed comes back with no
        // area, which would make it un-filterable. Resolve it now it's live.
        const area = await resolveAndStoreJobArea(db, body.jobId).catch(() => null)
        if (!area?.ok) console.warn('[admin/jobs] area resolve failed on restore', body.jobId, area?.reason)
        return NextResponse.json({ restored: 1 })
      }
      case 'fill': {
        if (!isUuid(body.jobId) || !isUuid(body.applicationId)) return bad('Choose who was hired')
        const { data: a, error: aErr } = await db.from('job_applications')
          .select('id, job_id, candidate_id').eq('id', body.applicationId).maybeSingle()
        if (aErr) throw aErr
        if (!a || a.job_id !== body.jobId) return bad('That person did not apply to this advert')
        if (!a.candidate_id) return bad('That applicant has erased their account, so they can’t be recorded as hired')
        // Status is NOT touched on the application: the candidate would see
        // "Hired" and the database would accept their open offer.
        const { data, error } = await db.from('jobs')
          .update({ status: 'filled', filled_application_id: a.id })
          .eq('id', body.jobId).eq('status', 'active')
          .select('id')
        if (error) throw error
        if (!data?.length) return NextResponse.json({ error: 'Only a live advert can be marked filled. Nothing was changed.' }, { status: 409 })
        return NextResponse.json({ filled: 1 })
      }
      case 'undo_fill': {
        // The 10-second Undo after Mark filled. Only reverses THIS hire on an
        // advert that is still filled with it; the trigger clears the record.
        if (!isUuid(body.jobId) || !isUuid(body.applicationId)) return bad('Nothing to undo')
        const { data, error } = await db.from('jobs')
          .update({ status: 'active' })
          .eq('id', body.jobId).eq('status', 'filled').eq('filled_application_id', body.applicationId)
          .select('id')
        if (error) throw error
        if (!data?.length) return NextResponse.json({ error: 'That advert has changed since, so nothing was undone.' }, { status: 409 })
        return NextResponse.json({ restored: 1 })
      }
      default:
        return bad(`Unknown action: ${body.action}`)
    }
  } catch (e: any) {
    console.error('[admin/jobs action]', e?.message)
    return NextResponse.json({ error: 'The action failed. Nothing was confirmed as changed.' }, { status: 500 })
  }
}
