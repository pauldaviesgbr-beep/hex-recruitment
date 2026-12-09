'use client'

// /admin/duplicates ON THE CONSOLE (admin round 4, 9 Dec 2026).
//
// Each group shows its profiles side by side (stacked below 1280) with the
// facts that tell people apart, and each profile's REAL visibility — read from
// is_discoverable, the column the employer directory filters on. The old page
// labelled every undecided profile "Flagged · still visible" without reading
// it, and was wrong on a live row.
//
// Four saved views, every count from the same response as its list:
//   Waiting for a decision · Decided · Test accounts · Can't be checked
// Waiting is the Overview's rule (lib/adminDuplicates waitingGroups), so the
// menu badge, the Overview and this view are one number.
//
// The page suggests which profile to keep and says why in one line; Paul
// decides. Every decision gets a 10-second Undo, and Decided can undo later.

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Copy, ChevronDown, Inbox, UserX } from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import { useAdminFetch, Failed, Empty, Skeleton, cx, shortDate, useDismiss, consoleStyles as c } from './ui'
import u from './users.module.css'
import d from './duplicates.module.css'

type View = 'waiting' | 'decided' | 'test' | 'unchecked'
type Status = 'waiting' | 'half' | 'decided' | 'released'
interface Profile {
  userId: string; letter: string; name: string | null; email: string | null; joined: string
  signedUpWith: string; jobTitle: string | null; pct: number; cv: 'file' | 'built' | 'none'
  applications: number; lastSignIn: string | null; messaged: boolean; visible: boolean
  visibility: { kind: 'visible' | 'held' | 'decided-same' | 'hidden'; label: string }
  state: string; verdict: 'same' | 'different' | 'kept' | null; reviewedAt: string | null
  decidedBy: string | null; visibleBefore: boolean | null
}
interface Group {
  key: string; name: string; formedAt: string; status: Status; test: boolean; profiles: Profile[]
  suggestion: { keep: string; letter: string; line: string } | null
  decision: { at: string; by: string | null; kind: 'same' | 'different' } | null
}
interface Unchecked { userId: string; name: string | null; email: string | null; joined: string; reason: 'one-word' | 'non-latin' | 'no-name' | 'lookup-failed'; at: string | null }
interface Res {
  counts: Record<View, number>
  views: { waiting: Group[]; decided: Group[]; test: Group[]; unchecked: Unchecked[] }
}

const VIEWS: { key: View; label: string }[] = [
  { key: 'waiting', label: 'Waiting for a decision' },
  { key: 'decided', label: 'Decided' },
  { key: 'test', label: 'Test accounts' },
  { key: 'unchecked', label: 'Can’t be checked' },
]
const COUNT_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const CV_TEXT = { file: 'CV', built: 'CV built on Thrive', none: 'No CV' }
const REASON: Record<Unchecked['reason'], string> = {
  'one-word': 'Fewer than two usable words in the name (single letters don’t count), so it can’t be matched. It drops off this list when they complete their name.',
  'non-latin': 'Our matcher only reads Latin letters, so it can’t key this name. Nothing they can change.',
  'no-name': 'No name on the profile yet.',
  'lookup-failed': 'The check couldn’t run when they signed up.',
}
const timeUk = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })

function Dropdown({ label, children, testid }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; testid?: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  return (
    <div className={c.menuWrap} ref={ref}>
      <button type="button" className={cx(c.b, c.bO)} aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid={testid}>{label}</button>
      {open && <div className={u.pop} role="menu">{children(close)}</div>}
    </div>
  )
}

interface Toast { text: string; id: number; undo?: () => Promise<void> }

export default function DuplicatesConsole() {
  const router = useRouter()
  const pathname = usePathname() || '/admin/duplicates'
  const sp = useSearchParams()
  const token = useAdminToken()
  const view: View = (VIEWS.find(v => v.key === sp.get('view'))?.key) || 'waiting'
  const go = (v: View) => {
    const p = new URLSearchParams(sp.toString())
    if (v === 'waiting') p.delete('view'); else p.set('view', v)
    const qs = p.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }

  const list = useAdminFetch<Res>('/api/admin/duplicates')
  // Keep the last good answer on screen while a refresh after a decision runs,
  // so the page does not blank between the click and the new state.
  const [lastGood, setLastGood] = useState<Res | null>(null)
  useEffect(() => { if (list.state === 'ok' && list.data) setLastGood(list.data) }, [list.state, list.data])
  const data = list.state === 'error' ? null : (list.data || lastGood)

  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(cur => (cur && cur.id === toast.id ? null : cur)), 10000)
    return () => clearTimeout(t)
  }, [toast])
  const say = (text: string, undo?: () => Promise<void>) => setToast({ text, id: Date.now(), undo })
  const [busy, setBusy] = useState<string | null>(null)

  const post = async (userId: string, verdict: string) => {
    const r = await fetch('/api/admin/duplicates', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ userId, verdict }),
    }).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    if (!r || !r.ok || !j || j.error) throw new Error(j?.error || 'The decision couldn’t be saved. Nothing was changed.')
    return j
  }
  const act = async (id: string, fn: () => Promise<void>) => {
    setBusy(id)
    try { await fn() } catch (e: any) { say(e.message) } finally { setBusy(null); list.retry() }
  }
  const undoText = (j: any, who: string) =>
    `Undone. ${who} ${j.rows > 1 ? 'are' : 'is'} back in Waiting.` + (j.visibilityNotRecorded ? ' Visibility before this decision wasn’t recorded, so it stays hidden.' : '')
  const undoFor = (userId: string, who: string) => async () => {
    try { const j = await post(userId, 'undo'); say(undoText(j, who)) } catch (e: any) { say(e.message) } finally { list.retry() }
  }

  const hide = (g: Group, p: Profile) => act(p.userId, async () => {
    await post(p.userId, 'same')
    const other = g.profiles.find(q => q.userId === g.suggestion?.keep && q.userId !== p.userId) || g.profiles.find(q => q.userId !== p.userId)
    say(`${p.email || 'Profile'} hidden · same person as ${g.name}${other ? ` (${other.letter})` : ''}`, undoFor(p.userId, p.email || 'The profile'))
  })
  const different = (g: Group) => act(g.key, async () => {
    const j = await post(g.profiles[0].userId, 'different')
    say(`${g.name}: marked as different people${j.madeVisible ? ` · ${plural(j.madeVisible, 'profile')} visible again` : ''}`, undoFor(g.profiles[0].userId, 'Both profiles'))
  })
  const keep = (g: Group, p: Profile) => act(g.key, async () => {
    await post(p.userId, 'kept')
    say(`${p.email || 'Profile'} kept · group closed`, undoFor(p.userId, p.email || 'The profile'))
  })
  const undoOne = (p: Profile) => act(p.userId, async () => {
    const j = await post(p.userId, 'undo'); say(undoText(j, p.email || 'The profile'))
  })
  const undoGroup = (g: Group) => act(g.key, async () => {
    const j = await post(g.profiles[0].userId, 'undo-group')
    say(`Undone. ${g.name} is back in Waiting.` + (j.visibilityNotRecorded ? ' Visibility before this decision wasn’t recorded, so it stays hidden.' : ''))
  })

  const counts = data?.counts || null
  const cur = VIEWS.find(v => v.key === view)!
  const groups: Group[] = data ? (view === 'unchecked' ? [] : data.views[view]) : []

  return (
    <div className={u.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Duplicates</h1>
          <p data-testid="dup-sub">{counts
            ? `${plural(counts.waiting, 'group')} waiting for a decision · test accounts left out · nothing is deleted either way`
            : list.state === 'error' ? 'The count didn’t load' : ' '}</p>
        </div>
      </div>

      {counts && (
        <div className={u.views}>
          <div className={cx(c.seg, d.segDesk)} role="tablist" aria-label="Saved views">
            {VIEWS.map(v => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={cx(c.segBtn, view === v.key && c.segOn)}
                onClick={() => go(v.key)} data-testid={`view-${v.key}`}>
                {v.label}<b data-testid={`count-${v.key}`}>{counts[v.key]}</b>
              </button>
            ))}
          </div>
          <div className={d.viewMenu}>
            <Dropdown label={<>{cur.label} · {counts[view]} <ChevronDown size={14} /></>} testid="view-menu">{close => (<>
              {VIEWS.map(v => <button type="button" key={v.key} role="menuitemradio" aria-checked={view === v.key} onClick={() => { close(); go(v.key) }}>{v.label} · {counts[v.key]}</button>)}
            </>)}</Dropdown>
          </div>
        </div>
      )}

      <section className={cx(c.cd, d.explain)} data-testid="dup-explainer">
        <span className={d.exIco}><Copy size={16} strokeWidth={1.8} /></span>
        <p>
          Two profiles are grouped when their names are the same words; <b>flagged</b> is the date the group formed, when the second profile joined.{' '}
          <b>Same person</b> hides that profile from employers and keeps it for the record, including for any employer who has messaged it.{' '}
          <b>Different people</b> clears the group. A new signup that matches is held hidden for up to 7 days, then shown on its own if nobody decides.
        </p>
      </section>

      {list.state === 'error' && <Failed what="The duplicates" onRetry={list.retry} body="Nothing was read, so no groups and no counts are shown. That doesn’t mean there are none." />}
      {list.state === 'loading' && !lastGood && <Skeleton lines={8} height={16} />}

      {data && view !== 'unchecked' && groups.length === 0 && (
        view === 'waiting'
          ? <Empty icon={<Inbox size={20} strokeWidth={1.8} />} title="No duplicates waiting" body="A group appears here when two profiles’ names are the same words. A new signup that matches is held hidden for up to 7 days while you decide." />
          : view === 'decided'
            ? <Empty icon={<Inbox size={20} strokeWidth={1.8} />} title="No decided groups" body="A group moves here once nothing in it is waiting: after Different people, after a half-decided group is closed, or when a hold ran out with nobody deciding." />
            : <Empty icon={<Inbox size={20} strokeWidth={1.8} />} title="No test-account groups" body="Groups made only of test accounts show here, apart from real people." />
      )}

      {data && view !== 'unchecked' && groups.map(g => (
        <GroupCard key={`${g.test ? 't' : 'r'}:${g.key}`} g={g} busy={busy}
          onHide={p => hide(g, p)} onDifferent={() => different(g)} onKeep={p => keep(g, p)}
          onUndoOne={undoOne} onUndoGroup={() => undoGroup(g)} />
      ))}

      {data && view === 'unchecked' && (
        data.views.unchecked.length === 0
          ? <Empty icon={<Inbox size={20} strokeWidth={1.8} />} title="Every profile can be checked" body="Profiles whose names can’t be matched, or whose check couldn’t run, would show here with the reason." />
          : (
            <section className={c.cd} data-testid="unchecked-list">
              <div className={c.ch}><div><h3>Profiles the duplicate check can’t run on</h3><p>Expected, and listed so they aren’t invisible. Test accounts left out.</p></div></div>
              <ul className={d.uList}>
                {data.views.unchecked.map(x => (
                  <li key={x.userId} data-testid="unchecked-row" data-reason={x.reason}>
                    <span className={d.uIco}><UserX size={15} strokeWidth={1.8} /></span>
                    <div className={d.uMain}>
                      <b>{x.name || 'No name given'}</b>
                      <span>{x.email || 'No email'} · joined {shortDate(x.joined)}{x.at ? ` · not checked ${shortDate(x.at)}` : ''}</span>
                      <span className={d.uWhy}>{REASON[x.reason]}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )
      )}

      {toast && (
        <div className={c.toast} role="status" data-testid="toast">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" data-testid="toast-undo" onClick={() => { const f = toast.undo!; setToast(null); f() }}>Undo</button>}
        </div>
      )}
    </div>
  )
}

function GroupCard({ g, busy, onHide, onDifferent, onKeep, onUndoOne, onUndoGroup }: {
  g: Group; busy: string | null
  onHide: (p: Profile) => void; onDifferent: () => void; onKeep: (p: Profile) => void
  onUndoOne: (p: Profile) => void; onUndoGroup: () => void
}) {
  const n = g.profiles.length
  const sub = `${COUNT_WORD[n] || n} profiles with the same name · flagged ${shortDate(g.formedAt)}`
  const pill = g.status === 'half' ? <span className={cx(c.pill, c.pillWarn)} data-testid="group-pill">Half decided</span>
    : g.status === 'waiting' ? <span className={c.pill} data-testid="group-pill">Waiting</span>
    : g.status === 'released' ? <span className={c.pill} data-testid="group-pill">Nobody decided</span>
    : <span className={c.pill} data-testid="group-pill">Decided</span>
  const kept = g.suggestion ? g.profiles.find(p => p.userId === g.suggestion!.keep) || null : null
  const groupBusy = busy === g.key

  return (
    <section className={cx(c.cd, d.group)} data-testid="dup-group" data-key={g.key} data-status={g.status}>
      <div className={c.ch}>
        <div><h3>{g.name}</h3><p>{sub}</p></div>
        {pill}
      </div>
      {g.status === 'decided' && g.decision && (
        <p className={d.decided} data-testid="decided-line">
          Decided {shortDate(g.decision.at)}, {timeUk(g.decision.at)} by {g.decision.by || 'decider not recorded'} · {g.decision.kind === 'different' ? 'Different people' : 'Same person'}
        </p>
      )}
      {g.status === 'released' && <p className={d.decided} data-testid="released-line">Shown on their own after 7 days · nobody decided</p>}

      <div className={d.cols} style={{ ['--n' as any]: n }}>
        {g.profiles.map(p => (
          <ProfileCol key={p.userId} p={p} g={g} suggested={g.status !== 'decided' && g.suggestion?.keep === p.userId}
            busy={busy === p.userId || groupBusy} onHide={() => onHide(p)} onUndo={() => onUndoOne(p)} />
        ))}
      </div>

      {g.status === 'decided' ? (
        <div className={d.foot}>
          <span>Undo puts every profile back as it was before this decision{g.profiles.some(p => p.reviewedAt && p.visibleBefore === null) ? ', except where visibility before it wasn’t recorded' : ''}.</span>
          <button type="button" className={cx(c.b, c.bO)} onClick={onUndoGroup} disabled={groupBusy} data-testid="undo-group">Undo this decision</button>
        </div>
      ) : (
        <div className={d.foot} data-testid="suggestion">
          <span>{g.suggestion ? <><b>Suggestion:</b> keep {g.suggestion.letter}. {g.suggestion.line}</> : 'No suggestion: every profile is already decided.'}</span>
          {g.status === 'half'
            ? (kept && <button type="button" className={cx(c.b, c.bP)} onClick={() => onKeep(kept)} disabled={groupBusy} data-testid="keep-close">
                Keep {kept.letter}{kept.visible ? ' visible' : ''} · close the group</button>)
            : <button type="button" className={cx(c.b, c.bP)} onClick={onDifferent} disabled={groupBusy} data-testid="different">Different people</button>}
        </div>
      )}
    </section>
  )
}

function ProfileCol({ p, g, suggested, busy, onHide, onUndo }: { p: Profile; g: Group; suggested: boolean; busy: boolean; onHide: () => void; onUndo: () => void }) {
  const visCls = p.visibility.kind === 'visible' ? c.bdgOk : p.visibility.kind === 'held' ? c.bdgW : undefined
  const rows: [string, React.ReactNode][] = [
    ['Joined', shortDate(p.joined)],
    ['Signed up with', p.signedUpWith],
    ['Job title', p.jobTitle || '—'],
    ['Profile', `${p.pct}%`],
    ['CV', CV_TEXT[p.cv]],
    ['Applications', String(p.applications)],
    ['Last signed in', p.lastSignIn ? shortDate(p.lastSignIn) : 'Never'],
    ['Employer messaged them', p.messaged ? 'Yes' : 'No'],
  ]
  const isSame = p.verdict === 'same' && !!p.reviewedAt
  const now = g.status === 'decided'
    ? (p.verdict === 'same' ? 'Hidden · same person' : p.verdict === 'kept' ? `Kept · ${p.visible ? 'visible' : 'hidden'}` : p.verdict === 'different' ? `Different person · ${p.visible ? 'visible' : 'hidden'}` : null)
    : null
  return (
    <div className={cx(d.col, suggested && d.colKeep)} data-testid="dup-profile" data-user={p.userId} data-vis={p.visibility.kind} data-visible={String(p.visible)}>
      <div className={d.colHead}>
        <span className={d.letter} aria-hidden="true">{p.letter}</span>
        <span className={d.colWho}>
          <b title={p.email || ''}>{p.email || 'No email'}</b>
          {suggested && <span className={cx(c.pill, c.pillUp)} data-testid="suggested">Suggested to keep</span>}
        </span>
      </div>
      <dl className={d.kv}>
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div><dt>Visibility</dt><dd><span className={cx(c.bdg, visCls, d.visBdg)} data-testid="vis-badge">{p.visibility.label}</span></dd></div>
      </dl>
      <div className={d.colFoot}>
        {now && <p className={d.now} data-testid="now">Now: {now}</p>}
        {!now && isSame && (<>
          <button type="button" className={cx(c.b, c.bO, d.full)} onClick={onUndo} disabled={busy} data-testid="undo-one">
            {p.visibleBefore === true ? 'Undo · show this one again' : 'Undo · back to waiting'}
          </button>
          {p.visibleBefore === null && <p className={d.now}>Visibility before this decision wasn’t recorded, so it stays hidden.</p>}
          {p.visibleBefore === false && <p className={d.now}>It was hidden before this decision, so it stays hidden.</p>}
        </>)}
        {!now && !isSame && !p.reviewedAt && (
          <button type="button" className={cx(c.b, c.bO, d.full)} onClick={onHide} disabled={busy} data-testid="hide">Same person · hide this one</button>
        )}
      </div>
    </div>
  )
}
