/**
 * WHERE A CANDIDATE CREATED THEIR ACCOUNT: THE iOS APP, OR THE WEBSITE.
 *
 * Written to candidate_profiles.signup_platform on the row's FIRST insert
 * only, by every path that creates a candidate row from a request. Read by
 * the admin Users console ("Came from").
 *
 * WHY IT IS NEEDED AT ALL. The app's sign-in buttons do not sign anybody in
 * themselves: they run the website's own flow in a sheet over the app
 * (ios/App/App/ThriveSignIn.swift). So an Apple, Google, LinkedIn or email
 * account made in the app is the same kind of account as one made on the
 * website, and nothing about the account says which it was. Until this
 * column, the only record was Supabase's request logs, which expire.
 *
 * TWO SIGNALS, EITHER IS ENOUGH FOR 'app':
 *   - the user agent carries "ThriveApp", which capacitor.config appends to
 *     the app's web view. Server-side, so it needs nothing from the page.
 *   - the page says it is inside the shell (lib/nativeShell isNativeApp, the
 *     native bridge), passed as a hint: `native=1` on the in-app OAuth return
 *     URL, or `nativeApp: true` in the /api/profile/create body. The bridge
 *     exists in every build that ever shipped; the user-agent marker only in
 *     builds made after it was added. The hint covers the older ones.
 *
 * NULL, NEVER A GUESS, when there is no user agent at all: that is a script
 * or local tooling, not a person on the website.
 *
 * THIS IS A LABEL, NOT A SECURITY FACT. A user agent is a claim anybody can
 * type. Nothing may gate on it.
 */

export const APP_USER_AGENT_MARKER = 'ThriveApp'

export type SignupPlatform = 'app' | 'web'

export function signupPlatform(input: {
  userAgent: string | null | undefined
  nativeHint?: boolean
}): SignupPlatform | null {
  if (input.nativeHint) return 'app'
  const ua = input.userAgent
  if (!ua) return null
  return ua.includes(APP_USER_AGENT_MARKER) ? 'app' : 'web'
}

/** The column patch for a first insert. EMPTY when we have nothing, so a
 *  spread can never write an explicit null over a real value (the same rule
 *  as countryColumns and attributionColumns). */
export function signupPlatformColumns(input: {
  userAgent: string | null | undefined
  nativeHint?: boolean
}): { signup_platform?: SignupPlatform } {
  const p = signupPlatform(input)
  return p ? { signup_platform: p } : {}
}

/** Read back from a row: anything that is not one of the two values is
 *  treated as not recorded rather than passed through. */
export function asSignupPlatform(v: unknown): SignupPlatform | null {
  return v === 'app' || v === 'web' ? v : null
}

/** Short, for a table cell beside the sign-in method ("Apple · App"). */
export function signupPlatformLabel(p: SignupPlatform | null): string | null {
  if (p === 'app') return 'App'
  if (p === 'web') return 'Website'
  return null
}
