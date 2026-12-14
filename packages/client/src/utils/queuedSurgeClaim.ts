/**
 * 0.8.353 (lane V-PERM-C, item 4 — owed by U-VERIFY-VTT, T-WALLS, V-CTABLE, V-PERM-B): a DM's queued surge change
 * ('surge-adjust' prompt) for a character whose live doc the DM could not write is held until a tab that may write it
 * opens, and that tab applies it EXACTLY ONCE.
 *
 * What was wrong with the 0.8.351 landing (`applySurgeAdjustPrompt` → `landQueuedSurge`, then `.finally(resolve)`):
 *  - it read the live doc, wrote the patch, and only then deleted the prompt — two tabs of the same player (a phone and
 *    a laptop) that both received the snapshot both applied it (−2 for a −1);
 *  - a change it could not apply (no live doc and nothing to seed one from, a refused or failed write) was deleted
 *    anyway in `.finally`, so it was lost.
 * Now the claim (the prompt's delete) and the live-doc write are ONE transaction (`claimVttPromptWithLivePatch`): the
 * first tab lands it and deletes the prompt, a second finds it gone. A change that cannot land stays where it is, for
 * the next tab that may write the character (this player's next visit, or a DM screen for a table-DM change).
 */
import { surgeAdjustPatch } from './tableDmEdits.js';

export type LivePatchClaim = { status: 'landed' | 'gone' | 'no-live' | 'refused'; patch?: Record<string, unknown> | null };

export interface QueuedSurgeClaimDeps {
  /** One transaction: read the prompt and the live doc, write `patchOf(live)` (when not null) and delete the prompt. */
  claimWithPatch(patchOf: (live: Record<string, unknown>) => Record<string, unknown> | null): Promise<LivePatchClaim>;
  /** Seed the character's missing live doc WITHOUT applying the change (the token on this map, else the sheet's stamped
   *  numbers). False when there is nothing to seed from — a doc with 0 surges would be wrong. */
  seedLive(): Promise<boolean>;
}

/** landed: the change is on the sheet (and the prompt gone) · unchanged: the prompt is taken but the count could not move
 *  (+1 at full) · gone: another tab took it first · held: it stays for the next tab that may write it (no doc and no
 *  baseline, or the rules refused this tab) · ignored: not a change (the prompt is dropped). */
export type QueuedSurgeClaimOutcome = 'landed' | 'unchanged' | 'gone' | 'held-no-baseline' | 'held-refused' | 'ignored';

export async function claimQueuedSurge(
  charId: string | null | undefined, amount: number | null | undefined, d: QueuedSurgeClaimDeps,
): Promise<QueuedSurgeClaimOutcome> {
  const delta = Math.sign(amount ?? 0);
  if (!delta || !charId) return 'ignored';
  const patchOf = (live: Record<string, unknown>) =>
    surgeAdjustPatch(live as { surgesUsed?: number | null; maxSurges?: number | null }, delta);
  let r = await d.claimWithPatch(patchOf);
  if (r.status === 'no-live') {
    if (!await d.seedLive()) return 'held-no-baseline';
    r = await d.claimWithPatch(patchOf);
  }
  if (r.status === 'landed') return r.patch ? 'landed' : 'unchanged';
  if (r.status === 'gone') return 'gone';
  return r.status === 'no-live' ? 'held-no-baseline' : 'held-refused';
}
