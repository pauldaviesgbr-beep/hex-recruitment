'use client'

// The Overview tab of employer Insights (design round 1, 6 Dec 2026).
// Every number here comes from buildOverview() over ONE window — see
// lib/insightsOverview.ts for why that is the whole point of this rebuild.

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Ico } from '@/components/icons'
import {
  buildOverview, overviewWindow, countWord, shortDate, rangeLabel, windowDates, plural,
  type OverviewRange, type OverviewJob, type OverviewApplication, type OverviewView, type Overview, type OverviewDay,
} from '@/lib/insightsOverview'
import styles from './InsightsOverview.module.css'

interface Props {
  jobs: OverviewJob[]
  applications: OverviewApplication[]
  views: OverviewView[]
  range: OverviewRange
  customStart?: string
  customEnd?: string
  /** The numbers did not load. Show the failed panel, never zeros. */
  failed: boolean
  onRetry: () => void
}

const applicantsHref = (jobId: string) => `/my-jobs/${jobId}/applications`

export default function InsightsOverview({ jobs, applications, views, range, customStart, customEnd, failed, onRetry }: Props) {
  const now = useMemo(() => new Date(), [jobs, applications, views, range, customStart, customEnd]) // eslint-disable-line react-hooks/exhaustive-deps
  const win = useMemo(
    () => overviewWindow(range, now, { jobs, applications, views }, { start: customStart, end: customEnd }),
    [range, now, jobs, applications, views, customStart, customEnd],
  )
  const ov = useMemo(() => buildOverview({ jobs, applications, views }, win, now), [jobs, applications, views, win, now])

  const firstLiveInWindow = !!ov.firstLive && ov.firstLive.getTime() > win.start.getTime()

  if (failed) {
    return (
      <div className={styles.wrap}>
        <p className={styles.window}>
          {rangeLabel(range)}{range !== 'all' && <> · <b>{windowDates(win)}</b></>}
        </p>
        <div className={styles.fail} role="alert">
          <Ico name="refresh-cw" size={24} strokeWidth={2} style={{ color: '#B45309' }} />
          <h2 className={styles.failTitle}>Your numbers didn&rsquo;t load</h2>
          <p className={styles.failText}>
            Nothing was read, so nothing is shown here. That doesn&rsquo;t mean your adverts have no views or
            applications. Your adverts and applicants are fine and still open.
          </p>
          <div className={styles.failActs}>
            <button type="button" className={styles.btn} onClick={onRetry}>
              <Ico name="refresh-cw" size={20} strokeWidth={2.2} />Try again
            </button>
            <Link href="/my-jobs" className={styles.btnOutline}>Go to applicants</Link>
          </div>
        </div>
      </div>
    )
  }

  // Where "Open applicants" goes (Claude Design, 7 Dec): one advert waiting
  // -> that advert's list; several -> Job ads, which shows each one's strip.
  const waitingTarget = ov.advertsWaiting.length === 1
    ? { href: applicantsHref(ov.advertsWaiting[0].jobId), label: `Open ${plural(ov.notOpened, 'applicant', 'applicants')}` }
    : { href: '/my-jobs', label: 'See your job ads' }

  return (
    <div className={styles.wrap}>
      <p className={styles.window} data-testid="insights-window">
        {rangeLabel(range)} · <b>{windowDates(win)}</b>. Every number on this page covers these dates.
        {firstLiveInWindow && ov.firstLive && <> Your first advert went live on {shortDate(ov.firstLive, now)}.</>}
      </p>

      {ov.notOpened > 0 && ov.oldestUnopened && (
        <div className={styles.attn} data-testid="insights-attention">
          <div className={styles.attnText}>
            <b>{ov.notOpened === 1 ? '1 applicant hasn’t been opened' : `${ov.notOpened} applicants haven’t been opened`}</b>
            <span>
              The oldest applied {ov.oldestUnopened.daysAgo === 0 ? 'today' : ov.oldestUnopened.daysAgo === 1 ? 'yesterday' : `${ov.oldestUnopened.daysAgo} days ago`}, for {ov.oldestUnopened.jobTitle}.
            </span>
          </div>
          <Link href={waitingTarget.href} className={`${styles.btn} ${styles.attnBtn}`}>
            {waitingTarget.label}<Ico name="arrow-right" size={20} strokeWidth={2.2} />
          </Link>
        </div>
      )}

      <Tiles ov={ov} now={now} waitingTarget={waitingTarget} singleNewAdvert={jobs.length === 1 && ov.liveJobs.length === 1 && firstLiveInWindow} />

      <section className={styles.card} aria-labelledby="insights-chart-title">
        <div className={styles.cardHead}>
          <b id="insights-chart-title">Views and applications, by day</b>
          <span>Follows the dates above</span>
        </div>
        <div className={styles.legend}>
          <span><i style={{ background: '#94A3B8' }} />Views</span>
          <span><i style={{ background: '#0F172A', borderRadius: '50%' }} />Applications, one dot each</span>
        </div>
        <DayChart days={ov.days} now={now} liveFrom={firstLiveInWindow ? ov.firstLive : null} />
        {firstLiveInWindow && ov.firstLive && (() => {
          const liveDays = ov.days.filter(d => d.date.getTime() >= new Date(ov.firstLive!.getFullYear(), ov.firstLive!.getMonth(), ov.firstLive!.getDate()).getTime()).length
          return liveDays * 2 <= ov.days.length ? (
            <p className={styles.chartNote}>
              {jobs.length === 1 ? 'Your advert has' : 'You’ve had an advert'} been live for {liveDays} of these {ov.days.length} days, so most of the chart is empty. It fills in as the days go by.
            </p>
          ) : null
        })()}
      </section>

      <Adverts ov={ov} now={now} singleAdvert={jobs.length === 1} />
    </div>
  )
}

function Tiles({ ov, now, waitingTarget, singleNewAdvert }: {
  ov: Overview; now: Date; waitingTarget: { href: string; label: string }; singleNewAdvert: boolean
}) {
  const live = ov.liveJobs.length
  const liveCaption = live === 0
    ? 'None of your adverts is taking applications right now.'
    : live === 1
      ? `${(ov.liveJobs[0].title || 'Your advert').trim()}, live since ${shortDate(new Date(ov.liveJobs[0].posted_at || ov.liveJobs[0].created_at || now), now)}.`
      : live === 2 ? 'Both are taking applications.' : `All ${countWord(live)} are taking applications.`

  const daysLive = singleNewAdvert && ov.firstLive
    ? Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(ov.firstLive.getFullYear(), ov.firstLive.getMonth(), ov.firstLive.getDate()).getTime()) / 86400000) + 1
    : 0
  const viewsCaption = ov.views === 0
    ? 'None of your adverts was opened in these dates.'
    : singleNewAdvert
      ? `Your advert has been opened ${plural(ov.views, 'time', 'times')} in its first ${plural(daysLive, 'day', 'days')}.`
      : 'Times your adverts were opened. A reload counts again.'

  const appsCaption = ov.applications === 0
    ? 'They’ll show here as they arrive, and you’ll get a notification for each one.'
    : ov.views > 0
      ? `${plural(ov.applications, 'application', 'applications')} from ${plural(ov.views, 'view', 'views')}.`
      : `${plural(ov.applications, 'application', 'applications')} in these dates.`

  return (
    <div className={styles.tiles} data-testid="insights-tiles">
      <Tile label="Live adverts" value={live === 0 ? 'None live' : String(live)} word={live === 0} caption={liveCaption} testid="tile-live" />
      <Tile label="Views" value={ov.views === 0 ? 'No views' : ov.views.toLocaleString('en-GB')} word={ov.views === 0} caption={viewsCaption} testid="tile-views" count={ov.views} />
      <Tile label="Applications" value={ov.applications === 0 ? 'None yet' : String(ov.applications)} word={ov.applications === 0} caption={appsCaption} testid="tile-applications" count={ov.applications} />
      <Tile
        label="Not opened yet"
        value={ov.notOpened === 0 ? 'Nothing waiting' : String(ov.notOpened)}
        word={ov.notOpened === 0}
        keyTile={ov.notOpened > 0}
        caption={ov.notOpened === 0
          ? 'When someone applies, this tells you who’s waiting for you.'
          : `${ov.notOpened} of your ${plural(ov.applications, 'application', 'applications')} ${ov.notOpened === 1 ? 'is' : 'are'} waiting for you.`}
        link={ov.notOpened > 0 ? waitingTarget : undefined}
        testid="tile-not-opened"
        count={ov.notOpened}
      />
    </div>
  )
}

function Tile({ label, value, caption, word, keyTile, link, testid, count }: {
  label: string; value: string; caption: string; word?: boolean; keyTile?: boolean
  link?: { href: string; label: string }; testid: string; count?: number
}) {
  return (
    <div className={`${styles.tile} ${keyTile ? styles.tileKey : ''}`} data-testid={testid} data-count={count ?? ''}>
      <span className={styles.tileLabel}>{label}</span>
      <span className={`${styles.tileValue} ${word ? styles.tileWord : ''}`}>{value}</span>
      <span className={styles.tileCaption}>{caption}</span>
      {link && <Link href={link.href} className={styles.tileLink}>{link.label} &rarr;</Link>}
    </div>
  )
}

function DayChart({ days, now, liveFrom }: { days: OverviewDay[]; now: Date; liveFrom: Date | null }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setW(Math.floor(el.getBoundingClientRect().width))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const H = 190, pl = 34, pr = 8, pt = 34, pb = 26
  const n = Math.max(days.length, 1)
  const maxViews = Math.max(0, ...days.map(d => d.views))
  const yMax = niceMax(maxViews)
  const first = days[0], mid = days[Math.floor((days.length - 1) / 2)], last = days[days.length - 1]
  const label = first && last ? `Views per day and applications, ${shortDate(first.date, now)} to ${shortDate(last.date, now)}` : 'Views and applications by day'

  let content: React.ReactNode = null
  if (W > 0 && first) {
    const iw = W - pl - pr, ih = H - pt - pb, bw = iw / n
    const y = (v: number) => pt + ih - (ih * v) / yMax
    const r = Math.max(2.5, Math.min(4.5, bw / 2.4))
    const step = r * 2 + 2
    const maxDots = Math.max(1, Math.floor((pt - 4) / step) + 1)
    const ticks = [0, yMax / 2, yMax]
    const liveIdx = liveFrom ? days.findIndex(d => d.date.getTime() >= new Date(liveFrom.getFullYear(), liveFrom.getMonth(), liveFrom.getDate()).getTime()) : -1
    content = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="#EEF0F4" />
            <text x={pl - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="#64748b">{Number.isInteger(t) ? t : t.toFixed(1)}</text>
          </g>
        ))}
        {days.map((d, i) => d.views > 0 && (
          <rect key={d.key} x={pl + i * bw + bw * 0.18} y={y(d.views)} width={Math.max(1, bw * 0.64)} height={pt + ih - y(d.views)} rx={Math.min(2, bw * 0.2)} fill="#94A3B8">
            <title>{`${shortDate(d.date, now)}: ${plural(d.views, 'view', 'views')}`}</title>
          </rect>
        ))}
        {days.map((d, i) => {
          if (d.applications === 0) return null
          const cx = pl + (i + 0.5) * bw
          const shown = Math.min(d.applications, maxDots)
          const extra = d.applications - shown
          return (
            <g key={'a' + d.key}>
              <title>{`${shortDate(d.date, now)}: ${plural(d.applications, 'application', 'applications')}`}</title>
              {Array.from({ length: shown }).map((_, k) => (
                <circle key={k} cx={cx} cy={y(d.views) - (r + 4) - k * step} r={r} fill="#0F172A" stroke="#fff" strokeWidth="1.5" />
              ))}
              {extra > 0 && (
                <text x={cx + r + 3} y={y(d.views) - (r + 4) - (shown - 1) * step + 4} fontSize="11" fill="#0F172A">+{extra}</text>
              )}
            </g>
          )
        })}
        {liveIdx >= 0 && (() => {
          // The label sits left of the line unless that would run it into
          // the y-axis (an advert that went live near the start of the
          // window). Then it goes right. Width is estimated at 12px type;
          // the drive found "Advert live, 3 Aug" clipped to "e, 3 Aug" over
          // the top tick before this.
          const x = pl + liveIdx * bw
          const text = `Advert live, ${shortDate(days[liveIdx].date, now)}`
          const left = x - 6 - text.length * 6.6 >= pl
          return (
            <g>
              <line x1={x} x2={x} y1={pt} y2={pt + ih} stroke="#0F172A" strokeDasharray="3 3" />
              <text x={left ? x - 6 : x + 6} y={pt + 12} textAnchor={left ? 'end' : 'start'} fontSize="12" fill="#334155">{text}</text>
            </g>
          )
        })()}
        <text x={pl} y={H - 6} textAnchor="start" fontSize="12" fill="#64748b">{shortDate(first.date, now)}</text>
        {days.length > 2 && <text x={pl + iw * ((Math.floor((days.length - 1) / 2) + 0.5) / n)} y={H - 6} textAnchor="middle" fontSize="12" fill="#64748b">{shortDate(mid.date, now)}</text>}
        {days.length > 1 && <text x={W - pr} y={H - 6} textAnchor="end" fontSize="12" fill="#64748b">{shortDate(last.date, now)}</text>}
      </svg>
    )
  }
  return <div ref={box} className={styles.chartBox} data-testid="insights-chart">{content}</div>
}

function niceMax(v: number): number {
  if (v <= 4) return 4
  const steps = [5, 10, 20, 30, 40, 50, 100, 200, 300, 500, 1000, 2000, 5000, 10000]
  for (const s of steps) if (v <= s) return s
  return Math.ceil(v / 10000) * 10000
}

function rowMeta(r: { place: string; status: string; liveSince: Date | null }, now: Date): string {
  const state = r.status === 'active'
    ? (r.liveSince ? `live since ${shortDate(r.liveSince, now)}` : 'live')
    : r.status === 'filled' ? 'filled' : 'closed'
  return r.place ? `${r.place} · ${state}` : state.charAt(0).toUpperCase() + state.slice(1)
}

function Adverts({ ov, now, singleAdvert }: { ov: Overview; now: Date; singleAdvert: boolean }) {
  const [copied, setCopied] = useState<string | null>(null)
  const liveCount = ov.rows.filter(r => r.status === 'active').length
  const other = ov.rows.length - liveCount
  const sub = [
    liveCount ? plural(liveCount, 'live advert', 'live adverts') : '',
    other ? `${other} filled or closed` : '',
  ].filter(Boolean).join(', ')

  const copy = async (jobId: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/job/${jobId}`)
      setCopied(jobId)
      setTimeout(() => setCopied(c => (c === jobId ? null : c)), 2500)
    } catch {
      setCopied(null)
    }
  }

  const action = (r: Overview['rows'][number]) => {
    if (r.notOpened > 0) {
      return <Link href={applicantsHref(r.jobId)} className={styles.btn}>Open {plural(r.notOpened, 'applicant', 'applicants')}</Link>
    }
    if (singleAdvert && r.status === 'active' && r.applications === 0) {
      return (
        <button type="button" className={styles.btnOutline} onClick={() => copy(r.jobId)}>
          {copied === r.jobId ? 'Link copied' : 'Copy advert link'}
        </button>
      )
    }
    return null
  }

  return (
    <section className={styles.card} aria-labelledby="insights-adverts-title">
      <div className={styles.cardHead}>
        <b id="insights-adverts-title">Your adverts</b>
        <span>{ov.rows.length ? `${sub} · same dates` : 'Same dates'}</span>
      </div>
      {ov.rows.length === 0 ? (
        <p className={styles.chartNote}>No live adverts, and nothing happened on your other adverts in these dates.</p>
      ) : (
        <>
          <table className={styles.table} data-testid="insights-table">
            <thead>
              <tr><th>Advert</th><th className={styles.num}>Views</th><th className={styles.num}>Applications</th><th className={styles.num}>Not opened</th><th><span className={styles.srOnly}>Action</span></th></tr>
            </thead>
            <tbody>
              {ov.rows.map(r => (
                <tr key={r.jobId} data-views={r.views} data-applications={r.applications} data-not-opened={r.notOpened}>
                  <td className={styles.advert}><b>{r.title}</b><span>{rowMeta(r, now)}</span></td>
                  <td className={styles.num}>{r.views.toLocaleString('en-GB')}</td>
                  <td className={styles.num}>{r.applications ? <strong>{r.applications}</strong> : <span className={styles.quiet}>None yet</span>}</td>
                  <td className={styles.num}>{r.notOpened ? <span className={styles.waitChip}>{r.notOpened}</span> : <span className={styles.quiet}>&ndash;</span>}</td>
                  <td className={styles.act}>{action(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className={styles.rows} data-testid="insights-rows">
            {ov.rows.map(r => (
              <div key={r.jobId} className={styles.row}>
                <b>{r.title}</b>
                <span className={styles.meta}>{rowMeta(r, now)}</span>
                <div className={styles.nums}>
                  <span><strong>{r.views.toLocaleString('en-GB')}</strong> {r.views === 1 ? 'view' : 'views'}</span>
                  {r.applications
                    ? <span><strong>{r.applications}</strong> {r.applications === 1 ? 'application' : 'applications'}</span>
                    : <span>No applications yet</span>}
                  {r.notOpened > 0 && <span><strong>{r.notOpened}</strong> not opened</span>}
                </div>
                {action(r)}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
