/**
 * lane V (telemetry, Nov 22–29): rules requests that failed with nothing to catch them.
 *
 * - "API 404: /api/interpreter/entry-bundles" and "Failed to fetch" on /sheet: the sheet's reload recovery (and its
 *   ?load= deep link) awaited the character's restore with `try { … } finally { … }` and no catch, so a failed
 *   rule-bundle request escaped into Vue's error handler and the sheet sat on "No Character" with nothing said.
 * - "Failed to fetch" / "Load failed" from the builder's Class step: picking a class fetches its rules; offline (or a
 *   service-worker fetch that failed) the rejection escaped the click, and the class stayed marked as picked with no
 *   rules behind it — picking it again did nothing, because the store skips a class it already holds.
 *
 * The failures are now caught and said, in words a player can act on.
 */

/** A request that never got an answer (offline, a dropped connection, a service worker's failed fetch) or a server
 *  that answered with an error page. */
export function isRequestFailure(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /^API (404|5\d\d):/.test(msg) || /Failed to fetch|Load failed|NetworkError|network ?error|respondWith/i.test(msg);
}

export function sheetLoadFailureMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (isRequestFailure(err)) {
    return 'Your character could not be loaded — the rules server did not answer. Reload the page to try again.';
  }
  if (/permission|insufficient/i.test(msg)) {
    return 'That character could not be opened — it may be private, or belong to another account.';
  }
  return 'Your character could not be loaded. Reload the page to try again.';
}

export function classPickFailureMessage(className: string, err: unknown): string {
  return isRequestFailure(err)
    ? `${className} could not be loaded — check your connection and pick it again.`
    : `${className} could not be loaded. Pick it again, or reload the page.`;
}
