import { NextRequest, NextResponse } from 'next/server'

// ADVERTS NEVER EXPIRE. THIS ROUTE DOES NOTHING, ON PURPOSE.
//
// Paul's rule (24 Aug 2026, confirmed 8 Dec 2026, admin round 2, Q1): nothing
// leaves the board on a timer. An advert leaves only when its source drops it
// or someone archives it.
//
// Until 8 Dec 2026 this ran daily at 10:00 UTC and closed every EMPLOYER-POSTED
// advert 60 days after posted_at, set status 'expired', emailed the employer
// and sent them a notification. It fired once: Collins King's own
// "Head Chef Events" on 20 Oct 2026, and an email went out two seconds later.
// That row stays as it is ('expired'); the admin console shows it as Archived,
// "Expired (old 60-day timer)".
//
// The schedule is gone from vercel.json. This route is kept as a no-op rather
// than deleted so that anything still calling it (an old deployment's cron, a
// person) gets a clear answer instead of a 404 that reads like a broken route.
// It reads nothing and writes nothing. The constant it used to read
// (lib/jobExpiry.ts) now says no advert has an expiry, so Google is no longer
// told a date we would not act on.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json({ ok: true, expired: 0, disabled: 'Adverts never expire (8 Dec 2026). This route does nothing.' })
}
