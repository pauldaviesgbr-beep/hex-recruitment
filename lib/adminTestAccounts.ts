import type { SupabaseClient } from '@supabase/supabase-js'
import { TOMBSTONE_USER_ID } from './protectedAccounts'

// WHO COUNTS AS A TEST ACCOUNT, FOR EVERY ADMIN NUMBER. ONE PLACE.
//
// Until 7 Dec 2026 there were two lists and they disagreed: the is_test /
// is_house flags on the two profile tables (read by three admin routes, each
// restating the rule its own way) and the fixture_accounts table (read by the
// trigger that stops a fixture applying to a real advert). Thrive Demo Kitchen
// and Thrive Demo Bistro were on the second list and not the first, so the
// Overview counted them as founding seats and as "employers who posted".
//
// The rule now is the UNION, decided by Paul: anything flagged OR listed is a
// test account. Plus the erasure tombstone, which is a system account and not
// a person at all. The public count_founding_spots_claimed() applies the same
// union in SQL (migration 20261207151153).
//
// A FAILED LOOKUP THROWS. If any of the three reads fails, quietly treating
// fixtures as real people would inflate every number on the page, so the
// caller gets an error and the card says it didn't load.

export interface TestAccounts {
  ids: Set<string>
  has: (id: string | null | undefined) => boolean
  /**
   * Admin round 6 (Paul's Q9): a REVIEW is test if it is written about one of
   * our test employers' companies, whoever wrote it. Reviews carry the company
   * as text (company_name), so this is the test employers' company names,
   * compared trimmed and case-blind.
   */
  companyHas: (name: string | null | undefined) => boolean
}

export async function loadTestAccounts(db: SupabaseClient): Promise<TestAccounts> {
  const [cands, emps, fixtures] = await Promise.all([
    db.from('candidate_profiles').select('user_id').or('is_test.eq.true,is_house.eq.true'),
    db.from('employer_profiles').select('user_id').or('is_test.eq.true,is_house.eq.true'),
    db.from('fixture_accounts').select('user_id'),
  ])
  for (const r of [cands, emps, fixtures]) {
    if (r.error) throw new Error(`test-account lookup failed: ${r.error.message}`)
  }
  const ids = new Set<string>([TOMBSTONE_USER_ID])
  for (const r of [cands, emps, fixtures]) {
    for (const row of (r.data || []) as { user_id: string }[]) ids.add(row.user_id)
  }
  // The companies those test accounts own (Thrive Test Employer, Thrive Demo
  // Kitchen, Thrive Demo Bistro…). Read by id, so a fixture listed only in
  // fixture_accounts counts the same as one flagged on its profile.
  const owned = await db.from('employer_profiles').select('company_name').in('user_id', Array.from(ids))
  if (owned.error) throw new Error(`test-account lookup failed: ${owned.error.message}`)
  const key = (n: string | null | undefined) => (n || '').trim().toLowerCase()
  const companies = new Set<string>(((owned.data || []) as { company_name: string | null }[]).map(r => key(r.company_name)).filter(Boolean))
  return { ids, has: (id) => !!id && ids.has(id), companyHas: (name) => !!key(name) && companies.has(key(name)) }
}
