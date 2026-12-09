'use client'

import { Suspense } from 'react'
import ApplicationsConsole from '@/components/admin/console/ApplicationsConsole'

// ONE CONSOLE FOR /admin/applications AND /admin/applications/<id> (admin
// round 3). The list lives in the layout so opening the application panel
// never reloads it; the two pages render nothing. Suspense because the
// console reads the address.
export default function ApplicationsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ApplicationsConsole />
      {children}
    </Suspense>
  )
}
