// A REVIEWER MAY CHANGE ONLY THEIR OWN WORDS AND RATINGS.
//
//   node scripts/prove-reviews-locked.mjs --expect=hole     (before the fix)
//   node scripts/prove-reviews-locked.mjs --expect=closed   (after the fix)
//
// THE HOLE (found 11 Dec 2026, admin round 6 diagnosis): anon and authenticated
// held INSERT and UPDATE on every column of company_reviews and the update rule
// only asked "is this your review". So a reviewer could set the public
// "Verified" badge, write a fake employer reply, clear a flag, move the review to
// another company, inflate helpful_count or backdate it, on update AND on insert.
// The helpful RPCs moved the count with no vote behind them. The fix is
// supabase/migrations/20261211080922_reviews_update_own_words_only.sql (column grants, a vote trigger).
//
// HOW IT ASKS. Every statement goes through scripts/lib/rls-probe.mjs, named by
// kind. A PATCH that matches no row ALSO answers 204, and a refused column
// answers 401/403 — so the verdict on every probe comes from THE ROW, read back
// with the service role: changed or unchanged. State beats screen.
//
// WHAT IT WRITES. Only rows it creates: one review by Drive Test (the candidate
// fixture) of Thrive Test Employer (the employer fixture's own company), made
// with the service role so no app code runs and nothing notifies; insert probes
// write reviews of a company name unique to this run; vote rows on the run's
// review. Everything is deleted by id or by this run's marker, and the census of
// the fixtures' reviews and votes must match the census at the start.
import { loadEnv, sessionFor, probeWrite } from './lib/rls-probe.mjs'

const expect = (process.argv.find(a => a.startsWith('--expect=')) || '').split('=')[1]
if (expect !== 'hole' && expect !== 'closed') {
  console.log('SKIP  say --expect=hole (before the fix) or --expect=closed (after it)')
  process.exit(2)
}

const env = loadEnv()
if (!env.SUPABASE_SERVICE_ROLE_KEY) { console.log('SKIP  SUPABASE_SERVICE_ROLE_KEY missing'); process.exit(2) }
const SB = env.NEXT_PUBLIC_SUPABASE_URL
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SR = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }

const EMPLOYER_EMAIL = 'pauldavies.gbr+employer@gmail.com'
const CANDIDATE_EMAIL = 'pauldavies.gbr+candidate@gmail.com'
const COMPANY = 'Thrive Test Employer'
const RUN = `probe-reviewlock-${Date.now().toString(36)}`

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(80) + detail) }

async function sr(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...SR, ...(init.headers || {}) } })
  const t = await r.text()
  if (!r.ok) throw new Error(`service ${init.method || 'GET'} ${path.split('?')[0]} -> ${r.status} ${t.slice(0, 160)}`)
  return t ? JSON.parse(t) : null
}
const count = async (path) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...SR, Prefer: 'count=exact' } })
  return Number((r.headers.get('content-range') || '*/NaN').split('/')[1])
}

const emp = await sessionFor(env, EMPLOYER_EMAIL)
const cand = await sessionFor(env, CANDIDATE_EMAIL)
if (!emp.userId || !cand.userId) { console.log('FAIL  could not mint fixture sessions'); process.exit(1) }

async function census() {
  const ids = `(${emp.userId},${cand.userId})`
  return {
    reviews: await count(`company_reviews?reviewer_id=in.${ids}`),
    votes: await count(`review_helpful_votes?user_id=in.${ids}`),
    allReviews: await count('company_reviews'),
  }
}

console.log(`expect=${expect} · run ${RUN}`)
const before = await census()
console.log(`census before: ${JSON.stringify(before)}`)
if (before.reviews !== 0) { console.log(`STOP  the candidate fixture already has ${before.reviews} review(s); this probe needs a clean slate`); process.exit(1) }

const [R] = await sr('company_reviews', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    reviewer_id: cand.userId, company_name: COMPANY, employer_id: emp.userId,
    overall_rating: 4, pros: `${RUN} pros text`, cons: `${RUN} cons text`, review_title: `${RUN} title`,
    job_title: 'Probe chef', employment_status: 'former',
  }),
})
const COLS = ['company_name', 'employer_id', 'overall_rating', 'pros', 'cons', 'review_title', 'job_title', 'employment_status',
  'is_verified', 'is_flagged', 'helpful_count', 'employer_response', 'employer_response_at', 'reviewer_name', 'created_at',
  // Admin round 6: the hide columns. Not in the update grant, so never the reviewer's.
  'hidden_at', 'hidden_reason', 'hidden_note', 'hidden_by']
const ORIGINAL = Object.fromEntries(COLS.map(k => [k, R[k]]))
const rowNow = async () => (await sr(`company_reviews?select=*&id=eq.${R.id}`))[0]
const restore = async () => { await sr(`company_reviews?id=eq.${R.id}`, { method: 'PATCH', body: JSON.stringify(ORIGINAL) }) }
const diff = (row) => COLS.filter(k => String(row?.[k]) !== String(ORIGINAL[k]))

async function probe({ label, who, payload, want }) {
  const v = await probeWrite(env, { kind: 'update', table: 'company_reviews', payload, match: { id: R.id }, auth: who })
  const moved = diff(await rowNow())
  await restore()
  const changed = moved.length > 0
  check(`${label}: ${want}`, want === 'changed' ? changed : !changed,
    `row ${changed ? 'CHANGED ' + moved.join(',') : 'unchanged'} · http ${v.httpStatus}${v.code ? ' ' + v.code : ''}`)
}

const hole = expect === 'hole'
const other = hole ? 'changed' : 'unchanged'
const insertedIds = []
try {
  console.log('\nthe reviewer, on their own review: the columns that must not be theirs')
  await probe({ label: 'reviewer sets is_verified (the public "Verified" badge)', who: cand, payload: { is_verified: true }, want: other })
  await probe({ label: 'reviewer writes employer_response (a fake employer reply)', who: cand, payload: { employer_response: `${RUN} FAKE REPLY`, employer_response_at: new Date().toISOString() }, want: other })
  await probe({ label: 'reviewer sets is_flagged', who: cand, payload: { is_flagged: true }, want: other })
  await probe({ label: 'reviewer moves it to another company (company_name)', who: cand, payload: { company_name: `${RUN} other co` }, want: other })
  await probe({ label: 'reviewer clears employer_id', who: cand, payload: { employer_id: null }, want: other })
  await probe({ label: 'reviewer sets helpful_count to 999', who: cand, payload: { helpful_count: 999 }, want: other })
  await probe({ label: 'reviewer backdates it (created_at)', who: cand, payload: { created_at: '2020-01-01T00:00:00Z' }, want: other })
  await probe({ label: 'reviewer changes the name shown (reviewer_name)', who: cand, payload: { reviewer_name: `${RUN} NAME` }, want: other })
  await probe({ label: 'reviewer smuggles is_verified alongside their words', who: cand, payload: { pros: `${RUN} pros EDITED`, is_verified: true }, want: other })
  if (!hole) {
    // Admin round 6 (Paul's step 1 note): a reviewer can neither set nor clear a hide.
    await probe({ label: 'reviewer hides their own review (hidden_at, hidden_reason)', who: cand, payload: { hidden_at: new Date().toISOString(), hidden_reason: 'spam' }, want: 'unchanged' })
    await probe({ label: 'reviewer smuggles hidden_at alongside their words', who: cand, payload: { pros: `${RUN} pros EDITED`, hidden_at: new Date().toISOString(), hidden_reason: 'spam' }, want: 'unchanged' })
    {
      // Thrive hides it (server key), then the reviewer tries to clear the hide.
      const at = new Date().toISOString()
      await sr(`company_reviews?id=eq.${R.id}`, { method: 'PATCH', body: JSON.stringify({ hidden_at: at, hidden_reason: 'spam' }) })
      const v = await probeWrite(env, { kind: 'update', table: 'company_reviews', payload: { hidden_at: null, hidden_reason: null }, match: { id: R.id }, auth: cand })
      const row = await rowNow()
      await restore()
      check('reviewer clears a hide Thrive set: unchanged', !!row.hidden_at && row.hidden_reason === 'spam', `hidden_at ${row.hidden_at ? 'still set' : 'CLEARED'} · http ${v.httpStatus}${v.code ? ' ' + v.code : ''}`)
    }
  }

  console.log('\nthe reviewer, on their own review: the words and ratings, which must keep working')
  await probe({ label: 'reviewer edits title, pros, cons and rating', who: cand, payload: { review_title: `${RUN} title EDITED`, pros: `${RUN} pros EDITED`, cons: `${RUN} cons EDITED`, overall_rating: 2 }, want: 'changed' })
  await probe({ label: 'reviewer edits job title, status and sub-ratings', who: cand, payload: { job_title: 'Probe sous chef', employment_status: 'current', culture: 3, management: 2, recommend_to_friend: false }, want: 'changed' })

  console.log('\nsomeone else')
  await probe({ label: 'the employer writes employer_response straight to the table', who: emp, payload: { employer_response: `${RUN} DIRECT REPLY` }, want: 'unchanged' })
  await probe({ label: 'the employer rewrites the review\'s words', who: emp, payload: { pros: `${RUN} EMPLOYER REWRITE` }, want: 'unchanged' })
  await probe({ label: 'anon rewrites the review\'s words', who: 'anon', payload: { pros: `${RUN} ANON` }, want: 'unchanged' })

  console.log('\ninsert: a new review carrying columns a reviewer must not set')
  {
    const co = `${RUN} insert-forbidden`
    const v = await probeWrite(env, { kind: 'insert', table: 'company_reviews', payload: {
      reviewer_id: cand.userId, company_name: co, overall_rating: 5, pros: `${RUN} p`, cons: `${RUN} c`,
      is_verified: true, helpful_count: 50, employer_response: `${RUN} FAKE`, created_at: '2020-01-01T00:00:00Z',
    }, auth: cand })
    const rows = await sr(`company_reviews?select=id,is_verified,helpful_count,employer_response&company_name=eq.${encodeURIComponent(co)}`)
    rows.forEach(r => insertedIds.push(r.id))
    const landed = rows.length > 0
    check(`insert with is_verified / helpful_count / employer_response / created_at: ${hole ? 'lands' : 'refused, nothing stored'}`,
      hole ? landed && rows[0].is_verified === true : !landed,
      `${landed ? `row stored, is_verified ${rows[0].is_verified}, helpful ${rows[0].helpful_count}` : 'no row'} · http ${v.httpStatus}${v.code ? ' ' + v.code : ''}`)
  }
  {
    const co = `${RUN} insert-clean`
    const v = await probeWrite(env, { kind: 'insert', table: 'company_reviews', payload: {
      reviewer_id: cand.userId, company_name: co, overall_rating: 3, pros: `${RUN} p`, cons: `${RUN} c`, review_title: `${RUN} t`,
      job_title: 'Probe', employment_status: 'former', recommend_to_friend: true, culture: 4, reviewer_name: 'Drive Test',
    }, auth: cand })
    const rows = await sr(`company_reviews?select=id&company_name=eq.${encodeURIComponent(co)}`)
    rows.forEach(r => insertedIds.push(r.id))
    check('insert with only the reviewer\'s own fields (what the forms send): lands', rows.length === 1, `${rows.length} row(s) · http ${v.httpStatus}`)
  }

  console.log('\nhelpful: the count against the votes behind it')
  {
    const rpc = async (fn, who) => fetch(`${SB}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_review_id: R.id }),
    })
    // One real vote, cast by the employer fixture as themselves.
    const vr = await fetch(`${SB}/rest/v1/review_helpful_votes`, {
      method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${emp.token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ review_id: R.id, user_id: emp.userId }),
    })
    const votes = await count(`review_helpful_votes?review_id=eq.${R.id}`)
    check('a signed-in user casts one real vote', vr.status === 201 && votes === 1, `http ${vr.status}, ${votes} vote row(s)`)
    const afterVote = (await rowNow()).helpful_count
    check(`the count after that vote: ${hole ? 'does not follow it (no trigger)' : 'follows it (1)'}`, hole ? true : afterVote === 1, `helpful_count ${afterVote}`)
    // Now try to push it with the RPC, no vote behind it.
    for (let i = 0; i < 5; i++) await rpc('increment_review_helpful', cand)
    const pushed = (await rowNow()).helpful_count
    check(`increment RPC x5 with no new vote: ${hole ? 'the count goes past the votes' : 'the count stays equal to the votes'}`,
      hole ? pushed > votes : pushed === votes, `helpful_count ${pushed}, vote rows ${votes}`)
    for (let i = 0; i < 9; i++) await rpc('decrement_review_helpful', cand)
    const pulled = (await rowNow()).helpful_count
    check(`decrement RPC x9 with no vote removed: ${hole ? 'the count moves' : 'the count stays equal to the votes'}`,
      hole ? pulled !== pushed : pulled === votes, `helpful_count ${pulled}, vote rows ${votes}`)
    // Remove the vote as its owner.
    await fetch(`${SB}/rest/v1/review_helpful_votes?review_id=eq.${R.id}&user_id=eq.${emp.userId}`, {
      method: 'DELETE', headers: { apikey: ANON, Authorization: `Bearer ${emp.token}` },
    })
    const gone = (await rowNow()).helpful_count
    const votesNow = await count(`review_helpful_votes?review_id=eq.${R.id}`)
    check(`the voter removes their vote: ${hole ? '(no trigger, count not tied to votes)' : 'the count follows it back to 0'}`,
      hole ? true : gone === 0 && votesNow === 0, `helpful_count ${gone}, vote rows ${votesNow}`)
  }
} finally {
  await fetch(`${SB}/rest/v1/review_helpful_votes?review_id=eq.${R.id}`, { method: 'DELETE', headers: SR })
  await fetch(`${SB}/rest/v1/company_reviews?id=eq.${R.id}`, { method: 'DELETE', headers: SR })
  for (const id of insertedIds) await fetch(`${SB}/rest/v1/company_reviews?id=eq.${id}`, { method: 'DELETE', headers: SR })
  const left = await count(`company_reviews?or=(id.eq.${R.id},company_name.like.${encodeURIComponent(RUN + '*')})`)
  check('teardown: every review this run made is gone', left === 0, `${left}`)
  const after = await census()
  console.log(`census after:  ${JSON.stringify(after)}`)
  check('census after = census before (fixtures\' reviews and votes, all reviews)', JSON.stringify(after) === JSON.stringify(before))
}

console.log(bad ? `\n${bad} FAILED (expect=${expect})` : `\nall passed (expect=${expect})`)
process.exitCode = bad ? 1 : 0
