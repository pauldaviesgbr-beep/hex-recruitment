'use client'

import { Suspense } from 'react'
import MessagesConsole from '@/components/admin/console/MessagesConsole'

// ONE CONSOLE FOR /admin/messages AND /admin/messages/<id> (admin round 5).
// The list lives in the layout so opening the conversation panel never reloads
// it; the two pages render nothing. Suspense because the console reads the
// address.
export default function MessagesLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <MessagesConsole />
      {children}
    </Suspense>
  )
}
