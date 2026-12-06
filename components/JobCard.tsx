'use client'

/**
 * THE JOB CARD — round 3b (design_handoff_job_cards_round_3b, 6 Dec 2026).
 *
 * ONE component, two sizes. It replaces BOTH components/JobRow.tsx (the board
 * row) and components/JobCardLink.tsx (the 1a card), which drew the same advert
 * twice and had drifted. Both sizes read lib/jobCard jobCardModel.
 *
 * COMPACT (the board, the list-and-detail pages, Saved, /temp-work, both
 * dashboards, the post-job preview):
 *   title (deep blue, NEVER clamped)                       [bookmark]
 *   [£36k a year  incl. service charge]  Wiltshire · Full-time, Permanent
 *   [CHIP] 2 days ago · via Goldenkeys
 *
 * LARGE (the job page header; the home page's "Newest this week" from 769):
 *   tile + recruiter · posted, NEW → title → pay panel → facts → actions.
 *   Two columns from 768 with the pay panel on the right. The home variant
 *   stays stacked, clamps its title to two lines (the ONLY clamp anywhere) and
 *   says "View job" instead of Apply.
 *
 * THE TAP TARGETS (the handoff's TRAP). The card is NOT wrapped in a link. The
 * title is the real <a>; its ::after covers the whole card. The bookmark is a
 * real <button> above it (position: relative + z-index), so tapping it never
 * opens the advert, and a button is never inside a link.
 *
 * On the list-and-detail pages a plain click on the card opens the advert in
 * the page's own panel (onSelect) — but the title is still a real link to
 * /job/{id}, so a middle-click, a long-press or a screen reader gets a link.
 */

import Link from 'next/link'
import type { MouseEvent, ReactNode, Ref } from 'react'
import { useId } from 'react'
import type { Job } from '@/lib/mockJobs'
import { appliedChipDate, jobCardModel } from '@/lib/jobCard'
import styles from './JobCard.module.css'

export interface JobCardProps {
  job: Job
  size?: 'compact' | 'large'
  /** Large only: the home page's grid card (stacked, title clamped, View job). */
  variant?: 'home'
  /** Where the title links. Default /job/{id}. null = no link (the post-job preview). */
  href?: string | null
  /** A plain click opens the advert in the page's own panel instead of navigating. */
  onSelect?: (job: Job) => void
  /** The open job beside a detail panel. */
  selected?: boolean
  /** Omit and no bookmark renders. */
  saved?: boolean
  onToggleSave?: (job: Job) => void
  /** The candidate's own facts about this job. */
  applied?: boolean
  /** The application's created_at: the chip then reads "APPLIED 2 DEC". */
  appliedAt?: string | null
  shortlisted?: boolean
  /** A grey chip at the end of the meta line: "99% match" on Recommended. */
  tag?: string
  /** A further quiet line: "Saved 2 days ago" on Saved jobs. */
  extra?: ReactNode
  /** The employer dashboard's "N applicants · N views". */
  footerNote?: string
  /** The candidate dashboard's "Not interested". Sits above the stretched link. */
  footerAction?: ReactNode
  /** Large only: the action row (Apply / View job, Save, Share). */
  actions?: ReactNode
  /** Accepted, not drawn (the text-led cards have no boost treatment). */
  boosted?: boolean
  /** Heading level for the title. Large on the job page is the page's h1. */
  as?: 'h1' | 'h2' | 'h3'
}

const isPlainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

export default function JobCard(props: JobCardProps) {
  return props.size === 'large' ? <LargeCard {...props} /> : <CompactCard {...props} />
}

/** One chip slot. Shortlisted first, then Applied, then New. */
function StateChip({ shortlisted, applied, appliedAt, isNew }: { shortlisted?: boolean; applied?: boolean; appliedAt?: string | null; isNew: boolean }) {
  if (shortlisted) return <span className={`${styles.chip} ${styles.chipShort}`}>SHORTLISTED</span>
  if (applied || appliedAt) {
    const date = appliedChipDate(appliedAt)
    return <span className={`${styles.chip} ${styles.chipApplied}`}>{date ? `APPLIED ${date}` : 'APPLIED'}</span>
  }
  if (isNew) return <span className={`${styles.chip} ${styles.chipNew}`}>NEW</span>
  return null
}

function Bookmark({ filled, size }: { filled: boolean; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h12v18l-6-4-6 4z" />
    </svg>
  )
}

function TitleLink({ job, href, onSelect, className, id, children }: { job: Job; href?: string | null; onSelect?: (job: Job) => void; className: string; id?: string; children: ReactNode }) {
  if (href === null) return <span className={className} id={id}>{children}</span>
  const to = href ?? `/job/${job.id}`
  return (
    <Link
      href={to}
      id={id}
      className={className}
      onClick={onSelect ? e => { if (isPlainClick(e)) { e.preventDefault(); onSelect(job) } } : undefined}
    >
      {children}
    </Link>
  )
}

function CompactCard({ job, href, onSelect, selected, saved, onToggleSave, applied, appliedAt, shortlisted, tag, extra, footerNote, footerAction, as = 'h3' }: JobCardProps) {
  const m = jobCardModel(job)
  const titleId = useId()
  const hasSave = typeof onToggleSave === 'function'
  const H = as
  const placeLine = [m.place, m.contract].filter(Boolean).join(' · ')
  const meta = [m.age, m.byLine].filter(Boolean).join(' · ')

  return (
    <article
      className={`${styles.card} ${hasSave ? '' : styles.noSave} ${selected ? styles.selected : ''}`}
      aria-current={selected ? 'true' : undefined}
    >
      <H className={styles.title}>
        <TitleLink job={job} href={href} onSelect={onSelect} className={styles.link} id={titleId}>{m.title}</TitleLink>
      </H>

      {hasSave && (
        <button
          type="button"
          className={styles.save}
          aria-pressed={!!saved}
          aria-label={saved ? 'Saved' : 'Save'}
          aria-describedby={titleId}
          onClick={e => { e.preventDefault(); e.stopPropagation(); onToggleSave!(job) }}
        >
          <Bookmark filled={!!saved} size={22} />
        </button>
      )}

      {(m.pay || placeLine) && (
        <div className={styles.line}>
          {m.pay && (
            <span className={styles.pay}>
              <span className={styles.payFig}>
                {m.pay.amount}
                {m.pay.period && <span className={styles.payUnit}> {m.pay.period}</span>}
                {m.pay.negotiable && <span className={styles.payUnit}> (negotiable)</span>}
              </span>
              {m.serviceCharge && <span className={styles.payQ}>incl. service charge</span>}
            </span>
          )}
          {placeLine && <span className={styles.place}>{placeLine}</span>}
        </div>
      )}

      <div className={styles.meta}>
        <StateChip shortlisted={shortlisted} applied={applied} appliedAt={appliedAt} isNew={m.isNew} />
        {meta}
        {tag && <span className={styles.tagChip}>{tag}</span>}
      </div>

      {extra && <div className={styles.extra}>{extra}</div>}

      {(footerNote || footerAction) && (
        <div className={styles.footer}>
          {footerNote && <span className={styles.footerNote}>{footerNote}</span>}
          {footerAction && <span className={styles.footerAction}>{footerAction}</span>}
        </div>
      )}
    </article>
  )
}

function Pin() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
    </svg>
  )
}
function Clock() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
    </svg>
  )
}

function LargeCard({ job, variant, href, onSelect, actions, applied, appliedAt, shortlisted, as }: JobCardProps) {
  const m = jobCardModel(job)
  const home = variant === 'home'
  const H = as ?? (home ? 'h3' : 'h1')
  const payPanel = m.payFull && (
    <div className={styles.lgPay}>
      <span className={styles.lgPayLabel}>{m.payLabel}</span>
      <span className={styles.lgPayFig}>{m.payFull.amount}{m.payFull.negotiable ? ' (negotiable)' : ''}</span>
      {m.serviceCharge && <span className={styles.lgPayQ}>Includes service charge, as the advert says</span>}
    </div>
  )

  return (
    <article className={`${styles.large} ${home ? styles.largeHome : ''}`}>
      <div className={styles.lgMain}>
        <div className={styles.lgTop}>
          <span className={styles.tile} aria-hidden="true">{m.initials}</span>
          <div className={styles.lgWho}>
            <span className={styles.lgName}>{m.company}</span>
            <span className={styles.lgSub}>{m.isRecruiter ? 'Recruiter' : 'Employer'}{m.age ? ` · posted ${m.age}` : ''}</span>
          </div>
          <StateChip shortlisted={shortlisted} applied={applied} appliedAt={appliedAt} isNew={m.isNew} />
        </div>

        <H className={styles.lgTitle}>
          {home
            ? <TitleLink job={job} href={href} onSelect={onSelect} className={styles.lgLink}>{m.title}</TitleLink>
            : m.title}
        </H>

        {payPanel && <div className={styles.lgPayPhone}>{payPanel}</div>}

        {(m.place || m.contract) && (
          <div className={styles.facts}>
            {m.place && <span className={styles.fact}><Pin />{m.place}</span>}
            {m.contract && <span className={styles.fact}><Clock />{m.contract}</span>}
          </div>
        )}

        {actions && <div className={styles.actions}>{actions}</div>}
      </div>

      {payPanel && <div className={styles.lgPayWide}>{payPanel}</div>}
    </article>
  )
}

/** The large card's yellow action: Apply on the job page, "View job" on home. */
export function CardApply({ children, onClick, disabled, href, buttonRef }: { children: ReactNode; onClick?: () => void; disabled?: boolean; href?: string; buttonRef?: Ref<HTMLButtonElement> }) {
  if (href) return <Link href={href} className={styles.apply}>{children}</Link>
  return <button type="button" ref={buttonRef} className={styles.apply} onClick={onClick} disabled={disabled}>{children}</button>
}

/** The large card's labelled Save: outlined deep blue, filled when saved, same size. */
export function CardSave({ saved, onToggle }: { saved: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={styles.saveLabelled} aria-pressed={saved} onClick={e => { e.preventDefault(); e.stopPropagation(); onToggle() }}>
      <Bookmark filled={saved} size={18} />
      {saved ? 'Saved' : 'Save'}
    </button>
  )
}

/** A quiet outlined action beside Save on the large card (Share on the job page). */
export function CardAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className={styles.secondary} onClick={onClick}>{children}</button>
}

/** The list the compact cards sit in: a column with 8px between cards. */
export const jobCardListClass = styles.list

/** A quiet text button for a compact card's footer ("Not interested"). */
export function CardTextAction({ children, onClick, label }: { children: ReactNode; onClick: () => void; label?: string }) {
  return <button type="button" className={styles.textAction} aria-label={label} onClick={onClick}>{children}</button>
}
