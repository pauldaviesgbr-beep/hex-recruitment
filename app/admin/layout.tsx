'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { isAdmin } from '@/lib/admin-client'
import { AdminContext } from '@/lib/admin-context'
import AdminShell from '@/components/admin/console/AdminShell'
import styles from './layout.module.css'

// THE ADMIN GATE, THEN THE SHELL (admin round 1, 7 Dec 2026).
//
// The gate is unchanged in substance: a session whose email isAdmin() accepts.
// isAdmin() is the one rule (lib/admin-client.ts) — this used to read
// ADMIN_EMAILS directly, a second copy of the same check. Every API route
// re-checks with verifyAdmin(), so this gate is the door, not the lock.
//
// The menu, top bar, drawer, ⌘K and shortcuts live in AdminShell. The
// Duplicates count that used to be fetched here now comes from the
// Overview's badges section, test accounts left out.

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [authorized, setAuthorized] = useState(false)
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [who, setWho] = useState<{ name: string | null; email: string }>({ name: null, email: '' })
  const [error, setError] = useState<string | null>(null)
  const didCheck = useRef(false)

  const runCheck = () => {
    didCheck.current = false
    setLoading(true)
    setError(null)
    setAuthorized(false)
    setAccessToken(null)
  }

  useEffect(() => {
    if (didCheck.current) return
    didCheck.current = true

    const timeout = setTimeout(() => {
      if (!authorized) {
        setError('Verification timed out. The session check took too long.')
        setLoading(false)
      }
    }, 5000)

    const checkAdmin = async () => {
      try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (sessionError) {
          clearTimeout(timeout)
          setError(`Session error: ${sessionError.message}`)
          setLoading(false)
          return
        }
        if (!session) {
          clearTimeout(timeout)
          setError('You must be logged in as an admin to access this page.')
          setLoading(false)
          return
        }
        const email = session.user.email?.toLowerCase() || ''
        if (!isAdmin(email)) {
          clearTimeout(timeout)
          setError('Your account does not have admin access.')
          setLoading(false)
          return
        }
        clearTimeout(timeout)
        const meta = session.user.user_metadata || {}
        setWho({ name: (meta.full_name as string) || (meta.name as string) || null, email })
        setAccessToken(session.access_token)
        setAuthorized(true)
        setLoading(false)
      } catch (err: any) {
        clearTimeout(timeout)
        setError(`Auth check failed: ${err.message || 'Unknown error'}`)
        setLoading(false)
      }
    }

    checkAdmin()
    return () => clearTimeout(timeout)
  }, [authorized])

  if (loading) {
    return (
      <div className={styles.loadingScreen}>
        <div className={styles.loadingSpinner} />
        <p>Checking admin access…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className={styles.loadingScreen}>
        <p className={styles.gateError}>{error}</p>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button type="button" className={styles.gateBtnPrimary} onClick={runCheck}>Retry</button>
          <button type="button" className={styles.gateBtn} onClick={() => router.push('/login')}>Go to login</button>
        </div>
      </div>
    )
  }

  if (!authorized) return null

  return (
    <AdminContext.Provider value={{ accessToken }}>
      <AdminShell name={who.name} email={who.email}>{children}</AdminShell>
    </AdminContext.Provider>
  )
}
