'use client'

import { Suspense } from 'react'
import DeliveryConsole from '@/components/admin/console/DeliveryConsole'

// ONE CONSOLE FOR /admin/delivery AND /admin/delivery/<id> (admin round 7).
// The list lives in the layout so opening a send never reloads it; the two
// pages render nothing. Suspense because the console reads the address.
// /admin/emails redirects here, query string kept (next.config.js).
export default function DeliveryLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <DeliveryConsole />
      {children}
    </Suspense>
  )
}
