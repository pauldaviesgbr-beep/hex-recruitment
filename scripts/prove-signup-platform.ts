/**
 * signupplatform:prove — the app-vs-website signup marker.
 *
 * Two halves, both filesystem-only (no database, no network):
 *
 * 1. THE DECISION. lib/signupPlatform is exercised in BOTH directions, so a
 *    function that answered 'app' (or 'web') for everything fails. Includes
 *    the Instagram in-app browser — a WEBSITE signup through an in-app
 *    browser with no "Safari/" token — which is the case an absence-based
 *    rule would get wrong.
 *
 * 2. THE WIRING. Every path that can create a candidate row from a request
 *    must carry the platform, and every candidate call to /api/profile/create
 *    must send the page's own isNativeApp() answer. Found by scanning, with a
 *    zero-guard, so a new caller is caught rather than assumed covered.
 *    lib/authCallback.ts is the one deliberate exception (the email
 *    confirmation link opens in Safari, not where the person signed up) and
 *    must SAY so, so the exception is a decision rather than an omission.
 *
 * Exit 0 all passed, 1 any failed.
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { signupPlatform, signupPlatformColumns, asSignupPlatform, signupPlatformLabel } from '../lib/signupPlatform'

let failed = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed++
}

// ── 1. THE DECISION ─────────────────────────────────────────────────────────
const APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ThriveApp'
const SAFARI_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Mobile/15E148 Safari/604.1'
const INSTAGRAM_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0'
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

check('app web view (ThriveApp marker) → app', signupPlatform({ userAgent: APP_UA }) === 'app')
check('iPhone Safari → web', signupPlatform({ userAgent: SAFARI_UA }) === 'web')
check('Instagram in-app browser (no Safari token) → web, not app', signupPlatform({ userAgent: INSTAGRAM_UA }) === 'web')
check('desktop Chrome → web', signupPlatform({ userAgent: DESKTOP_UA }) === 'web')
check('older app build: no marker but bridge hint → app', signupPlatform({ userAgent: SAFARI_UA, nativeHint: true }) === 'app')
check('no user agent at all → null (not recorded), never a guess', signupPlatform({ userAgent: null }) === null)
check('no user agent but bridge hint → app', signupPlatform({ userAgent: undefined, nativeHint: true }) === 'app')
check('columns are EMPTY when nothing is known (no explicit null)', JSON.stringify(signupPlatformColumns({ userAgent: null })) === '{}')
check('columns carry the value when known', signupPlatformColumns({ userAgent: APP_UA }).signup_platform === 'app')
check('read-back rejects anything that is not app/web', asSignupPlatform('ios') === null && asSignupPlatform('app') === 'app' && asSignupPlatform(null) === null)
check('labels', signupPlatformLabel('app') === 'App' && signupPlatformLabel('web') === 'Website' && signupPlatformLabel(null) === null)

// ── 2. THE WIRING ───────────────────────────────────────────────────────────
const root = join(__dirname, '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const rel = `${dir}/${name}`
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel)
  }
  return out
}
const files = ['app', 'lib', 'components', 'hooks'].flatMap(d => walk(d))
check('scan sees the codebase', files.length > 200, `${files.length} files`)

// (a) Direct candidate_profiles inserts/upserts.
const DELIBERATE_EXCEPTION = 'lib/authCallback.ts'
const writers = files.filter(f => /from\(\s*['"]candidate_profiles['"]\s*\)\s*\.(insert|upsert)\(/.test(strip(read(f))))
check('found the direct candidate-row writers (zero-guard)', writers.length >= 2, writers.join(', '))
for (const f of writers) {
  const src = read(f)
  if (f === DELIBERATE_EXCEPTION) {
    check(`${f}: deliberate exception is explained in the file`, /NO signup_platform HERE, ON PURPOSE/.test(src))
    check(`${f}: and really does not stamp it`, !/signupPlatformColumns\(/.test(strip(src)))
  } else {
    check(`${f}: stamps the platform`, /signupPlatformColumns\(/.test(strip(src)) && /\.\.\.platform,/.test(strip(src)))
  }
}

// (b) The service-role endpoint: decided from the request, first insert only,
//     and spread AFTER the body so a caller cannot set it.
const create = strip(read('app/api/profile/create/route.ts'))
check('/api/profile/create stamps the platform', /signupPlatformColumns\(/.test(create))
check('/api/profile/create: only on first insert', /defaults\.is_discoverable\s*\n?\s*\?\s*signupPlatformColumns/.test(create))
check('/api/profile/create: spread after the body fields', /\.\.\.profileFields,\s*\.\.\.platform\s*}/.test(create))

// (c) Every CANDIDATE caller of /api/profile/create sends isNativeApp().
let candidateCalls = 0
for (const f of files) {
  const src = strip(read(f))
  let i = src.indexOf("'/api/profile/create'")
  while (i !== -1) {
    const call = src.slice(i, i + 350)
    const isEmployer = /table:\s*'employer_profiles'/.test(call)
    if (!isEmployer) {
      candidateCalls++
      check(`${f}: candidate profile-create call sends nativeApp`, /nativeApp:\s*isNativeApp\(\)/.test(call))
    }
    i = src.indexOf("'/api/profile/create'", i + 1)
  }
}
check('found the candidate profile-create callers (zero-guard)', candidateCalls >= 3, `${candidateCalls}`)

// (d) The admin column reads it, and the class it renders with has a rule.
const users = read('app/api/admin/users/route.ts')
check('admin users list selects signup_platform', /signup_source, signup_platform/.test(users))
const consoleTsx = read('components/admin/console/UsersConsole.tsx')
const css = strip(read('components/admin/console/users.module.css'))
check('Came from cell shows the platform', /p\.signupPlatform && <span className=\{u\.plat\}>/.test(consoleTsx))
check('.plat has a CSS rule (a missing module class renders unstyled, silently)', /\.plat\s*\{/.test(css))

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
