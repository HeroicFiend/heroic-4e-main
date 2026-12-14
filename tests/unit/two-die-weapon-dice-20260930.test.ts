/**
 * 0.8.330 — N[W] with a two-die weapon, on the sheet number the delve rolls.
 *
 * `computedDamageExpression` is the number the power card shows and the engine rolls verbatim. Its [W]
 * expansion kept the weapon's own count and swapped in N — `${N}${'2d6'.replace(/^\d+/, '')}` — so a maul's
 * 2[W] read "2d6" (it is 4d6) and a falchion's 3[W] "3d4" (it is 6d4). The sheet's workup (powerMath) and the
 * engine's own [W] roll always multiplied; found while fixing the psionic augment tiers, which rebase onto
 * this number (packages/shared/tests/combat/fix-0.8.330-augment-weapon-tiers.test.ts).
 *
 * Run: node --import tsx --test tests/unit/two-die-weapon-dice-20260930.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';

/** Str 18 (+4); level 1, so no half-level and no enhancement. */
const SCORES = { Str: 18, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 8 };

const FIELDS: Record<string, Record<string, string>> = {
  'p-one': {
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
    Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC',
    Hit: '1[W] + Strength modifier damage.',
  },
  'p-two': {
    'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
    Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC',
    Hit: '2[W] + Strength modifier damage.',
  },
  'p-three': {
    'Power Usage': 'Daily', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
    Keywords: 'Martial, Reliable, Weapon', Target: 'One creature', Attack: 'Strength vs. AC',
    Hit: '3[W] + Strength modifier damage.',
  },
};

function cards(weapon: string): Map<string, VttPower> {
  const build = ref({
    id: 'b1', name: 'Hammer', className: 'Fighter', version: 3, level: 1,
    selectedPowers: {
      'atwill-1': { id: 'p-one', name: 'One' },
      'enc-1': { id: 'p-two', name: 'Two' },
      'daily-1': { id: 'p-three', name: 'Three' },
    },
    selectedFeats: {},
    selectedEquipment: [{ id: 'eq-1', equippedSlot: 'mainHand', name: weapon }],
    trainedSkills: [],
  } as never);
  const details = ref(new Map(Object.entries(FIELDS).map(([id, f]) => [id, { fields: f }])) as never);
  const u = usePowerUsage(build, details, ref(SCORES as never));
  return new Map(u.sheetPowers.value.map(p => [p.name, p]));
}

describe('0.8.330 — N[W] multiplies the weapon\'s whole die', () => {
  it('a maul (2d6): 1[W] 2d6, 2[W] 4d6, 3[W] 6d6', () => {
    const maul = cards('Maul');
    assert.equal(maul.get('One')?.computedDamageExpression, '2d6+4');
    assert.equal(maul.get('Two')?.computedDamageExpression, '4d6+4');
    assert.equal(maul.get('Three')?.computedDamageExpression, '6d6+4');
  });

  it('a falchion (2d4): 2[W] 4d4, 3[W] 6d4', () => {
    const falchion = cards('Falchion');
    assert.equal(falchion.get('Two')?.computedDamageExpression, '4d4+4');
    assert.equal(falchion.get('Three')?.computedDamageExpression, '6d4+4');
  });

  it('a one-die weapon is unchanged: a longsword\'s 2[W] is 2d8', () => {
    const sword = cards('Longsword');
    assert.equal(sword.get('One')?.computedDamageExpression, '1d8+4');
    assert.equal(sword.get('Two')?.computedDamageExpression, '2d8+4');
  });
});
