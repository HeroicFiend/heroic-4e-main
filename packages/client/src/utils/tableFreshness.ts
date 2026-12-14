/** 0.8.365 (lane TB, qa8hyEIR): when the table reconnects to Firestore (composables/useTableFreshness.ts). Pure. */

/** Shown after the board has been the cached copy this long. */
export const SYNC_NOTE_GRACE_MS = 1500;
/** Back from hidden at least this long: reconnect. */
export const RECONNECT_AFTER_HIDDEN_MS = 30_000;
/** On the cache this long while online: reconnect. */
export const RECONNECT_AFTER_STALE_MS = 15_000;
/** Never reconnect more often than this. */
export const RECONNECT_GAP_MS = 30_000;

/** Whether to reconnect now. Pure (tests). */
export function shouldReconnect(s: {
  now: number;
  online: boolean;
  /** How long the page was hidden, when it has just come back (else null). */
  hiddenForMs: number | null;
  /** Since when the board has been the cached copy (null while it is the server's). */
  staleSince: number | null;
  lastReconnectAt: number | null;
}): boolean {
  if (!s.online) return false;
  if (s.lastReconnectAt != null && s.now - s.lastReconnectAt < RECONNECT_GAP_MS) return false;
  if (s.hiddenForMs != null && s.hiddenForMs >= RECONNECT_AFTER_HIDDEN_MS) return true;
  return s.staleSince != null && s.now - s.staleSince >= RECONNECT_AFTER_STALE_MS;
}
