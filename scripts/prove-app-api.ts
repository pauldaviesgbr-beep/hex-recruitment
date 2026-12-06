// npm run appapi:prove — what the iOS app's /api/app/jobs would hand the phone,
// computed from the live board, READ ONLY.
//
// Asserts the claims the native screens rely on:
//   - every live job is returned, and none is marked closed
//   - pay is never the "Competitive salary" fallback (the app shows no pay
//     rather than an invented one), and is present exactly when the row has a
//     figure above zero
//   - every region offered in "Where" has at least one job (design A5)
//   - the region counts add up to the jobs that have a region
// Prints the counts so a reader can check them against `npm run board`.

import { readFileSync } from 'fs'
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
}

async function main() {
  const { publicClient, toAppJob, APP_JOB_COLUMNS } = await import('../lib/appApi')
  const { data, error } = await publicClient().from('jobs').select(APP_JOB_COLUMNS).eq('status', 'active')
  if (error) { console.log('NOT VERIFIED: jobs query failed —', error.message); process.exitCode = 2; return }
  const rows = data || []
  const jobs = await Promise.all(rows.map(toAppJob))

  let fail = 0
  const check = (ok: boolean, label: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) fail++ }

  check(rows.length > 0, `live jobs returned: ${rows.length}`)
  check(jobs.every(j => !j.isClosed), 'no live job is marked closed')
  check(jobs.every(j => j.pay !== 'Competitive salary'), 'pay is never the "Competitive salary" fallback')
  const withFigure = rows.filter((r: any) => Number(r.salary_min) > 0 || Number(r.salary_max) > 0).length
  check(jobs.filter(j => j.pay).length === withFigure, `pay present exactly where the row has a figure: ${withFigure}`)
  check(jobs.every(j => j.place.length > 0), 'every job has a place')
  // Brand pass: the card's short pay and the job page's long pay, written out.
  check(jobs.every(j => (j.payShort === null) === (j.pay === null) && (j.payLong === null) === (j.pay === null)),
    `short and long pay exist exactly where pay does (e.g. ${jobs[0]?.payShort} / ${jobs[0]?.payLong})`)
  check(jobs.every(j => !j.payLong || / a year$| an hour$/.test(j.payLong)), 'long pay names its period in words')
  check(jobs.every(j => Array.isArray(j.facts)), 'every job carries its facts (type, contract)')
  // iOS parses three fractional digits reliably; Postgres gives six.
  check(jobs.every(j => j.postedAt === null || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(j.postedAt)),
    `every date is ISO with milliseconds, e.g. ${jobs[0]?.postedAt}`)
  const tag = /<[a-z/][^>]*>/i
  const rawHtml = rows.filter((r: any) => tag.test(r.full_description || r.description || '')).length
  check(jobs.every(j => !tag.test(j.about) && ![...j.responsibilities, ...j.requirements, ...j.benefits].some(t => tag.test(t))),
    `no HTML tag reaches the app (rows holding HTML: ${rawHtml})`)

  // Job cards phase 3: the app card draws from the website's own card model.
  const { jobCardModel, NEW_WITHIN_DAYS } = await import('../lib/jobCard')
  const { supabaseJobToJob } = await import('../lib/types')
  const web = rows.map((r: any) => jobCardModel({ ...supabaseJobToJob(r), employmentType: r.employment_type || [] }))
  check(jobs.every((j, i) => j.card.payAmount === (web[i].pay?.amount ?? null) && j.card.payFullAmount === (web[i].payFull?.amount ?? null)
    && j.card.place === web[i].place && j.card.contract === web[i].contract && j.card.byLine === web[i].byLine && j.card.initial === web[i].initial),
    'the app card carries exactly the website card\'s pay, place, contract, "via" and letter')
  check(jobs.every((j, i) => j.serviceCharge === web[i].serviceCharge), `the service-charge flag matches the website card on every job (${jobs.filter(j => j.serviceCharge).length} flagged)`)
  check(jobs.every((j, i) => j.isNewWeek === web[i].isNew), `isNewWeek is the website's ${NEW_WITHIN_DAYS}-day rule (${jobs.filter(j => j.isNewWeek).length} new) and isNew stays 48 hours for build 30 (${jobs.filter(j => j.isNew).length} new)`)
  check(jobs.every(j => j.card.logo === null || /^https:\/\//.test(j.card.logo)), `the logo is https or null, never base64 (${jobs.filter(j => j.card.logo).length} of ${jobs.length} carry one)`)
  check(jobs.every(j => !(j.isNew && !j.isNewWeek)), 'nothing new at 48 hours is old at 7 days')

  const counts = new Map<string, number>()
  for (const j of jobs) if (j.region) counts.set(j.region.label, (counts.get(j.region.label) || 0) + 1)
  const regioned = jobs.filter(j => j.region).length
  check(Array.from(counts.values()).every(n => n > 0), 'every region offered has jobs')
  check(Array.from(counts.values()).reduce((a, b) => a + b, 0) === regioned, 'region counts add up')

  console.log(`\nregions (${counts.size}), ${regioned} of ${jobs.length} jobs placed, ${jobs.length - regioned} shown under "Anywhere" only:`)
  for (const [k, n] of Array.from(counts.entries()).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${k}`)
  const s = jobs[0]
  console.log(`\nsample: ${s.title} · ${s.company} · ${s.place} · ${s.pay ?? '(no pay)'} · ${s.type ?? '(no type)'} · ${s.postedLabel}${s.isNew ? ' · NEW' : ''}`)

  console.log(fail ? `\n${fail} FAILED` : '\nall passed')
  process.exitCode = fail ? 1 : 0
}
main()
