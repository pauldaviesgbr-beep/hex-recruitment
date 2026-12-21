import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { safeInternalPath } from '@/lib/safeRedirect'
import { logCallbackCookieNames, logCallbackCodePrefix } from '@/lib/authCallbackDiagnostic'
import { retryContextFrom, retryOffer, exchangeFailedLoginUrl, logRetry } from '@/lib/oauthRetry'
import { parseAttrCookie, attributionColumns } from '@/lib/attribution'
import { geoColumnsFromRequest } from '@/lib/geo'
import { signupPlatformColumns } from '@/lib/signupPlatform'
import { applyDuplicateHold } from '@/lib/applyDuplicateHold'
import { nameFromAuth } from '@/lib/displayName'
import { sendWelcomeEmail } from '@/lib/sendWelcomeEmail'

function getOrigin(req: NextRequest): string {
  const proto = req.headers.get('x-forwarded-proto') || 'https'
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || ''
  if (host) return `${proto}://${host}`
  return new URL(req.url).origin
}

export async function GET(request: NextRequest) {
  // TEMPORARY DIAGNOSTIC — REMOVE WITH lib/authCallbackDiagnostic.ts.
  // First statement so it sees every request, including the error and
  // no-code branches below that return before anything else runs. Names
  // only; it cannot reach a cookie value.
  logCallbackCookieNames(request, 'employee')
  logCallbackCodePrefix(request, 'employee')

  const origin = getOrigin(request)
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const error = searchParams.get('error')
  // Same-origin return path (e.g. a job's apply page) carried from the Google
  // button so an Apply-initiated sign-in lands back on the job, not /dashboard.
  const nextParam = searchParams.get('next')
  const safeNext = safeInternalPath(nextParam)

  if (error) {
    return NextResponse.redirect(`${origin}/login/employee?error=${encodeURIComponent(error)}`)
  }
  if (!code) {
    return NextResponse.redirect(`${origin}/login/employee?error=no-code`)
  }

  const redirectTo = `${origin}${safeNext || '/dashboard'}`
  const response = NextResponse.redirect(redirectTo)

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          response.cookies.set({ name, value, ...options })
        },
        remove(name: string, options: CookieOptions) {
          response.cookies.set({ name, value: '', ...options })
        },
      },
    }
  )

  const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)

  if (exchangeError || !data.session?.user) {
    console.error('[employee-callback] exchange failed', exchangeError?.message)
    // ONE AUTOMATIC RETRY, FOR ONE ERROR CODE, IN THE APP ONLY — lib/oauthRetry.ts.
    // Without an offer this is exactly the URL this branch always sent.
    const retryCtx = retryContextFrom(searchParams)
    const errorCode = (exchangeError as { code?: string } | null)?.code ?? null
    const offer = retryOffer(errorCode, retryCtx)
    if (retryCtx.native === '1') {
      logRetry({
        event: retryCtx.attempt === '2' ? 'outcome' : offer ? 'offered' : 'not-offered',
        route: 'employee', provider: retryCtx.provider, attempt: retryCtx.attempt,
        ...(retryCtx.attempt === '2' ? { result: 'failed' as const } : {}),
        errorCode,
      })
    }
    return NextResponse.redirect(exchangeFailedLoginUrl(origin, 'employee', offer, safeNext))
  }

  // THE OTHER HALF OF THE COUNTER: a retried sign-in that got through.
  if (searchParams.get('attempt') === '2' && searchParams.get('native') === '1') {
    logRetry({ event: 'outcome', route: 'employee', provider: searchParams.get('provider'), attempt: '2', result: 'succeeded' })
  }

  const user = data.session.user
  const existingRole = user.user_metadata?.role as string | undefined

  if (existingRole === 'employee') {
    return response
  }

  if (existingRole && existingRole !== 'employee') {
    return NextResponse.redirect(`${origin}/login/employee?error=wrong-role&have=${existingRole}`)
  }

  // NO NAME IS BETTER THAN AN INVENTED ONE — see lib/displayName.ts.
  // This used to end `|| user.email?.split('@')[0] || 'User'`, which turns an
  // Apple private relay address into a random ten-character "name" and writes
  // it to the profile employers browse.
  const displayName = nameFromAuth(user)

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  )

  await admin.auth.admin.updateUserById(user.id, {
    user_metadata: { ...user.user_metadata, role: 'employee', full_name: displayName },
  })

  // This upsert runs on EVERY OAuth login, not just the first, so anything
  // defaulted here has to be insert-only — otherwise a candidate who hid
  // themselves would be made visible again the next time they signed in.
  const { data: existingProfile } = await admin
    .from('candidate_profiles')
    .select('user_id, job_title, job_sector, preferred_areas')
    .eq('user_id', user.id)
    .maybeSingle()

  // WHERE THEY CAME FROM, AND WHERE FROM. This route was the hole: it is the
  // GOOGLE and LINKEDIN path, it creates the candidate profile, and it wrote
  // neither attribution nor country — so every OAuth signup landed with both
  // null while the email/magic-link path (lib/authCallback.ts) recorded them
  // correctly. Found on 18 Aug when the first signup after the country deploy
  // came in via Google with no country.
  //
  // Header first, cookie as the fallback: this runs on the server and the edge
  // has already resolved the country, but /auth/callback/* is excluded from
  // middleware so the cookie may be the only carrier on this request.
  //
  // The TIMEZONE comes off the cookie only — there is no header for it and no
  // browser on this request. It is set by FirstTouchCapture on the first page
  // they ever loaded, so it is present whenever they reached us through the
  // site and absent when they were deep-linked straight into an OAuth flow.
  const attr = parseAttrCookie(request.headers.get('cookie'))
  const geo = geoColumnsFromRequest(request.headers)
  // APP OR WEBSITE. The in-app return URL carries native=1 (set from the
  // native bridge, so every shipped build has it); newer builds' user agent
  // also carries ThriveApp. Either means the app. See lib/signupPlatform.
  const platform = signupPlatformColumns({
    userAgent: request.headers.get('user-agent'),
    nativeHint: searchParams.get('native') === '1',
  })

  // INSERT-ONLY, like is_discoverable above and for the same reason: this
  // upsert runs on EVERY OAuth login. Writing attribution on each one would
  // overwrite the channel that originally found them with wherever they
  // happened to be today, and first-touch is the whole point of attribution.
  const firstTouchCols = existingProfile
    ? {}
    : {
        is_discoverable: true,
        ...(attr ? attributionColumns(attr) : {}),
        ...geo,
        ...platform,
      }

  await admin.from('candidate_profiles').upsert(
    {
      user_id: user.id,
      full_name: displayName,
      email: user.email || '',
      // New candidates are discoverable by default, and are told so on the
      // welcome screen they land on next.
      ...firstTouchCols,
    },
    { onConflict: 'user_id', ignoreDuplicates: false }
  )

  // FIRST INSERT ONLY — this upsert runs on every OAuth login, so the hold has
  // to gate on the same existingProfile the is_discoverable default gates on.
  if (!existingProfile) await applyDuplicateHold(admin, user.id, displayName)

  // AWAITED, IDENTIFIED AS INTERNAL, AND LOUD ON FAILURE. This was a
  // fire-and-forget fetch with .catch(() => {}) — racing a serverless freeze
  // and sharing a five-per-minute rate-limit bucket with every other
  // server-sent email, so it was dropped more often than it landed.
  //
  // DELIBERATELY NOT GATED on !existingProfile, even though it runs on every
  // OAuth sign-in: /api/email/send now refuses a second welcome for an
  // address that already has one, so a returning candidate cannot be greeted
  // twice. Idempotency at the one route, not three copies of a condition.
  await sendWelcomeEmail({
    origin,
    role: 'employee',
    email: user.email,
    displayName,
  })

  // Brand-new candidate → the three-field welcome step, then straight into
  // jobs. This is the whole point of the change: OAuth used to create an empty
  // profile row and drop the candidate on a dashboard with nothing to act on.
  // Returning candidates never see it (they exit at the existingRole check
  // above), and an apply-gate return path is carried through so finishing the
  // step still lands them on the job they came for.
  if (!existingProfile) {
    const welcome = `${origin}/welcome${safeNext ? `?next=${encodeURIComponent(safeNext)}` : ''}`
    const welcomeResponse = NextResponse.redirect(welcome)
    // Carry the session cookies set during the code exchange.
    for (const cookie of response.cookies.getAll()) welcomeResponse.cookies.set(cookie)
    return welcomeResponse
  }

  return response
}
