'use client'

import { Suspense } from 'react'
import UsersConsole from '@/components/admin/console/UsersConsole'

// ONE CONSOLE FOR /admin/users AND /admin/users/<id>. The list lives in the
// layout so opening the person panel never reloads it; the two pages render
// nothing. Suspense because the console reads the address (useSearchParams).
export default function UsersLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <UsersConsole />
      {children}
    </Suspense>
  )
}
