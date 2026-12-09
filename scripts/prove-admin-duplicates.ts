// ADMIN ROUND 4 — THE DUPLICATE RULES, PROVED WITHOUT A DATABASE.
//
//   npx tsx scripts/prove-admin-duplicates.ts        (npm run adminduplicates:prove)
//
// Two jobs:
//
//  1. THE LOAD-BEARING HALF. Round 4 added two optional fields (decidedBy,
//     visibleBefore) and a verdict ('kept') to the hold record. A record
//     written BEFORE round 4 — the hold at signup, the release, the August
//     decision — must parse, release and block exactly as it always did, and
//     must not grow new keys on its next write. These checks feed old-shape
//     and new-shape records through shouldRelease, holdBlocksVisibility,
//     holdState, markHeld and markReleased and assert the old ones are
//     unchanged.
//
//  2. THE PAGE'S RULES (lib/adminDuplicates.ts): the views, the real
//     visibility badge, the narrowed "Different people", the release time,
//     and the suggestion lines Paul approved for today's two real groups.
//
// Every check reads a value from the rule; nothing here restates a rule.

import {
  markHeld, markReleased, markReviewed, markUndone, parseHold, shouldRelease, holdBlocksVisibility,
  holdState, EMPTY_HOLD, HOLD_WINDOW_DAYS,
} from '../lib/duplicateHold'
import {
  waitingGroups, splitGroups, groupStatus, visibility, releaseAt, heldLabel, suggestion,
  differentMakesVisible, letterOrder, formedAt, type Facts,
} from '../lib/adminDuplicates'
import { readFileSync } from 'node:fs'

let bad = 0
const check = (label: string, ok: boolean, detail = '') => { if (!ok) bad++; console.log('  ' + (ok ? 'ok   ' : 'FAIL ') + label.padEnd(84) + detail) }
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const DAY = 86_400_000

const OLD_KEYS = ['heldAt', 'releasedAt', 'reviewedAt', 'verdict', 'matchedUserId', 'notCheckedAt', 'notCheckedReason']
const keys = (o: object | null) => (o ? Object.keys(o).sort() : [])

console.log('\n1. Records written before round 4 behave exactly as before')
const now = new Date('2026-12-09T09:00:00Z')
const held = markHeld('11111111-1111-1111-1111-111111111111', new Date(now.getTime() - 8 * DAY))
check('markHeld writes exactly the pre-round-4 keys', eq(keys(held), [...OLD_KEYS].sort()), keys(held).join(','))
check('EMPTY_HOLD carries no new key', eq(keys(EMPTY_HOLD), [...OLD_KEYS].sort()))
const stored = JSON.parse(JSON.stringify(held)) // as it sits in the jsonb column
const parsed = parseHold(stored)
check('parseHold of an old record adds no key', eq(keys(parsed), [...OLD_KEYS].sort()), keys(parsed).join(','))
check('markReleased of an old record adds no key', eq(keys(markReleased(parsed, now)), [...OLD_KEYS].sort()))
check('shouldRelease: held 8 days ago → release', shouldRelease(parsed, now) === true)
check('shouldRelease: held 6 days ago → not yet', shouldRelease(markHeld('x', new Date(now.getTime() - 6 * DAY)), now) === false)
check(`shouldRelease: exactly ${HOLD_WINDOW_DAYS} days → release`, shouldRelease(markHeld('x', new Date(now.getTime() - HOLD_WINDOW_DAYS * DAY)), now) === true)
check('shouldRelease: released → never again', shouldRelease(markReleased(parsed, now), now) === false)
check('shouldRelease: decided → never', shouldRelease(markReviewed(parsed, 'same', now), now) === false)
check('shouldRelease: decided with the new fields → never', shouldRelease(markReviewed(parsed, 'different', now, { decidedBy: 'a@b', visibleBefore: false }), now) === false)
check('holdBlocksVisibility: held → hidden', holdBlocksVisibility(parsed) === true)
check('holdBlocksVisibility: released → not', holdBlocksVisibility(markReleased(parsed, now)) === false)
check('holdBlocksVisibility: same → hidden', holdBlocksVisibility(markReviewed(parsed, 'same', now)) === true)
check('holdBlocksVisibility: different → not', holdBlocksVisibility(markReviewed(parsed, 'different', now)) === false)
check('holdBlocksVisibility: no record → not', holdBlocksVisibility(EMPTY_HOLD) === false)
const august = parseHold({ heldAt: null, releasedAt: null, reviewedAt: '2026-08-08T09:30:36.694Z', verdict: 'same', matchedUserId: null, notCheckedAt: null, notCheckedReason: null })
check('the August decision parses as before: same, resolved, hidden', august.verdict === 'same' && holdState(august) === 'resolved' && holdBlocksVisibility(august))
check('the August decision has no decidedBy or visibleBefore key', !('decidedBy' in august) && !('visibleBefore' in august))

console.log('\n2. The new fields and the kept verdict')
const decided = markReviewed(parsed, 'kept', now, { decidedBy: 'paul@thrivecareer.co.uk', visibleBefore: true })
const round = parseHold(JSON.parse(JSON.stringify(decided)))
check('decidedBy survives a round trip through the column', round.decidedBy === 'paul@thrivecareer.co.uk')
check('visibleBefore survives a round trip', round.visibleBefore === true)
check('visibleBefore false survives (not read as missing)', parseHold({ ...stored, visibleBefore: false }).visibleBefore === false)
check("'kept' parses, is resolved, and hides nobody", round.verdict === 'kept' && holdState(round) === 'resolved' && holdBlocksVisibility(round) === false)
check('an unknown verdict still parses to null', parseHold({ ...stored, verdict: 'maybe' }).verdict === null)
const undoneHeld = markUndone(markReviewed(parsed, 'different', now, { decidedBy: 'a@b', visibleBefore: false }))
check('undo of a held profile → held again, ORIGINAL heldAt', !!undoneHeld && undoneHeld.heldAt === parsed.heldAt && undoneHeld.reviewedAt === null && undoneHeld.verdict === null)
check('undo removes the round-4 fields', !!undoneHeld && !('decidedBy' in undoneHeld) && !('visibleBefore' in undoneHeld))
check('undo of a flagged profile → no record (flagged again)', markUndone(markReviewed(EMPTY_HOLD, 'same', now)) === null)

console.log('\n3. "Different people" makes visible only what the check itself hid (Q2)')
check('held → made visible', differentMakesVisible(parsed) === true)
check("'same' → made visible", differentMakesVisible(markReviewed(EMPTY_HOLD, 'same', now)) === true)
check('hidden with no record (mikri8ea@) → visibility kept', differentMakesVisible(EMPTY_HOLD) === false)
check('released → visibility kept', differentMakesVisible(markReleased(parsed, now)) === false)
const route = readFileSync('app/api/admin/duplicates/route.ts', 'utf8')
check('the route decides "different" visibility through differentMakesVisible', /differentMakesVisible\(h\)/.test(route) && !/is_discoverable: true \}\)\s*\n\s*\.eq/.test(route))

console.log('\n4. Views: test accounts apart, Waiting = the Overview')
const row = (id: string, name: string, hold: unknown, disc: boolean, created = '2026-07-20T10:00:00Z') => ({ user_id: id, full_name: name, duplicate_hold: hold, is_discoverable: disc, created_at: created })
const rows = [
  row('k1', 'Kyriaki Kyrstavridou', null, true, '2026-07-29T10:00:00Z'), row('k2', 'Kyriaki Kyrstavridou', null, false, '2026-07-28T10:00:00Z'),
  row('r1', 'RODRIGUE  TEGUE FOTUE', null, true, '2026-07-14T10:00:00Z'), row('r2', 'RODRIGUE FOTUE TEGUE (Rodders)', august, false, '2026-07-26T10:00:00Z'),
  row('p1', 'Paul Davies', null, false), row('p2', 'Paul Davies', null, true),
  row('x1', 'Paul Davies', null, true), // a REAL Paul Davies sharing the name with the test pair
]
const isTest = (id: string) => id.startsWith('p')
const { real, test } = splitGroups(rows, isTest)
check('real groups: Kyriaki and Rodrigue only (the real Paul has no real partner)', eq(real.map(g => g.key).sort(), ['fotue rodrigue tegue', 'kyriaki kyrstavridou']))
check('test groups: the test Paul pair, without the real Paul', test.length === 1 && eq(test[0].rows.map(r => r.user_id).sort(), ['p1', 'p2']))
check('Waiting = 2', waitingGroups(rows, isTest) === 2)
const overview = readFileSync('app/api/admin/overview/route.ts', 'utf8')
check('the Overview imports waitingGroups rather than restating it', /waitingGroups\(cands, isTest\)/.test(overview) && !/findDuplicateGroups\(/.test(overview))
check('Kyriaki: waiting', groupStatus(real.find(g => g.key.startsWith('kyr'))!.rows) === 'waiting')
check('Rodrigue: half decided', groupStatus(real.find(g => g.key.startsWith('fot'))!.rows) === 'half')
const kept = markReviewed(EMPTY_HOLD, 'kept', now, { decidedBy: 'a@b', visibleBefore: true })
check('half closed with kept → decided (leaves Waiting)', groupStatus([{ duplicate_hold: kept }, { duplicate_hold: august }]) === 'decided')
check('both released, nobody decided → released (goes to Decided, Q7)', groupStatus([{ duplicate_hold: markReleased(parsed, now) }, { duplicate_hold: markReleased(parsed, now) }]) === 'released')
check('Rodrigue formed 26 Jul (the newer profile joined)', fmt(formedAt(real.find(g => g.key.startsWith('fot'))!.rows)) === '26 Jul')
check('letters by email are stable: kk4202kk before mikri8ea, rodrickf before rodriguefotue',
  eq(letterOrder([{ email: 'mikri8ea@gmail.com', user_id: 'b' }, { email: 'kk4202kk@gmail.com', user_id: 'a' }]).map(r => r.email), ['kk4202kk@gmail.com', 'mikri8ea@gmail.com'])
  && eq(letterOrder([{ email: 'rodriguefotue.lemeridien@gmail.com', user_id: 'b' }, { email: 'rodrickf1986@yahoo.fr', user_id: 'a' }]).map(r => r.email), ['rodrickf1986@yahoo.fr', 'rodriguefotue.lemeridien@gmail.com']))

console.log('\n5. The visibility badge reads is_discoverable')
check('hidden, no record → "Hidden from employers" (no cause claimed)', visibility({ is_discoverable: false, duplicate_hold: null }, now, fmt).label === 'Hidden from employers')
check('visible, no record → "Visible to employers"', visibility({ is_discoverable: true, duplicate_hold: null }, now, fmt).label === 'Visible to employers')
check('hidden by the August decision → "Hidden · decided same person on 8 Aug"', visibility({ is_discoverable: false, duplicate_hold: august }, now, fmt).label === 'Hidden · decided same person on 8 Aug')
check('decided same but switched back on → says Visible, not Hidden', visibility({ is_discoverable: true, duplicate_hold: august }, now, fmt).kind === 'visible')
check('released at the first 12:00 UTC after 7 days (linktest: held 18 Oct 14:54 → 26 Oct 12:00, as it was)', releaseAt('2026-10-18T14:54:27.242Z').toISOString() === '2026-10-26T12:00:00.000Z')
check('…and claytonishutt: held 27 Oct 10:45 → 3 Nov 12:00, as it was', releaseAt('2026-10-27T10:45:11.568Z').toISOString() === '2026-11-03T12:00:00.000Z')
const heldAt = '2026-12-05T09:00:00Z' // releases 12 Dec 12:00
check('held → "in 3 days" on 9 Dec', heldLabel(heldAt, now) === 'Held · becomes visible in 3 days', heldLabel(heldAt, now))
check('held → "tomorrow at 12:00" on 11 Dec', heldLabel(heldAt, new Date('2026-12-11T15:00:00Z')) === 'Held · becomes visible tomorrow at 12:00')
check('the held badge comes from a live hold', visibility({ is_discoverable: false, duplicate_hold: markHeld('x', new Date(heldAt)) }, now, fmt).label === 'Held · becomes visible in 3 days')

console.log('\n6. The suggestion lines Paul approved')
const F = (o: Partial<Facts> & { user_id: string; letter: string }): Facts => ({ email: null, joined: '2026-07-20T00:00:00Z', pct: 0, hasCv: false, applications: 0, messaged: false, visible: true, verdict: null, reviewedAt: null, ...o })
const ky = suggestion([F({ user_id: 'k1', letter: 'A', pct: 0, visible: true, joined: '2026-07-29T00:00:00Z' }), F({ user_id: 'k2', letter: 'B', pct: 20, hasCv: true, applications: 2, visible: false, joined: '2026-07-28T00:00:00Z' })], fmt)
const KY = 'More complete (20% vs 0%), has a CV and 2 applications. B is hidden from employers today, so hiding A would leave no visible profile.'
check('Kyriaki: keep B', ky?.letter === 'B')
check('Kyriaki: the line, word for word', ky?.line === KY, ky?.line)
const ro = suggestion([F({ user_id: 'r1', letter: 'A', pct: 60, hasCv: true, applications: 13, joined: '2026-07-14T00:00:00Z' }), F({ user_id: 'r2', letter: 'B', pct: 20, hasCv: true, visible: false, verdict: 'same', reviewedAt: '2026-08-08T09:30:36.694Z', joined: '2026-07-26T00:00:00Z' })], fmt)
const RO = 'More complete (60% vs 20%), with 13 applications. The other was hidden as the same person on 8 Aug.'
check('Rodrigue: keep A', ro?.letter === 'A')
check('Rodrigue: the line, word for word', ro?.line === RO, ro?.line)
const msg = suggestion([F({ user_id: 'a', letter: 'A', pct: 80 }), F({ user_id: 'b', letter: 'B', pct: 10, messaged: true })], fmt)
check('never suggest hiding the messaged one: keep B despite 10% vs 80%', msg?.letter === 'B')
const both = suggestion([F({ user_id: 'a', letter: 'A', pct: 80, messaged: true }), F({ user_id: 'b', letter: 'B', pct: 10, messaged: true })], fmt)
check('both messaged → completeness decides again: keep A', both?.letter === 'A')
const apps = suggestion([F({ user_id: 'a', letter: 'A', pct: 40, applications: 1 }), F({ user_id: 'b', letter: 'B', pct: 40, applications: 3 })], fmt)
check('equal completeness → more applications', apps?.letter === 'B' && apps.line.startsWith('More applications (3 vs 1)'), apps?.line)
const older = suggestion([F({ user_id: 'a', letter: 'A', joined: '2026-08-01T00:00:00Z' }), F({ user_id: 'b', letter: 'B', joined: '2026-07-01T00:00:00Z' })], fmt)
check('all equal → the older one', older?.letter === 'B' && older.line.startsWith('Older (joined 1 Jul)'), older?.line)

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exit(bad ? 1 : 0)
