'use client'

// The Overview tab of employer Insights (design round 1, 6 Dec 2026).
// Every number here comes from buildOverview() over ONE window — see
// lib/insightsOverview.ts for why that is the whole point of this rebuild.

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Ico } from '@/components/icons'
import {
  buildOverview, overviewWindow, countWord, shortDate, rangeLabel, windowDates, plural, bucketKey, dotStack, dotStackHeight, fitDots,
  type OverviewRange, type OverviewJob, type OverviewApplication, type OverviewView, type Overview,
  type OverviewBucket, type ChartGrouping,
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
          <b id="insights-chart-title">Views and applications, by {ov.grouping}</b>
          <span>Follows the dates above</span>
        </div>
        <div className={styles.legend}>
          <span><i style={{ background: '#94A3B8' }} />Views</span>
          <span><i style={{ background: '#0F172A', borderRadius: '50%' }} />Applications, one dot each</span>
        </div>
        <BucketChart buckets={ov.buckets} grouping={ov.grouping} now={now} liveFrom={firstLiveInWindow ? ov.firstLive : null} />
        {firstLiveInWindow && ov.firstLive && (() => {
          const liveDays = ov.days.filter(d => d.date.getTime() >= new Date(ov.firstLive!.getFullYear(), ov.firstLive!.getMonth(), ov.firstLive!.getDate()).getTime()).length
          return liveDays * 2 <= ov.days.length ? (
            <p className={styles.chartNote}>
              {jobs.length === 1 ? 'Your advert has' : 'Your adverts have'} been live for {liveDays} of these {ov.days.length} days, so most of the chart is empty. It fills in as the days go by.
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

// Bars per bucket (day, week or month — lib/insightsOverview chartGrouping).
// A partial first or last bucket is drawn like a full one, never scaled up.
// Each <g data-views data-applications> carries its bucket's totals so a
// drive can check they add up to the tiles.
function BucketChart({ buckets, grouping, now, liveFrom }: {
  buckets: OverviewBucket[]; grouping: ChartGrouping; now: Date; liveFrom: Date | null
}) {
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

  // BAND is the strip above the plot that only the "Advert live" label may use,
  // so the label can never meet a bar or a dot. MIN_HEAD keeps the old 34px
  // top margin (20 + 14) when no stack needs more.
  const pl = 34, pr = 8, pb = 26, ih = 130, BAND = 20, MIN_HEAD = 14
  const n = Math.max(buckets.length, 1)
  const yMax = niceMax(Math.max(0, ...buckets.map(b => b.views)))
  const first = buckets[0], mid = buckets[Math.floor((buckets.length - 1) / 2)], last = buckets[buckets.length - 1]
  const per = grouping === 'day' ? 'per day' : grouping === 'week' ? 'per week' : 'per month'
  const label = first && last ? `Views and applications ${per}, ${first.label} to ${last.label}` : 'Views and applications'

  let content: React.ReactNode = null
  if (W > 0 && first) {
    const bw = (W - pl - pr) / n
    const r = Math.max(2.5, Math.min(4.5, bw / 2.4))
    const step = r * 2 + 2
    // Room between the band and the top gridline: enough for each bucket's
    // stack (up to six dots plus "+n") above its own bar. The bars keep their
    // 130px; the chart grows taller only when a stack needs it.
    const ideal = (b: OverviewBucket) => { const s = dotStack(b.applications); return dotStackHeight(s.shown, s.extra, r, step) }
    const head = Math.max(MIN_HEAD, ...buckets.map(b => ideal(b) - ih * (1 - b.views / yMax)))
    const top = BAND + Math.ceil(head)
    const H = top + ih + pb
    const y = (v: number) => top + ih - (ih * v) / yMax
    // What each stack may draw: never above the band's bottom edge.
    const stacks = buckets.map(b => fitDots(b.applications, y(b.views) - BAND, r, step))
    const barW = Math.max(1, Math.min(bw * 0.64, 48))
    const ticks = [0, yMax / 2, yMax]
    const liveKey = liveFrom ? bucketKey(liveFrom, grouping) : null
    const liveIdx = liveKey ? buckets.findIndex(b => b.key === liveKey) : -1
    content = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="#EEF0F4" />
            <text x={pl - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="#64748b">{Number.isInteger(t) ? t : t.toFixed(1)}</text>
          </g>
        ))}
        {liveIdx >= 0 && liveFrom && (() => {
          // In the bucket that holds the date, at that bucket's left edge. The
          // label lives in the band above the plot, level with the top of the
          // dashed line, so it cannot meet a bar or a dot. It sits right of
          // the line (it reads forward from the day the advert went live), or
          // left when there is no room on the right. Under 480px the words
          // shorten. Drawn BEFORE the buckets so a haloed "+n" paints over the
          // dashed line rather than under it; nothing else draws in the band.
          const x = pl + liveIdx * bw
          const date = shortDate(liveFrom, now)
          const text = W < 480 ? `Live ${date}` : `Advert live, ${date}`
          const tw = text.length * 6.6 // generous for 12px; measured ~5.6/char
          const right = x + 6 + tw <= W - pr
          return (
            <g>
              <line x1={x} x2={x} y1={4} y2={top + ih} stroke="#0F172A" strokeDasharray="3 3" />
              <text data-testid="insights-live-label" x={right ? x + 6 : x - 6} y={14} textAnchor={right ? 'start' : 'end'} fontSize="12" fill="#334155"
                paintOrder="stroke" stroke="#fff" strokeWidth={4} strokeLinejoin="round">{text}</text>
            </g>
          )
        })()}
        {buckets.map((b, i) => {
          const cx = pl + (i + 0.5) * bw
          const { shown, extra } = stacks[i]
          const topDot = y(b.views) - (r + 4) - (shown - 1) * step
          const plusY = shown ? topDot - r - 4 : y(b.views) - 4
          return (
            <g key={b.key} data-bucket={b.key} data-views={b.views} data-applications={b.applications}>
              <title>{`${b.label}: ${plural(b.views, 'view', 'views')}, ${plural(b.applications, 'application', 'applications')}`}</title>
              {b.views > 0 && (
                <rect x={cx - barW / 2} y={y(b.views)} width={barW} height={top + ih - y(b.views)} rx={Math.min(2, barW * 0.2)} fill="#94A3B8" />
              )}
              {Array.from({ length: shown }).map((_, k) => (
                <circle key={k} cx={cx} cy={y(b.views) - (r + 4) - k * step} r={r} fill="#0F172A" stroke="#fff" strokeWidth="1.5" />
              ))}
              {extra > 0 && (
                <text x={cx} y={plusY} textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A"
                  paintOrder="stroke" stroke="#fff" strokeWidth={4} strokeLinejoin="round">+{extra}</text>
              )}
            </g>
          )
        })}
        <text x={pl} y={H - 6} textAnchor="start" fontSize="12" fill="#64748b">{first.label}</text>
        {buckets.length > 2 && <text x={pl + (Math.floor((buckets.length - 1) / 2) + 0.5) * bw} y={H - 6} textAnchor="middle" fontSize="12" fill="#64748b">{mid.label}</text>}
        {buckets.length > 1 && <text x={W - pr} y={H - 6} textAnchor="end" fontSize="12" fill="#64748b">{last.label}</text>}
      </svg>
    )
  }
  return <div ref={box} className={styles.chartBox} data-testid="insights-chart" data-grouping={grouping}>{content}</div>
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
