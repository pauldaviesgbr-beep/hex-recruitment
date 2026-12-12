import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { loadDeliveryPeople, type DeliveryPerson } from '@/lib/adminDeliveryData'
import { fetchAll } from '@/lib/adminData'
import {
  PUSH_VIEWS, pushResult, inPushView, pushLabel, pushReason, withinSent, matchesText,
  type PushView, type PushFacts,
} from '@/lib/adminDelivery'

export const dynamic = 'force-dynamic'

// ADMIN DELIVERY, PUSH (admin round 7, 11 Dec 2026). READ-ONLY.
//
// push_log is its own surface: addressed to a USER ID, no subject, and an
// `outcome` that carries the real information. 'no_tokens' is not a failure:
// it means the person never turned notifications on, which is most people
// today, so it is its own view ("No device") and is never shown in amber.
//
// SERVICE ROLE ONLY: push_log has RLS enabled with zero policies, like
// email_log.
//
// WHAT THE TABLE CANNOT SEE. The database trigger counts its own firings in
// push_dispatch_stats.hook_fires; the dispatcher writes a push_log row on
// every path it reaches. Fires above rows = dispatches that never reached the
// logger. The page shows that number in one line and invents no rows for it.
// The on-device test route writes nothing here, by design.
//
// THIS ROUTE NEVER WRITES (scripts/prove-admin-delivery asserts it).

const PER_PAGE = 25
const COLS = 'id, user_id, notification_type, title, success, outcome, error, created_at'
interface PushRow { id: string; user_id: string | null; notification_type: string; title: string | null; success: boolean; outcome: string; error: string | null; created_at: string }

async function load(db: ReturnType<typeof createAdminClient>) {
  const [people, log, stats] = await Promise.all([
    loadDeliveryPeople(db),
    fetchAll<PushRow>(db, 'push_log', COLS),
    db.from('push_dispatch_stats').select('hook_fires').maybeSingle(),
  ])
  const facts = new Map<string, PushFacts>()
  const who = new Map<string, DeliveryPerson | null>()
  for (const r of log) {
    const p = people.byId(r.user_id)
    who.set(r.id, p)
    facts.set(r.id, { test: people.test.has(r.user_id), result: pushResult(r.outcome, r.success) })
  }
  const fires = stats.error ? null : (stats.data as { hook_fires: number } | null)?.hook_fires ?? null
  return { log, facts, who, unlogged: fires === null ? null : Math.max(0, fires - log.length) }
}
type Loaded = Awaited<ReturnType<typeof load>>

function toRow(r: PushRow, L: Loaded) {
  const f = L.facts.get(r.id)!, p = L.who.get(r.id)
  return {
    id: r.id,
    personId: p?.id || null,
    name: p ? p.name : null,
    matched: !!p,
    kind: p?.kind || 'unknown',
    test: f.test,
    title: r.title || '',
    label: pushLabel(r.notification_type),
    sentAt: r.created_at,
    result: f.result,
    reason: f.result === 'refused' ? pushReason(r.outcome) : null,
  }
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
      const r = L.log.find(x => x.id === id)
      if (!r) return NextResponse.json({ error: 'No such push' }, { status: 404 })
      const err = (r.error || '').trim()
      return NextResponse.json({ push: { ...toRow(r, L), error: err ? err.slice(0, 300) : null } })
    }

    const now = new Date()
    const asked = sp.get('view') || 'all'
    const view = ((PUSH_VIEWS as readonly string[]).includes(asked) ? asked : 'all') as PushView
    const counts = Object.fromEntries(PUSH_VIEWS.map(v => [v, L.log.filter(r => inPushView(L.facts.get(r.id)!, v)).length])) as Record<PushView, number>
    const all = L.log.filter(r => inPushView(L.facts.get(r.id)!, 'all'))
    const summary = {
      pushes: all.length,
      delivered: all.filter(r => L.facts.get(r.id)!.result === 'delivered').length,
      people: new Set(all.map(r => r.user_id).filter(Boolean)).size,
      everyRow: L.log.length,
      unlogged: L.unlogged,
    }

    const inThisView = L.log.filter(r => inPushView(L.facts.get(r.id)!, view))
    const type = sp.get('type'), sent = sp.get('sent'), q = sp.get('q')
    const rows = inThisView.filter(r =>
      (!type || pushLabel(r.notification_type) === type) &&
      (!sent || withinSent(r.created_at, sent, now)) &&
      matchesText([L.who.get(r.id)?.name, r.title], q))
    const dir = sp.get('dir') === 'asc' ? 1 : -1
    rows.sort((a, b) => a.created_at.localeCompare(b.created_at) * dir || a.id.localeCompare(b.id))
    const tally = new Map<string, number>()
    inThisView.forEach(r => { const l = pushLabel(r.notification_type); tally.set(l, (tally.get(l) || 0) + 1) })

    const everything = sp.get('all') === '1'
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE))
    const shown = Math.min(page, totalPages)
    return NextResponse.json({
      view,
      rows: (everything ? rows : rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)).map(r => toRow(r, L)),
      total: rows.length,
      page: shown,
      totalPages,
      perPage: PER_PAGE,
      counts,
      summary,
      options: { types: Array.from(tally.entries()).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([k]) => k) },
    })
  } catch (e: any) {
    console.error('[admin/push]', e?.message)
    return NextResponse.json({ error: 'The push log could not be read' }, { status: 500 })
  }
}
