import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { ADMIN_EMAILS } from '@/lib/admin-client'
import { fetchAll, listAllAuthUsers } from '@/lib/adminData'
import { loadDeliveryPeople } from '@/lib/adminDeliveryData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { emailFacts } from '@/lib/adminDelivery'
import { inView as inJobView, type AdminJobRow } from '@/lib/adminJobs'
import { settingsEmailRows, countPills, SIGN_IN_ROW, SETTINGS_CARDS, type SettingsCard } from '@/lib/adminSettings'

export const dynamic = 'force-dynamic'

// ADMIN SETTINGS (admin round 9, 14 Dec 2026). READ-ONLY.
//
// ONE REQUEST PER CARD (?card=admins|emails|sectors|tags), so each card loads
// and fails on its own: a failed read answers 500 and the card says it didn't
// load. It never answers an empty list, so no card ever shows 0 because of a
// failure. (Until round 9 a failure here returned empty arrays with a 200,
// which the page drew as "No sectors found".)
//
//   admins   the ADMIN_EMAILS constant the gate itself reads (lib/admin-client).
//   emails   Delivery's table and Delivery's functions over every email_log
//            row (fetchAll pages past the 1,000 cap). See lib/adminSettings.
//   sectors  jobs.category on LIVE, NON-TEST adverts: the Jobs page's own
//   tags     'live' view rule (lib/adminJobs inView) and the one test-account
//            helper. A sector or tag found only on test or archived adverts
//            doesn't appear.
//
// THE FEATURED JOBS READ IS GONE (round 9). It read jobs.urgent, which is the
// employer's own "urgent" tag, never set by admin since round 2 removed the
// Feature button. Only this card's query went; the Urgent badges elsewhere
// still read the column.
//
// THIS ROUTE NEVER WRITES. scripts/prove-admin-settings asserts it carries no
// insert, update, delete, upsert or send, and no POST handler.

type Db = ReturnType<typeof createAdminClient>
interface JobRow { id: string; status: string | null; category: string | null; tags: string[] | null; employer_id: string | null }
interface LogRow { id: string; recipient: string; email_type: string; success: boolean; created_at: string }

async function liveAdverts(db: Db) {
  const [test, jobs] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<JobRow>(db, 'jobs', 'id, status, category, tags, employer_id'),
  ])
  // owners and stats are not read by the 'live' view; only status and the test rule are.
  const ctx = { isTest: test.has, owners: new Map(), stats: new Map() }
  return jobs.filter(j => inJobView(j as unknown as AdminJobRow, 'live', ctx))
}

async function part(card: SettingsCard, db: Db) {
  switch (card) {
    case 'admins': {
      // The addresses are the constant; the name (for the initials) is the
      // account's own, null when the address has no account or no name.
      const users = await listAllAuthUsers(db)
      const byEmail = new Map(users.map(u => [(u.email || '').toLowerCase(), u]))
      return {
        admins: ADMIN_EMAILS.map(email => {
          const meta = (byEmail.get(email.toLowerCase())?.user_metadata || {}) as Record<string, unknown>
          const name = [meta.full_name, meta.name].find(v => typeof v === 'string' && v.trim()) as string | undefined
          return { email, name: name?.trim() || null }
        }),
      }
    }
    case 'emails': {
      const [people, log] = await Promise.all([
        loadDeliveryPeople(db),
        fetchAll<LogRow>(db, 'email_log', 'id, recipient, email_type, success, created_at'),
      ])
      const withFacts = log.map(r => {
        const p = people.byEmail(r.recipient)
        return { email_type: r.email_type, created_at: r.created_at, facts: emailFacts(r, p?.kind ?? null, !!p && p.test) }
      })
      return { rows: settingsEmailRows(withFacts, new Date()), signIn: SIGN_IN_ROW, everyRow: log.length }
    }
    case 'sectors': {
      const live = await liveAdverts(db)
      return { pills: countPills(live.map(j => [j.category])), liveAdverts: live.length }
    }
    case 'tags': {
      const live = await liveAdverts(db)
      return { pills: countPills(live.map(j => (Array.isArray(j.tags) ? j.tags : []))), liveAdverts: live.length }
    }
  }
}

export async function GET(req: Request) {
  const { authorized } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const asked = new URL(req.url).searchParams.get('card') || ''
  if (!(SETTINGS_CARDS as readonly string[]).includes(asked)) {
    return NextResponse.json({ error: 'Ask for one card: admins, emails, sectors or tags' }, { status: 400 })
  }
  try {
    return NextResponse.json(await part(asked as SettingsCard, createAdminClient()))
  } catch (e: any) {
    console.error('[admin/settings]', asked, e?.message)
    return NextResponse.json({ error: `The ${asked} card could not be read` }, { status: 500 })
  }
}

// THE POST HANDLER IS GONE (15 Aug 2026). Its only action was
// 'update_announcement', which upserted { key, value } into a table that has
// neither column, never checked the error, and returned { success: true }, so
// the page said "Announcement saved!" while nothing was written. If Settings
// ever needs to write, add a handler that checks its error and returns the
// real outcome.
