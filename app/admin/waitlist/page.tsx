'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useAdminToken } from '@/lib/admin-context'
import AdminTable, { Column, exportToCSV } from '@/components/admin/AdminTable'
import StatsStrip from '@/components/admin/StatsStrip'
import AdminPageHeader from '@/components/admin/AdminPageHeader'
import styles from './page.module.css'

interface WaitlistEntry {
  id: string
  name: string | null
  company: string | null
  email: string
  type: string
  created_at: string
}

function formatRelativeTime(dateStr: string): string {
  const now = Date.now()
  const date = new Date(dateStr).getTime()
  const diffMs = now - date
  const diffMin = Math.floor(diffMs / 60000)
  const diffHr = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  if (diffHr < 24) return `${diffHr}h ago`
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`
  return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function AdminWaitlistPage() {
  const token = useAdminToken()
  const [entries, setEntries] = useState<WaitlistEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  // null until read: a seat count shown before the read lands is an invention.
  const [freeSpotsClaimed, setFreeSpotsClaimed] = useState<number | null>(null)
  const [spotsRemaining, setSpotsRemaining] = useState<number | null>(null)
  // A NUMBER IS A CLAIM — see components/admin/AdminTable.tsx. This page is
  // the one where the old code was WORST: a failed request fell through both
  // `if` arms in silence, leaving entries [], and rendered "0 results" with
  // "100 spots remaining" beside it. Both numbers were inventions.
  const [tableState, setTableState] = useState<'loading' | 'ok' | 'empty' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')

  const fetchData = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setTableState('loading')
    setLoadError('')
    try {
      const res = await fetch('/api/admin/waitlist', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      // CHECK THE STATUS — a 403 returns valid JSON, and the shape check below
      // would simply not match it, which is indistinguishable from an empty
      // waitlist.
      if (!res.ok) throw new Error(data.error || 'Failed to load the waitlist')
      let loaded: WaitlistEntry[]
      if (data.entries && Array.isArray(data.entries)) {
        loaded = data.entries
        setFreeSpotsClaimed(typeof data.freeSpotsClaimed === 'number' ? data.freeSpotsClaimed : null)
        setSpotsRemaining(typeof data.spotsRemaining === 'number' ? data.spotsRemaining : null)
      } else if (Array.isArray(data)) {
        loaded = data
      } else {
        // A 200 whose body is neither shape is not an empty waitlist — it is a
        // response we do not understand, and saying "nobody is waiting" about
        // it is the same false claim by a different route.
        throw new Error('The waitlist response was not in a shape this page can read')
      }
      setEntries(loaded)
      setTableState(loaded.length === 0 ? 'empty' : 'ok')
    } catch (e: any) {
      setEntries([])
      setFreeSpotsClaimed(null)
      setSpotsRemaining(null)
      setLoadError(e.message || 'Failed to load the waitlist')
      setTableState('error')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { fetchData() }, [fetchData])

  // DERIVED FROM `entries`, WHICH IS [] BEFORE THE REQUEST LANDS AND [] AFTER
  // IT FAILS — so a bare `entries.length` states "0 signups" in both. Null in
  // any state where the number was not actually read.
  const stats = useMemo(() => {
    if (tableState === 'loading' || tableState === 'error') return null
    const total = entries.length
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
    const thisWeek = entries.filter(e => new Date(e.created_at).getTime() >= weekAgo).length
    return { total, thisWeek }
  }, [entries, tableState])

  const filtered = useMemo(() => {
    if (!search) return entries
    const q = search.toLowerCase()
    return entries.filter(e =>
      (e.name || '').toLowerCase().includes(q) ||
      (e.company || '').toLowerCase().includes(q) ||
      e.email.toLowerCase().includes(q)
    )
  }, [entries, search])

  const columns: Column<WaitlistEntry>[] = [
    {
      key: 'name',
      label: 'Name',
      sortable: true,
      render: (_, row) => row.name || '—',
    },
    {
      key: 'company',
      label: 'Company',
      sortable: true,
      render: (_, row) => row.company || '—',
    },
    {
      key: 'email',
      label: 'Email',
      sortable: true,
      render: (_, row) => (
        <a href={`mailto:${row.email}`} style={{ color: '#0f172a', textDecoration: 'underline' }}>
          {row.email}
        </a>
      ),
    },
    {
      key: 'created_at',
      label: 'Joined',
      sortable: true,
      render: (_, row) => formatRelativeTime(row.created_at),
    },
  ]

  return (
    <div>
      <AdminPageHeader
        title="Waitlist"
        action={
          <button className={styles.exportAction} onClick={() => exportToCSV(entries, columns, 'waitlist')}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export
          </button>
        }
      />

      <StatsStrip
        tableStatus={tableState === 'ok' && filtered.length === 0 ? 'empty' : tableState}
        stats={[
          { label: 'Waitlist Signups', value: stats ? stats.total : null },
          { label: 'Free Spots Claimed', value: freeSpotsClaimed },
          { label: 'Spots Remaining', value: spotsRemaining },
        ]}
      />

      <AdminTable
        columns={columns}
        data={filtered}
        searchValue={search}
        onSearch={setSearch}
        searchPlaceholder="Search by name, company or email..."
        loading={loading}
        /* The count is about the FILTERED view when nothing matched — the
           table needs the unfiltered total to say "0 of 34", so pass the
           whole-list length in that one state. */
        totalCount={tableState === 'error' ? null : (search && filtered.length === 0 ? entries.length : filtered.length)}
        status={tableState === 'ok' && filtered.length === 0 ? 'empty' : tableState}
        query={search}
        filtersActive={search ? 1 : 0}
        onClearSearch={() => setSearch('')}
        onRetry={fetchData}
        errorMessage={loadError || undefined}
        entityName="waitlist entries"
        emptyTitle="Nobody on the waitlist."
        emptyBody="Sign-ups appear here when the founding seats run out."
        page={1}
        totalPages={1}
        onPageChange={() => {}}
      />
    </div>
  )
}
