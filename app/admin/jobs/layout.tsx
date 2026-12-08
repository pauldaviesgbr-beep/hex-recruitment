'use client'

import { Suspense } from 'react'
import JobsConsole from '@/components/admin/console/JobsConsole'

// ONE CONSOLE FOR /admin/jobs AND /admin/jobs/<id> (admin round 2). The list
// lives in the layout so opening the advert panel never reloads it; the two
// pages render nothing. Suspense because the console reads the address.
export default function JobsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <JobsConsole />
      {children}
    </Suspense>
  )
}
