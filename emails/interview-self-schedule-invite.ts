import { emailLayout, ctaButton } from './layout'

// THE SELF-SCHEDULE INVITE (12 Dec 2026). An employer has asked the candidate
// to pick their own interview time; this email carries the link to the booking
// page.
//
// It was missing for eight months. The feature landed on 19 Apr 2026 asking the
// browser-facing send route for a type that route never had, so every invite
// answered 400 and no candidate ever got one. It is now sent ONLY from
// /api/notifications/notify, inside the self-scheduling event: that route has
// checked the caller is the employer (or a permitted team member), and the
// recipient and the link come from the interview row and its own scheduling
// token. Nothing in this email comes from the browser.
//
// NOTHING HERE MAY SAY OR IMPLY THAT A TIME IS BOOKED. No time exists yet: the
// interview row has a null date and time until the candidate chooses one.

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function interviewSelfScheduleInviteEmail(args: {
  firstName: string | null
  companyName: string
  jobTitle: string
  bookingUrl: string
}): { subject: string; html: string } {
  const company = esc(args.companyName)
  const role = esc(args.jobTitle)
  const subject = `Pick a time for your interview with ${args.companyName}`
  const greeting = args.firstName ? `Hi ${esc(args.firstName)},` : 'Hi,'

  const html = emailLayout(esc(subject), `
    <h1 style="margin:0 0 16px;font-size:22px;font-weight:700;color:#1e293b;">Pick a time for your interview</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#475569;line-height:1.6;">${greeting}</p>
    <p style="margin:0 0 16px;font-size:15px;color:#475569;line-height:1.6;">
      <strong>${company}</strong> would like to interview you for the <strong>${role}</strong> role, and has asked you to choose the time.
    </p>
    ${ctaButton('Choose a time', args.bookingUrl)}
    <p style="margin:24px 0 0;font-size:14px;color:#94a3b8;line-height:1.6;">
      Nothing is booked until you choose a time. If the link doesn't open, you'll also find it in your Thrive messages.
    </p>
  `, esc(`${args.companyName} has asked you to choose a time to interview for ${args.jobTitle}.`))

  return { subject, html }
}
