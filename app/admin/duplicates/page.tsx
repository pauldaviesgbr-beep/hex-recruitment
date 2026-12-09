'use client'

import { Suspense } from 'react'
import DuplicatesConsole from '@/components/admin/console/DuplicatesConsole'

// /admin/duplicates on the admin console (round 4, 9 Dec 2026). Suspense
// because the console reads the saved view from the address.
export default function AdminDuplicatesPage() {
  return (
    <Suspense fallback={null}>
      <DuplicatesConsole />
    </Suspense>
  )
}
