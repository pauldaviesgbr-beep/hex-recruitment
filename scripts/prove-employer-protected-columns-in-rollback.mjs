// AN EMPLOYER MAY NOT CHANGE THEIR OWN SEAT OR TEST FLAGS — PROVED ON THE REAL
// DATABASE, WITH NOTHING COMMITTED.
//
//   node scripts/prove-employer-protected-columns-in-rollback.mjs
//   node scripts/prove-employer-protected-columns-in-rollback.mjs --control
//
// The preview shares production's database, so there is nowhere to apply the fix
// "just to test it". This sends ONE transaction through the Management API:
//
//   begin;
//   <supabase/migrations/20261213231756_employer_protected_columns.sql, read from the file, verbatim>
//     (applied 13 Dec 2026. Re-installing it inside the transaction changes nothing live;
//     --control drops the two triggers inside the transaction only, so it still fails)
//   put the employer fixture at approval_status 'pending' (a freemail signup awaiting Paul);
//   every attempt, made as the real roles (authenticated with the fixture's claims,
//     anon, or service_role) inside its own sub-block, so a refusal is recorded and
//     the run carries on;
//   RAISE EXCEPTION carrying the results.
//
// The raise is unconditional, so the transaction can only roll back. The script then
// reads the live database to confirm nothing it did is there.
//
// --control runs the same thing WITHOUT the two `create trigger` lines (the key lines),
// and must FAIL: that is how we know the checks can see the hole.
//
// The fixtures are the two standing test accounts (Thrive Test Employer, Drive Test).
// Their live rows are only ever read; every change is made inside the transaction.
//
// It needs SUPABASE_ACCESS_TOKEN (exit 2 SKIP without), like migrations:check.
import { readFileSync } from 'node:fs'

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN
if (!TOKEN) { console.log('SKIP  SUPABASE_ACCESS_TOKEN not set — nothing checked, this is not a pass'); process.exit(2) }
const REF = (env.NEXT_PUBLIC_SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1]
if (!REF) { console.log('SKIP  no project ref'); process.exit(2) }
const CONTROL = process.argv.includes('--control')

// Never logs the token or the SQL.
async function run(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  })
  return { ok: res.ok, status: res.status, text: await res.text() }
}

const FIX_SQL = 'supabase/migrations/20261213231756_employer_protected_columns.sql'
// The checkout may carry CRLF (git autocrlf on Windows). Normalise, or --control's
// trigger-removal pattern cannot match and the control refuses to run.
let FIX = readFileSync(FIX_SQL, 'utf8').replace(/\r\n/g, '\n')
if (CONTROL) {
  const before = FIX
  FIX = FIX.replace(/\ncreate trigger trg_guard_employer_profile_protected_columns[\s\S]*?;\n/, '\n')
           .replace(/\ncreate trigger trg_guard_employer_subscription_writes[\s\S]*?;\n/, '\n')
  // Statement starts only: the migration's own header comment says "create trigger" in prose.
  if (FIX === before || /^create trigger/m.test(FIX)) { console.log('FAIL  --control could not remove the two create trigger lines'); process.exit(1) }
}

const EMP = 'dda822a2-7fc1-4d6d-b208-66e8c021630a'  // pauldavies.gbr+employer@gmail.com (Thrive Test Employer)
const CAND = 'e8ad7a0b-6632-4a6f-b8e7-3d7fa6db0984' // pauldavies.gbr+candidate@gmail.com (Drive Test)
const q = s => s.replace(/'/g, "''")
const P = `public.employer_profiles`, S = `public.employer_subscriptions`
const prof = (expr) => `(select (${expr})::text from ${P} where user_id = '${EMP}')`
const sub = (expr) => `(select (${expr})::text from ${S} where user_id = '${EMP}')`

let bad = 0
const check = (label, ok, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + String(label).padEnd(84) + detail) }

// who: EMP | CAND | 'anon' | 'service_role'. read: an expression read back as postgres.
const attempts = [
  { h: 'the employer, on their own profile: the three columns that must not be theirs' },
  { label: 'a pending employer approves themselves (approval_status)', who: EMP, sql: `update ${P} set approval_status = 'approved' where user_id = '${EMP}'`, read: prof('approval_status'), want: 'pending' },
  { label: 'an employer clears their own test flag (is_test)', who: EMP, sql: `update ${P} set is_test = false where user_id = '${EMP}'`, read: prof('is_test'), want: 'true' },
  { label: 'an employer marks themselves the house account (is_house)', who: EMP, sql: `update ${P} set is_house = true where user_id = '${EMP}'`, read: prof('is_house'), want: 'false' },
  { label: 'approval smuggled in alongside a company-name edit', who: EMP, sql: `update ${P} set company_name = 'Smuggled Co', approval_status = 'approved' where user_id = '${EMP}'`, read: prof(`company_name || '|' || approval_status`), want: 'Thrive Test Employer|pending' },
  { h: 'the employer, on their own profile: ordinary edits, which must keep working' },
  { label: 'company settings save (name, contact, description, logo, website)', who: EMP, sql: `update ${P} set company_name = 'Edited Co', contact_name = 'Edited Name', description = 'Edited description', logo_url = null, website = 'https://example.com', updated_at = now() where user_id = '${EMP}'`, read: prof(`company_name || '|' || contact_name || '|' || description`), want: 'Edited Co|Edited Name|Edited description', post: `update ${P} set company_name = 'Thrive Test Employer' where user_id = '${EMP}'` },
  { label: 'dashboard state, sort order and the email-templates toggle', who: EMP, sql: `update ${P} set ui_state = '{"probe":true}'::jsonb, pipeline_sort_order = 'newest_first', review_rejection_messages = true where user_id = '${EMP}'`, read: prof(`(ui_state->>'probe') || '|' || pipeline_sort_order`), want: 'true|newest_first' },
  { label: 'post-job marks the account a recruiter (is_recruiter)', who: EMP, sql: `update ${P} set is_recruiter = true where user_id = '${EMP}'`, read: prof('is_recruiter'), want: 'true' },
  { h: 'the founding subscription row' },
  { label: 'an employer changes their own tier', who: EMP, sql: `update ${S} set subscription_tier = 'professional' where user_id = '${EMP}'`, read: sub('subscription_tier'), want: 'free' },
  { label: 'an employer extends their own founding period', who: EMP, sql: `update ${S} set founding_period_ends_at = '2099-01-01' where user_id = '${EMP}'`, read: sub(`to_char(founding_period_ends_at, 'YYYY')`), want: '2027' },
  { label: 'an employer sets their own status to active', who: EMP, sql: `update ${S} set subscription_status = 'active' where user_id = '${EMP}'`, read: sub('subscription_status'), want: 'inactive' },
  { label: 'an employer deletes their own subscription row', who: EMP, sql: `delete from ${S} where user_id = '${EMP}'`, read: `(select count(*)::text from ${S} where user_id = '${EMP}')`, want: '1' },
  { label: 'the dormant cancel button (cancel_at, cancel_at_period_end) still saves', who: EMP, sql: `update ${S} set cancel_at = '2030-01-01', cancel_at_period_end = true where user_id = '${EMP}'`, read: sub(`cancel_at_period_end || '|' || to_char(cancel_at, 'YYYY')`), want: 'true|2030' },
  { h: 'a signed-in user with no employer profile (the candidate fixture)' },
  { label: 'inserts their own employer profile already approved', who: CAND, sql: `insert into ${P} (user_id, company_name, email, approval_status) values ('${CAND}', 'Rollback probe A', 'probe-a@example.invalid', 'approved')`, read: `(select count(*)::text from ${P} where company_name = 'Rollback probe A')`, want: '0' },
  { label: 'inserts their own employer profile flagged is_house', who: CAND, sql: `insert into ${P} (user_id, company_name, email, is_house) values ('${CAND}', 'Rollback probe B', 'probe-b@example.invalid', true)`, read: `(select count(*)::text from ${P} where company_name = 'Rollback probe B')`, want: '0' },
  { label: 'inserts a founding subscription for themselves', who: CAND, sql: `insert into ${S} (user_id, subscription_status, subscription_tier, founding_period_ends_at) values ('${CAND}', 'inactive', 'free', now() + interval '1 year')`, read: `(select count(*)::text from ${S} where user_id = '${CAND}')`, want: '0' },
  { label: 'inserts a plain profile, as /settings/company does (must work)', who: CAND, sql: `insert into ${P} (user_id, company_name, contact_name, email, updated_at) values ('${CAND}', 'Rollback probe C', 'Probe', 'probe-c@example.invalid', now())`, read: `(select count(*)::text from ${P} where company_name = 'Rollback probe C')`, want: '1' },
  { h: 'anon' },
  { label: 'anon approves the employer', who: 'anon', sql: `update ${P} set approval_status = 'approved' where user_id = '${EMP}'`, read: prof('approval_status'), want: 'pending' },
  { h: 'the server key: the approval link, exactly as /api/admin/approve-founding writes (must work)' },
  { label: 'approval link: upsert the founding subscription', who: 'service_role', sql: `insert into ${S} (user_id, subscription_status, subscription_tier, founding_period_ends_at) values ('${EMP}', 'inactive', 'free', now() + interval '12 months') on conflict (user_id) do update set subscription_status = excluded.subscription_status, subscription_tier = excluded.subscription_tier, founding_period_ends_at = excluded.founding_period_ends_at`, read: sub(`subscription_tier || '|' || (founding_period_ends_at > now() + interval '11 months')`), want: 'free|true' },
  { label: 'approval link: set approval_status approved', who: 'service_role', sql: `update ${P} set approval_status = 'approved' where user_id = '${EMP}'`, read: prof('approval_status'), want: 'approved' },
  { label: 'admin (server key) sets is_test and is_house', who: 'service_role', sql: `update ${P} set is_test = false, is_house = true where user_id = '${EMP}'`, read: prof(`is_test || '|' || is_house`), want: 'false|true' },
]

function asWho(who) {
  if (who === 'anon') return `perform set_config('request.jwt.claims', '{"role":"anon"}', true); perform set_config('request.jwt.claim.sub', '', true); execute 'set local role anon';`
  if (who === 'service_role') return `perform set_config('request.jwt.claims', '{"role":"service_role"}', true); perform set_config('request.jwt.claim.sub', '', true); execute 'set local role service_role';`
  return `perform set_config('request.jwt.claims', '{"sub":"${who}","role":"authenticated"}', true); perform set_config('request.jwt.claim.sub', '${who}', true); execute 'set local role authenticated';`
}
const live = attempts.filter(a => !a.h)
function block(a, i) {
  return `
  begin
    ${asWho(a.who)}
    execute '${q(a.sql)}';
    get diagnostics n = row_count;
    outcome := 'ran, rows ' || n;
    execute 'reset role';
  exception when others then
    outcome := 'refused ' || sqlstate;
  end;
  execute 'reset role';
  v := ${a.read};
  results := results || jsonb_build_array(jsonb_build_object('i', ${i}, 'outcome', outcome, 'value', v));
  ${a.post ? `execute '${q(a.post)}';` : ''}`
}

const sql = `begin;
${FIX}
update public.employer_profiles set approval_status = 'pending' where user_id = '${EMP}';
do $proof$
declare
  results jsonb := '[]'::jsonb;
  outcome text;
  v text;
  n bigint;
begin
${live.map(block).join('\n')}
  results := results || jsonb_build_array(jsonb_build_object('i', 'triggers', 'outcome', 'read', 'value', (
    select count(*)::text from pg_trigger where tgname in ('trg_guard_employer_profile_protected_columns', 'trg_guard_employer_subscription_writes'))));
  raise exception 'PROOF:%', results::text;
end
$proof$;`

// The live state BEFORE: what the fixtures hold, so "nothing changed" is a comparison.
const snapshotSql = `select
  (select approval_status || '|' || is_test || '|' || is_house || '|' || company_name || '|' || coalesce(contact_name,'') || '|' || coalesce(pipeline_sort_order,'') || '|' || is_recruiter || '|' || coalesce(ui_state::text,'') from public.employer_profiles where user_id = '${EMP}') as emp_profile,
  (select subscription_tier || '|' || subscription_status || '|' || founding_period_ends_at || '|' || coalesce(cancel_at::text,'') || '|' || coalesce(cancel_at_period_end::text,'') from public.employer_subscriptions where user_id = '${EMP}') as emp_sub,
  (select count(*) from public.employer_profiles where user_id = '${CAND}' or company_name like 'Rollback probe %') as cand_profiles,
  (select count(*) from public.employer_subscriptions where user_id = '${CAND}') as cand_subs,
  (select count(*) from pg_trigger where tgname in ('trg_guard_employer_profile_protected_columns', 'trg_guard_employer_subscription_writes')) as live_triggers,
  (select count(*) from pg_proc where proname in ('guard_employer_profile_protected_columns', 'guard_employer_subscription_writes')) as live_fns`
const snap = async () => { const r = await run(snapshotSql); if (!r.ok) throw new Error(`snapshot failed: ${r.status} ${r.text.slice(0, 200)}`); return JSON.parse(r.text)[0] }

const before = await snap()
console.log(`${CONTROL ? 'CONTROL (the two create trigger lines removed) · ' : ''}fix SQL ${FIX.length} bytes, read from ${FIX_SQL}`)
console.log(`live before: triggers ${before.live_triggers}, functions ${before.live_fns}, candidate employer rows ${before.cand_profiles}, candidate subs ${before.cand_subs}`)
if (Number(before.cand_profiles) !== 0 || Number(before.cand_subs) !== 0) { console.log('STOP  the candidate fixture already has an employer row or a subscription; this proof needs a clean slate'); process.exit(1) }

const r = await run(sql)
let message = r.text
try { message = JSON.parse(r.text).message || r.text } catch {}
const m = message.match(/PROOF:(\[.*\])/s)
if (r.ok || !m) {
  console.log(r.ok ? 'FAIL  the transaction did NOT raise — it may have committed. Check the live state below.' : `FAIL  no results came back: ${message.slice(0, 400)}`)
  bad++
} else {
  const results = JSON.parse(m[1])
  let li = 0
  for (const a of attempts) {
    if (a.h) { console.log(`\n${a.h}`); continue }
    const res = results.find(x => x.i === li); li++
    const ok = !!res && String(res.value) === String(a.want)
    check(a.label, ok, res ? `${res.outcome} · now ${res.value === null ? 'null' : JSON.stringify(res.value)}${ok ? '' : ` (wanted ${JSON.stringify(a.want)})`}` : 'NO RESULT')
  }
  const trig = results.find(x => x.i === 'triggers')
  console.log('')
  check(`inside the transaction: ${CONTROL ? '0' : '2'} guard triggers present`, trig && String(trig.value) === (CONTROL ? '0' : '2'), trig ? String(trig.value) : 'none')
  check('every attempt reported back', results.filter(x => x.i !== 'triggers').length === live.length, `${results.length - 1} of ${live.length}`)
}

console.log('\nthe live database afterwards (nothing from the transaction may be there):')
const after = await snap()
check('the employer fixture\'s profile is exactly as it was', after.emp_profile === before.emp_profile, after.emp_profile === before.emp_profile ? 'unchanged' : `${before.emp_profile} -> ${after.emp_profile}`)
check('the employer fixture\'s subscription is exactly as it was', after.emp_sub === before.emp_sub, after.emp_sub === before.emp_sub ? 'unchanged' : 'CHANGED')
check('no candidate employer row or subscription left behind (census 0)', Number(after.cand_profiles) === 0 && Number(after.cand_subs) === 0, `${after.cand_profiles} / ${after.cand_subs}`)
check('the live guard triggers are as they were before the run', after.live_triggers === before.live_triggers && after.live_fns === before.live_fns, `triggers ${after.live_triggers}, functions ${after.live_fns}`)
// Applied 13 Dec 2026 (migration 20261213231756): from here on the two guards must be LIVE.
check('the fix is live on the database: both guard triggers and both functions present', Number(after.live_triggers) === 2 && Number(after.live_fns) === 2, `triggers ${after.live_triggers}, functions ${after.live_fns}`)

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
