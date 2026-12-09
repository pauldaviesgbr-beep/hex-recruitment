import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { fetchAll } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { TOMBSTONE_USER_ID } from '@/lib/protectedAccounts'
import {
  MSG_VIEWS, DEFAULT_VIEW, convFacts, inView, lastLine, matchesFilters, daysSince, pairKey,
  type MsgView, type ConvRow, type MsgRow, type ConvFacts,
} from '@/lib/adminMessages'

export const dynamic = 'force-dynamic'

// ADMIN MESSAGES (admin round 5, 9 Dec 2026) — ONE PASS FOR THE LIST AND ITS
// COUNTS, AND NOTHING THAT WRITES.
//
// READ-ONLY BY CONSTRUCTION. This route exports GET only, and it never calls
// insert, update, upsert, delete or rpc; scripts/prove-admin-messages.ts fails
// if it ever does. Reading a thread here does not mark anything read for the
// candidate or the employer: only their own inboxes do that, as the recipient
// (and since migration 20261209200638, only the recipient CAN).
//
// THE LIST SENDS PREVIEWS, NEVER MESSAGE BODIES: a real message is cut to about
// 60 characters here, and an automatic one gets no text at all. Full text
// leaves this route only for one conversation, when the panel asks for it.
//
// Every conversation and message is loaded once; the saved-view counts and the
// list both come from lib/adminMessages inView(), so a count and the rows it
// opens cannot disagree.

const PER_PAGE = 25
type Db = ReturnType<typeof createAdminClient>

const CONV_COLS = 'id, participant_1, participant_2, participant_1_role, participant_2_role, participant_1_name, participant_2_name, ' +
  'participant_1_company, participant_2_company, related_job_id, related_job_title, related_temp_post_id, created_at'

interface Job { id: string; title: string | null; company: string | null; employer_id: string | null }
interface App { id: string; job_id: string; candidate_id: string | null; applied_at: string }

async function load(db: Db) {
  const [test, convs, msgs, jobs, cands] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<ConvRow>(db, 'conversations', CONV_COLS),
    fetchAll<MsgRow>(db, 'messages', 'id, conversation_id, sender_id, sender_role, content, created_at'),
    fetchAll<Job>(db, 'jobs', 'id, title, company, employer_id'),
    fetchAll<{ user_id: string; full_name: string | null }>(db, 'candidate_profiles', 'user_id, full_name'),
  ])
  const jobBy = new Map(jobs.map(j => [j.id, j]))
  const nameBy = new Map(cands.map(c => [c.user_id, (c.full_name || '').trim() || null]))
  const byConv = new Map<string, MsgRow[]>()
  for (const m of msgs) { const a = byConv.get(m.conversation_id); if (a) a.push(m); else byConv.set(m.conversation_id, [m]) }
  const facts = new Map<string, ConvFacts>()
  for (const c of convs) {
    const j = c.related_job_id ? jobBy.get(c.related_job_id) : undefined
    facts.set(c.id, convFacts(c, byConv.get(c.id) || [], { isTest: test.has, tombstone: TOMBSTONE_USER_ID, jobEmployer: j?.employer_id, jobCompany: j?.company }))
  }
  // Q4: how many conversations each candidate has with each employer.
  const pairs = new Map<string, number>()
  for (const f of Array.from(facts.values())) { const k = pairKey(f.sides); pairs.set(k, (pairs.get(k) || 0) + 1) }
  return { convs, msgs, jobBy, nameBy, facts, pairs }
}
type Loaded = Awaited<ReturnType<typeof load>>

function names(c: ConvRow, f: ConvFacts, L: Loaded) {
  const j = c.related_job_id ? L.jobBy.get(c.related_job_id) : undefined
  return {
    candidate: f.erasedCandidate ? null : (f.sides.candidate && L.nameBy.get(f.sides.candidate)) || f.sides.candName,
    employer: f.sides.company || j?.company || f.sides.empName,
    title: c.related_job_title || j?.title || null,
  }
}

function toRow(c: ConvRow, L: Loaded, now: Date) {
  const f = L.facts.get(c.id)!
  const n = names(c, f, L)
  const j = c.related_job_id ? L.jobBy.get(c.related_job_id) : undefined
  return {
    id: c.id,
    candidateId: f.erasedCandidate ? null : f.sides.candidate,
    erased: f.erasedCandidate,
    candidate: n.candidate,
    employer: n.employer,
    title: n.title,
    // Q4: the full title only where this candidate has several conversations with this employer.
    fullTitle: (L.pairs.get(pairKey(f.sides)) || 0) > 1,
    jobId: j ? j.id : null,
    shift: !!c.related_temp_post_id,
    test: f.test,
    automatic: f.automatic,
    realCandidate: f.realCandidate,
    realEmployer: f.realEmployer,
    deleted: f.deleted,
    messages: f.thread.length,
    startedAt: f.startedAt,
    lastActiveAt: f.lastActiveAt,
    repliedAt: f.firstEmployerAt,
    waitDays: f.realEmployer === 0 ? daysSince(f.startedAt, now) : null,
    last: lastLine(f),
  }
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient(token)
  const id = sp.get('conversationId')
  if (id) return detail(db, id)

  try {
    const L = await load(db)
    const now = new Date()
    const asked = sp.get('view') || DEFAULT_VIEW
    const view = ((MSG_VIEWS as readonly string[]).includes(asked) ? asked : DEFAULT_VIEW) as MsgView
    const counts = Object.fromEntries(MSG_VIEWS.map(v => [v, L.convs.filter(c => inView(L.facts.get(c.id)!, v)).length])) as Record<MsgView, number>

    const flt = { q: sp.get('q'), employer: sp.get('employer'), started: sp.get('started'), active: sp.get('active') }
    const inThisView = L.convs.filter(c => inView(L.facts.get(c.id)!, view))
    const ff = (c: ConvRow) => { const f = L.facts.get(c.id)!; const n = names(c, f, L); return { candidate: f.erasedCandidate ? 'Erased candidate' : n.candidate, employer: n.employer, startedAt: f.startedAt, lastActiveAt: f.lastActiveAt } }
    const rows = inThisView.filter(c => matchesFilters(ff(c), flt, now))

    // No reply leads with the longest wait; everything else with the latest activity.
    const sort = sp.get('sort') || (view === 'no-reply' ? 'wait' : 'active')
    const dir = sp.get('dir') === 'asc' ? 1 : sp.get('dir') === 'desc' ? -1 : (sort === 'wait' ? -1 : sort === 'candidate' ? 1 : -1)
    const key = (c: ConvRow): string | number => {
      const f = L.facts.get(c.id)!
      if (sort === 'candidate') return (ff(c).candidate || '~').toLowerCase()
      // The Employer column: waiting conversations by days waiting, replied ones after them by reply date.
      if (sort === 'wait') return f.realEmployer === 0 ? daysSince(f.startedAt, now) : -1 - (Date.parse(f.firstEmployerAt || '') || 0) / 1e13
      return f.lastActiveAt || ''
    }
    rows.sort((a, b) => {
      const ka = key(a), kb = key(b)
      const cmp = typeof ka === 'number' && typeof kb === 'number' ? ka - kb : String(ka).localeCompare(String(kb))
      return cmp * dir || (L.facts.get(a.id)!.startedAt || '').localeCompare(L.facts.get(b.id)!.startedAt || '') || a.id.localeCompare(b.id)
    })

    const tally = new Map<string, number>()
    inThisView.forEach(c => { const e = ff(c).employer; if (e) tally.set(e, (tally.get(e) || 0) + 1) })

    // Message totals across the real conversations (test left out) and the test ones.
    const sum = (sel: (f: ConvFacts) => boolean) => {
      const fs = Array.from(L.facts.values()).filter(sel)
      const t = (k: keyof ConvFacts) => fs.reduce((n, f) => n + (f[k] as number), 0)
      return { conversations: fs.length, messages: fs.reduce((n, f) => n + f.thread.length, 0), automatic: t('automatic'), realCandidate: t('realCandidate'), realEmployer: t('realEmployer'), deleted: t('deleted'), other: t('other') }
    }

    const all = sp.get('all') === '1'
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
    const shown = Math.min(page, totalPages)
    return NextResponse.json({
      view,
      rows: (all ? rows : rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)).map(c => toRow(c, L, now)),
      total: rows.length,
      page: shown,
      totalPages,
      perPage: PER_PAGE,
      counts,
      everyConversation: L.convs.length,
      totals: { real: sum(f => !f.test), test: sum(f => f.test), every: L.msgs.length },
      options: { employers: Array.from(tally.entries()).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([k]) => k) },
    })
  } catch (e: any) {
    console.error('[admin/messages]', e?.message)
    return NextResponse.json({ error: 'The conversations could not be read' }, { status: 500 })
  }
}

/** One conversation for the panel: the full thread, classified, and where it links. */
async function detail(db: Db, id: string) {
  try {
    const L = await load(db)
    const c = L.convs.find(x => x.id === id)
    if (!c) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    const f = L.facts.get(c.id)!
    const now = new Date()
    const row = toRow(c, L, now)

    // The application: same candidate, same advert. An erased candidate's
    // application has no candidate any more, so it is matched on the advert
    // and the moment of applying (the automatic message lands within seconds).
    let applicationId: string | null = null
    if (c.related_job_id) {
      const { data, error } = await db.from('job_applications').select('id, job_id, candidate_id, applied_at').eq('job_id', c.related_job_id)
      if (error) throw error
      const apps = (data || []) as App[]
      const mine = f.erasedCandidate
        ? apps.filter(a => !a.candidate_id && f.startedAt && Math.abs(Date.parse(a.applied_at) - Date.parse(f.startedAt)) < 120000)
        : apps.filter(a => a.candidate_id === f.sides.candidate)
      if (mine.length === 1) applicationId = mine[0].id
    }

    const first = (n: string | null) => (n || '').trim().split(/\s+/)[0] || null
    const candFirst = f.erasedCandidate ? null : first(row.candidate)
    return NextResponse.json({
      conversation: row,
      applicationId,
      thread: f.thread.map(t => ({
        id: t.m.id,
        kind: t.kind,
        // The automatic bubble rebuilds the full template: the stored text IS it (exact match).
        // A deleted message carries no text.
        text: t.kind === 'deleted' || t.kind === 'other' ? null : t.m.content,
        sender: t.kind === 'automatic' ? `Thrive, for ${candFirst || 'the candidate'}`
          : t.kind === 'candidate' ? (candFirst || 'Candidate')
          : t.kind === 'employer' ? (row.employer || 'Employer')
          : null,
        at: t.m.created_at,
      })),
    })
  } catch (e: any) {
    console.error('[admin/messages detail]', e?.message)
    return NextResponse.json({ error: 'The conversation could not be read' }, { status: 500 })
  }
}
