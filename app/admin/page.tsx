'use client'

// THE ADMIN OVERVIEW (admin round 1, 7 Dec 2026).
//
// Every card asks for its own section of /api/admin/overview, so one failed
// read fails one card and says so; the others still show. A failed load is
// never a zero. Test accounts are left out of every number by one shared
// rule (lib/adminTestAccounts.ts).

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Users, MessageSquareReply, Briefcase, Armchair, Calendar, ChevronDown, RotateCw,
  MailOpen, Building2, Copy, Flag, MoreHorizontal, AlertTriangle,
} from 'lucide-react'
import { useAdminToken } from '@/lib/admin-context'
import ActivityPanel, { type ActivityData } from '@/components/admin/ActivityPanel'
import SignupsChart, { type WeekPoint } from '@/components/admin/console/SignupsChart'
import { useAdminFetch, Card, CardHead, Skeleton, Failed, Empty, cx, shortDate, dayLabel, useDismiss, consoleStyles as c } from '@/components/admin/console/ui'
import s from './overview.module.css'

interface Tiles {
  days: number
  signups: { total: number; inWindow: number; slowing: boolean; recentAvg: number }
  response: { got: number; of: number; waiting: number; hired: number }
  board: { live: number; byCompany: { company: string; n: number }[]; everPostedByEmployers: number }
  seats: { taken: number; of: number }
}
interface Signups {
  weeks: WeekPoint[]
  pace: { now: number; recentAvg: number; projected: number; neededPerWeek: number; slowing: boolean }
  target: { count: number; by: string; proposed: boolean }
}
interface Queue {
  since: string
  unopened: { count: number; byCompany: { company: string; n: number }[]; lastOpened: string | null }
  neverPosted: { id: string; company: string }[]
  duplicateGroups: number
  flagged: { reviews: number; reports: number }
  checkedAt: string
}
interface Sources { days: number; total: number; sources: { source: string; n: number }[]; notRecorded: number }
interface FunnelStage { signups: number; withCv: number; applied: number; gotResponse: number; hired: number }
interface FunnelData { all: FunnelStage; sinceOct: FunnelStage; since: string }
interface EmpRow {
  id: string; company: string; kind: 'Agency' | 'Direct'
  status: 'imported' | 'not-hiring' | 'posted' | 'never-posted'
  lastSignIn: string | null; received: number; opened: number; medianHoursToOpen: number | null; notHiring: boolean
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
const longDate = (iso: string) => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}` }
const pct = (n: number, of: number) => (of > 0 ? Math.round((100 * n) / of) : 0)
const SOURCE_COLOURS = ['#1E3A8A', '#3653A6', '#6B83C4', '#A3B3DE', '#C9D3EE']

function KpiSkeleton() { return <Card className={cx(s.kp, s.kpSkl)} aria-busy="true"><Skeleton lines={2} /></Card> }

function Tiles({ t }: { t: ReturnType<typeof useAdminFetch<Tiles>> }) {
  if (t.state === 'loading') return <div className={s.kpis}><KpiSkeleton /><KpiSkeleton /><KpiSkeleton /><KpiSkeleton /></div>
  if (t.state === 'error') return <Card><Failed what="The four headline numbers" onRetry={t.retry} /></Card>
  const d = t.data
  const left = d.seats.of - d.seats.taken
  const imported = d.board.byCompany.filter(b => /goldenkeys|host/i.test(b.company))
  return (
    <div className={s.kpis} data-testid="kpi-tiles">
      <Card className={s.kp} data-testid="tile-signups">
        <div className={s.kl}><Users className={s.kIco} size={15} strokeWidth={1.8} />Candidates</div>
        <div className={s.kv}><b>{d.signups.total}</b><small>{d.signups.inWindow} in the last {d.days} days</small></div>
        <p className={s.kc}>
          {d.signups.slowing ? <b className={c.amberTx}>Slowing. </b> : null}
          About <b>{d.signups.recentAvg.toFixed(1)}</b> a week over the last 8 complete weeks.
        </p>
      </Card>
      <Card className={s.kp} data-testid="tile-response">
        <div className={s.kl}><MessageSquareReply className={s.kIco} size={15} strokeWidth={1.8} />Got a response</div>
        <div className={s.kv}><b>{d.response.got} of {d.response.of}</b>{d.response.waiting > 0 && <small className={c.amberTx}>{d.response.waiting} waiting</small>}</div>
        <p className={s.kc}>Candidates who applied and an employer opened or moved at least one application. Hired: <b>{d.response.hired}</b>.</p>
      </Card>
      <Card className={s.kp} data-testid="tile-board">
        <div className={s.kl}><Briefcase className={s.kIco} size={15} strokeWidth={1.8} />Live on the board</div>
        <div className={s.kv}><b>{d.board.live}</b><small>adverts</small></div>
        <p className={s.kc}>
          {imported.map(b => `${b.company.replace(/ Recruitment| Staffing/i, '')} ${b.n}`).join(' · ')}{imported.length ? '. ' : ''}
          <b>{d.board.everPostedByEmployers}</b> ever posted by employers.
        </p>
      </Card>
      <Card className={s.kp} data-testid="tile-seats">
        <div className={s.kl}><Armchair className={s.kIco} size={15} strokeWidth={1.8} />Founding seats</div>
        <div className={s.kv}><b data-testid="seats-taken">{d.seats.taken}</b><small>of {d.seats.of} taken</small></div>
        <div className={s.mini} aria-hidden="true"><i style={{ width: `${pct(d.seats.taken, d.seats.of)}%` }} /></div>
        <p className={s.kc}><b>{left}</b> left. Approved employers, test accounts left out, the same count the homepage shows.</p>
      </Card>
    </div>
  )
}

function SignupsCard() {
  const [range, setRange] = useState<'12' | '26' | 'all'>('26')
  const r = useAdminFetch<Signups>('/api/admin/overview?section=signups')
  const weeks = useMemo(() => {
    if (r.state !== 'ok') return []
    const w = r.data.weeks
    return range === 'all' ? w : w.slice(-Number(range))
  }, [r, range])
  return (
    <Card data-testid="card-signups">
      <CardHead title="Candidate signups per week" sub="Test accounts left out. The last point is this week so far."
        right={<div className={c.seg} role="group" aria-label="Range">
          {(['12', '26', 'all'] as const).map(k => (
            <button key={k} type="button" className={cx(c.segBtn, range === k && c.segOn)} aria-pressed={range === k} onClick={() => setRange(k)}>{k === 'all' ? 'All' : `${k}w`}</button>
          ))}
        </div>} />
      {r.state === 'loading' && <Skeleton lines={5} height={20} />}
      {r.state === 'error' && <Failed what="Signups" onRetry={r.retry} />}
      {r.state === 'ok' && (
        <>
          <div className={s.pace}>
            <div><span>Now</span><b>{r.data.pace.now}</b></div>
            <div><span>On this pace by {longDate(r.data.target.by)}</span><b className={r.data.pace.projected < r.data.target.count ? s.w : undefined}>{r.data.pace.projected}</b></div>
            <div><span>Target</span><b>{r.data.target.count}{r.data.target.proposed && <span className={c.prop}>PROPOSED</span>}</b></div>
            <div><span>Needed</span><b>{r.data.pace.neededPerWeek} a week</b></div>
          </div>
          <div className={c.cb}><SignupsChart weeks={weeks} needed={r.data.pace.neededPerWeek} targetCount={r.data.target.count} /></div>
        </>
      )}
    </Card>
  )
}

function QueueRow({ href, icon, title, sub, n, hot, testid }: { href?: string; icon: React.ReactNode; title: string; sub: React.ReactNode; n: number; hot?: boolean; testid: string }) {
  const inner = (
    <>
      <span className={s.qIco}>{icon}</span>
      <span><b>{title}</b><span className={s.qs}>{sub}</span></span>
      {n > 0 ? <span className={s.qn} data-testid={`${testid}-n`}>{n}</span> : <span className={s.qnZ} data-testid={`${testid}-n`}>None</span>}
    </>
  )
  const cls = cx(s.qi, hot && n > 0 && s.hot)
  return href && n > 0 ? <Link href={href} className={cls} data-testid={testid}>{inner}</Link> : <div className={cls} data-testid={testid}>{inner}</div>
}

function QueueCard() {
  const q = useAdminFetch<Queue>('/api/admin/overview?section=queue')
  return (
    <Card className={s.queueCard} data-testid="card-queue">
      <CardHead title="Needs you" sub={q.state === 'ok' ? `Worst first · checked ${hhmm(q.data.checkedAt)}` : 'Worst first'} />
      {q.state === 'loading' && <Skeleton lines={4} height={18} />}
      {q.state === 'error' && <Failed what="‘Needs you’" onRetry={q.retry} body="Nothing was read, so nothing is shown. That doesn’t mean nothing is waiting." />}
      {q.state === 'ok' && q.data.unopened.count + q.data.neverPosted.length + q.data.duplicateGroups + q.data.flagged.reviews + q.data.flagged.reports === 0 && (
        <Empty icon={<MailOpen size={20} strokeWidth={1.8} />} title="Nothing is waiting on you"
          body="Every application since 1 Oct has been opened, every direct employer has posted, and nothing is flagged or held. Test accounts are left out." />
      )}
      {q.state === 'ok' && q.data.unopened.count + q.data.neverPosted.length + q.data.duplicateGroups + q.data.flagged.reviews + q.data.flagged.reports > 0 && (
        <div className={s.q}>
          <QueueRow testid="queue-unopened" hot href="/admin/applications?filter=unopened-since-oct" icon={<MailOpen size={16} strokeWidth={1.8} />}
            title={`${q.data.unopened.count} application${q.data.unopened.count === 1 ? '' : 's'} no employer has opened`}
            sub={<>Since 1 Oct: {q.data.unopened.byCompany.map(b => `${b.company.replace(/ Recruitment| Staffing/i, '')} ${b.n}`).join(' · ') || 'none'}.{q.data.unopened.lastOpened ? ` Last one opened ${shortDate(q.data.unopened.lastOpened)}.` : ''} Opened means the employer loaded their applicant list.</>}
            n={q.data.unopened.count} />
          <QueueRow testid="queue-never-posted" href="#employers" icon={<Building2 size={16} strokeWidth={1.8} />}
            title="Direct employers who never posted"
            sub={q.data.neverPosted.length ? q.data.neverPosted.map(e => e.company).join(', ') : 'Every direct employer has posted, or is marked not hiring.'}
            n={q.data.neverPosted.length} />
          <QueueRow testid="queue-duplicates" href="/admin/duplicates" icon={<Copy size={16} strokeWidth={1.8} />}
            title="Duplicate groups waiting for a decision" sub="Test accounts left out." n={q.data.duplicateGroups} />
          <QueueRow testid="queue-flagged" icon={<Flag size={16} strokeWidth={1.8} />}
            title="Reviews flagged or content reported"
            sub={`Reviews ${q.data.flagged.reviews} · reports ${q.data.flagged.reports}. Reports filed by test accounts left out.`}
            n={q.data.flagged.reviews + q.data.flagged.reports} />
          <div className={s.qcta}>
            {q.data.unopened.count > 0 && <Link href="/admin/applications?filter=unopened-since-oct" className={cx(c.b, c.bP)} data-testid="see-unopened">See the {q.data.unopened.count} applications</Link>}
            <a href="#employers" className={cx(c.b, c.bO)}>Employers</a>
          </div>
        </div>
      )}
    </Card>
  )
}

function SourcesCard({ days }: { days: number }) {
  const r = useAdminFetch<Sources>(`/api/admin/overview?section=sources&days=${days}`)
  return (
    <Card data-testid="card-sources">
      <CardHead title="Where candidates came from" sub={`Last ${days} days · test accounts left out`} />
      {r.state === 'loading' && <Skeleton lines={4} />}
      {r.state === 'error' && <Failed what="Sources" onRetry={r.retry} />}
      {r.state === 'ok' && (r.data.total === 0
        ? <Empty icon={<Users size={20} strokeWidth={1.8} />} title="No signups in this window" body={`Nobody signed up in the last ${days} days.`} />
        : (
          <div className={c.cb}>
            <div className={s.stack} aria-hidden="true">
              {r.data.sources.map((x, i) => <i key={x.source} style={{ width: `${pct(x.n, r.data.total)}%`, background: SOURCE_COLOURS[i % SOURCE_COLOURS.length] }} />)}
              {r.data.notRecorded > 0 && <i style={{ width: `${pct(r.data.notRecorded, r.data.total)}%`, background: '#CBD5E1' }} />}
            </div>
            {r.data.sources.map((x, i) => (
              <div className={s.sr} key={x.source}><span className={s.sw} style={{ background: SOURCE_COLOURS[i % SOURCE_COLOURS.length] }} />{x.source}<b>{x.n}</b><small>of {r.data.total}</small></div>
            ))}
            {r.data.notRecorded > 0 && (
              <div className={s.sr}><span className={s.sw} style={{ background: '#CBD5E1' }} />Not recorded<b>{r.data.notRecorded}</b><small>of {r.data.total}</small></div>
            )}
            <p className={c.note}>Not recorded means they arrived without a tagged link, or we couldn&rsquo;t tell where from. It isn&rsquo;t a channel.</p>
          </div>
        ))}
    </Card>
  )
}

function FunnelCard() {
  const [which, setWhich] = useState<'all' | 'sinceOct'>('all')
  const r = useAdminFetch<FunnelData>('/api/admin/overview?section=funnel')
  const f = r.state === 'ok' ? r.data[which] : null
  const rows = f ? [
    { l: 'Signed up', v: f.signups },
    { l: 'Added a CV', v: f.withCv },
    { l: 'Applied', v: f.applied },
    { l: 'Heard back', v: f.gotResponse, drop: true },
    { l: 'Hired', v: f.hired },
  ] : []
  return (
    <Card data-testid="card-funnel">
      <CardHead title="From signup to hired" sub="People, not applications · test accounts left out"
        right={<div className={c.seg} role="group" aria-label="Period">
          <button type="button" className={cx(c.segBtn, which === 'all' && c.segOn)} aria-pressed={which === 'all'} onClick={() => setWhich('all')}>All time</button>
          <button type="button" className={cx(c.segBtn, which === 'sinceOct' && c.segOn)} aria-pressed={which === 'sinceOct'} onClick={() => setWhich('sinceOct')}>Since 1 Oct</button>
        </div>} />
      {r.state === 'loading' && <Skeleton lines={5} height={20} />}
      {r.state === 'error' && <Failed what="The funnel" onRetry={r.retry} />}
      {f && (
        <div className={c.cb}>
          <div className={s.fn}>
            {rows.map(x => (
              <div key={x.l} className={cx(s.fr, x.drop && f.applied - f.gotResponse > 0 && s.drop)}>
                <span className={s.l}>{x.l}</span>
                <span className={s.bar}><i style={{ width: `${Math.max(x.v > 0 ? 2 : 0, pct(x.v, f.signups))}%` }} /></span>
                <span className={s.v}>{x.v}<small>of {f.signups}</small></span>
              </div>
            ))}
          </div>
          {f.applied - f.gotResponse > 0 && (
            <div className={s.dropnote} data-testid="funnel-dropnote"><AlertTriangle size={15} strokeWidth={1.8} />
              {f.applied - f.gotResponse} of {f.applied} who applied never heard back. This is where Thrive loses people.
            </div>
          )}
          <p className={c.note}>Heard back means an employer opened or moved at least one of their applications.</p>
        </div>
      )}
    </Card>
  )
}

const STATUS: Record<EmpRow['status'], { label: string; cls: string }> = {
  imported: { label: 'Listings imported by Thrive', cls: '' },
  'never-posted': { label: 'Never posted', cls: 'bdgW' },
  posted: { label: 'Posted', cls: 'bdgOk' },
  'not-hiring': { label: 'Not hiring', cls: 'bdgNd' },
}

function EmpMenu({ row, onChange }: { row: EmpRow; onChange: (notHiring: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useDismiss(open, () => setOpen(false))
  if (row.kind === 'Agency') return null
  return (
    <div className={c.menuWrap} ref={ref}>
      <button type="button" className={c.dots} aria-label={`More for ${row.company}`} aria-expanded={open} onClick={() => setOpen(o => !o)}><MoreHorizontal size={16} /></button>
      {open && (
        <div className={c.menu} role="menu">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onChange(!row.notHiring) }}>
            {row.notHiring ? 'Undo "not hiring"' : 'Mark as not hiring'}
          </button>
        </div>
      )}
    </div>
  )
}

function EmployersCard() {
  const token = useAdminToken()
  const r = useAdminFetch<{ rows: EmpRow[] }>('/api/admin/overview?section=employers')
  const [err, setErr] = useState<string | null>(null)
  const setNotHiring = async (row: EmpRow, notHiring: boolean) => {
    setErr(null)
    const res = await fetch('/api/admin/overview', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ employerId: row.id, notHiring }),
    }).catch(() => null)
    if (!res || !res.ok) { setErr(`Couldn’t change ${row.company}. Nothing was saved.`); return }
    r.retry()
  }
  const hours = (h: number | null) => (h === null ? '—' : h < 24 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`)
  return (
    <Card id="employers" data-testid="card-employers">
      <CardHead title="Employers" sub="Who needs a nudge first · test accounts left out" />
      {r.state === 'loading' && <Skeleton lines={5} />}
      {r.state === 'error' && <Failed what="Employers" onRetry={r.retry} />}
      {err && <p className={c.note} role="alert" style={{ margin: '10px 18px 0', color: 'var(--amber)' }}>{err}</p>}
      {r.state === 'ok' && (r.data.rows.length === 0
        ? <Empty icon={<Building2 size={20} strokeWidth={1.8} />} title="No employers yet" body="Nobody outside the test accounts has signed up as an employer." />
        : (
          <>
            <div className={cx(c.tw, s.empTable)} style={{ marginTop: 14 }}>
              <table className={c.t}>
                <thead><tr><th>Employer</th><th>Status</th><th>Last sign-in</th><th className={c.n}>Applications</th><th className={c.n}>Not opened</th><th className={c.n}>Median time to open</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {r.data.rows.map(row => (
                    <tr key={row.id} data-testid="employer-row">
                      <td><div className={c.two}><b>{row.company}</b><span>{row.kind}</span></div></td>
                      <td><span className={cx(c.bdg, STATUS[row.status].cls && (c as any)[STATUS[row.status].cls])}>{STATUS[row.status].label}</span></td>
                      <td className={!row.lastSignIn ? c.faint : undefined}>{row.lastSignIn ? dayLabel(row.lastSignIn) : 'No record'}</td>
                      <td className={c.n}>{row.received}</td>
                      <td className={cx(c.n, row.received - row.opened > 0 && c.amberTx)}>{row.received - row.opened}</td>
                      <td className={c.n}>{hours(row.medianHoursToOpen)}</td>
                      <td className={c.n}><EmpMenu row={row} onChange={nh => setNotHiring(row, nh)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={s.empList} style={{ marginTop: 10 }}>
              {r.data.rows.map(row => (
                <div className={s.mrow} key={row.id}>
                  <div className={s.tx}>
                    <b>{row.company}</b>
                    <span className={s.m}>{STATUS[row.status].label} · {row.received} application{row.received === 1 ? '' : 's'}, {row.received - row.opened} not opened · last sign-in {row.lastSignIn ? dayLabel(row.lastSignIn) : 'no record'}</span>
                  </div>
                  <EmpMenu row={row} onChange={nh => setNotHiring(row, nh)} />
                </div>
              ))}
            </div>
          </>
        ))}
    </Card>
  )
}

function MoreAboutCandidates() {
  const token = useAdminToken()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<ActivityData | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const load = () => {
    if (!token) return
    setState('loading')
    fetch('/api/admin/activity', { headers: { authorization: `Bearer ${token}` } })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!ok || !j || j.error) setState('error'); else { setData(j); setState('ok') } })
      .catch(() => setState('error'))
  }
  useEffect(() => { if (open && state === 'idle') load() }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <details className={s.more} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary><div><b>More about candidates</b><span>When they sign in, where they are, who signed in again</span></div><ChevronDown size={18} strokeWidth={1.8} /></summary>
        <div className={s.moreBody}>
          {state === 'loading' && <Skeleton lines={4} />}
          {state === 'error' && <Failed what="Candidate activity" onRetry={load} />}
          {state === 'ok' && <ActivityPanel data={data} />}
        </div>
      </details>
    </Card>
  )
}

function Footnote({ checkedAt }: { checkedAt: string }) {
  const r = useAdminFetch<{ imported: number; retired: number; applications: number }>('/api/admin/overview?section=footnote')
  return (
    <p className={c.foot} data-testid="overview-footnote">
      Test accounts are left out of every number.{' '}
      {r.state === 'ok' && <>Imported listings {r.data.imported} ({r.data.retired} retired) · applications {r.data.applications} · </>}
      {r.state === 'error' && <>The listing totals didn&rsquo;t load · </>}
      numbers checked {hhmm(checkedAt)}.
    </p>
  )
}

export default function AdminOverviewPage() {
  const [days, setDays] = useState(30)
  const [nonce, setNonce] = useState(0)
  const [checkedAt, setCheckedAt] = useState(() => new Date().toISOString())
  const today = new Date()
  const refresh = () => { setNonce(n => n + 1); setCheckedAt(new Date().toISOString()) }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className={c.ph}>
        <div>
          <h1>Overview</h1>
          <p>{WEEKDAYS[today.getDay()]} {today.getDate()} {MONTHS[today.getMonth()]} · test accounts left out of every number</p>
        </div>
        <div className={cx(c.acts, s.headActs)}>
          <span className={s.selectWrap}>
            <Calendar size={15} strokeWidth={1.8} />
            <select className={s.select} value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Period for the headline numbers and sources">
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <ChevronDown size={14} strokeWidth={1.8} />
          </span>
          <button type="button" className={cx(c.b, c.bO)} onClick={refresh}><RotateCw size={15} strokeWidth={1.8} /> Refresh</button>
        </div>
      </div>

      {/* The key remounts every card on Refresh, so each re-reads its own section. */}
      <div key={nonce} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <TilesCard days={days} />
        <div className={s.g2}>
          <SignupsCard />
          <QueueCard />
        </div>
        <div className={s.g3}>
          <SourcesCard days={days} />
          <FunnelCard />
        </div>
        <EmployersCard />
        <MoreAboutCandidates />
        <Footnote checkedAt={checkedAt} />
      </div>
    </div>
  )
}

function TilesCard({ days }: { days: number }) {
  const t = useAdminFetch<Tiles>(`/api/admin/overview?section=tiles&days=${days}`)
  return <Tiles t={t} />
}
