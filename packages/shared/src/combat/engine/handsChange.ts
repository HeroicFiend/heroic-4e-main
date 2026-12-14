/**
 * 0.8.351 (O-WEAPONS): what the engine re-reads when a creature's hands change mid-fight (SwapWeapon), beyond the hands
 * themselves. Two owed items from 0.8.348 (D-WEAPONS item 9 and the Master's Blade daily):
 *
 *   - The held-item ranges. Symbol of Divine Reach ("add the symbol's enhancement bonus to the range" of a ranged or area
 *     prayer) and Totemic Spear ("any enemy within 2 squares of your spirit companion" for "Melee spirit") were applied by
 *     the seat at Start only, so a swap to or away from the item mid-fight left the cards as they were at Start. The seat
 *     now stamps each card those flags can reach with its printed range (`PowerDef.heldAreaBase`) and the area is derived
 *     again here from what the hands hold now (the same `withImplementRange` / `withSpiritReach` readers the seat uses).
 *   - Master's Blade's two stances: the cap follows the weapon (engine/stanceSlots.ts `trimStances`).
 *
 *   - 0.8.353 (O-GEAR2): the feature grants that give a held weapon a property (engine/weaponGrants.ts), so a grant gated
 *     on the two hands (Bladestorm Technique's high crit) follows every swap, not only the drawer's rebuilt setup.
 *
 * A card without `heldAreaBase` (every earlier setup) is never touched.
 */
import type { Ctx } from './ctx.js';
import type { Combatant } from '../types.js';
import { withImplementRange, withSpiritReach } from '../weaponFeatureRules.js';
import { trimStances } from './stanceSlots.js';
import { restampWeaponGrants } from './weaponGrants.js';

/** The names of the items in hand (base name and enchantment): the implement, and every weapon held. */
function heldNames(c: Combatant): { implement: string[]; all: string[] } {
  const implement = [c.implement?.name, c.implement?.enchantmentName].filter((n): n is string => !!n);
  const all = [c.weapon?.name, c.weapon?.enchantmentName, c.offHand?.name, c.offHand?.enchantmentName, ...implement].filter((n): n is string => !!n);
  return { implement, all };
}

/** Re-derive every stamped card's area from its printed range and what the hands hold now. */
export function refreshHeldRanges(ctx: Ctx, c: Combatant): void {
  const features = c.passives.features ?? [];
  const held = heldNames(c);
  for (const p of c.powers) {
    const base = p.def.heldAreaBase;
    if (!base) continue;
    const next = withSpiritReach(withImplementRange({ ...p.def, area: base }, held.implement, features), held.all, features).area;
    if (JSON.stringify(next) === JSON.stringify(p.def.area)) continue;
    p.def = { ...p.def, area: next };
    ctx.note(`${p.def.name}: ${describeArea(next)} with what ${c.name} holds now`, 'info');
  }
}

function describeArea(a: Combatant['powers'][number]['def']['area']): string {
  if (a.kind === 'ranged') return `range ${a.range}`;
  if (a.kind === 'areaBurst') return `area burst ${a.size} within ${a.within}`;
  if (a.kind === 'wall') return `wall ${a.length} within ${a.within}`;
  if (a.kind === 'melee') return `reach ${a.reach}`;
  return a.kind;
}

/** SwapWeapon's tail: everything that follows the hands. */
export function afterHandsChange(ctx: Ctx, c: Combatant): void {
  // 0.8.353 (O-GEAR2): the weapon grants first (Bladestorm's high crit follows the hands), then what reads the weapons.
  restampWeaponGrants(ctx, c);
  refreshHeldRanges(ctx, c);
  trimStances(ctx, c);
}
