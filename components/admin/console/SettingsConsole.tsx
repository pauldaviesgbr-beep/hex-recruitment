'use client'

// SETTINGS (admin round 9, 14 Dec 2026).
//
// READ-ONLY. Nothing here changes a setting, sends an email or writes a row.
//
// EACH CARD LOADS AND FAILS ON ITS OWN: one request per card
// (/api/admin/settings?card=…), and a card that didn't load says so and
// hides its list and counts. It never shows 0 because of a failure.
//
// THIS FILE HOLDS NO EMAIL NAMES. "Emails Thrive sends" draws the rows the
// route derives from Delivery's own table (lib/adminDelivery EMAIL_TYPES via
// lib/adminSettings), so the names here are Delivery's names and every count
// is the one Delivery shows. scripts/prove-admin-settings fails if a typed
// list of emails ever comes back to this page.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, Mail } from 'lucide-react'
import { useAdminFetch, Card, Failed, Skeleton, cx, initials, shortDate, consoleStyles as c, type Loadable } from './ui'
import { notSentText, TAGS_SHOWN, type SettingsEmailRow, type Pill } from '@/lib/adminSettings'
import st from './settings.module.css'

interface Admins { admins: { email: string; name: string | null }[] }
interface Emails { rows: SettingsEmailRow[]; signIn: { label: string; audience: string; note: string } }
interface Pills { pills: Pill[] }

const FAILED_BODY = 'The list and counts are hidden, not 0. The other cards are fine.'

function usePhone() {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const on = () => setPhone(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return phone
}

/** A card's frame, or its failed state in place of the whole card. */
function SettingsCard<T>({ id, title, sub, failName, load, right, children }: {
  id: string; title: string; sub: React.ReactNode; failName: string; load: Loadable<T>
  right?: React.ReactNode; children: (data: T) => React.ReactNode
}) {
  if (load.state === 'error') {
    return <Card className={st.failCard} data-testid={`card-${id}`} data-state="error"><Failed what={failName} body={FAILED_BODY} onRetry={load.retry} /></Card>
  }
  return (
    <Card className={st.card} data-testid={`card-${id}`} data-state={load.state}>
      <div className={st.head}>
        <div><h2>{title}</h2><p>{sub}</p></div>
        {right}
      </div>
      {load.state === 'loading' ? <Skeleton lines={2} /> : children(load.data)}
    </Card>
  )
}

function EmailRow({ r }: { r: SettingsEmailRow }) {
  const to = `To ${r.audience}`
  if (r.state === 'never') {
    const note = notSentText(r)
    return (
      <div className={st.row} data-testid="email-row" data-label={r.label} data-state="never">
        <b className={st.label}>{r.label}</b>
        <span className={st.to}>{to}</span>
        <span className={st.quiet}>{note}</span>
        <span className={st.n} />
        <span className={st.chev} aria-hidden="true" />
        <span className={st.line2}>{to} · {note}</span>
      </div>
    )
  }
  const last = shortDate(r.lastSentAt)
  return (
    <Link href={r.href!} className={st.row} data-testid="email-row" data-label={r.label} data-state={r.state} data-view={r.view} data-last30={r.last30}>
      <b className={st.label}>{r.label}</b>
      <span className={st.to}>{to}</span>
      <span className={st.when}>Last sent {last}</span>
      <span className={st.n}>{r.last30} <span>/ 30 days</span></span>
      <span className={st.chev} aria-hidden="true"><ChevronRight size={14} strokeWidth={1.8} /></span>
      <span className={st.line2}>{to} · last {last} · {r.last30} in 30 days</span>
    </Link>
  )
}

function PillList({ pills, limit, label }: { pills: Pill[]; limit?: number; label: string }) {
  const [all, setAll] = useState(false)
  if (!pills.length) return <span className={st.none}>None on live adverts right now.</span>
  const shown = all || !limit ? pills : pills.slice(0, limit)
  return (
    <div className={st.pills} data-testid={`${label}-pills`}>
      {shown.map(p => <span key={p.name} className={st.pill} data-name={p.name} data-count={p.count}>{p.name}<b>{p.count}</b></span>)}
      {!all && limit && pills.length > limit && (
        <button type="button" className={st.more} onClick={() => setAll(true)}>Show all {pills.length}</button>
      )}
    </div>
  )
}

export default function SettingsConsole() {
  const phone = usePhone()
  const admins = useAdminFetch<Admins>('/api/admin/settings?card=admins')
  const emails = useAdminFetch<Emails>('/api/admin/settings?card=emails')
  const sectors = useAdminFetch<Pills>('/api/admin/settings?card=sectors')
  const tags = useAdminFetch<Pills>('/api/admin/settings?card=tags')
  const tagCount = tags.state === 'ok' ? tags.data.pills.length : null

  return (
    <div className={st.wrap}>
      <div className={c.ph}>
        <div>
          <h1>Settings</h1>
          <p>What&rsquo;s set up on Thrive. This page shows it and changes nothing.</p>
        </div>
      </div>

      <div className={cx(st.pair, st.pairTop)}>
        <Card className={st.card} data-testid="card-subscriptions">
          <div className={st.head}>
            <div><h2>Subscriptions</h2><p>Billing is off until at least Nov 2027. The page is kept for when it comes back.</p></div>
          </div>
          <Link href="/admin/subscriptions" className={cx(c.b, c.bO, st.self)}>Open Subscriptions <ChevronRight size={14} strokeWidth={1.8} /></Link>
        </Card>

        <SettingsCard id="admins" title="Admins" sub="People who can open this console." failName="Admins" load={admins}>
          {d => (
            <>
              {d.admins.map(({ email, name }) => (
                <div key={email} className={st.admin} data-testid="admin-row">
                  <span className={cx(c.av, c.avSm)}>{initials(name || email.split('@')[0].replace(/[._-]+/g, ' '), '?')}</span>
                  <span className={st.addr} title={email}>{email}</span>
                  <span className={cx(c.bdg, c.bdgNd)}>Admin</span>
                </div>
              ))}
              <p className={st.small}>Admins are set in the code. Ask Claude Code to add or remove one.</p>
            </>
          )}
        </SettingsCard>
      </div>

      <SettingsCard
        id="emails" title="Emails Thrive sends" failName="Emails" load={emails}
        sub={phone ? 'Every kind, with the same names as Delivery.' : 'Every kind, with the same names as Delivery. Click one to see its sends.'}
        right={phone ? undefined : <Link href="/admin/delivery" className={cx(c.b, c.bO)}><Mail size={14} strokeWidth={1.8} /> Open Delivery</Link>}
      >
        {d => (
          <div className={st.list} data-testid="email-list">
            {d.rows.map(r => <EmailRow key={r.label} r={r} />)}
            <div className={st.row} data-testid="email-row" data-label={d.signIn.label} data-state="signin">
              <b className={st.label}>{d.signIn.label}</b>
              <span className={st.to}>To {d.signIn.audience}</span>
              <span className={st.quiet}>{d.signIn.note}</span>
              <span className={st.n} />
              <span className={st.chev} aria-hidden="true" />
              <span className={st.line2}>To {d.signIn.audience} · {d.signIn.note}</span>
            </div>
          </div>
        )}
      </SettingsCard>

      <div className={st.pair}>
        <SettingsCard id="sectors" title="Sectors" sub="Sectors on live adverts, most used first." failName="Sectors" load={sectors}>
          {d => <PillList pills={d.pills} label="sector" />}
        </SettingsCard>
        <SettingsCard
          id="tags" title="Job tags" failName="Job tags" load={tags}
          sub={<>{phone ? 'Tags on live adverts' : 'Tags used on live adverts, most used first'}{tagCount !== null && <> · {tagCount} {tagCount === 1 ? 'tag' : 'tags'}</>}.</>}
        >
          {d => <PillList pills={d.pills} label="tag" limit={phone ? TAGS_SHOWN.phone : TAGS_SHOWN.wide} />}
        </SettingsCard>
      </div>
    </div>
  )
}
