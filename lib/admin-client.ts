// Client-safe admin configuration (no server-only imports)
export const ADMIN_EMAILS = ['paul@thrivecareer.co.uk']

// PREVIEW_ADMIN — TEMPORARY, FOR ADMIN ROUND 1 ONLY. REMOVE BEFORE ANY MERGE.
//
// Paul's answer 1 (7 Dec 2026): a second admin address that works ONLY on
// preview deployments, for the Thrive Test Employer account, so the new admin
// pages can be driven without signing in as Paul. It reads an environment
// variable that exists only in Vercel's Preview environment, and it also
// checks the deployment says it is a preview. Production has neither.
//
// It is still full admin over real data while it exists (previews share the
// production database). scripts/prove-no-preview-admin.mjs fails the full
// `npm run verify` until this block and the variable are gone.
const PREVIEW_ADMIN_EMAIL =
  process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview'
    ? (process.env.NEXT_PUBLIC_PREVIEW_ADMIN_EMAIL || '').trim().toLowerCase()
    : ''

export function isAdmin(email: string | undefined | null): boolean {
  if (!email) return false
  const e = email.toLowerCase()
  return ADMIN_EMAILS.includes(e) || (PREVIEW_ADMIN_EMAIL !== '' && e === PREVIEW_ADMIN_EMAIL)
}
