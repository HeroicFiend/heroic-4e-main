/**
 * 0.8.362 (C1KXpVa5 — "It [the Rubicant Blade] is even selected as the weapon for the shuriken power, even though
 * it is not a shuriken"): a power whose Requirement names the weapon it must be used with is worked out with a weapon
 * the character carries that satisfies it — the held one when it qualifies, otherwise a carried one — and when nothing
 * carried qualifies the card says so instead of borrowing the main hand's numbers.
 *
 *  1. utils/requiredWeapon.ts reads the named-weapon and weapon-group shapes and leaves every other shape alone.
 *  2. The table's / delve seat's quick math (usePowerUsage) prices Poisonous Shuriken with the carried shuriken (the reporter's
 *     payload's rows: a Rapier + Rubicant Blade +2 in the main hand, an imported Shuriken + Magic Weapon +1 carried, an
 *     imported Soul Siphon Ki Focus saved with no number).
 *  3. The ki focus saved with no number lends its card's printed +3 at the table and in the delve (weaponCardMaps'
 *     itemEnhancement), without a builder save first.
 *
 * Run: node --import tsx --test tests/unit/required-weapon-1129.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import {
  carriedWeaponRows, meetsWeaponRequirement, pickRequiredWeapon, weaponRequirementOf,
} from '../../packages/client/src/utils/requiredWeapon.ts';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';
import { weaponCardMaps } from '../../packages/client/src/utils/weaponCardMaps.ts';

describe('the Requirement line names a weapon', () => {
  it('reads a named weapon and weapon groups', () => {
    assert.deepEqual(weaponRequirementOf('You must use this power with shuriken.')?.terms, [{ kind: 'weapon', word: 'shuriken' }]);
    assert.deepEqual(weaponRequirementOf('You must be wielding a dagger.')?.terms, [{ kind: 'weapon', word: 'dagger' }]);
    assert.deepEqual(weaponRequirementOf('You must be wielding a light blade.')?.terms, [{ kind: 'group', word: 'light blade' }]);
    assert.deepEqual(weaponRequirementOf('You must be wielding a crossbow, a light blade, or a sling.')?.terms.map(t => t.word), ['crossbow', 'light blade', 'sling']);
    assert.deepEqual(weaponRequirementOf('You must be wielding a light blade and have a hand free.')?.terms, [{ kind: 'group', word: 'light blade' }]);
    assert.deepEqual(weaponRequirementOf('You must use this power with a hand crossbow.')?.terms, [{ kind: 'weapon', word: 'hand crossbow' }]);
  });

  it('leaves properties, counts, conjunctions, named magic items and implements alone', () => {
    for (const line of [
      'You must be wielding a thrown weapon.', 'You must be wielding a two-handed weapon.', 'You must be wielding two melee weapons.',
      'You must be wielding a melee weapon.', 'You must be wielding a crossbow and a light blade.',
      'You must be wielding a light blade with the light thrown property.', 'You must use this power with your Blade of Annihilation.',
      'You must be wielding a tome.', 'You must be using a shield.', 'You must be wielding a crossbow, a light thrown weapon, or a sling.',
      'You must use this power with two light blades.', 'You must be bloodied.', 'You must be wielding a spear (or short pike).',
    ]) assert.equal(weaponRequirementOf(line), null, line);
  });

  it('judges a weapon by its name or its groups, unknown when a group decides and the groups are not known', () => {
    const blade = weaponRequirementOf('You must be wielding a light blade.')!;
    assert.equal(meetsWeaponRequirement(blade, { name: 'Rapier', groups: ['Light Blade'] }), true);
    assert.equal(meetsWeaponRequirement(blade, { name: 'Longsword', groups: ['heavy blade'] }), false);
    assert.equal(meetsWeaponRequirement(blade, { name: 'Rapier', groups: null }), null);
    const shuriken = weaponRequirementOf('You must use this power with shuriken.')!;
    assert.equal(meetsWeaponRequirement(shuriken, { name: 'Rapier', groups: null }), false, 'a named weapon is told by name');
    assert.equal(meetsWeaponRequirement(shuriken, { name: 'Shuriken', groups: null }), true);
  });

  it('the held weapon first, then a carried one, else none — and a held weapon that may qualify is kept', () => {
    const blade = weaponRequirementOf('You must be wielding a light blade.')!;
    const view = (w: { name: string; groups: string[] | null }) => w;
    const rapier = { name: 'Rapier', groups: ['light blade'] };
    const sword = { name: 'Longsword', groups: ['heavy blade'] };
    const dagger = { name: 'Dagger', groups: ['light blade'] };
    assert.deepEqual(pickRequiredWeapon(blade, [rapier], [dagger], view), { use: 'held', weapon: rapier });
    assert.deepEqual(pickRequiredWeapon(blade, [sword], [dagger], view), { use: 'carried', weapon: dagger });
    assert.deepEqual(pickRequiredWeapon(blade, [sword], [], view), { use: 'none' });
    assert.deepEqual(pickRequiredWeapon(blade, [{ name: 'Rapier', groups: null }], [dagger], view), { use: 'unknown' });
  });

  it('carried weapon rows: by group, category or name — never a kit', () => {
    const rows = [
      { name: 'Rapier', equippedSlot: 'mainHand', weaponGroup: 'Light Blade' },
      { name: 'Shuriken' }, { name: 'Dagger' }, { name: "Adventurer's Kit" }, { name: 'Thieves\' Tools' },
      { name: 'Blade of Annihilation', weaponCategory: 'Military Melee' },
    ];
    assert.deepEqual(carriedWeaponRows(rows).map(r => r.name), ['Shuriken', 'Dagger', 'Blade of Annihilation']);
  });
});

// ── the reported character, at the table and in the delve ─────────────────────────────────────────────────────────────────
const SCORES = { Str: 10, Con: 12, Dex: 20, Int: 10, Wis: 14, Cha: 12 };
const FIELDS: Record<string, Record<string, string>> = {
  shuriken: {
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged weapon', Keywords: 'Martial, Weapon',
    Target: 'One, two, or three creatures', Attack: 'Dexterity vs. AC', Hit: '1[W] damage.\r\tLevel 21: 2[W] damage.',
    Requirement: 'You must use this power with shuriken.',
  },
  blade: {
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon',
    Target: 'One creature', Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage.',
    Requirement: 'You must be wielding a light blade.',
  },
  focus: {
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 10', Keywords: 'Implement, Psionic',
    Target: 'One creature', Attack: 'Dexterity vs. Reflex', Hit: '1d8 + Dexterity modifier damage.',
  },
};
const RAPIER = { id: 'r1', name: 'Rapier', equippedSlot: 'mainHand', weaponGroup: 'Light Blade', weaponCategory: 'Military Melee', enchantment: { name: 'Rubicant Blade +2', enhancement: 2 } };
const SHURIKEN = { id: 's1', name: 'Shuriken', enchantment: { name: 'Magic Weapon +1', enhancement: 1 } };
const KI_FOCUS = { id: 'k1', name: 'Soul Siphon Ki Focus (Lvl 13)', equippedSlot: 'implement', magicItemType: 'Ki Focus' };

function cards(equipment: unknown[], opts: { attuned?: boolean; itemCards?: unknown } = {}): Map<string, VttPower> {
  const build = ref({
    id: 'b1', name: 'Auden', className: 'Executioner', version: 3, level: 14,
    selectedPowers: { 'atwill-1': { id: 'shuriken', name: 'Poisonous Shuriken' }, 'atwill-2': { id: 'blade', name: 'Blade Power' }, 'atwill-3': { id: 'focus', name: 'Focus Power' } },
    selectedFeats: {}, selectedEquipment: equipment, trainedSkills: [],
    ...(opts.attuned ? { kiFocusAttunement: true } : {}),
  } as never);
  const details = ref(new Map(Object.entries(FIELDS).map(([id, f]) => [id, { fields: f }])) as never);
  const u = usePowerUsage(build, details, ref(SCORES as never), undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, ref(opts.itemCards) as never);
  return new Map(u.sheetPowers.value.map(p => [p.name, p]));
}

describe('the table / delve quick math works the card out with the weapon the Requirement names', () => {
  it('Poisonous Shuriken: the carried shuriken\'s 1d4, +3 and +1 — not the Rubicant Blade\'s +2 and 1d8', () => {
    const c = cards([RAPIER, SHURIKEN]).get('Poisonous Shuriken')!;
    // Dex +5, half level 7, shuriken proficiency +3, Magic Weapon +1.
    assert.equal(c.computedAttackBonus, 16);
    assert.equal(c.computedDamageExpression, '1d4+1');
    assert.equal(c.requiredWeaponName, 'Shuriken');
    assert.equal(c.requiredWeaponNote, undefined);
  });

  it('a held weapon that qualifies is used as before', () => {
    const c = cards([RAPIER, SHURIKEN]).get('Blade Power')!;
    // Dex +5, half level 7, rapier +3, Rubicant Blade +2.
    assert.equal(c.computedAttackBonus, 17);
    assert.equal(c.computedDamageExpression, '1d8+7');
    assert.equal(c.requiredWeaponName, undefined);
  });

  it('nothing carried qualifies: the card says so and borrows no numbers', () => {
    const c = cards([RAPIER]).get('Poisonous Shuriken')!;
    assert.equal(c.computedAttackBonus, null);
    assert.equal(c.computedAttackExpression, null);
    assert.equal(c.computedDamageExpression, null);
    assert.match(c.requiredWeaponNote ?? '', /^Requires shuriken — none carried/);
  });

  it('a carried weapon known as a light blade only from its card (an imported row) is found', () => {
    const LONGSWORD = { id: 'l1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' };
    const BLADE_ROW = { id: 'x2', name: 'Kukri', weaponCategory: 'Military Melee' };
    const unknownGroups = cards([LONGSWORD, BLADE_ROW]).get('Blade Power')!;
    const known = cards([LONGSWORD, BLADE_ROW], { itemCards: { itemGroups: { Kukri: ['light blade'] } } }).get('Blade Power')!;
    assert.equal(known.requiredWeaponName, 'Kukri');
    assert.equal(unknownGroups.requiredWeaponName, undefined, 'its group unknown without the card: left as before');
    assert.equal(unknownGroups.requiredWeaponNote, undefined, 'and never called missing on a guess');
  });

  it('the ki focus saved with no number lends its printed +3 to the shuriken (attuned) and to implement powers', () => {
    const maps = weaponCardMaps([{ name: KI_FOCUS.name, fields: { Enhancement: '+3 Attack rolls and damage rolls', 'Magic Item Type': 'Ki Focus' } }]);
    assert.equal(maps.itemEnhancement[KI_FOCUS.name], 3);
    const before = cards([RAPIER, SHURIKEN, KI_FOCUS], { attuned: true }).get('Poisonous Shuriken')!;
    assert.equal(before.computedAttackBonus, 16, 'without the card the focus reads +0, the shuriken keeps its +1');
    const after = cards([RAPIER, SHURIKEN, KI_FOCUS], { attuned: true, itemCards: maps }).get('Poisonous Shuriken')!;
    assert.equal(after.computedAttackBonus, 18, 'the focus\'s +3 in place of the shuriken\'s +1');
    assert.equal(after.computedDamageExpression, '1d4+3');
    const focus = cards([RAPIER, SHURIKEN, KI_FOCUS], { attuned: true, itemCards: maps }).get('Focus Power')!;
    assert.equal(focus.computedAttackBonus, 15, 'implement power: Dex +5, half level 7, the focus printed +3');
    assert.equal(focus.computedDamageExpression, '1d8+8');
  });
});
