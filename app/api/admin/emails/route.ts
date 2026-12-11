import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { loadDeliveryPeople, type DeliveryPerson } from '@/lib/adminDeliveryData'
import { fetchAll } from '@/lib/adminData'
import {
  EMAIL_VIEWS, emailFacts, inEmailView, emailLabel, providerReason, retryLine, withinSent, matchesText,
  type EmailView, type EmailFacts,
} from '@/lib/adminDelivery'

export const dynamic = 'force-dynamic'

// ADMIN DELIVERY, EMAIL (admin round 7, 11 Dec 2026). READ-ONLY.
//
// OUR OWN DELIVERY LOG, NOT RESEND'S. The key is send-scoped: Resend answers
// 401 on every read endpoint, so this reads public.email_log. That table has
// RLS ENABLED WITH ZERO POLICIES, so only the service role reads it; do not add
// a policy and do not read it from the client.
//
// EVERY ROW, NOT THE FIRST 1,000. Until round 7 the header was built from one
// select asking for 10,000 rows; the API returns at most 1,000 and says
// nothing, and the select ran oldest first, so the header stopped on 10 Nov
// 2026. fetchAll pages past the cap. The views' counts and lists come from the
// same pass, through the same rule (lib/adminDelivery inEmailView).
//
// WHAT "ACCEPTED" IS NOT: success = Resend's API took it. There is no webhook,
// so nothing records delivery, opens or bounces, and Supabase Auth's own
// emails (sign-in links, password resets) are not in this table at all.
//
// THIS ROUTE NEVER WRITES. scripts/prove-admin-delivery asserts it carries no
// insert, update, delete, upsert or send. The table's shape is also relied on
// by the activation cron and the welcome guard, so its columns keep their
// meaning.

const PER_PAGE = 25
const COLS = 'id, recipient, email_type, subject, success, provider_message_id, error, created_at'
interface LogRow { id: string; recipient: string; email_type: string; subject: string | null; success: boolean; provider_message_id: string | null; error: string | null; created_at: string }

async function load(db: ReturnType<typeof createAdminClient>) {
  const [people, log] = await Promise.all([loadDeliveryPeople(db), fetchAll<LogRow>(db, 'email_log', COLS)])
  const facts = new Map<string, EmailFacts>()
  const who = new Map<string, DeliveryPerson | null>()
  for (const r of log) {
    const p = people.byEmail(r.recipient)
    who.set(r.id, p)
    facts.set(r.id, emailFacts(r, p?.kind ?? null, !!p && p.test))
  }
  return { log, facts, who }
}
type Loaded = Awaited<ReturnType<typeof load>>

function toRow(r: LogRow, L: Loaded) {
  const f = L.facts.get(r.id)!, p = L.who.get(r.id)
  const reason = r.success ? null : providerReason(r.error)
  return {
    id: r.id,
    personId: p?.id || null,
    name: p ? p.name : null,
    matched: !!p,
    address: r.recipient,
    kind: f.kind,
    test: f.bucket === 'test',
    label: emailLabel(r.email_type),
    subject: r.subject || '',
    sentAt: r.created_at,
    accepted: r.success,
    reason: reason ? reason.message : null,
    messageId: r.provider_message_id || null,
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
      if (!r) return NextResponse.json({ error: 'No such email' }, { status: 404 })
      const reason = r.success ? null : providerReason(r.error)
      return NextResponse.json({
        email: { ...toRow(r, L), reasonName: reason?.name || null, reasonStatus: reason?.status ?? null, retry: r.success ? null : retryLine(r.email_type) },
      })
    }

    const now = new Date()
    const asked = sp.get('view') || 'all'
    const view = ((EMAIL_VIEWS as readonly string[]).includes(asked) ? asked : 'all') as EmailView
    const counts = Object.fromEntries(EMAIL_VIEWS.map(v => [v, L.log.filter(r => inEmailView(L.facts.get(r.id)!, v)).length])) as Record<EmailView, number>

    // The header: All, never capped, never filtered. People counted case-blind (Q4).
    const all = L.log.filter(r => inEmailView(L.facts.get(r.id)!, 'all'))
    const summary = {
      emails: all.length,
      accepted: all.filter(r => r.success).length,
      refused: all.filter(r => !r.success).length,
      people: new Set(all.map(r => r.recipient.trim().toLowerCase())).size,
      firstAt: L.log.reduce<string | null>((m, r) => (!m || r.created_at < m ? r.created_at : m), null),
      everyRow: L.log.length,
    }

    const inThisView = L.log.filter(r => inEmailView(L.facts.get(r.id)!, view))
    const type = sp.get('type'), sent = sp.get('sent'), q = sp.get('q')
    const rows = inThisView.filter(r =>
      (!type || emailLabel(r.email_type) === type) &&
      (!sent || withinSent(r.created_at, sent, now)) &&
      matchesText([L.who.get(r.id)?.name, r.recipient, r.subject], q))
    const dir = sp.get('dir') === 'asc' ? 1 : -1
    rows.sort((a, b) => a.created_at.localeCompare(b.created_at) * dir || a.id.localeCompare(b.id))

    // The Type chip offers labels, not stored strings, so it never shows snake_case.
    const tally = new Map<string, number>()
    inThisView.forEach(r => { const l = emailLabel(r.email_type); tally.set(l, (tally.get(l) || 0) + 1) })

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
    console.error('[admin/emails]', e?.message)
    return NextResponse.json({ error: 'The send log could not be read' }, { status: 500 })
  }
}
