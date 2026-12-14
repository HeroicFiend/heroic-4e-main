/**
 * 0.8.349 (lane D-ITEMS — rIfnIlKMjK16hZ7r8Y0A: "the ability to add variable resistance … to the monster
 * builder; this type of resistance is among the most common for fiends"). 0.8.340 gave the Monster Builder three
 * trait templates, which a homebrew monster saves as a TRAIT:
 *
 *   "Encounter (Free Action). The creature gains resist 5 to acid, cold, fire, lightning, or thunder until the end of
 *    the encounter or until it uses variable resistance again."                       (Variable Resistance (heroic))
 *   "… resist 10 … (2/Encounter at paragon tier.)"   "… resist 15 … (3/Encounter at epic tier.)"
 *
 * A compendium fiend prints the same rule as a triggered power ("Trigger: The eviscerator takes acid, cold, fire,
 * lightning, or thunder damage. Effect (Free Action): The eviscerator gains resist 15 to the triggering damage type until
 * the end of the encounter or until it uses variable resistance again."), which the kit compiles to a free-action
 * `takesDamage` trigger and `resist 'triggering'`. The template's words are that rule; `liftTraitPowers` hands the kit
 * the trait as the compendium's power, so a builder monster changes its resistance mid-fight the way a book fiend does
 * (a saved monster keeps its old description and is read the same way). The uses per encounter ride `usage.uses`.
 */
import type { Monster, MonsterPower } from '../../monsterTypes.js';
import type { PowerDef } from '../types.js';
import { variableResistanceTrait1106 } from './monster-traits-1106.js';

const VARIABLE_RESISTANCE = /^(?:(\d)\/)?Encounter\s*\((Free|No) Action\)\.\s*The (?:creature|monster|[a-z' -]{2,30}?) gains resist (\d+) to ((?:[a-z]+,\s*)*[a-z]+,?\s*(?:or|and)\s+[a-z]+)(?: damage)? until the end of the encounter(?:,)? or until it uses ([a-z' -]{3,40}?) again\.?(?:\s*\((\d)\/Encounter(?: at (?:heroic|paragon|epic) tier)?\.?\))?$/i;

/** The trait as the compendium's triggered power, with its uses per encounter; null when the trait is not that shape. */
export function variableResistanceTraitPower(trait: { id?: string; name: string; description: string }, monsterName = 'creature'): { power: MonsterPower; uses: number } | null {
  const m = VARIABLE_RESISTANCE.exec((trait.description ?? '').replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const name = trait.name.replace(/\s*\((?:heroic|paragon|epic)(?: tier)?\)\s*$/i, '').trim() || 'Variable Resistance';
  const types = m[4].replace(/\s+and\s+/i, ' or ');
  const uses = Number(m[6] ?? m[1] ?? 1);
  return {
    uses,
    power: {
      id: `${trait.id ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-trait-power`,
      name,
      actionType: 'triggered',
      usage: 'encounter',
      keywords: [],
      // The kit's trigger grammar names the monster by its own name ("The eviscerator takes …").
      triggerCondition: `The ${monsterName} takes ${types} damage.`,
      triggerAction: m[2].toLowerCase() === 'no' ? 'none' : 'free',
      sortOrder: 900,
      effect: `The ${monsterName} gains resist ${m[3]} to the triggering damage type until the end of the encounter or until it uses ${m[5]} again.`,
    },
  };
}

/** The monster with every trait of a lifted shape moved to its powers (the trait itself no longer counted as one). */
export function liftTraitPowers(m: Monster): { monster: Monster; uses: Map<string, number> } {
  const uses = new Map<string, number>();
  const lifted: MonsterPower[] = [];
  const traits = (m.traits ?? []).flatMap(t => {
    // 0.8.353 (O-ITEMS2): the compendium's other wordings too (readers/monster-traits-1106) — the MM3 power, the
    // MM1 Resist line, the scathebeast's (its growth stays on the trait, by hand), the flux slaad's (by hand, unchanged).
    const r = variableResistanceTraitPower(t, m.name || 'creature') ?? variableResistanceTrait1106(t, m.name || 'creature');
    if (!r || !r.power) return [t];
    lifted.push(r.power);
    if (r.uses > 1) uses.set(r.power.id, r.uses);
    const rest = 'rest' in r ? r.rest : '';
    return rest ? [{ ...t, name: `${t.name} (growth)`, description: rest }] : [];
  });
  if (lifted.length === 0) return { monster: m, uses };
  return { monster: { ...m, traits, powers: [...(m.powers ?? []), ...lifted] }, uses };
}

/** The lifted powers' uses per encounter ("2/Encounter at paragon tier"). */
export function applyLiftedUses(powers: PowerDef[], uses: Map<string, number>): void {
  for (const p of powers) {
    const n = uses.get(p.id);
    if (n && p.usage.kind === 'encounter') p.usage = { ...p.usage, uses: n };
  }
}
