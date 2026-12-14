/**
 * Homebrew write → cache invalidation.
 *
 * Homebrew content is read through three in-memory caches that used to live
 * for the whole SPA session, so editing a pack and walking back into the
 * builder without a hard reload showed the pack as it was when the builder
 * first loaded:
 *
 *   1. useBuilderHomebrew's singleton pack/entry load (`initialized` guard) —
 *      feeds every picker list. A deleted race stayed in the Race step and a
 *      newly added one never appeared (a user's races pack).
 *   2. homebrewResolve's converted-bundle cache (`homebrewBundleCache`) plus
 *      the per-pack overlay registry — feeds the interpreter's rules.
 *   3. api/interpreter's session `bundleCache`, which keeps its OWN copy of
 *      a homebrew bundle once resolved, so evicting (2) alone is not enough.
 *
 * Every Firestore write to a pack or its entries calls
 * `notifyHomebrewPackChanged(packId)`; this module drops (2) and (3) directly
 * and lets (1) subscribe. Keeping the call in the Firestore layer means the
 * dialogs that write entries without going through useHomebrew (Foundry and
 * Masterplan import, the .part import review, Power Card Studio, the monster
 * builder) are covered by construction.
 */

import { evictHomebrewPack } from './homebrewResolve.js';

type PackListener = (packId: string) => void;

const listeners = new Set<PackListener>();

/** Subscribe to pack writes. Returns an unsubscribe function. */
export function onHomebrewPackChanged(fn: PackListener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Announce that a pack's contents changed (entry created, edited, copied,
 * moved or deleted, or the pack itself deleted). Synchronous and never
 * throws — write paths call it for effect and carry on.
 */
export function notifyHomebrewPackChanged(packId: string): void {
  if (!packId) return;
  try {
    // Converted bundles + overlay registry for this pack.
    evictHomebrewPack(packId);
  } catch { /* cache drop is best-effort */ }
  // The interpreter client's session cache keeps its own copy; it is loaded
  // lazily so this module stays usable from the Firestore layer.
  void import('../api/interpreter.js')
    .then(m => m.evictHomebrewBundles())
    .catch(() => { /* interpreter not loaded on this page — nothing cached */ });
  for (const fn of [...listeners]) {
    try { fn(packId); } catch { /* one bad listener must not block the rest */ }
  }
}

/** Test hook: drop every subscriber. */
export function __resetHomebrewInvalidate(): void {
  listeners.clear();
}
