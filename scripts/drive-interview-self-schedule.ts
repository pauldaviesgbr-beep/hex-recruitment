// THE INTERVIEW SELF-SCHEDULE INVITE, DRIVEN END TO END ON A PREVIEW. (12 Dec 2026)
//
//   npx tsx scripts/drive-interview-self-schedule.ts <preview-url> <screenshot-dir>
//
// Paul's go (12 Dec 2026): ONE email and ONE in-app notification to the test
// candidate (pauldavies.gbr+candidate), from Thrive Test Employer, through a
// throwaway interview row on Thrive Test Employer's own FILLED advert, deleted
// in the same run. Never a real candidate, employer, or Paul's own accounts.
//
// WHAT IT WRITES, AND WHAT HAPPENS TO EACH:
//   · employer_availability rows for Thrive Test Employer — it has none, and
//     "Let candidate choose their own time" only appears when slots exist.
//     Inserted by id, deleted by id.
//   · the interview row (the screen makes it) — deleted by id; bookings and
//     notes cascade, and both are counted.
//   · the conversation and message for this advert (none existed) — deleted.
//   · the candidate's new bell entries — deleted by id.
//   · the application: the run reads every field first, the screen moves it
//     to Interview, and the run puts status and all three timestamps back
//     exactly. The status events and cascade-log rows the two moves wrote are
//     deleted by id.
//   · email_log and push_log rows STAY: they are real records of real sends,
//     to our own test account (Paul's decision).
//
// It REFUSES to start unless every target is what this header says.
import { chromium, type Page } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { listAllAuthUsers } from '../lib/adminData'

const BASE = process.argv[2], OUT = process.argv[3]
if (!BASE || !OUT) { console.log('SKIP  usage: npx tsx scripts/drive-interview-self-schedule.ts <preview-url> <screenshot-dir>'); process.exit(2) }
if (/thrivecareer\.co\.uk/.test(BASE)) { console.log('REFUSED  this drive writes; give it a preview, not production'); process.exit(2) }
mkdirSync(OUT, { recursive: true })

const env: Record<string, string> = {}
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const SB = env.NEXT_PUBLIC_SUPABASE_URL, SR = env.SUPABASE_SERVICE_ROLE_KEY
const EPASS = env.TEST_EMPLOYER_PASSWORD, CPASS = env.TEST_ACCOUNT_PASSWORD, BYPASS = env.VERCEL_AUTOMATION_BYPASS_SECRET
for (const [k, v] of Object.entries({ SB, SR, EPASS, CPASS, BYPASS })) if (!v) { console.log('SKIP  missing ' + k); process.exit(2) }
const BYP = { 'x-vercel-protection-bypass': BYPASS }

const EMPLOYER = 'pauldavies.gbr+employer@gmail.com'
const CANDIDATE = 'pauldavies.gbr+candidate@gmail.com'
const APP_ID = '89d21d83-9528-48a7-adca-fde7c8843c2e'   // Drive Test → Head Chef, Shortlisted (so the next step is Invite to interview)
const JOB_ID = 'f0155c9b-eadd-4c1b-a2eb-6bb45859e418'   // Thrive Test Employer's own, filled
// Marcus Hale (the Apple review account) has an UNOPENED application on this
// same advert and his own conversation about it. Opening the advert's list
// would mark his application opened, so the drive never lists the advert: it
// opens this one application by URL, and asserts both of his rows untouched.
const MARCUS_APP = '2118145d-eeaa-47e8-a62d-ee946c60f5bf'
const MARCUS_CONV = '189df635-b13d-4de7-aadf-0199bb307b1f'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(96) + detail) }
const note = (s: string) => console.log('       ' + s)
const db = createClient(SB, SR, { auth: { persistSession: false } })
const H = { apikey: SR, Authorization: `Bearer ${SR}` }
const countOf = async (path: string) => Number(((await fetch(`${SB}/rest/v1/${path}`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact' } })).headers.get('content-range') || '*/NaN').split('/')[1])
const ids = async (table: string, filter: (q: any) => any) => new Set(((await filter(db.from(table).select('id'))).data || []).map((r: any) => r.id as string))

async function signIn(pg: Page, email: string, pass: string) {
  await pg.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await pg.waitForSelector('#login-email', { timeout: 60000 })
  await pg.fill('#login-email', email); await pg.fill('#login-password', pass); await pg.press('#login-password', 'Enter')
  await pg.waitForFunction(() => !location.pathname.includes('/login'), null, { timeout: 60000 })
}

async function main() {
  const startedAt = new Date().toISOString()
  // ── who, and refuse anything that is not ours ──
  const users = await listAllAuthUsers(db)
  const emp = users.find(u => u.email === EMPLOYER), cand = users.find(u => u.email === CANDIDATE)
  if (!emp || !cand) throw new Error('test accounts not found')
  const { data: app } = await db.from('job_applications').select('*').eq('id', APP_ID).single()
  const { data: job } = await db.from('jobs').select('id, employer_id, status, title').eq('id', JOB_ID).single()
  const { data: cp } = await db.from('candidate_profiles').select('is_test, full_name').eq('user_id', cand.id).single()
  const pre = {
    appIsTheCandidates: app?.candidate_id === cand.id && app?.job_id === JOB_ID,
    jobIsTheTestEmployersFilled: job?.employer_id === emp.id && job?.status === 'filled',
    candidateIsTest: cp?.is_test === true,
    noInterview: (await countOf(`interviews?application_id=eq.${APP_ID}`)) === 0,
    noAvailability: (await countOf(`employer_availability?employer_id=eq.${emp.id}`)) === 0,
    noConversationWithThisCandidate: (await countOf(`conversations?related_job_id=eq.${JOB_ID}&or=(participant_1.eq.${cand.id},participant_2.eq.${cand.id})`)) === 0,
    appShortlisted: app?.status === 'shortlisted',
  }
  note(`preconditions: ${JSON.stringify(pre)}`)
  if (!Object.values(pre).every(Boolean)) { console.log('REFUSED  a target is not what this drive expects; nothing written'); process.exitCode = 2; return }
  const appBefore = { ...app }
  const marcusApp = async () => (await db.from('job_applications').select('status, viewed_at, updated_at').eq('id', MARCUS_APP).single()).data
  const marcusConv = async () => ({ row: (await db.from('conversations').select('last_message, last_message_at').eq('id', MARCUS_CONV).single()).data, messages: await countOf(`messages?conversation_id=eq.${MARCUS_CONV}`) })
  const marcusBefore = { app: await marcusApp(), conv: await marcusConv() }
  const unopenedOnOurAdverts = async () => countOf(`job_applications?viewed_at=is.null&job_id=in.(${((await db.from('jobs').select('id').eq('employer_id', emp.id)).data || []).map((j: any) => j.id).join(',')})`)
  const unopenedBefore = await unopenedOnOurAdverts()
  note(`Marcus Hale before: ${JSON.stringify(marcusBefore)} · unopened applications on our adverts: ${unopenedBefore}`)
  note(`application before: status ${app.status} · status_updated_at ${app.status_updated_at} · stage_entered_at ${app.stage_entered_at} · updated_at ${app.updated_at}`)

  const census = async () => ({
    interviews: await countOf('interviews'), bookings: await countOf('interview_bookings'), interviewNotes: await countOf('interview_notes'),
    conversations: await countOf('conversations'), messages: await countOf('messages'),
    notifications: await countOf('notifications'), candNotifications: await countOf(`notifications?user_id=eq.${cand.id}`),
    statusEvents: await countOf(`application_status_events?application_id=eq.${APP_ID}`), cascadeLog: await countOf(`pipeline_cascade_log?application_id=eq.${APP_ID}`),
    availability: await countOf(`employer_availability?employer_id=eq.${emp.id}`),
    emails: await countOf('email_log'), pushes: await countOf('push_log'),
  })
  const before = await census()
  note(`census before: ${JSON.stringify(before)}`)
  const notifBefore = await ids('notifications', q => q.eq('user_id', cand.id))
  const eventsBefore = await ids('application_status_events', q => q.eq('application_id', APP_ID))
  const cascadeBefore = await ids('pipeline_cascade_log', q => q.eq('application_id', APP_ID))

  let availIds: string[] = [], interviewId: string | null = null, convId: string | null = null, token: string | null = null
  const browser = await chromium.launch()
  try {
    // ── the fixture the toggle needs ──
    const rows = [0, 1, 2, 3, 4, 5, 6].map(d => ({ employer_id: emp.id, day_of_week: d, slot_start: '09:00', slot_end: '17:00', is_active: true }))
    const { data: av, error: avErr } = await db.from('employer_availability').insert(rows).select('id')
    if (avErr) throw new Error('availability insert: ' + avErr.message)
    availIds = (av || []).map((r: any) => r.id)
    note(`availability rows added for Thrive Test Employer: ${availIds.length}`)

    // ── the employer sends the invite, on /applied (where /pipeline now goes) ──
    const ectx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
    const ep = await ectx.newPage()
    ep.setDefaultNavigationTimeout(90000)
    let notifyAnswer: any = null, sendRouteCalls = 0
    ep.on('response', async r => {
      if (r.url().includes('/api/notifications/notify') && r.request().method() === 'POST') {
        try { const b = JSON.parse(r.request().postData() || '{}'); if (b.event === 'interview_self_schedule') notifyAnswer = { status: r.status(), body: await r.json() } } catch {}
      }
      if (r.url().includes('/api/email/send')) sendRouteCalls++
    })
    await signIn(ep, EMPLOYER, EPASS)
    // /pipeline now redirects here. Opened BY URL with the default live-adverts
    // list (empty for this employer), so no other application is shown and
    // nothing is stamped opened.
    await ep.goto(`${BASE}/applied?app=${APP_ID}`, { waitUntil: 'domcontentloaded' })
    await ep.waitForFunction((n) => { const h = document.querySelector('h2'); return !!h && h.textContent === n }, cp!.full_name || 'Drive Test', { timeout: 60000 })
    check('the Applicants page opens this one application', /Head Chef/.test(await ep.evaluate(() => document.body.innerText)))
    await ep.getByRole('button', { name: 'Invite to interview' }).last().click()
    const toggle = ep.getByText('Let candidate choose their own time')
    await toggle.waitFor({ timeout: 60000 })
    await toggle.click()
    await ep.getByRole('button', { name: 'Send Scheduling Link' }).waitFor()
    await ep.screenshot({ path: join(OUT, '01-employer-modal-let-candidate-choose.png') })
    await ep.getByRole('button', { name: 'Send Scheduling Link' }).click()
    await ep.waitForFunction(() => /Moved to Interview/.test(document.body.innerText), null, { timeout: 60000 })
    const toastText = await ep.evaluate(() => (document.body.innerText.match(/Moved to Interview[^\n]*/) || [''])[0])
    await ep.screenshot({ path: join(OUT, '02-employer-toast.png') })
    note(`toast: "${toastText}"`)
    note(`notify route answered: ${JSON.stringify(notifyAnswer)}`)
    check('the notify route answered 200 with email: sent', notifyAnswer?.status === 200 && notifyAnswer?.body?.email === 'sent')
    check('the toast says the booking link was sent (the email went)', /Booking link sent to/.test(toastText), toastText)
    check('the screen made NO call to /api/email/send', sendRouteCalls === 0, `${sendRouteCalls}`)

    // ── what was written ──
    const { data: iv } = await db.from('interviews').select('id, status, scheduling_token, interview_date, interview_time, employer_id, candidate_id').eq('application_id', APP_ID)
    interviewId = iv?.[0]?.id || null; token = iv?.[0]?.scheduling_token || null
    check('one interview row, pending_selection, with a token and no date or time', iv?.length === 1 && iv[0].status === 'pending_selection' && !!token && !iv[0].interview_date && !iv[0].interview_time && iv[0].candidate_id === cand.id)
    const { data: conv } = await db.from('conversations').select('id').eq('related_job_id', JOB_ID).or(`participant_1.eq.${cand.id},participant_2.eq.${cand.id}`)
    convId = conv?.[0]?.id || null
    const { data: el } = await db.from('email_log').select('recipient, email_type, subject, success, provider_message_id, created_at').eq('email_type', 'interview_self_schedule_invite').gte('created_at', startedAt)
    note(`email_log: ${JSON.stringify(el)}`)
    check('exactly one email_log row: interview_self_schedule_invite, to the test candidate, accepted', el?.length === 1 && el[0].recipient === CANDIDATE && el[0].success === true && !!el[0].provider_message_id)
    const { data: nn } = await db.from('notifications').select('id, title, message, link, created_at').eq('user_id', cand.id).gte('created_at', startedAt)
    note(`new bell entries: ${JSON.stringify(nn)}`)
    check('exactly one new bell entry for the candidate, linking to the booking page', nn?.length === 1 && nn[0].link === `/interview/schedule/${token}`)
    const { data: msgs } = convId ? await db.from('messages').select('content').eq('conversation_id', convId) : { data: [] as any[] }
    check('one in-app message carrying the booking link', msgs?.length === 1 && String(msgs[0].content).includes(`/interview/schedule/${token}`))
    const otherEmails = await countOf(`email_log?created_at=gte.${encodeURIComponent(startedAt)}&email_type=neq.interview_self_schedule_invite&recipient=in.(${encodeURIComponent(CANDIDATE)},${encodeURIComponent(EMPLOYER)})`)
    check('no other email to either test account during the run', otherEmails === 0, `${otherEmails}`)
    await ectx.close()

    // ── the candidate sees it ──
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: BYP })
    const cpg = await cctx.newPage()
    cpg.setDefaultNavigationTimeout(90000)
    await signIn(cpg, CANDIDATE, CPASS)
    await cpg.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' })
    const bell = cpg.locator('button[aria-label^="Notifications"]').first()
    await bell.waitFor({ timeout: 60000 })
    await bell.click()
    // Wait for the dropdown to finish fading in: an element carrying the text whose every ancestor is fully opaque.
    // (The first run photographed it mid-fade.)
    await cpg.waitForFunction(() => Array.from(document.querySelectorAll('p, span, div')).some(el => {
      if (el.children.length || !/invited you to schedule an interview/.test(el.textContent || '')) return false
      for (let n: Element | null = el; n; n = n.parentElement) if (getComputedStyle(n).opacity !== '1') return false
      return true
    }), null, { timeout: 30000 })
    await cpg.screenshot({ path: join(OUT, '03-candidate-notification.png') })
    check('the candidate\'s bell shows the invite', true)
    // Straight to THIS advert's conversation (the bell's own link shape), not the first one on the list.
    await cpg.goto(`${BASE}/messages?conversation=${convId}`, { waitUntil: 'domcontentloaded' })
    // Scoped to the conversation PANE. The list preview carries the whole message (cut off only by an ellipsis),
    // so a page-wide text match was satisfied before the pane had loaded and the first run photographed an empty pane.
    await cpg.waitForFunction(() => Array.from(document.querySelectorAll('[class*="messageText"]')).some(p => /pick a time that works for you/i.test(p.textContent || '')), null, { timeout: 30000 })
    await cpg.screenshot({ path: join(OUT, '04-candidate-message.png') })
    check('the candidate\'s message shows the invite and link', true)
    await cpg.goto(`${BASE}/interview/schedule/${token}`, { waitUntil: 'domcontentloaded' })
    await cpg.waitForFunction(() => /Schedule Your Interview/.test(document.body.innerText) && /\d{1,2}:\d{2}(am|pm)/.test(document.body.innerText), null, { timeout: 30000 })
    await cpg.screenshot({ path: join(OUT, '05-booking-page-from-the-link.png') })
    note(`booking page text: ${(await cpg.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 200)}`)
    await cctx.close()
  } catch (e: any) {
    check('the drive ran to the end', false, e?.message || String(e))
  } finally {
    await browser.close()
    // ── clean up, by id, and prove it ──
    const restored: string[] = []
    if (interviewId) {
      const b = await countOf(`interview_bookings?interview_id=eq.${interviewId}`), n = await countOf(`interview_notes?interview_id=eq.${interviewId}`)
      note(`interview ${interviewId}: ${b} bookings, ${n} notes (cascade with it)`)
      const { error } = await db.from('interviews').delete().eq('id', interviewId); restored.push(`interview ${error ? 'NOT deleted: ' + error.message : 'deleted'}`)
    }
    if (convId && convId !== MARCUS_CONV) { const { error } = await db.from('conversations').delete().eq('id', convId).eq('related_job_id', JOB_ID); restored.push(`conversation ${error ? 'NOT deleted: ' + error.message : 'deleted (messages cascade)'}`) }
    const notifNow = await ids('notifications', q => q.eq('user_id', cand.id))
    const newNotifs = Array.from(notifNow).filter(i => !notifBefore.has(i))
    if (newNotifs.length) { const { error } = await db.from('notifications').delete().in('id', newNotifs).eq('user_id', cand.id); restored.push(`${newNotifs.length} bell entr${newNotifs.length === 1 ? 'y' : 'ies'} ${error ? 'NOT deleted: ' + error.message : 'deleted'}`) }
    const { data: appNow } = await db.from('job_applications').select('status').eq('id', APP_ID).single()
    if (appNow?.status !== appBefore.status) await db.from('job_applications').update({ status: appBefore.status }).eq('id', APP_ID)
    await db.from('job_applications').update({ status_updated_at: appBefore.status_updated_at, stage_entered_at: appBefore.stage_entered_at, updated_at: appBefore.updated_at }).eq('id', APP_ID)
    const evNow = await ids('application_status_events', q => q.eq('application_id', APP_ID))
    const newEv = Array.from(evNow).filter(i => !eventsBefore.has(i))
    if (newEv.length) await db.from('application_status_events').delete().in('id', newEv).eq('application_id', APP_ID)
    const clNow = await ids('pipeline_cascade_log', q => q.eq('application_id', APP_ID))
    const newCl = Array.from(clNow).filter(i => !cascadeBefore.has(i))
    if (newCl.length) await db.from('pipeline_cascade_log').delete().in('id', newCl).eq('application_id', APP_ID)
    restored.push(`application restored; ${newEv.length} status events and ${newCl.length} cascade-log rows from the two moves deleted`)
    if (availIds.length) { const { error } = await db.from('employer_availability').delete().in('id', availIds).eq('employer_id', emp.id); restored.push(`${availIds.length} availability rows ${error ? 'NOT deleted: ' + error.message : 'deleted'}`) }
    note('cleanup: ' + restored.join(' · '))

    const after = await census()
    note(`census after:  ${JSON.stringify(after)}`)
    const { data: appAfter } = await db.from('job_applications').select('*').eq('id', APP_ID).single()
    const diff = Object.keys(appBefore).filter(k => JSON.stringify(appBefore[k]) !== JSON.stringify(appAfter?.[k]))
    check('the application is back exactly as it was read (every column)', diff.length === 0, diff.join(', '))
    for (const k of ['interviews', 'bookings', 'interviewNotes', 'conversations', 'messages', 'notifications', 'candNotifications', 'statusEvents', 'cascadeLog', 'availability'] as const) {
      check(`${k} back to where it started`, after[k] === before[k], `${before[k]} → ${after[k]}`)
    }
    const marcusAfter = { app: await marcusApp(), conv: await marcusConv() }
    check('Marcus Hale untouched: his application (still unopened) and his conversation', JSON.stringify(marcusAfter) === JSON.stringify(marcusBefore), JSON.stringify(marcusAfter))
    const unopenedAfter = await unopenedOnOurAdverts()
    check('no application on our adverts was marked opened by the run', unopenedAfter === unopenedBefore, `${unopenedBefore} → ${unopenedAfter}`)
    check('throwaway interview rows left: 0', (await countOf(`interviews?application_id=eq.${APP_ID}`)) === 0)
    check('email_log grew by exactly the one invite (it stays: a real record of a real send)', after.emails === before.emails + 1, `${before.emails} → ${after.emails}`)
    note(`push_log ${before.pushes} → ${after.pushes} (the bell entry's push attempt; it stays, like email_log)`)
  }
  console.log(bad ? `\n${bad} FAILED` : '\nall passed')
  process.exitCode = bad ? 1 : 0
}
main().catch(e => { console.log('  FAIL the drive ran to the end   ' + (e?.message || e)); process.exitCode = 1 })
