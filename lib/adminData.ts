import type { SupabaseClient, User } from '@supabase/supabase-js'
import { loadTestAccounts, type TestAccounts } from './adminTestAccounts'
import type { AppRow, JobRow } from './adminMetrics'
import { fetchAllRows } from './fetchAllRows'

// THE ROWS BEHIND THE ADMIN CONSOLE, LOADED ONE WAY.
//
// Every read pages past the database API's 1,000-row cap. The Delivery page's
// "1000 attempted" over 1,255 rows is what happens when a read doesn't: the
// cap is silent and the total looks plausible.

const PAGE = 1000

/** One table, every row, through lib/fetchAllRows (the one pager). Throws on error. */
export async function fetchAll<T = any>(
  db: SupabaseClient, table: string, columns: string,
  narrow?: (q: any) => any,
): Promise<T[]> {
  const { data, error } = await fetchAllRows<T>((from, to) => {
    let q: any = db.from(table).select(columns)
    if (narrow) q = narrow(q)
    return q.order(orderKey(table), { ascending: true }).range(from, to)
  })
  if (error) throw new Error(`${table}: ${(error as any)?.message || String(error)}`)
  return data
}

// A stable order so pages don't overlap or skip. Profile tables key on user_id.
function orderKey(table: string): string {
  if (table === 'admin_employer_flags') return 'employer_user_id'
  if (['candidate_profiles', 'employer_profiles', 'fixture_accounts'].includes(table)) return 'user_id'
  return 'id'
}

export async function listAllAuthUsers(db: SupabaseClient): Promise<User[]> {
  const out: User[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: PAGE })
    if (error) throw new Error(`auth users: ${error.message}`)
    const users = data?.users || []
    out.push(...users)
    if (users.length < PAGE) return out
  }
}

export interface CoreData {
  test: TestAccounts
  apps: AppRow[]
  jobs: (JobRow & { company: string | null; title: string | null })[]
  jobsById: Map<string, JobRow & { company: string | null; title: string | null }>
}

/** Applications and jobs, with the test-account rule. Most cards need exactly this. */
export async function loadCore(db: SupabaseClient): Promise<CoreData> {
  const [test, apps, jobs] = await Promise.all([
    loadTestAccounts(db),
    fetchAll<AppRow>(db, 'job_applications', 'id, job_id, candidate_id, status, viewed_at, applied_at'),
    fetchAll<CoreData['jobs'][number]>(db, 'jobs', 'id, employer_id, is_recruiter_posting, status, company, title, filled_application_id'),
  ])
  return { test, apps, jobs, jobsById: new Map(jobs.map(j => [j.id, j])) }
}
