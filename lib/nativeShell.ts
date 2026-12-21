/**
 * ARE WE INSIDE THE iOS SHELL? — the one definition, for every caller.
 *
 * It lived in lib/nativeOAuth, which is a 'use client' module that dynamically
 * imports the Capacitor plugins. lib/cookies needs the same answer, and
 * lib/cookies is also imported by middleware at the edge — so the question
 * moved here, into a module with no imports at all, and nativeOAuth re-exports
 * it. One definition; two callers cannot drift.
 *
 * WHY THE NATIVE BRIDGE AND NOT THE USER AGENT. Capacitor's native code
 * injects `window.Capacitor` into the webview before any page script runs, so
 * it is present in every build that has ever shipped. The `ThriveApp`
 * user-agent marker is not: it was added to capacitor.config AFTER build 10,
 * so older builds lack it (build 42, version 1.1, carries it — observed in
 * the logs on 21 Dec 2026). And a user agent is a claim anybody can type.
 * The server-side reader of the marker is lib/signupPlatform, a label only.
 *
 * Deliberately a `window` property read and NOT an import of
 * @capacitor/core, so the web bundle does not carry the runtime.
 *
 * Browser only. On the server it answers false, which is why nothing on the
 * server keys on it — the edge's own gate is "no consent cookie, no optional
 * cookie", and the app never records a consent.
 */
export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  try {
    return Boolean(cap?.isNativePlatform?.())
  } catch {
    return false
  }
}

/**
 * TELL THE APP SOMETHING. The iOS shell registers a `thrive` message handler
 * (ThriveBridgeViewController). Used by the native sign-in sheet to hear how a
 * sign-in it started on this page ended. In a browser there is no handler and
 * this does nothing. Never pass a token or a password through it.
 */
export function postToApp(message: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  try {
    const w = window as unknown as { webkit?: { messageHandlers?: { thrive?: { postMessage: (m: unknown) => void } } } }
    w.webkit?.messageHandlers?.thrive?.postMessage(message)
  } catch {
    // No app, or the handler is gone. Nothing to do.
  }
}
