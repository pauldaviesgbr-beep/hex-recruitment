'use client'

import { Suspense } from 'react'
import WaitlistConsole from '@/components/admin/console/WaitlistConsole'

// ONE CONSOLE FOR /admin/waitlist AND /admin/waitlist/<id> (admin round 8).
// The list lives in the layout so opening a row never reloads it; the two
// pages render nothing. Suspense because the console reads the address.
export default function WaitlistLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <WaitlistConsole />
      {children}
    </Suspense>
  )
}
