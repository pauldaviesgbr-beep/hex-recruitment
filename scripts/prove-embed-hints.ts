// EVERY JOIN BETWEEN job_applications AND jobs NAMES ITS FOREIGN KEY. (12 Dec 2026)
//
//   npx tsx scripts/prove-embed-hints.ts      (npm run embedhints:prove)
//
// WHY IT EXISTS. On 8 Dec 2026 at 12:46 UTC the admin round 2 migration added
// jobs.filled_application_id → job_applications(id), the recorded hire. From
// that moment the two tables have TWO relationships, and PostgREST refuses an
// embed that does not say which one it means: HTTP 300, PGRST201, and the
// WHOLE request fails. Six queries broke at once and nothing went red:
//   · a candidate's "My applications" page said "You haven't applied to any
//     jobs yet" to people with applications;
//   · the app's applications API answered 503;
//   · every in-app notification failed (the notify route's lookup returned
//     nothing, so it answered 404), so no bell entry and no push for four days;
//   · the candidate's applied list on /my-jobs went empty;
//   · answering an interview invite from the bell failed.
// tsc cannot see it (a select is a string) and every page has a fallback for
// "no rows", which is exactly what a refused request looks like.
//
// WHAT IT ASKS. For every .from('job_applications') or .from('jobs') in app,
// components, lib and hooks, the .select() on that chain: does any embed of
// the other table lack a hint? A hint is the constraint name
// (!job_applications_job_id_fkey, !jobs_filled_application_id_fkey) or the
// column (!job_id, !filled_application_id). Then, when the database is
// reachable, it SENDS each select to PostgREST (limit 0, read only) and
// requires 200: the instrument that refused is the one that decides.
// Comments are stripped first.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

let failed = 0
const check = (ok: boolean, label: string, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? '   ' + detail : ''}`); if (!ok) failed++ }
const ROOT = join(__dirname, '..')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const rel = join(dir, name)
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(rel.replace(/\\/g, '/'))
  }
  return out
}
const HINT = /^!(job_applications_job_id_fkey|jobs_filled_application_id_fkey|job_id|filled_application_id)(!|$)/

/** Every embed of `other` in a select string, with its hint (or none). */
export function embedsOf(select: string, other: string): { text: string; hinted: boolean }[] {
  const re = new RegExp(`(?:^|[\\s,(])(?:\\w+:)?${other}((?:![\\w]+)*)\\s*\\(`, 'g')
  return Array.from(select.matchAll(re)).map(m => ({ text: m[0].trim(), hinted: HINT.test(m[1] || '') }))
}

// ── the detector, shown both states before it is trusted ──
check(embedsOf('id, jobs(title)', 'jobs').length === 1 && !embedsOf('id, jobs(title)', 'jobs')[0].hinted, 'control: a bare jobs(...) is caught')
check(!embedsOf('id, jobs!inner(employer_id)', 'jobs')[0].hinted, 'control: jobs!inner(...) with no constraint is caught')
check(embedsOf('id, jobs!job_applications_job_id_fkey!inner(x)', 'jobs')[0].hinted && embedsOf('id, job:jobs!job_id(x)', 'jobs')[0].hinted, 'control: a constraint hint or a column hint passes')
check(embedsOf('id, job_title, saved_jobs(id)', 'jobs').length === 0, 'control: a column or table that merely ends in "jobs" is not an embed')

// ── every query in the product ──
type Site = { file: string; line: number; from: string; select: string; embeds: { text: string; hinted: boolean }[] }
const sites: Site[] = []
for (const file of ['app', 'components', 'lib', 'hooks'].flatMap(d => walk(d))) {
  const src = strip(readFileSync(join(ROOT, file), 'utf8'))
  for (const m of Array.from(src.matchAll(/\.from\(\s*'(job_applications|jobs)'\s*\)/g))) {
    // The select on THIS chain: before the next .from( and within the statement.
    const rest = src.slice(m.index! + m[0].length)
    const stop = rest.search(/\.from\(|\n\s*\n/)
    const chain = stop === -1 ? rest : rest.slice(0, stop)
    const sm = chain.match(/\.select\(\s*(['`])([\s\S]*?)\1/)
    if (!sm) continue
    const other = m[1] === 'jobs' ? 'job_applications' : 'jobs'
    const embeds = embedsOf(sm[2], other)
    if (embeds.length) sites.push({ file, line: src.slice(0, m.index).split('\n').length, from: m[1], select: sm[2].replace(/\s+/g, ' ').trim(), embeds })
  }
}
const all = sites.flatMap(s => s.embeds.map(e => ({ ...s, e })))
check(all.length >= 6, 'joins between the two tables were found (the scan is not looking at nothing)', `${all.length} in ${sites.length} queries`)
const bare = all.filter(x => !x.e.hinted)
check(bare.length === 0, 'every join between job_applications and jobs names its foreign key',
  bare.map(x => `${x.file}:${x.line} ${x.e.text}`).join('; '))

// ── and PostgREST agrees ──
async function live() {
  let env: Record<string, string> = {}
  try {
    for (const line of readFileSync(join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  } catch { env = {} }
  const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY
  if (!SB || !SR) { console.log('SKIP the live half: no database credentials (the static half above still decides)'); return }
  for (const s of sites) {
    // Template literals with ${...} cannot be sent as written; they are judged by the static half only.
    if (s.select.includes('${')) { console.log(`SKIP live: ${s.file}:${s.line} builds its select at run time`); continue }
    let status = 0
    try {
      const r = await fetch(`${SB}/rest/v1/${s.from}?limit=0&select=${encodeURIComponent(s.select.replace(/\s+/g, ''))}`, { headers: { apikey: SR, Authorization: `Bearer ${SR}` } })
      status = r.status
    } catch { console.log(`SKIP live: the database could not be reached for ${s.file}:${s.line}`); continue }
    check(status === 200, `PostgREST accepts ${s.file}:${s.line}`, `HTTP ${status}`)
  }
}
live().then(() => {
  console.log(failed ? `\n${failed} FAILED` : '\nall passed')
  process.exitCode = failed ? 1 : 0
})
