/**
 * 0.8.308 — a user's bow ranger, tracker KI4VtD68HF2HpDpJfIJP.
 *
 *   "Two-Fanged Strike … Modifier is lower than my dex so can't be right. Might be using my
 *    strength despite having a bow equipped?"
 *
 * The number the reporter read is the SHEET's, not the engine's: `computedDamageExpression`, which the
 * power card shows and the VTT rolls. For a "Melee or Ranged weapon" card the sheet resolves the delivery
 * from the wielded weapon (`resolveDualAttackType`) and its attack math already followed it — but its
 * DAMAGE pre-pass only ever matched "Strength (melee) or Dexterity (ranged) modifier" (Wolf Howl Strike),
 * not "1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged)", which is
 * what 36 compendium cards print (Two-Fanged Strike, Careful Attack, Evasive Strike, Arterial Strike …).
 * Those lines reached the shared damage parser whole; it stops at the first expression, so a longbow
 * ranger's card read Strength. Twin Strike was right all along because its hit line carries no ability
 * modifier at all — exactly the difference the reporter noticed between the two cards.
 *
 * Both surfaces now collapse the alternation with the same shared picker (`pickDeliveryHalf`, powerMath),
 * which also counts the two-weapon ranger's "(melee; main weapon and off-hand weapon)" as a delivery mark.
 * The engine half is pinned in packages/shared/tests/combat/fix-0.8.308-dual-delivery.test.ts.
 *
 * Run: node --import tsx --test tests/unit/dual-delivery-damage-20260919.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';

/** Dex 20 (+5) is the bow ability; Str 13 (+1) is what the card used to charge. */
const BARD_OF_ARROWS = { Str: 13, Con: 12, Dex: 20, Int: 10, Wis: 16, Cha: 8 };

const FIELDS: Record<string, Record<string, string>> = {
  'p-twin': {
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee or Ranged weapon',
    Keywords: 'Martial, Weapon', Targets: 'One or two creatures',
    Attack: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
    Hit: '1[W] damage per attack.',
    Requirement: 'You must be wielding two melee weapons or a ranged weapon.',
  },
  'p-tfs': {
    'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee or Ranged weapon',
    Keywords: 'Martial, Weapon', Target: 'One creature',
    Attack: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
    Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack. If both attacks hit, you deal extra damage equal to your Wisdom modifier.',
    Requirement: 'You must be wielding two melee weapons or a ranged weapon.',
  },
  'p-careful': {
    'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee or Ranged weapon',
    Keywords: 'Martial, Weapon', Target: 'One creature',
    Attack: 'Strength + 2 vs. AC (melee) or Dexterity + 2 vs. AC (ranged).',
    Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged).',
    Requirement: 'You must be wielding two melee weapons or a ranged weapon.',
  },
  'p-evasive': {
    'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee or Ranged weapon',
    Keywords: 'Martial, Weapon', Target: 'One creature',
    Attack: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged)',
    Hit: '2[W] + Strength modifier damage (melee) or 2[W] + Dexterity modifier damage (ranged).',
  },
};

/** The sheet's cards for a ranger holding `weapon`. */
function cards(weapon: { name: string; weaponGroup?: string }): Map<string, VttPower> {
  const build = ref({
    id: 'b1', name: 'Arrow', className: 'Ranger',
    version: 3, level: 1,
    selectedPowers: {
      'atwill-1': { id: 'p-twin', name: 'Twin Strike' },
      'enc-1': { id: 'p-tfs', name: 'Two-Fanged Strike' },
      'enc-2': { id: 'p-careful', name: 'Careful Attack' },
      'enc-3': { id: 'p-evasive', name: 'Evasive Strike' },
    },
    selectedFeats: {},
    selectedEquipment: [{ id: 'eq-1', equippedSlot: 'mainHand', ...weapon }],
    trainedSkills: [],
  } as never);
  const details = ref(new Map(Object.entries(FIELDS).map(([id, f]) => [id, { fields: f }])) as never);
  const abilities = ref(BARD_OF_ARROWS as never);
  const u = usePowerUsage(build, details, abilities);
  return new Map(u.sheetPowers.value.map(p => [p.name, p]));
}

describe('0.8.308 — a dual-delivery hit line follows the weapon in hand on the sheet too', () => {
  it('a longbow ranger\'s card shows and rolls Dexterity, not Strength', () => {
    const bow = cards({ name: 'Longbow', weaponGroup: 'Bow' });
    // REPORTED: "1d10+1" — Str 13. The longbow's own die is 1d10 and Dex 20 is +5.
    assert.equal(bow.get('Two-Fanged Strike')?.computedDamageExpression, '1d10+5');
    assert.equal(bow.get('Careful Attack')?.computedDamageExpression, '1d10+5');
    assert.equal(bow.get('Evasive Strike')?.computedDamageExpression, '2d10+5');
    // The attack side already followed the delivery; pin it so it cannot drift back.
    // Dex +5, half level 0, longbow proficiency +2 = +7; Careful Attack prints its own +2 inside the half.
    assert.equal(bow.get('Two-Fanged Strike')?.computedAttackBonus, 7);
    assert.equal(bow.get('Careful Attack')?.computedAttackBonus, 9);
  });

  it('two blades still charge Strength — the melee half is not collateral damage', () => {
    const blades = cards({ name: 'Longsword', weaponGroup: 'Heavy Blade' });
    // Str 13 is +1, longsword 1d8, proficiency +3.
    assert.equal(blades.get('Two-Fanged Strike')?.computedDamageExpression, '1d8+1');
    assert.equal(blades.get('Careful Attack')?.computedDamageExpression, '1d8+1');
    assert.equal(blades.get('Two-Fanged Strike')?.computedAttackBonus, 4);
  });

  it('Twin Strike is unaffected in both hands — its hit line prints no modifier', () => {
    assert.equal(cards({ name: 'Longbow', weaponGroup: 'Bow' }).get('Twin Strike')?.computedDamageExpression, '1d10');
    assert.equal(cards({ name: 'Longsword', weaponGroup: 'Heavy Blade' }).get('Twin Strike')?.computedDamageExpression, '1d8');
  });
});
