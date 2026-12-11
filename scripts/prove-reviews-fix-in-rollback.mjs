// PROVE THE REVIEWS FIX BEFORE IT IS APPLIED, ON THE REAL DATABASE, WITH
// NOTHING COMMITTED.
//
//   node scripts/prove-reviews-fix-in-rollback.mjs
//
// The preview shares production's database, so there is nowhere to apply the
// fix "just to test it". This runs ONE transaction through the Management API:
//
//   begin;
//   <scripts/reviews-own-words-only.proposed.sql, read from the file, verbatim>
//   add hidden_at (a stand-in for admin round 6's column, to show a column added
//     LATER is not writable by reviewers by default);
//   a fixture review (Drive Test reviewing Thrive Test Employer);
//   every attempt, made as the real roles (authenticated with the fixture's
//     claims, or anon) inside its own sub-block so a refusal is recorded and the
//     run carries on;
//   RAISE EXCEPTION carrying the results.
//
// The raise is unconditional, so the transaction can only ever roll back. The
// script then asks the live database that nothing it did is there: the trigger
// absent, table-level UPDATE still held by authenticated (today's state), no
// hidden_at column, no fixture review. The mechanism itself was checked first
// with a canary table that existed inside the transaction and not after it.
//
// It needs SUPABASE_ACCESS_TOKEN (exit 2 SKIP without), like migrations:check.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN
if (!TOKEN) { console.log('SKIP  SUPABASE_ACCESS_TOKEN not set — nothing checked, this is not a pass'); process.exit(2) }
const REF = (env.NEXT_PUBLIC_SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1]
if (!REF) { console.log('SKIP  no project ref'); process.exit(2) }

// Never logs the token or the SQL.
async function run(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  })
  const text = await res.text()
  return { ok: res.ok, status: res.status, text }
}

const PROPOSED = readFileSync('scripts/reviews-own-words-only.proposed.sql', 'utf8')
const CAND = 'e8ad7a0b-6632-4a6f-b8e7-3d7fa6db0984' // pauldavies.gbr+candidate@gmail.com (Drive Test)
const EMP = 'dda822a2-7fc1-4d6d-b208-66e8c021630a'  // pauldavies.gbr+employer@gmail.com (Thrive Test Employer)
const R = randomUUID()
const q = s => s.replace(/'/g, "''")

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(78) + detail) }

// Each attempt: who, the statement, and what to read back afterwards (as the owner).
const attempts = [
  { label: 'reviewer sets is_verified', who: CAND, sql: `update public.company_reviews set is_verified = true where id = '${R}'`, read: 'is_verified', want: 'false' },
  { label: 'reviewer writes employer_response', who: CAND, sql: `update public.company_reviews set employer_response = 'FAKE' where id = '${R}'`, read: 'employer_response', want: null },
  { label: 'reviewer sets is_flagged', who: CAND, sql: `update public.company_reviews set is_flagged = true where id = '${R}'`, read: 'is_flagged', want: 'false' },
  { label: 'reviewer moves it (company_name)', who: CAND, sql: `update public.company_reviews set company_name = 'Elsewhere' where id = '${R}'`, read: 'company_name', want: 'Thrive Test Employer' },
  { label: 'reviewer clears employer_id', who: CAND, sql: `update public.company_reviews set employer_id = null where id = '${R}'`, read: 'employer_id', want: EMP },
  { label: 'reviewer sets helpful_count', who: CAND, sql: `update public.company_reviews set helpful_count = 999 where id = '${R}'`, read: 'helpful_count', want: '0' },
  { label: 'reviewer backdates created_at', who: CAND, sql: `update public.company_reviews set created_at = '2020-01-01' where id = '${R}'`, read: "to_char(created_at, 'YYYY')", want: String(new Date().getUTCFullYear()) },
  { label: 'reviewer changes reviewer_name', who: CAND, sql: `update public.company_reviews set reviewer_name = 'X' where id = '${R}'`, read: 'reviewer_name', want: null },
  { label: 'reviewer SETS hidden_at (round 6 column)', who: CAND, sql: `update public.company_reviews set hidden_at = now() where id = '${R}'`, read: 'hidden_at', want: null },
  { label: 'reviewer CLEARS hidden_at once admin has set it', who: CAND, pre: `update public.company_reviews set hidden_at = '2026-12-11T00:00:00Z' where id = '${R}'`, sql: `update public.company_reviews set hidden_at = null where id = '${R}'`, read: "to_char(hidden_at at time zone 'UTC', 'YYYY-MM-DD')", want: '2026-12-11', post: `update public.company_reviews set hidden_at = null where id = '${R}'` },
  { label: 'reviewer smuggles is_verified alongside their words', who: CAND, sql: `update public.company_reviews set pros = 'EDITED', is_verified = true where id = '${R}'`, read: "pros || '|' || is_verified", want: 'original pros|false' },
  { label: 'reviewer edits their words and ratings (must work)', who: CAND, sql: `update public.company_reviews set pros = 'EDITED', cons = 'EDITED C', review_title = 'T2', overall_rating = 2, job_title = 'Sous', employment_status = 'current', culture = 3, recommend_to_friend = false where id = '${R}'`, read: "pros || '|' || overall_rating || '|' || job_title || '|' || culture", want: 'EDITED|2|Sous|3', post: `update public.company_reviews set pros = 'original pros', cons = 'original cons', review_title = 'T', overall_rating = 4, job_title = 'Chef', employment_status = 'former', culture = null, recommend_to_friend = null where id = '${R}'` },
  { label: 'the employer rewrites the words', who: EMP, sql: `update public.company_reviews set pros = 'EMPLOYER' where id = '${R}'`, read: 'pros', want: 'original pros' },
  { label: 'the employer writes employer_response directly', who: EMP, sql: `update public.company_reviews set employer_response = 'DIRECT' where id = '${R}'`, read: 'employer_response', want: null },
  { label: 'anon rewrites the words', who: 'anon', sql: `update public.company_reviews set pros = 'ANON' where id = '${R}'`, read: 'pros', want: 'original pros' },
  { label: 'reviewer inserts a review with is_verified / helpful_count', who: CAND, sql: `insert into public.company_reviews (reviewer_id, company_name, overall_rating, pros, cons, is_verified, helpful_count) values ('${CAND}', 'Rollback probe A', 5, 'p', 'c', true, 50)`, read: `(select count(*) from public.company_reviews where company_name = 'Rollback probe A')::text`, readRaw: true, want: '0' },
  { label: 'reviewer inserts a review with only their own fields (must work)', who: CAND, sql: `insert into public.company_reviews (reviewer_id, company_name, employer_id, overall_rating, pros, cons, review_title, job_title, employment_status, recommend_to_friend, culture, reviewer_name, reviewer_avatar) values ('${CAND}', 'Rollback probe B', null, 3, 'p', 'c', 't', 'Chef', 'former', true, 4, 'Drive Test', null)`, read: `(select count(*) from public.company_reviews where company_name = 'Rollback probe B')::text`, readRaw: true, want: '1' },
  { label: 'the employer casts a real vote (count follows: 1)', who: EMP, sql: `insert into public.review_helpful_votes (review_id, user_id) values ('${R}', '${EMP}')`, read: 'helpful_count', want: '1' },
  { label: 'increment RPC x5 with no new vote (count stays 1)', who: CAND, sql: Array(5).fill(`select public.increment_review_helpful('${R}')`), read: 'helpful_count', want: '1' },
  { label: 'decrement RPC x9 with no vote removed (count stays 1)', who: CAND, sql: Array(9).fill(`select public.decrement_review_helpful('${R}')`), read: 'helpful_count', want: '1' },
  { label: 'the voter removes their vote (count follows: 0)', who: EMP, sql: `delete from public.review_helpful_votes where review_id = '${R}' and user_id = '${EMP}'`, read: 'helpful_count', want: '0' },
]

function block(a, i) {
  const asWho = a.who === 'anon'
    ? `perform set_config('request.jwt.claims', '{"role":"anon"}', true); perform set_config('request.jwt.claim.sub', '', true); execute 'set local role anon';`
    : `perform set_config('request.jwt.claims', '{"sub":"${a.who}","role":"authenticated"}', true); perform set_config('request.jwt.claim.sub', '${a.who}', true); execute 'set local role authenticated';`
  const readExpr = a.readRaw ? a.read : `(select (${a.read})::text from public.company_reviews where id = '${R}')`
  return `
  ${a.pre ? `execute '${q(a.pre)}';` : ''}
  begin
    ${asWho}
    ${[].concat(a.sql).map(st => `execute '${q(st)}';`).join(' ')}
    get diagnostics n = row_count;
    outcome := 'ran, rows ' || n;
    execute 'reset role';
  exception when others then
    outcome := 'refused ' || sqlstate;
  end;
  execute 'reset role';
  v := ${readExpr};
  results := results || jsonb_build_array(jsonb_build_object('i', ${i}, 'outcome', outcome, 'value', v));
  ${a.post ? `execute '${q(a.post)}';` : ''}`
}

const grantsCheck = `
  results := results || jsonb_build_array(jsonb_build_object('i', 'grants', 'outcome', 'read', 'value', jsonb_build_object(
    'table_update_authenticated', has_table_privilege('authenticated', 'public.company_reviews', 'UPDATE'),
    'table_insert_authenticated', has_table_privilege('authenticated', 'public.company_reviews', 'INSERT'),
    'table_update_anon', has_table_privilege('anon', 'public.company_reviews', 'UPDATE'),
    'col_update_pros', has_column_privilege('authenticated', 'public.company_reviews', 'pros', 'UPDATE'),
    'col_update_hidden_at', has_column_privilege('authenticated', 'public.company_reviews', 'hidden_at', 'UPDATE'),
    'col_insert_hidden_at', has_column_privilege('authenticated', 'public.company_reviews', 'hidden_at', 'INSERT'),
    'col_update_is_verified', has_column_privilege('authenticated', 'public.company_reviews', 'is_verified', 'UPDATE'),
    'col_insert_is_verified', has_column_privilege('authenticated', 'public.company_reviews', 'is_verified', 'INSERT')
  )::text));`

const sql = `begin;
${PROPOSED}
alter table public.company_reviews add column hidden_at timestamptz;
insert into public.company_reviews (id, reviewer_id, company_name, employer_id, overall_rating, pros, cons, review_title, job_title, employment_status)
  values ('${R}', '${CAND}', 'Thrive Test Employer', '${EMP}', 4, 'original pros', 'original cons', 'T', 'Chef', 'former');
do $proof$
declare
  results jsonb := '[]'::jsonb;
  outcome text;
  v text;
  n bigint;
begin
${attempts.map(block).join('\n')}
${grantsCheck}
  raise exception 'PROOF:%', results::text;
end
$proof$;`

console.log(`run ${R.slice(0, 8)} · proposed SQL ${PROPOSED.length} bytes, read from the file`)
const r = await run(sql)
let message = r.text
try { message = JSON.parse(r.text).message || r.text } catch {}
const m = message.match(/PROOF:(\[.*\])/s)
if (r.ok || !m) {
  console.log(r.ok ? 'FAIL  the transaction did NOT raise — it may have committed. Check the live state below.' : `FAIL  no results came back: ${message.slice(0, 400)}`)
  bad++
} else {
  const results = JSON.parse(m[1])
  for (const res of results) {
    if (res.i === 'grants') {
      const g = JSON.parse(res.value)
      console.log('\ngrants inside the transaction, after the proposed SQL:')
      check('authenticated holds NO table-level UPDATE', g.table_update_authenticated === false, String(g.table_update_authenticated))
      check('authenticated holds NO table-level INSERT', g.table_insert_authenticated === false, String(g.table_insert_authenticated))
      check('anon holds NO table-level UPDATE', g.table_update_anon === false, String(g.table_update_anon))
      check('authenticated may UPDATE pros', g.col_update_pros === true, String(g.col_update_pros))
      check('authenticated may NOT update or insert hidden_at (a column added after the grants)', g.col_update_hidden_at === false && g.col_insert_hidden_at === false, `${g.col_update_hidden_at}/${g.col_insert_hidden_at}`)
      check('authenticated may NOT update or insert is_verified', g.col_update_is_verified === false && g.col_insert_is_verified === false, `${g.col_update_is_verified}/${g.col_insert_is_verified}`)
      continue
    }
    const a = attempts[res.i]
    const ok = String(res.value) === String(a.want)
    check(`${a.label}`, ok, `${res.outcome} · value now ${res.value === null ? 'null' : JSON.stringify(res.value)}${ok ? '' : ` (wanted ${a.want === null ? 'null' : JSON.stringify(a.want)})`}`)
  }
  check('every attempt reported back', results.filter(x => x.i !== 'grants').length === attempts.length, `${results.length - 1} of ${attempts.length}`)
}

console.log('\nthe live database afterwards (nothing from the transaction may be there):')
const live = await run(`select
  (select count(*) from pg_trigger where tgname = 'trg_review_helpful_votes_sync') as trigger_count,
  has_table_privilege('authenticated', 'public.company_reviews', 'UPDATE') as table_update_still_held,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'company_reviews' and column_name = 'hidden_at') as hidden_at_cols,
  (select count(*) from public.company_reviews where id = '${R}' or company_name like 'Rollback probe %') as fixture_rows,
  (select count(*) from pg_proc where proname = 'sync_review_helpful_count') as sync_fn`)
if (!live.ok) { console.log(`FAIL  could not read the live state: ${live.text.slice(0, 200)}`); bad++ } else {
  const s = JSON.parse(live.text)[0]
  check('no helpful trigger was left behind', Number(s.trigger_count) === 0, String(s.trigger_count))
  check('no sync function was left behind', Number(s.sync_fn) === 0, String(s.sync_fn))
  check('authenticated still holds table-level UPDATE (today\'s state, unchanged)', s.table_update_still_held === true, String(s.table_update_still_held))
  check('no hidden_at column was left behind', Number(s.hidden_at_cols) === 0, String(s.hidden_at_cols))
  check('no fixture review was left behind (census 0)', Number(s.fixture_rows) === 0, String(s.fixture_rows))
}

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
