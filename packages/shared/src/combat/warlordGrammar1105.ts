/**
 * 0.8.351 (T-WARLORD-B — a user's three warlord tickets, Nov 4): the grammar pieces this lane added, kept in one module
 * so the merge of many lanes is an import union.
 *
 *  - Fearless Rescue (Warlord Attack 1, Martial Power): "Before the attack, you can move to THE NEAREST SQUARE FROM WHICH
 *    YOU CAN ATTACK THE TARGET." — a destination spelling the move grammar did not read (the sentence was a note, so the
 *    warlord could not close the distance the trigger allows). Read as a move to a square adjacent to the target with the
 *    nearest such squares only (`move.nearest`); a reach weapon's farther squares are not offered (noted in the report).
 *  - The ally's line of the same card (" Effect: The ally can spend a healing surge …") lives under an indented field key
 *    the stage reader keeps for a secondary attack; with no secondary attack it was dropped without a note. It now joins
 *    the card's Effect line (`orphanStageEffect`), where the effect grammar reads what it can and reports the rest.
 */

/** "to the nearest square from which you can attack the target" (and "… can reach the target", "… make the attack"). */
export const NEAREST_ATTACK_SQUARE_RE = /^(?:in)?to (?:the|a) nearest (?:unoccupied )?(?:space|square) from which you can (?:attack|reach|make (?:the|this|your|a melee) attack against) (?:the target|it|the triggering (?:enemy|creature)|that (?:enemy|creature))\b/i;

/** The indented " Effect" line of a card that has no secondary stage to own it: appended to the card's own Effect line
 *  (sentence by sentence, never twice). Null when there is nothing to add. */
export function orphanStageEffect(effectLine: string | null | undefined, stageEffectLine: string | null | undefined, hasStage: boolean): string | null {
  const extra = (stageEffectLine ?? '').trim();
  if (hasStage || !extra) return null;
  const base = (effectLine ?? '').trim();
  if (base.includes(extra)) return null;
  return base ? `${base.replace(/[.\s]*$/, '.')} ${extra}` : extra;
}
