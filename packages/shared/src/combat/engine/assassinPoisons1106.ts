/**
 * 0.8.353 (B-HYB3 — the Executioner's Poison Use, Heroes of Shadow; Poison Use (Hybrid), Dragon 400). Two sentences of
 * the class feature the delve had reported as NOTED:
 *
 *   "An item can benefit from the effects of only one assassin poison at a time."
 *   "Only you can use your assassin poisons, and you are immune to the effects of the ones you create."
 *
 * The seat marks a vial a recipe makes (`PowerDef.assassinPoison`, `Combatant.consumables[].assassinPoison`); a plain
 * bought poison or oil carries no mark and keeps its old behaviour.
 *
 *  - A coating rides the weapon as a custom condition whose trigger fires on the next hit with it
 *    (engine/effects.ts `consume`). Each application now gets its OWN receipt key (`#coat:<condition id>`): the key was
 *    the label alone, so a second vial of the same poison applied to the same weapon later in the encounter was spent
 *    and never fired (the first one's once-per-encounter receipt already held the key).
 *  - Applying an assassin poison to a weapon that still carries an unspent assassin poison is refused before the vial
 *    is spent, with the reason.
 *  - A vial is never drunk or administered (`DrinkPotion`): administering one to another creature is refused with
 *    "only you can use your assassin poisons"; drinking your own says it is applied with its card.
 */
import type { Combatant, ConditionInstance, PowerDef } from '../types.js';

/** The coating's receipt key (its trigger's `feature`): one per application. */
export function coatingFeatureKey(label: string, weaponName: string, conditionId: string): string {
  return `${label} (${weaponName})#coat:${conditionId}`;
}

/** The assassin poison still waiting on `weaponName` (applied, not yet spent on a hit), or null. */
export function unspentAssassinCoating(c: Combatant, weaponName: string): ConditionInstance | null {
  const fired = new Set(c.history.triggersFiredThisEncounter ?? []);
  for (const k of c.conditions) {
    const data = k.data as { assassinPoison?: { item?: string }; trigger?: { feature?: string; label?: string } } | undefined;
    if (k.kind !== 'custom' || !data?.assassinPoison) continue;
    if ((data.assassinPoison.item ?? '').toLowerCase() !== weaponName.toLowerCase()) continue;
    const key = data.trigger?.feature ?? data.trigger?.label ?? '';
    if (key && fired.has(key)) continue;
    return k;
  }
  return null;
}

/** Why `power` (an assassin poison's card) cannot be applied now, or null. */
export function assassinPoisonApplyRefusal(c: Combatant, power: PowerDef): string | null {
  if (!power.assassinPoison) return null;
  const weapon = c.weapon ?? c.offHand;
  if (!weapon) return null; // the consume line itself says "nothing in hand to apply it to"
  const held = unspentAssassinCoating(c, weapon.name);
  if (!held) return null;
  const what = String((held.data as { text?: string } | undefined)?.text ?? held.sourceLabel ?? 'an assassin poison');
  return `${weapon.name} already carries an assassin poison (${what}) — an item can benefit from only one assassin poison at a time (Poison Use)`;
}

/** Why a `DrinkPotion` of this belt entry is refused because it is an assassin poison, or null. */
export function assassinPoisonDrinkRefusal(c: Combatant, item: { name: string; assassinPoison?: boolean } | undefined, target: Combatant | null): string | null {
  if (!item?.assassinPoison) return null;
  if (target && target.id !== c.id) return `only you can use your assassin poisons (Poison Use) — ${item.name} cannot be given to ${target.name}`;
  return `${item.name} is an assassin poison: apply it to your weapon with its card (a minor action), it is not drunk`;
}
