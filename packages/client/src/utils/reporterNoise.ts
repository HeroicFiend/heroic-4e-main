/**
 * Error-reporter noise that is provably not ours (O-OPS, Nov 3 2026 — the 30-day review of error_reports:
 * 161 prod reports in 36 clusters, Oct 4 – Nov 3). main.ts reportError drops what this says is noise before it
 * spends a report slot. Every signature here cites its counts; anything that COULD come from our code stays a
 * report (the DOM "e is null" family, "Failed to fetch", chunk failures). 0.8.351 adds Firebase Auth's internal
 * assertion (decision 22); chunk failures from automated loads are gated in utils/chunkReportGate.ts.
 *
 * The older filters (AbortError, auth/network-request-failed, installations/app-offline, standardSelectors,
 * `chrome`) stay where they are in main.ts.
 */

/** A browser extension's own script URL in a stack frame. */
const EXTENSION_FRAME = /(?:chrome|moz|safari|safari-web|ms-browser)-extension:\/\//;

/**
 * True when the stack runs through an extension's script and through nothing of this site — the extension threw,
 * not us. "Cannot read properties of undefined (reading 'M_ID')": 3 reports (Oct 8, Oct 18, Nov 2 — /sheet and
 * /character), every frame in chrome-extension://…/executors/200.js. A stack that ALSO names one of our
 * frames (/assets/…, /src/…, this origin) is kept: an extension may be calling into us.
 */
export function isExtensionOnlyStack(stack: string | null | undefined, origin = ''): boolean {
  if (!stack || !EXTENSION_FRAME.test(stack)) return false;
  if (origin && stack.includes(origin)) return false;
  return !/\/assets\/[^\s)]+\.js|\/src\/[^\s)]+\.(?:ts|vue|js)/.test(stack);
}

/** Messages raised by extensions' content scripts or by the browser itself, never by our code. */
const NOISE_MESSAGES: ReadonlyArray<RegExp> = [
  // iOS Safari content scripts: "TypeError: undefined is not an object (evaluating 'contentScriptData.init_ts')"
  // — 2 reports (Oct 28, /builder, iOS 18.7, no stack); `contentScriptData` is in neither our source nor the bundle.
  /contentScriptData/,
  // A Safari extension's message store: "Error: Key not found: tabId" — 1 report (Oct 16, /entry, Safari 26.5, no
  // stack); the page has no notion of a tab id (no `tabId` in our source or bundle).
  /^(?:Error: )?Key not found: tabId$/,
  // The person cleared the site's data in Safari while the tab was open: "Database deleted by request of the user"
  // — 1 report (Oct 22, iOS); the IndexedDB under Firestore's cache vanished. Nothing to fix on our side; the next
  // load starts clean.
  /Database deleted by request of the user/,
  // 0.8.351 (decision 22): Firebase Auth's own invariant check, "INTERNAL ASSERTION FAILED: Pending promise was never
  // set" — 2 reports in the Nov 3 30-day review, on our sign-in path but raised inside the SDK's popup/redirect
  // bookkeeping; nothing in our code can set or clear that promise, and the sign-in retries cleanly. Matched on
  // Firebase's own prefix only: an assertion of ours would not say "INTERNAL ASSERTION FAILED".
  /^(?:(?:Error|FirebaseError): )?(?:Firebase: )?INTERNAL ASSERTION FAILED\b/,
  // lane V (telemetry, Nov 22): the DuckDuckGo browser's own injected scripts on iOS, "Error: invalid origin" — 1
  // report (/entry/:id, DuckDuckGo/7 on iOS 18.1, unhandled rejection, no stack, and a reason from another realm: not
  // an Error of this page). The words are in neither our source nor the bundle. Matched whole, so an error of ours
  // that merely mentions an origin is still a report.
  /^(?:Error: )?invalid origin$/,
];

/** True for a report the reporter should drop as not ours (see the signatures above). */
export function isReporterNoise(message: string, stack?: string | null, origin = ''): boolean {
  const m = String(message ?? '');
  if (NOISE_MESSAGES.some(re => re.test(m))) return true;
  return isExtensionOnlyStack(stack, origin);
}
