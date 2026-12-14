/**
 * 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): the sheet's session "Use" button for a card that can be used
 * more than once per encounter. Improved Pact Weapon gives the hexblade's pact-weapon encounter attack a second use;
 * Improved Power Strike, Fight On and Inspiring Word's own "twice per encounter" do the same for theirs. The live doc
 * kept one used/unused switch per card (`powersUsed`), so the second use could not be marked.
 *
 * Pure patches over the live doc, the same shape as rules/liveState: a press spends one use; the card reads used only
 * when the last one goes; pressing a used card makes every use available again (the existing correction).
 */
import type { CharacterLiveState } from '../types.js';

type UsesState = Pick<CharacterLiveState, 'powersUsed'> & Pick<Partial<CharacterLiveState>, 'powerUsesSpent'>;
export type PowerUsesPatch = Pick<Partial<CharacterLiveState>, 'powersUsed' | 'powerUsesSpent'>;

/** Uses left of a card this encounter (`max` from the card's own count). */
export function powerUsesLeft(state: UsesState | null | undefined, powerId: string, max: number): number {
  if (!state) return Math.max(1, max);
  if (state.powersUsed?.[powerId]) return 0;
  return Math.max(0, Math.max(1, max) - (state.powerUsesSpent?.[powerId] ?? 0));
}

/** One press of the card's Use button. A one-use card toggles exactly as before. */
export function pressPowerUse(state: UsesState, powerId: string, max: number): PowerUsesPatch {
  const used = { ...(state.powersUsed ?? {}) };
  const spent = { ...(state.powerUsesSpent ?? {}) };
  if (used[powerId]) {
    // A used card back to available: every use (the correction for a mis-press).
    delete used[powerId];
    delete spent[powerId];
    return { powersUsed: used, powerUsesSpent: spent };
  }
  const n = (spent[powerId] ?? 0) + 1;
  if (n >= Math.max(1, max)) {
    used[powerId] = true;
    delete spent[powerId];
  } else {
    spent[powerId] = n;
  }
  return { powersUsed: used, powerUsesSpent: spent };
}

/** A short rest (or the end of an encounter) gives these cards all their uses back. */
export function clearPowerUses(state: UsesState, powerIds: readonly string[]): PowerUsesPatch {
  const used = { ...(state.powersUsed ?? {}) };
  const spent = { ...(state.powerUsesSpent ?? {}) };
  for (const id of powerIds) { delete used[id]; delete spent[id]; }
  return { powersUsed: used, powerUsesSpent: spent };
}
