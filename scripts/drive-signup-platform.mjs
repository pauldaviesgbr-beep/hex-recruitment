// DRIVE: does /api/profile/create on a real deployment record where a
// candidate signed up — app or website — and refuse a body that tries to set
// it?
//
//   node scripts/drive-signup-platform.mjs <deployment-url> [--keep]
//
// REFUSES without a URL (CLAUDE.md: a script that can write must not guess
// where). Creates throwaway auth users on Paul's own alias
// (pauldavies.gbr+platprobe-<stamp>-<case>@gmail.com), confirmed by the admin
// API so NO EMAIL IS SENT, flagged is_test. Each one gets a first-insert call
// with a chosen user agent, then the row is read back from the database.
// --keep leaves them for an admin-console drive; otherwise they are deleted
// in a finally and the deletion is asserted.
//
// Exit 0 all passed, 1 any failed, 2 refused/skipped.
import { readFileSync } from 'fs'
import { createClient } from '@supabase/supabase-js'

const base = process.argv[2]
const keep = process.argv.includes('--keep')
if (!base || !/^https:\/\//.test(base)) {
  console.log('SKIP: pass the deployment URL to drive (https://…). Refusing to guess a target.')
  process.exit(2)
}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, VERCEL_AUTOMATION_BYPASS_SECRET: bypass } = process.env
if (!url || !key) { console.log('SKIP: no Supabase service credentials in .env.local'); process.exit(2) }
const admin = createClient(url, key, { auth: { persistSession: false } })

const APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ThriveApp'
const SAFARI_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Mobile/15E148 Safari/604.1'

const stamp = Date.now()
const CASES = [
  { k: 'alpha', name: 'Alpha Platformprobe', ua: APP_UA, body: {}, want: 'app', what: 'app web view user agent' },
  { k: 'bravo', name: 'Bravo Platformprobe', ua: SAFARI_UA, body: {}, want: 'web', what: 'Safari user agent' },
  { k: 'charlie', name: 'Charlie Platformprobe', ua: SAFARI_UA, body: {}, spoof: true, want: 'web', what: 'Safari, body tries to set signup_platform=app' },
  { k: 'delta', name: 'Delta Platformprobe', ua: SAFARI_UA, body: { nativeApp: true }, want: 'app', what: 'no marker, page says isNativeApp() (older build)' },
]

let failed = 0
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++ }
const made = []

async function post(ua, payload) {
  const res = await fetch(`${base}/api/profile/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua, ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}) },
    body: JSON.stringify(payload),
  })
  return res.status
}
const platformOf = async id => (await admin.from('candidate_profiles').select('signup_platform').eq('user_id', id).maybeSingle()).data?.signup_platform ?? null

try {
  for (const c of CASES) {
    const email = `pauldavies.gbr+platprobe-${stamp}-${c.k}@gmail.com`
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { role: 'employee', full_name: c.name } })
    if (error || !data?.user) { check(`create ${c.k}`, false, error?.message); continue }
    made.push({ id: data.user.id, k: c.k })
    const profile = { full_name: c.name, email, is_test: true, ...(c.spoof ? { signup_platform: 'app' } : {}) }
    const status = await post(c.ua, { userId: data.user.id, profile, ...c.body })
    const got = await platformOf(data.user.id)
    check(`${c.k}: ${c.what} → ${c.want}`, status === 200 && got === c.want, `HTTP ${status}, stored ${got}`)
  }
  // FIRST INSERT ONLY: a later call from Safari must not overwrite 'app'.
  const a = made.find(m => m.k === 'alpha')
  if (a) {
    const status = await post(SAFARI_UA, { userId: a.id, profile: { full_name: 'Alpha Platformprobe' } })
    const got = await platformOf(a.id)
    check('alpha again from Safari: first value kept', status === 200 && got === 'app', `HTTP ${status}, stored ${got}`)
  }
  check('created all four (zero-guard)', made.length === 4, `${made.length}`)
} finally {
  if (keep) {
    console.log(`\nKEPT for the admin drive (delete afterwards): ${made.map(m => m.id).join(' ')}`)
  } else {
    for (const m of made) await admin.auth.admin.deleteUser(m.id)
    let left = 0
    for (const m of made) {
      const { data } = await admin.from('candidate_profiles').select('user_id').eq('user_id', m.id)
      left += (data || []).length
      const { data: u } = await admin.auth.admin.getUserById(m.id)
      if (u?.user) left++
    }
    check('teardown: no probe users or profile rows left', left === 0, `${left} left`)
  }
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
