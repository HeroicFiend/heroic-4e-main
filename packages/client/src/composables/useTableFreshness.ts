/**
 * 0.8.365 (lane TB, qa8hyEIR: "my phone was about ten turns behind my desktop").
 *
 * Firestore answers a listener from this device's cache first and goes on answering from it while the connection is
 * down; on a phone woken from a pocket the old connection can also sit half-open for a long while, delivering nothing,
 * before the SDK notices. The table now knows when what it shows is only the cache (useTokenSync / useInitiative
 * `live`), and this composable does the two things the player sees:
 *  - a "Catching up with the table…" note while the board on screen is the cached copy (after a short grace, so an
 *    ordinary load does not flash it);
 *  - a reconnect (Firestore's network off and on again) when the page comes back after a long time hidden, or when the
 *    board has stayed on the cache too long while the browser says it is online. The listeners then re-read from the
 *    server; nothing is written.
 */
import { onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { disableNetwork, enableNetwork } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { SYNC_NOTE_GRACE_MS, shouldReconnect } from '../utils/tableFreshness.js';

export function useTableFreshness(opts: {
  /** The board on screen is the server's. */
  live: () => boolean;
  /** The table is open and listening (no note, no reconnect otherwise). */
  active: () => boolean;
}): { showSyncNote: Ref<boolean> } {
  const showSyncNote = ref(false);
  let staleSince: number | null = null;
  let hiddenAt: number | null = null;
  let lastReconnectAt: number | null = null;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnecting = false;

  const online = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

  async function reconnect(): Promise<void> {
    if (reconnecting) return;
    reconnecting = true;
    lastReconnectAt = Date.now();
    try {
      await disableNetwork(getDb());
      await enableNetwork(getDb());
    } catch (err) {
      console.warn('[table-freshness] reconnect failed:', err);
    } finally {
      reconnecting = false;
    }
  }

  function consider(hiddenForMs: number | null): void {
    if (!opts.active()) return;
    if (shouldReconnect({ now: Date.now(), online: online(), hiddenForMs, staleSince, lastReconnectAt })) void reconnect();
  }

  const stop = watch(() => opts.active() && !opts.live(), (stale) => {
    if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
    if (!stale) { staleSince = null; showSyncNote.value = false; return; }
    staleSince ??= Date.now();
    graceTimer = setTimeout(() => { graceTimer = null; showSyncNote.value = opts.active() && !opts.live(); }, SYNC_NOTE_GRACE_MS);
  }, { immediate: true });

  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    const hiddenFor = hiddenAt != null ? Date.now() - hiddenAt : null;
    hiddenAt = null;
    consider(hiddenFor);
  };
  const tick = setInterval(() => consider(null), 5000);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  onBeforeUnmount(() => {
    stop();
    clearInterval(tick);
    if (graceTimer) clearTimeout(graceTimer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
  });

  return { showSyncNote };
}
