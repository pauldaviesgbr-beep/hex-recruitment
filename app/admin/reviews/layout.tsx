'use client'

import { Suspense } from 'react'
import ReviewsConsole from '@/components/admin/console/ReviewsConsole'

// ONE CONSOLE FOR /admin/reviews AND /admin/reviews/<id> (admin round 6).
// The list lives in the layout so opening the review panel never reloads it;
// the two pages render nothing. Suspense because the console reads the address.
export default function ReviewsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ReviewsConsole />
      {children}
    </Suspense>
  )
}
