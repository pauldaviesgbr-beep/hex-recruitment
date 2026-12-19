import { emailLayout, ctaButton, BASE_URL } from './layout'

// "Thrive is now on iPhone and iPad" — a one-off email to existing candidates.
//
// EVERY CLAIM IS ABOUT SOMETHING THE APP DOES TODAY (read from the Swift
// screens, 18 Dec 2026): browse and search jobs, jobs picked for you, save
// jobs, apply, track applications, shifts, notifications. Nothing about what
// is coming next, and no number that is not computed at send time.
//
// IPHONE ONLY, UK ONLY, AND THE EMAIL SAYS SO. Somebody on Android must not be
// left thinking they are missing out on something they cannot get — the
// website does all of this, so they get a link to it.

export const APP_STORE_URL = 'https://apps.apple.com/gb/app/thrive-hospitality-jobs/id6805802815'

export interface AppLaunchParams {
  candidateName: string | null
  /** Live roles on the board, counted at send time. Null drops the claim. */
  liveRoles: number | null
  unsubscribeUrl: string
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function appLaunchEmail(params: AppLaunchParams): { subject: string; html: string; preheader: string } {
  const firstName = esc((params.candidateName || '').trim().split(/\s+/)[0] || 'there')
  const subject = 'Thrive is now on iPhone and iPad'
  const preheader = 'Search, save and apply for hospitality jobs in the Thrive app.'
  const webUrl = `${BASE_URL}/jobs?ref=email-app`
  const roles = params.liveRoles && params.liveRoles > 0
    ? `${params.liveRoles} live hospitality roles`
    : 'live hospitality roles'

  const li = (t: string) =>
    `<li style="margin:0 0 8px;font-size:15px;line-height:1.5;color:#334155;">${t}</li>`

  const body = `
    <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:800;color:#0f172a;">Thrive is now on iPhone and iPad</h1>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">Hi ${firstName},</p>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">
      You can now use Thrive as an app on iPhone and iPad. Sign in with the same account and everything is already there.
    </p>
    <ul style="margin:0 0 6px;padding-left:20px;">
      ${li(`Search ${roles}`)}
      ${li('See jobs picked for you')}
      ${li('Save jobs and apply in a minute')}
      ${li('Keep track of your applications')}
      ${li('Find short-notice and temp shifts')}
      ${li('Get a notification when there is news on an application')}
    </ul>
    ${ctaButton('Download on the App Store', APP_STORE_URL)}
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#64748b;text-align:center;">
      Free to download. Available in the UK.
    </p>
    <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#64748b;">
      Not on iPhone or iPad? Everything works on the website too:
      <a href="${webUrl}" style="color:#0f172a;font-weight:600;">browse jobs on Thrive</a>.
    </p>
    <p style="margin:22px 0 0;font-size:12px;line-height:1.6;color:#94a3b8;">
      You're getting this because you have a Thrive account.
      <a href="${params.unsubscribeUrl}" style="color:#64748b;text-decoration:underline;">Stop job emails like this</a>
      (one click, no login needed), or
      <a href="${BASE_URL}/settings/notifications" style="color:#64748b;text-decoration:underline;">change what we send</a>.
    </p>
  `

  return { subject, html: emailLayout(subject, body, preheader), preheader }
}
