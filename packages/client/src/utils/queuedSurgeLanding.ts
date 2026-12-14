/**
 * 0.8.351 (lane T-WALLS, item 4 — owed by U-VERIFY-VTT item 7 / V-CTABLE): the player's side of a DM's queued surge
 * change ('surge-adjust' prompt) for one of the player's characters that is NOT the one this screen plays.
 *
 * `applySurgeAdjustPrompt` patched the character's live doc only when it existed. A character that has never been
 * played at a table has none, so the DM's −1 / +1 was resolved and dropped on arrival ("sent to their player", then
 * nothing). Now a missing doc is seeded the way the DM's own path seeds one (`useTokenEffects.adjustSurges` →
 * `pcReadOrSeed`: hit points from the token, surges from the sheet's stamped numbers) and the change is applied to it.
 * With nothing to seed from — no token on this map and no stamped surges on the sheet — the change is not invented:
 * the caller says so.
 */
import { surgeAdjustPatch } from './tableDmEdits.js';

export interface QueuedSurgeDeps {
  /** The character's live doc, or null when it has none. */
  readLive(charId: string): Promise<{ surgesUsed?: number | null; maxSurges?: number | null } | null>;
  writeLive(charId: string, patch: { surgesUsed: number; maxSurges: number }): Promise<void>;
  /** Seed the missing live doc (from the token on this map, else the sheet's stamped numbers) and apply the change.
   *  'applied' / 'unchanged' (seeded, but the count could not move — e.g. +1 at full surges), or 'no-baseline' when
   *  there is nothing to seed from. */
  seedAndAdjust(charId: string, delta: number): Promise<'applied' | 'unchanged' | 'no-baseline'>;
}

export type QueuedSurgeOutcome = 'applied' | 'unchanged' | 'seeded' | 'seeded-unchanged' | 'no-baseline' | 'ignored';

export async function landQueuedSurge(charId: string | null | undefined, amount: number | null | undefined, d: QueuedSurgeDeps): Promise<QueuedSurgeOutcome> {
  const delta = Math.sign(amount ?? 0);
  if (!delta || !charId) return 'ignored';
  const live = await d.readLive(charId);
  if (live) {
    const patch = surgeAdjustPatch(live, delta);
    if (!patch) return 'unchanged';
    await d.writeLive(charId, patch);
    return 'applied';
  }
  const r = await d.seedAndAdjust(charId, delta);
  return r === 'applied' ? 'seeded' : r === 'unchanged' ? 'seeded-unchanged' : 'no-baseline';
}
