import { NextResponse } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { computeCompleteness } from '@/lib/profileCompleteness'
import { providerLabel } from '@/lib/authProviders'
import { asSignupPlatform, type SignupPlatform } from '@/lib/signupPlatform'
import { fetchAll, listAllAuthUsers } from '@/lib/adminData'
import { loadTestAccounts } from '@/lib/adminTestAccounts'
import { isResponse, noSignInSinceSignup } from '@/lib/adminMetrics'

export const dynamic = 'force-dynamic'

// ADMIN USERS — ONE QUERY FOR THE LIST AND ITS VIEW COUNTS.
//
// Every account is loaded once, turned into a person, then:
//   · the saved-view counts are taken from that set (before filters), and
//   · the list is that same set narrowed by view, filters and search.
// So "Candidates 142" and the rows Candidates shows can't disagree.
//
// ROLE COMES FROM WHICH PROFILE ROW EXISTS, never user_metadata.role, which a
// user can rewrite themselves. An account with neither row (the erasure
// tombstone) isn't a person and isn't listed.
//
// Test accounts are left out of every view except "Test accounts", which
// exists so they can be found (and so actions can be tried on them, not on a
// real person).

const VIEWS = ['all', 'candidates', 'employers', 'nosignin', 'nocv', 'hidden', 'banned', 'test'] as const
type View = typeof VIEWS[number]

interface Person {
  id: string
  role: 'candidate' | 'employer'
  name: string | null
  email: string
  jobTitle: string | null
  location: string | null
  completeness: number
  hasCv: boolean
  hasPhoto: boolean
  applied: number
  signupMethod: string
  cameFrom: string | null
  /** Candidates only: where the account was made. null = not recorded (every row before 21 Dec 2026). */
  signupPlatform: SignupPlatform | null
  joined: string
  lastSignIn: string | null
  noSignInSinceSignup: boolean
  discoverable: boolean | null
  banned: boolean
  test: boolean
}

const isBanned = (u: User) => !!u.banned_until && new Date(u.banned_until).getTime() > Date.now()


async function loadPeople(db: ReturnType<typeof createAdminClient>): Promise<Person[]> {
  const [users, test, cands, emps, cvs, apps] = await Promise.all([
    listAllAuthUsers(db),
    loadTestAccounts(db),
    fetchAll<any>(db, 'candidate_profiles',
      'user_id, full_name, email, phone, location, city, postcode, job_title, headline, bio, personal_bio, ' +
      'years_experience, skills, cv_url, profile_picture_url, dashboard_photo_url, work_history, desired_salary, ' +
      'salary_min, signup_source, signup_platform, is_discoverable'),
    fetchAll<any>(db, 'employer_profiles',
      'user_id, company_name, email, phone, location, industry, website, description, logo_url, signup_source, approval_status'),
    fetchAll<{ user_id: string }>(db, 'candidate_cvs', 'user_id'),
    fetchAll<{ candidate_id: string | null }>(db, 'job_applications', 'id, candidate_id'),
  ])
  const candBy = new Map(cands.map(c => [c.user_id, c]))
  const empBy = new Map(emps.map(e => [e.user_id, e]))
  const cvSet = new Set(cvs.map(c => c.user_id))
  const appCount = new Map<string, number>()
  apps.forEach(a => { if (a.candidate_id) appCount.set(a.candidate_id, (appCount.get(a.candidate_id) || 0) + 1) })

  const people: Person[] = []
  for (const u of users) {
    const emp = empBy.get(u.id)
    const cand = candBy.get(u.id)
    if (!emp && !cand) continue // not a person: the tombstone, or a half-made signup
    const base = {
      id: u.id,
      email: u.email || '',
      signupMethod: providerLabel(u),
      joined: u.created_at,
      lastSignIn: u.last_sign_in_at || null,
      noSignInSinceSignup: noSignInSinceSignup(u),
      banned: isBanned(u),
      test: test.has(u.id),
    }
    if (emp) {
      people.push({
        ...base, role: 'employer',
        name: emp.company_name || null,
        jobTitle: null,
        location: emp.location || null,
        completeness: computeCompleteness(emp, 'employer').percent,
        hasCv: false, hasPhoto: !!emp.logo_url,
        applied: 0,
        cameFrom: emp.signup_source && emp.signup_source !== 'unknown' ? emp.signup_source : null,
        signupPlatform: null,
        discoverable: null,
      })
    } else {
      const comp = computeCompleteness(cand, 'candidate')
      people.push({
        ...base, role: 'candidate',
        name: cand.full_name || null,
        jobTitle: cand.job_title || cand.headline || null,
        location: cand.location || cand.city || null,
        completeness: comp.percent,
        hasCv: !!cand.cv_url || cvSet.has(u.id),
        hasPhoto: !!(cand.profile_picture_url || cand.dashboard_photo_url),
        applied: appCount.get(u.id) || 0,
        cameFrom: cand.signup_source && cand.signup_source !== 'unknown' ? cand.signup_source : null,
        signupPlatform: asSignupPlatform(cand.signup_platform),
        discoverable: cand.is_discoverable !== false,
      })
    }
  }
  return people
}

const inView = (p: Person, v: View): boolean => {
  if (v === 'test') return p.test
  if (p.test) return false
  switch (v) {
    case 'all': return true
    case 'candidates': return p.role === 'candidate'
    case 'employers': return p.role === 'employer'
    case 'nosignin': return p.role === 'candidate' && p.noSignInSinceSignup
    case 'nocv': return p.role === 'candidate' && !p.hasCv
    case 'hidden': return p.role === 'candidate' && p.discoverable === false
    case 'banned': return p.banned
  }
}

export async function GET(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const sp = new URL(req.url).searchParams
  const db = createAdminClient(token)

  const userId = sp.get('userId')
  if (userId) return detail(db, userId)

  try {
    const people = await loadPeople(db)
    const view = (VIEWS as readonly string[]).includes(sp.get('view') || '') ? sp.get('view') as View : 'all'
    const counts = Object.fromEntries(VIEWS.map(v => [v, people.filter(p => inView(p, v)).length])) as Record<View, number>

    const q = (sp.get('q') || '').trim().toLowerCase()
    const cv = sp.get('cv')            // yes | no
    const source = sp.get('source')    // a source name, or 'none'
    const joined = sp.get('joined')    // 7d | 30d | 90d
    const status = sp.get('status')    // active | hidden | banned
    const joinedSince = joined && /^\d+d$/.test(joined)
      ? new Date(Date.now() - parseInt(joined) * 86400000).toISOString() : null

    let rows = people.filter(p => inView(p, view))
    if (q) rows = rows.filter(p => (p.name || '').toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
    if (cv === 'yes') rows = rows.filter(p => p.role === 'candidate' && p.hasCv)
    if (cv === 'no') rows = rows.filter(p => p.role === 'candidate' && !p.hasCv)
    if (source === 'none') rows = rows.filter(p => !p.cameFrom)
    else if (source) rows = rows.filter(p => (p.cameFrom || '').toLowerCase() === source.toLowerCase())
    if (joinedSince) rows = rows.filter(p => p.joined >= joinedSince)
    if (status === 'banned') rows = rows.filter(p => p.banned)
    if (status === 'hidden') rows = rows.filter(p => p.discoverable === false && !p.banned)
    if (status === 'active') rows = rows.filter(p => p.discoverable !== false && !p.banned)

    const sort = sp.get('sort') || 'joined'
    const dir = sp.get('dir') === 'asc' ? 1 : -1
    rows.sort((a, b) => {
      const cmp = sort === 'name' ? (a.name || '').localeCompare(b.name || '')
        : sort === 'applied' ? a.applied - b.applied
        : sort === 'profile' ? a.completeness - b.completeness
        : a.joined.localeCompare(b.joined)
      return cmp * dir
    })

    const all = sp.get('all') === '1' // export / select-all: every matching row
    const perPage = 25
    const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
    const totalPages = Math.max(1, Math.ceil(rows.length / perPage))
    const sources = Array.from(new Set(people.filter(p => !p.test && p.cameFrom).map(p => p.cameFrom as string))).sort()
    return NextResponse.json({
      rows: all ? rows : rows.slice((page - 1) * perPage, page * perPage),
      total: rows.length,
      page: Math.min(page, totalPages),
      totalPages,
      perPage,
      counts,
      sources,
    })
  } catch (e: any) {
    console.error('[admin/users]', e?.message)
    return NextResponse.json({ error: 'The list could not be read' }, { status: 500 })
  }
}

async function detail(db: ReturnType<typeof createAdminClient>, userId: string) {
  try {
    const { data: { user } } = await db.auth.admin.getUserById(userId)
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })
    const [{ data: emp }, { data: cand }, test] = await Promise.all([
      db.from('employer_profiles').select('*').eq('user_id', userId).maybeSingle(),
      db.from('candidate_profiles').select('*').eq('user_id', userId).maybeSingle(),
      loadTestAccounts(db),
    ])
    if (!emp && !cand) return NextResponse.json({ error: 'Not a person account' }, { status: 404 })
    const role: 'candidate' | 'employer' = emp ? 'employer' : 'candidate'
    const profile = emp || cand

    const [apps, msgs, cvRow] = await Promise.all([
      role === 'candidate'
        ? db.from('job_applications').select('id, job_id, status, viewed_at, applied_at, job_title, company').eq('candidate_id', userId).order('applied_at', { ascending: false })
        : db.from('jobs').select('id, title, status, posted_at').eq('employer_id', userId).order('posted_at', { ascending: false }),
      db.from('messages').select('id', { count: 'exact', head: true }).eq('sender_id', userId),
      role === 'candidate' ? db.from('candidate_cvs').select('user_id').eq('user_id', userId).limit(1) : Promise.resolve({ data: null }),
    ])
    const comp = computeCompleteness(profile, role)
    const appRows = (apps.data || []) as any[]
    return NextResponse.json({
      person: {
        id: userId,
        role,
        test: test.has(userId),
        name: role === 'employer' ? emp?.company_name || null : cand?.full_name || null,
        email: user.email || '',
        phone: profile?.phone || null,
        location: profile?.location || (role === 'candidate' ? cand?.city : null) || null,
        jobTitle: role === 'candidate' ? cand?.job_title || cand?.headline || null : null,
        joined: user.created_at,
        lastSignIn: user.last_sign_in_at || null,
        noSignInSinceSignup: noSignInSinceSignup(user),
        banned: isBanned(user),
        discoverable: role === 'candidate' ? cand?.is_discoverable !== false : null,
        signupMethod: providerLabel(user),
        cameFrom: profile?.signup_source && profile.signup_source !== 'unknown' ? profile.signup_source : null,
        signupPlatform: role === 'candidate' ? asSignupPlatform(profile?.signup_platform) : null,
        completeness: comp.percent,
        missing: comp.signals.filter(s => !s.filled).map(s => s.label),
        cvUrl: role === 'candidate' ? cand?.cv_url || null : null,
        hasCv: role === 'candidate' ? !!cand?.cv_url || ((cvRow as any).data || []).length > 0 : false,
        applications: role === 'candidate' ? appRows.map(a => ({
          id: a.id, title: a.job_title, company: a.company, status: a.status, appliedAt: a.applied_at, heardBack: isResponse(a),
        })) : [],
        heardBack: role === 'candidate' ? appRows.filter(isResponse).length : null,
        jobs: role === 'employer' ? appRows.map(j => ({ id: j.id, title: j.title, status: j.status, postedAt: j.posted_at })) : [],
        messagesSent: msgs.count || 0,
      },
    })
  } catch (e: any) {
    console.error('[admin/users detail]', e?.message)
    return NextResponse.json({ error: 'Could not read this person' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const { authorized, token } = await verifyAdmin(req)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const db = createAdminClient(token)
  const ids: string[] = Array.isArray(body.userIds) ? body.userIds.filter((x: unknown) => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x)) : []

  try {
    switch (body.action) {
      // BAN — one person at a time, from the panel, behind a confirm. There is
      // deliberately no bulk ban. Reversible: unban clears it.
      case 'ban':
      case 'unban': {
        const id = String(body.userId || '')
        if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: 'Bad user id' }, { status: 400 })
        const { error } = await db.auth.admin.updateUserById(id, { ban_duration: body.action === 'ban' ? '876000h' : 'none' })
        if (error) throw error
        return NextResponse.json({ ok: true })
      }

      // HIDE FROM EMPLOYERS. Writes candidate_profiles.is_discoverable = false
      // and returns each person's PREVIOUS value, so Undo can write exactly
      // that back. Employers have no such switch and are skipped, by name.
      // Sends nothing: no email, no notification, and no trigger exists on
      // the table.
      case 'hide': {
        if (!ids.length) return NextResponse.json({ error: 'Nobody selected' }, { status: 400 })
        const { data: rows, error: readErr } = await db.from('candidate_profiles').select('user_id, is_discoverable').in('user_id', ids)
        if (readErr) throw readErr
        const previous = (rows || []).map(r => ({ id: r.user_id as string, was: r.is_discoverable !== false }))
        const skipped = ids.filter(id => !previous.some(p => p.id === id))
        const toHide = previous.filter(p => p.was).map(p => p.id)
        if (toHide.length) {
          const { error } = await db.from('candidate_profiles').update({ is_discoverable: false }).in('user_id', toHide)
          if (error) throw error
        }
        return NextResponse.json({ ok: true, previous, skipped })
      }

      // UNDO HIDE — writes back each person's own previous value, nothing else.
      case 'restore_visibility': {
        const prev: { id: string; was: boolean }[] = Array.isArray(body.previous) ? body.previous : []
        for (const val of [true, false]) {
          const group = prev.filter(p => p.was === val && /^[0-9a-f-]{36}$/.test(p.id)).map(p => p.id)
          if (!group.length) continue
          const { error } = await db.from('candidate_profiles').update({ is_discoverable: val }).in('user_id', group)
          if (error) throw error
        }
        return NextResponse.json({ ok: true })
      }

      // Deleting from here stays disabled: it would remove the auth user and
      // orphan the person's data. Erasure is its own audited path.
      case 'delete':
      case 'bulk_delete':
        return NextResponse.json({ error: 'Deleting from here is disabled. Use Ban to stop access (reversible), or the erasure path.' }, { status: 400 })

      default:
        return NextResponse.json({ error: `Unknown action: ${body.action}` }, { status: 400 })
    }
  } catch (e: any) {
    console.error('[admin/users action]', e?.message)
    return NextResponse.json({ error: 'The action failed. Nothing was confirmed as changed.' }, { status: 500 })
  }
}
