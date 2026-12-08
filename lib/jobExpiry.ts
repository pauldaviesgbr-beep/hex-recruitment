/**
 * ADVERTS NEVER EXPIRE (Paul, 24 Aug 2026; the timer switched off 8 Dec 2026).
 *
 * This file used to hold the 60-day constant shared by two readers: the
 * /api/cron/job-expiry route, which closed employer-posted adverts at that age
 * and emailed the employer, and lib/jobPostingLd, which published the same
 * date to Google as validThrough.
 *
 * THE TWO HAD TO GO OFF TOGETHER, and that is why this file still exists. With
 * the cron gone, a validThrough would tell Google a listing expires on a date
 * nothing acts on, and Google stops showing a posting after validThrough, so
 * it would REMOVE OUR OWN LIVE ADVERTS from the results while they are still
 * on the board. So no advert has an honest expiry any more, and validThroughIso
 * returns null for every row.
 *
 * An advert leaves the board only when its source drops it (the Goldenkeys
 * reconcile) or someone archives it.
 */

/** Does this job expire on our clock? Never, for any advert. */
export function hasHonestExpiry(_isRecruiterPosting: boolean | null | undefined): boolean {
  return false
}

/** ISO 8601, as Google expects. Always null: no advert expires. */
export function validThroughIso(
  _postedAt: string | null,
  _isRecruiterPosting: boolean | null | undefined,
): string | null {
  return null
}
