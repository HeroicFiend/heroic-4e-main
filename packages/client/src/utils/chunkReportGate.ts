/**
 * Chunk-failure reports from automated page loads (0.8.351, decision 22 of the Nov 5 release plan).
 *
 * A failed JS chunk ("Failed to fetch dynamically imported module …") and a failed CSS chunk ("Unable to preload
 * CSS …") already share ONE recovery path in main.ts: a guarded reload first, and a report only when the reload did
 * not cure it away from a table (utils/releaseNudge.ts chunkFailureWorthReporting). What still reached
 * error_reports was the top cluster of the 30-day review: 58 "Failed to fetch dynamically imported module" reports,
 * every one sampled from `vite:preloadError` on route "/", uid null, a fresh session id per report, in bursts from
 * old Windows Chrome builds and one Android WebView — an automated renderer, not a player.
 *
 * The heuristic: a chunk failure is dropped when NOBODY TOUCHED THE PAGE in this tab session (no pointer, key or
 * touch since the tab opened — remembered in sessionStorage so the guarded reload doesn't forget a real click) AND
 * NOBODY IS SIGNED IN (Firebase Auth restored no user). A player on a stale tab clicked something to get there, or
 * is signed in; either keeps the report. Only chunk failures use this — every other error reports as before.
 */

/** sessionStorage key: this tab has seen a real interaction (survives the stale-chunk reload, dies with the tab). */
export const INTERACTED_KEY = 'h4e-interacted';

/** The events that count as a person at the page. Scrolling doesn't (a renderer can scroll). */
export const INTERACTION_EVENTS: readonly string[] = ['pointerdown', 'keydown', 'touchstart'];

export interface ChunkReportContext {
  /** A pointer, key or touch event in this tab session (this page or the one before the reload). */
  interacted: boolean;
  /** Firebase Auth restored a signed-in user. */
  signedIn: boolean;
}

/** True when a chunk failure looks like an automated page load and its report should be dropped. */
export function chunkReportLooksAutomated(ctx: ChunkReportContext): boolean {
  return !ctx.interacted && !ctx.signedIn;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Track whether a person has touched the page: in memory, and in `storage` (sessionStorage) so a reload keeps it.
 * Returns `interacted()`. Listeners are passive, capture-phase, and removed after the first hit.
 */
export function trackInteraction(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, storage: StorageLike | null): () => boolean {
  let seen = false;
  try { seen = storage?.getItem(INTERACTED_KEY) === '1'; } catch { /* storage blocked: memory only */ }
  const opts = { capture: true, passive: true } as const;
  const onHit = (): void => {
    seen = true;
    try { storage?.setItem(INTERACTED_KEY, '1'); } catch { /* memory only */ }
    for (const ev of INTERACTION_EVENTS) target.removeEventListener(ev, onHit, opts);
  };
  if (!seen) for (const ev of INTERACTION_EVENTS) target.addEventListener(ev, onHit, opts);
  return () => seen;
}
