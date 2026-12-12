import { supabase } from './supabase'

/*
  The ONE client path for creating an in-app notification.

  Every notification used to be a browser-side .from('notifications').insert()
  — 22 of them — under a policy that let any signed-in account write any text
  to any user's bell and lock screen. They all now go through
  /api/notifications/notify, which authorises each event against the
  application it is about and composes the text server-side. The database
  INSERT policy is gone, so a direct client insert does not work at all: if a
  new feature needs a notification, it needs an event in the route, not a new
  insert.

  Fire-and-forget by design, matching every call site it replaced: a
  notification failure must never break the action it decorates. Failures are
  logged to the console and swallowed.

  It RETURNS the route's answer (or null when there was no session or the
  request itself failed), so a caller that needs to know can ask. One does:
  the self-schedule invite's EMAIL is sent by the route inside that event, and
  the employer's toast reads `email` from here to say whether the link went.
  Every other caller ignores the value, exactly as before.
*/

export type NotifyResult = { ok: boolean; email?: 'sent' | 'failed' | 'skipped' }

type NotifyParams = {
  applicationId?: string
  jobId?: string
  interviewId?: string
  applicationIds?: string[]
  conversationId?: string
  extra?: Record<string, string | boolean>
}

export async function notify(event: string, params: NotifyParams): Promise<NotifyResult | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return null
    const res = await fetch('/api/notifications/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ event, ...params }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      console.warn(`[notify] ${event} refused:`, res.status, body?.reason || body?.error || '')
    }
    const email = body?.email === 'sent' || body?.email === 'failed' || body?.email === 'skipped' ? body.email : undefined
    return { ok: res.ok, ...(email ? { email } : {}) }
  } catch (e) {
    console.warn(`[notify] ${event} failed:`, e)
    return null
  }
}
