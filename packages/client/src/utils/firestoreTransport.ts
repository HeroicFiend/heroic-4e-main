/**
 * Which Firestore network transport a browser gets.
 *
 * WebKit-only browsers (Safari everywhere, and EVERY browser on iPad/iPhone —
 * Chrome and Firefox on iOS are WebKit underneath) could lose the default
 * streaming WebChannel a few seconds after a page load: the first reads
 * answered, every later read hung until the stream was restarted — which a
 * sign-out/in (credential change) or an app switch (visibilitychange skips the
 * stream backoff) did. A DM on an iPad typed /dm-tools/encounter-tracker and
 * then found /characters and My Content empty for the rest of the session.
 * Playwright's WebKit reproduces the stall; forcing long polling makes every
 * read answer. Chromium and Firefox desktop keep the default streaming path.
 */
export function isWebKitOnlyBrowser(userAgent: string, maxTouchPoints = 0): boolean {
  if (!/AppleWebKit\//.test(userAgent)) return false;
  // Blink browsers carry AppleWebKit in their UA too; they name themselves.
  // (iOS Chrome says CriOS/, iOS Firefox FxiOS/, iOS Edge EdgiOS/ — all WebKit.)
  if (/(?:Chrome|Chromium|Edg|OPR|SamsungBrowser)\//.test(userAgent)) return false;
  if (/(?:iPhone|iPad|iPod)/.test(userAgent)) return true;
  // iPadOS asks for the desktop site and reports "Macintosh"; touch points give it away.
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return true;
  return /Safari\//.test(userAgent) || /Version\//.test(userAgent);
}

export function firestoreTransportSettings(userAgent: string, maxTouchPoints = 0): { experimentalForceLongPolling?: true } {
  return isWebKitOnlyBrowser(userAgent, maxTouchPoints) ? { experimentalForceLongPolling: true } : {};
}
