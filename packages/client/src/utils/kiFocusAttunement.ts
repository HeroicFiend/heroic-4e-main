/**
 * 0.8.349 (lane D-TELE, the D-RUNS ki focus decision — R4akWkDUfminJdEed57C): one rule for the sheet and the
 * delve on whether a ki focus lends weapon attacks its enhancement bonus.
 *
 * Ki Focuses (HoS p.159 / MME p.44): "If you use a magic ki focus, you can add its enhancement bonus to the attack rolls
 * and the damage rolls of weapon attacks you make using a weapon with which you have proficiency"; "The ki focus that you
 * are attuned to occupies your ki focus item slot". A character proficient with ki focuses who has one in a slot is
 * attuned to it by default. The builder's toggle can still turn it off — and that choice is honoured everywhere.
 *
 * Saved shape. `kiFocusAttunement: true` = turned on (any save). `kiFocusDetuned: true` = turned off. The builder has
 * ALWAYS written `kiFocusAttunement` (false by default, since the toggle was opt-in), so a saved `false` cannot tell
 * "never touched" from "turned off" and is read as never touched; turning it off from now on writes `kiFocusDetuned`.
 */
import { itemCritDice } from '../export/critDice.js';

export interface KiFocusChoice {
  kiFocusAttunement?: boolean | null;
  kiFocusDetuned?: boolean | null;
}

/** Proficient with ki focuses ("Implement Proficiency (Ki Focuses)", a feat's "ki focus" grant)? An unknown list (a save
 *  with no stamp) does not refuse — the seat has always read it that way. */
export function kiFocusProficient(proficiencies: readonly string[] | null | undefined): boolean {
  if (!proficiencies) return true;
  return proficiencies.some(p => /\bki focus/i.test(p));
}

/** Is the character attuned to the ki focus in its slot? Off when turned off; else on with ki focus proficiency.
 *  0.8.351 (B-RULES2, decision 13 — RAW): proficiency is REQUIRED ("weapon attacks you make … if you have proficiency
 *  with ki focuses"); a toggle turned on without it is no longer honoured as a manual override. */
export function kiFocusAttuned(choice: KiFocusChoice | null | undefined, proficient: boolean): boolean {
  if (!proficient) return false;
  if (choice?.kiFocusDetuned === true) return false;
  return true;
}

/** 0.8.351 (B-RULES2): the feats on prod whose text grants ki focus proficiency ("gain proficiency with ki focuses") —
 *  named in the builder's hint when the attune box is refused. Monks and other ki focus classes have it from their class. */
export const KI_FOCUS_PROFICIENCY_FEATS: readonly string[] = ['Master of the Fist', 'Practiced Killer', 'Vampirism'];

/** The hint the Equipment step shows when the attune box is refused for want of proficiency. */
export function kiFocusProficiencyHint(): string {
  const feats = KI_FOCUS_PROFICIENCY_FEATS;
  return `Attuning needs ki focus proficiency — a monk has it from the class; a feat such as ${feats.slice(0, -1).join(', ')} or ${feats[feats.length - 1]} grants it.`;
}

/** The enhancement a weapon attack uses: the attuned ki focus's when it is the better one and the weapon is one the
 *  character is proficient with (one source per attack — the rules' "you choose"), else the weapon's own. */
export function weaponEnhancementWithKiFocus(own: number, kiFocus: number, attuned: boolean, weaponProficient: boolean): number {
  return attuned && weaponProficient && kiFocus > own ? kiFocus : own;
}

/**
 * 0.8.351 (B-RULES2, decision 13): the sheet's line for a weapon card drawing on the ki focus — its critical hit effect
 * comes with its enhancement (Ki Focuses: "Your choice determines which enhancement bonus, critical hit effects, and
 * magic item properties and powers you can apply"). The printed Critical line, with the dice it rolls at this plus
 * (export/critDice — the delve's reading); a focus that prints none gets the PHB's +1d6 per plus.
 */
export function kiFocusCritLine(
  ki: { name: string; enhancement: number; weaponName: string },
  printedCritical: string | null | undefined,
): { key: string; label: string; text: string } {
  const printed = (printedCritical ?? '').trim();
  const dice = itemCritDice(printed || null, ki.enhancement);
  const text = printed && !/^none$/i.test(printed)
    ? `${printed}${dice ? ` (${dice} at +${ki.enhancement})` : ''}`
    : printed ? 'none' : (dice ? `+${dice} damage (no Critical line printed: +1d6 per plus)` : 'none');
  return { key: 'ki-focus-crit', label: `Critical (${ki.name})`, text: `${text} — your ki focus's critical dice, in place of the ${ki.weaponName}'s.` };
}
