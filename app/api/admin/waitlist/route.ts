import { NextResponse } from 'next/server'
import { verifyAdmin, createAdminClient } from '@/lib/admin'
import { EMPLOYER_COHORT_CAP } from '@/lib/constants/cohort'

// Admin queries live data — must not be statically prerendered.
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const { authorized } = await verifyAdmin(req)
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  }

  const supabase = createAdminClient()

  const [waitlistResult, spotsResult] = await Promise.all([
    supabase
      .from('waitlist')
      .select('id, name, company, email, type, created_at')
      .order('created_at', { ascending: false }),
    // ONE RULE FOR FOUNDING SEATS (7 Dec 2026): approved employers, test
    // accounts left out. The same count_founding_spots_claimed() the public
    // homepage and the Overview tile read. This used to count free
    // subscription rows, test accounts included, and said 13 where Overview said 11.
    supabase.rpc('count_founding_spots_claimed'),
  ])

  if (waitlistResult.error) {
    return NextResponse.json({ error: 'Failed to fetch waitlist' }, { status: 500 })
  }

  if (spotsResult.error) {
    return NextResponse.json({ error: 'Failed to count founding seats' }, { status: 500 })
  }
  const freeSpotsClaimed = Number(spotsResult.data) || 0

  return NextResponse.json({
    entries: waitlistResult.data || [],
    freeSpotsClaimed,
    spotsRemaining: Math.max(0, EMPLOYER_COHORT_CAP - freeSpotsClaimed),
  })
}
