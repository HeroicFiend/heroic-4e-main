/**
 * Update 2 (W1-MAGE; tracker uUt8YDIxS3ympd1nXFv1 — owed from 0.8.354): a choice among a shared-use group's
 * powers that holds for the DAY.
 *
 * The cards sharing a `variantGroup` share one use: while one is expended every other is refused. That is the whole
 * rule for one power offered several ways. A spellbook's pair is two DIFFERENT powers known for one slot (PHB p.158;
 * the Mage's spellbook, Heroes of the Fallen Lands p.198 — "after each extended rest, you choose…"): the spell cast
 * first is the one prepared, and the other stays unprepared until the next extended rest. For a daily pair the
 * expended card already says so all day. For an ENCOUNTER pair the short rest gave both cards back, and the seat could
 * cast the other spell in the next fight.
 *
 * `PowerDef.groupChoice` names which choice of its group a card belongs to (the seat builder sets it: both ranges of
 * one spell carry the same value). The first use writes it to `Combatant.usage.chosen[group]`; from then on a card of
 * that group with a different choice is refused, expended or not, until an extended rest clears the record. A card
 * with no `groupChoice` (every card before schema 101, every runic or poison twin) is untouched by all of this.
 */
import type { Combatant, PowerDef } from '../types.js';

/** The choice made for this card's group, when the card belongs to a DIFFERENT one: the name of the power chosen. */
export function chosenAgainst(c: Combatant, def: PowerDef): string | null {
  if (!def.variantGroup || !def.groupChoice) return null;
  const made = c.usage.chosen?.[def.variantGroup];
  if (!made || made === def.groupChoice) return null;
  const card = c.powers.find(p => p.def.variantGroup === def.variantGroup && p.def.groupChoice === made);
  return card?.def.name ?? 'another power';
}

/** A card of a choice group was used: its choice is the group's for the day (the first use decides; later ones agree). */
export function noteGroupChoice(c: Combatant, def: PowerDef): void {
  if (!def.variantGroup || !def.groupChoice) return;
  if (c.usage.chosen?.[def.variantGroup]) return;
  c.usage.chosen = { ...(c.usage.chosen ?? {}), [def.variantGroup]: def.groupChoice };
}

/** An extended rest: every choice is open again. */
export function clearGroupChoices(c: Combatant): void {
  if (c.usage.chosen) delete c.usage.chosen;
}

/** The refusal's words, shared by the command check and the seat's card. */
export function notPreparedWords(chosenName: string): string {
  return `not prepared today — ${chosenName} is the spell prepared in the same spellbook slot`;
}
