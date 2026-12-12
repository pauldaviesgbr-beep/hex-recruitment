import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll, listAllAuthUsers } from './adminData'
import { loadTestAccounts } from './adminTestAccounts'

// WHO A SEND WENT TO (admin round 7). email_log stores an ADDRESS and push_log
// a USER ID; this turns either into the same person, the same way the Users
// page does.
//
//   · Address → account: case-blind match on the account's sign-in email
//     (Paul's Q1). No match = null, and the page says "Unknown".
//   · Kind: an employer_profiles row makes an employer (the Users page's rule,
//     employer first); else a candidate_profiles row a candidate; else a team
//     member (employer_members) an employer; else no kind.
//   · Name: a candidate's full name; an employer's contact name, then the
//     company; a team member's own name from their account. Null when the
//     account has none: never an invented one.
//   · Test: the shared helper (lib/adminTestAccounts), by account id.
//
// A failed read throws, so the page says it didn't load rather than counting
// fixtures as people.

export interface DeliveryPerson { id: string; name: string | null; kind: 'candidate' | 'employer' | null; test: boolean }

export async function loadDeliveryPeople(db: SupabaseClient) {
  const [test, users, emps, cands, members] = await Promise.all([
    loadTestAccounts(db),
    listAllAuthUsers(db),
    fetchAll<{ user_id: string; contact_name: string | null; company_name: string | null }>(db, 'employer_profiles', 'user_id, contact_name, company_name'),
    fetchAll<{ user_id: string; full_name: string | null }>(db, 'candidate_profiles', 'user_id, full_name'),
    fetchAll<{ id: string; user_id: string | null }>(db, 'employer_members', 'id, user_id'),
  ])
  const emp = new Map(emps.map(e => [e.user_id, e]))
  const cand = new Map(cands.map(c => [c.user_id, c]))
  const member = new Set(members.map(m => m.user_id).filter(Boolean) as string[])
  const clean = (s: string | null | undefined) => (s || '').trim() || null

  const byId = new Map<string, DeliveryPerson>()
  const byEmail = new Map<string, DeliveryPerson>()
  for (const u of users) {
    const e = emp.get(u.id), c = cand.get(u.id)
    const meta = (u.user_metadata || {}) as Record<string, unknown>
    const kind: DeliveryPerson['kind'] = e ? 'employer' : c ? 'candidate' : member.has(u.id) ? 'employer' : null
    const name = e ? clean(e.contact_name) || clean(e.company_name)
      : c ? clean(c.full_name)
      : clean(typeof meta.full_name === 'string' ? meta.full_name : null)
    const p: DeliveryPerson = { id: u.id, name, kind, test: test.has(u.id) }
    byId.set(u.id, p)
    if (u.email) byEmail.set(u.email.trim().toLowerCase(), p)
  }
  return {
    byEmail: (addr: string | null | undefined) => (addr ? byEmail.get(addr.trim().toLowerCase()) || null : null),
    byId: (id: string | null | undefined) => (id ? byId.get(id) || null : null),
    test,
  }
}
