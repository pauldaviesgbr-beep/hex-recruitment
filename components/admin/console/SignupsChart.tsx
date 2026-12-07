'use client'

// WEEKLY CANDIDATE SIGNUPS — one soft area line in data blue, a dashed amber
// line at the weekly number needed to reach the target, and a hover tooltip.
// The last point is the current, partial week, drawn hollow.

import { useEffect, useMemo, useRef, useState } from 'react'
import s from '@/app/admin/overview.module.css'

export interface WeekPoint { weekStart: string; count: number; partial: boolean }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const label = (iso: string) => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }

/** Catmull-Rom through the points, as cubic Béziers, clamped so it never dips below the axis. */
function smooth(pts: [number, number][], floor: number): string {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : ''
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
    const c1y = Math.min(floor, p1[1] + (p2[1] - p0[1]) / 6)
    const c2y = Math.min(floor, p2[1] - (p3[1] - p1[1]) / 6)
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${c1y} ${p2[0] - (p3[0] - p1[0]) / 6},${c2y} ${p2[0]},${p2[1]}`
  }
  return d
}

export default function SignupsChart({ weeks, needed, targetCount }: { weeks: WeekPoint[]; needed: number; targetCount: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(260, el.clientWidth)))
    ro.observe(el)
    setW(Math.max(260, el.clientWidth))
    return () => ro.disconnect()
  }, [])

  const narrow = w < 480
  const H = narrow ? 170 : 300
  const pl = 26, pr = 10, pt = 12, pb = 26
  const iw = w - pl - pr, ih = H - pt - pb
  const maxV = Math.max(needed, ...weeks.map(p => p.count), 4)
  const step = maxV <= 8 ? 2 : maxV <= 20 ? 5 : 10
  const yMax = Math.ceil((maxV * 1.1) / step) * step
  const x = (i: number) => pl + (weeks.length <= 1 ? iw / 2 : (i / (weeks.length - 1)) * iw)
  const y = (v: number) => pt + ih - (v / yMax) * ih

  const pts = useMemo(() => weeks.map((p, i) => [x(i), y(p.count)] as [number, number]), [weeks, w, yMax]) // eslint-disable-line react-hooks/exhaustive-deps
  const line = smooth(pts, y(0))
  const area = pts.length ? `${line} L${pts[pts.length - 1][0]},${y(0)} L${pts[0][0]},${y(0)} Z` : ''
  const ticks: number[] = []
  for (let v = 0; v <= yMax; v += step) ticks.push(v)
  const nLabels = narrow ? 3 : 7
  const labelIdx = weeks.length <= nLabels ? weeks.map((_, i) => i)
    : Array.from({ length: nLabels }, (_, k) => Math.round((k / (nLabels - 1)) * (weeks.length - 1)))

  const onMove = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect()
    if (!r || !weeks.length) return
    const rel = clientX - r.left - pl
    const i = Math.round((rel / iw) * (weeks.length - 1))
    setHover(Math.max(0, Math.min(weeks.length - 1, i)))
  }

  const hp = hover !== null ? weeks[hover] : null
  return (
    <div className={s.chartWrap} ref={wrap} onMouseMove={e => onMove(e.clientX)} onMouseLeave={() => setHover(null)}
      onTouchStart={e => onMove(e.touches[0].clientX)} onTouchMove={e => onMove(e.touches[0].clientX)}>
      <svg viewBox={`0 0 ${w} ${H}`} height={H} role="img" aria-label={`Candidate signups per week, ${weeks.length} weeks. Latest complete week ${weeks.length > 1 ? weeks[weeks.length - 2].count : 0}.`} data-testid="signups-chart">
        <defs>
          <linearGradient id="adm-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {ticks.map(v => (
          <g key={v}>
            <line x1={pl} x2={w - pr} y1={y(v)} y2={y(v)} stroke="#F0F1F4" />
            <text x={pl - 8} y={y(v) + 4} textAnchor="end" fontSize="10.5" fill="#94A3B8">{v}</text>
          </g>
        ))}
        {needed > 0 && needed <= yMax && (
          <line x1={pl} x2={w - pr} y1={y(needed)} y2={y(needed)} stroke="#B45309" strokeWidth="1.5" strokeDasharray="5 5" data-testid="needed-line" />
        )}
        {area && <path d={area} fill="url(#adm-fill)" />}
        {line && <path d={line} fill="none" stroke="#1E3A8A" strokeWidth="2" strokeLinejoin="round" />}
        {pts.length > 0 && weeks[weeks.length - 1].partial && (
          <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="4" fill="#fff" stroke="#1E3A8A" strokeWidth="2" />
        )}
        {hp && hover !== null && (
          <g>
            <line x1={pts[hover][0]} x2={pts[hover][0]} y1={pt} y2={y(0)} stroke="#CBD5E1" strokeDasharray="3 3" />
            <circle cx={pts[hover][0]} cy={pts[hover][1]} r="3.5" fill="#1E3A8A" />
          </g>
        )}
        {labelIdx.map(i => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === weeks.length - 1 ? 'end' : 'middle'} fontSize="10.5" fill="#94A3B8">{label(weeks[i].weekStart)}</text>
        ))}
      </svg>
      {hp && hover !== null && (
        <div className={s.tip} style={{ left: Math.min(Math.max(pts[hover][0], 60), w - 60), top: pts[hover][1] - 10 }}>
          w/c {label(hp.weekStart)}{hp.partial ? ' (so far)' : ''}
          <b>{hp.count} signup{hp.count === 1 ? '' : 's'}</b>
        </div>
      )}
      <div className={s.legend}>
        <span><i />Signups per week</span>
        {needed > 0 && <span><i className={s.t} />{needed} a week needed for {targetCount}</span>}
      </div>
    </div>
  )
}
