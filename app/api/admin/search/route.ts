import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { loadTestAccounts } from '@/lib/adminTestAccounts'

export const dynamic = 'force-dynamic'

// ⌘K — people, employers and jobs, five of each, from any admin page.
// Test accounts are found too (labelled), because finding one is a reason to
// search; every NUMBER elsewhere still leaves them out.

const clean = (q: string) => q.replace(/[%,()*\\]/g, ' ').trim().slice(0, 60)

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const q = clean(new URL(req.url).searchParams.get('q') || '')
  if (q.length < 2) return NextResponse.json({ people: [], employers: [], jobs: [] })
  const db = createAdminClient(token)
  const like = `%${q}%`
  try {
    const [cands, emps, jobs, test] = await Promise.all([
      db.from('candidate_profiles').select('user_id, full_name, email, job_title').or(`full_name.ilike.${like},email.ilike.${like}`).limit(5),
      db.from('employer_profiles').select('user_id, company_name, email').or(`company_name.ilike.${like},email.ilike.${like}`).limit(5),
      db.from('jobs').select('id, title, company, status').or(`title.ilike.${like},company.ilike.${like}`).order('posted_at', { ascending: false }).limit(5),
      loadTestAccounts(db),
    ])
    for (const r of [cands, emps, jobs]) if (r.error) throw r.error
    return NextResponse.json({
      people: (cands.data || []).map(c => ({ id: c.user_id, name: c.full_name, email: c.email, detail: c.job_title, test: test.has(c.user_id) })),
      employers: (emps.data || []).map(e => ({ id: e.user_id, name: e.company_name, email: e.email, test: test.has(e.user_id) })),
      jobs: (jobs.data || []).map(j => ({ id: j.id, title: j.title, company: j.company, status: j.status })),
    })
  } catch (e: any) {
    console.error('[admin/search]', e?.message)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }
}
