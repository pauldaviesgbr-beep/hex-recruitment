'use client'

import { useState, useEffect, useCallback, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useAdminToken } from '@/lib/admin-context'
import AdminTable, { Column, exportToCSV } from '@/components/admin/AdminTable'
import StatsStrip from '@/components/admin/StatsStrip'
import AdminPageHeader from '@/components/admin/AdminPageHeader'
import { roleFromTitle, isTitleTruncated } from '@/lib/jobTitle'
import styles from './page.module.css'

interface Application {
  id: string
  job_id: string
  candidate_id: string
  candidate_name: string
  candidate_email: string
  job_title: string
  company: string
  status: string
  applied_at: string
  cover_letter: string
}

// The Overview's "See the 34 applications" opens this page with
// ?filter=unopened-since-oct. The server answers it with the SAME function as
// the queue and the menu badge (lib/adminMetrics unopenedSinceOct), so the
// three numbers cannot disagree.
const UNOPENED = 'unopened-since-oct'

export default function AdminApplicationsPage() {
  return <Suspense fallback={null}><ApplicationsInner /></Suspense>
}

function ApplicationsInner() {
  const token = useAdminToken()
  const filter = useSearchParams()?.get('filter') === UNOPENED ? UNOPENED : null
  const [applications, setApplications] = useState<Application[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  // null until read: a total shown before the read lands is an invention.
  const [totalCount, setTotalCount] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  // A NUMBER IS A CLAIM — see components/admin/AdminTable.tsx.
  const [tableState, setTableState] = useState<'loading' | 'ok' | 'empty' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const [sortField, setSortField] = useState('applied_at')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [stats, setStats] = useState<{ total: number; pending: number; interview: number; offered: number } | null>(null)

  const fetchData = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setTableState('loading')
    setLoadError('')
    const params = filter
      ? new URLSearchParams({ page: String(page), filter })
      : new URLSearchParams({
          page: String(page),
          search,
          status,
          sort: sortField,
          dir: sortDir,
        })
    try {
      const res = await fetch(`/api/admin/applications?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      // CHECK THE STATUS — a 403 returns valid JSON and `|| []` would turn the
      // refusal into a confident zero.
      if (!res.ok) throw new Error(data.error || 'Failed to load applications')
      setApplications(data.applications || [])
      setTotalPages(data.totalPages || 1)
      setTotalCount(typeof data.total === 'number' ? data.total : null)
      if (data.stats) setStats(data.stats)
      setTableState((data.applications || []).length === 0 ? 'empty' : 'ok')
    } catch (e: any) {
      setApplications([])
      setTotalCount(null)
      // The stat cards make claims too — em-dash, not a stale or zero number.
      setStats(null)
      setLoadError(e.message || 'Failed to load applications')
      setTableState('error')
    } finally {
      setLoading(false)
    }
  }, [token, page, search, status, sortField, sortDir, filter])

  useEffect(() => { fetchData() }, [fetchData])
  useEffect(() => { setPage(1) }, [search, status, filter])

  const handleSort = (field: string) => {
    if (field === sortField) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortField(field)
      setSortDir('asc')
    }
  }

  const columns: Column<Application>[] = [
    { key: 'candidate_name', label: 'Candidate', sortable: false },
    {
      key: 'job_title', label: 'Job', sortable: true,
      // Same `Role – Marketing Phrase` data, same treatment. Full title on
      // hover, since this page has no drawer to show it in.
      render: (val: string) => (
        <span title={isTitleTruncated(val) ? val : undefined}>{roleFromTitle(val)}</span>
      ),
    },
    { key: 'company', label: 'Company', sortable: true },
    {
      key: 'status', label: 'Status', sortable: true,
      render: (val: string) => <span className={`${styles.badge} ${styles[`badge_${val}`] || ''}`}>{val}</span>,
    },
    {
      key: 'applied_at', label: 'Applied', sortable: true,
      render: (val: string) => val ? new Date(val).toLocaleDateString('en-GB') : '—',
    },
  ]

  return (
    <div>
      <AdminPageHeader
        title="Applications"
        action={
          <button className={styles.exportAction} onClick={() => exportToCSV(applications, columns, 'admin-applications')}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export
          </button>
        }
      />

      {/* Rendered in every state, values nullable — an em-dash holds the space
          and states nothing, rather than the strip appearing as the request
          lands and pushing the table down under the reader. */}
      {filter && (
        <div className={styles.filterBanner} data-testid="applications-filter">
          <span><b>Unopened since 1 Oct</b> · test accounts left out · <b data-testid="applications-filter-total">{totalCount === null ? '—' : totalCount}</b> application{totalCount === 1 ? '' : 's'}, oldest first</span>
          <Link href="/admin/applications" className={styles.filterClear}>Show all applications</Link>
        </div>
      )}

      {!filter && <StatsStrip
        tableStatus={tableState}
        stats={[
          { label: 'Total', value: stats ? stats.total : null },
          { label: 'Pending', value: stats ? stats.pending : null },
          { label: 'Interview', value: stats ? stats.interview : null },
          { label: 'Offered', value: stats ? stats.offered : null },
        ]}
      />}

      <AdminTable
        columns={columns}
        data={applications}
        sortField={sortField}
        sortDir={sortDir}
        onSort={handleSort}
        page={page}
        totalPages={totalPages}
        onPageChange={setPage}
        status={tableState}
        query={search}
        filtersActive={(search ? 1 : 0) + (status ? 1 : 0)}
        filterSummary={status ? `Status: ${status.charAt(0).toUpperCase()}${status.slice(1)}` : undefined}
        onClearSearch={() => { setSearch(''); setStatus(''); setPage(1) }}
        onRetry={fetchData}
        errorMessage={loadError || undefined}
        filters={filter ? undefined :
          <select className={styles.select} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="viewed">Viewed</option>
            <option value="shortlisted">Shortlisted</option>
            <option value="interview">Interview</option>
            <option value="offered">Offered</option>
            <option value="rejected">Rejected</option>
            <option value="withdrawn">Withdrawn</option>
          </select>
        }
        entityName="applications"
        emptyTitle={filter ? 'Every application since 1 Oct has been opened.' : 'No applications yet.'}
        emptyBody={filter ? 'Applications appear here when an employer has not opened them. Test accounts are left out.' : 'They appear here as candidates apply to live roles.'}
        searchValue={filter ? undefined : search}
        onSearch={filter ? undefined : setSearch}
        searchPlaceholder="Search by job title or company..."
        loading={loading}
        totalCount={totalCount}
      />
    </div>
  )
}
