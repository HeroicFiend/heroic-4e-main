/**
 * 0.8.342 round 2 — the tabletop's player drawer reads the held weapons' own cards, as the delve seat does.
 *
 * The drawer's power cards (VttPage → usePowerUsage) price a weapon from a NAME table. "Blade of Annihilation" — the
 * Infernal Pact Weapon, renamed for its item — is in no table: the drawer rolled a user's Soul Eater with a 1d8 and no
 * proficiency bonus. The delve seat has handed the math the cards' dice since 0.8.319 and their proficiency since
 * 0.8.342 (heroSetup); the drawer now reads the same two maps (utils/weaponCardMaps), from the cards it loads itself.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { ref } from 'vue';

type Any = any;

const BLADE = {
  id: '66716610-e461-42cd-aa09-adf8df658538', internalId: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2', name: 'Blade of Annihilation',
  weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', equippedSlot: 'mainHand', grantedBy: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2_ITEM',
};
const ROD = {
  id: '55a39b55-0c52-4a9f-b18b-2efab2edfd6a', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_104', name: 'Accurate rod', weaponGroup: 'Rod',
  equippedSlot: 'implement',
};
const SOUL_EATER = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
  Keywords: 'Arcane, Implement, Necrotic, Weapon', Target: 'One creature', Attack: 'Charisma vs. AC',
  Hit: '1[W] + Charisma modifier necrotic damage, and you gain a +2 power bonus to your next attack roll against the target before the end of your next turn.\rLevel 21: 2[W] + Charisma modifier necrotic damage.',
  Class: 'Warlock',
};
const PROFICIENCIES = ['Simple Melee', 'Military Melee', 'Weapon Proficiency (Infernal Pact Weapon)'];
const build = () => ({
  version: 3, level: 15, className: 'Hexblade', selectedPowers: {}, selectedFeats: [], trainedSkills: [],
  selectedEquipment: [BLADE, ROD],
});

test('the held weapons\' cards: the pact blade is a 1d12 weapon with a +2 proficiency bonus', async () => {
  const { fetchHeldWeaponCards, weaponCardMaps } = await import('../../packages/client/src/utils/weaponCardMaps.js');
  const cards = await fetchHeldWeaponCards(build());
  const blade = cards.find(c => c.name === 'Blade of Annihilation');
  assert.ok(blade, JSON.stringify(cards.map(c => c.name)));
  const maps = weaponCardMaps(cards, PROFICIENCIES);
  assert.equal(maps.itemDice['Blade of Annihilation'], '1d12');
  assert.equal(maps.itemProficiency['Blade of Annihilation'], 2);
  // Not proficient (a save that says so): the card's bonus does not count.
  assert.equal(weaponCardMaps(cards, ['Simple Melee']).itemProficiency['Blade of Annihilation'], 0);
  // A carried, unequipped row is not read.
  const carried = await fetchHeldWeaponCards({ selectedEquipment: [{ ...BLADE, equippedSlot: undefined }] });
  assert.deepEqual(carried, []);
});

test('the drawer re-reads the cards only when what is held changes', async () => {
  const { heldWeaponKey } = await import('../../packages/client/src/utils/weaponCardMaps.js');
  const key = heldWeaponKey(build());
  assert.equal(heldWeaponKey({ ...build(), className: 'Warlock' }), key, 'a weapliment re-read of the same rows');
  assert.notEqual(heldWeaponKey({ ...build(), selectedEquipment: [{ ...BLADE, equippedSlot: undefined }, ROD] }), key, 'the blade put away');
  assert.equal(heldWeaponKey(null), '');
});

test('the drawer\'s Soul Eater card: +2 proficiency and the 1d12 die with the cards, the old numbers without them', async () => {
  const { fetchHeldWeaponCards, weaponCardMaps } = await import('../../packages/client/src/utils/weaponCardMaps.js');
  const { usePowerUsage } = await import('../../packages/client/src/composables/usePowerUsage.js');
  const maps = weaponCardMaps(await fetchHeldWeaponCards(build()), PROFICIENCIES);
  const card = (withCards: boolean) => {
    const u = usePowerUsage(
      ref(build() as never),
      ref(new Map([['ID_FMP_POWER_13680', { fields: SOUL_EATER }]])) as never,
      ref({ Str: 11, Con: 20, Dex: 15, Int: 11, Wis: 12, Cha: 22 } as never),
      ref([{ id: 'ID_FMP_POWER_13680', name: 'Soul Eater' }]),
      ref({ attackRiders: [], proficiencies: PROFICIENCIES }),
      undefined, undefined,
      withCards ? ref(maps.itemDice) : undefined,
      withCards ? ref(maps.itemProficiency) : undefined,
    );
    return u.sheetPowers.value.find(p => p.name === 'Soul Eater') as Any;
  };
  const before = card(false);
  const after = card(true);
  // Cha +6, half level +7, no riders in this stamp: the blade's +2 is the difference.
  assert.equal(before.computedAttackBonus, 13);
  assert.equal(after.computedAttackBonus, 15);
  assert.match(after.computedDamageExpression, /^1d12\+6$/);
  assert.doesNotMatch(before.computedDamageExpression ?? '', /^1d12/);
});

test('VttPage hands the drawer the same two maps, built from the cards it loads for the player', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  // 0.8.344: the carried items' powers ride after the two maps (playerItemPowers — a user's potions at the table).
  // 0.8.351 re-anchor (T-PINS). V-CTABLE (lanes/v-ctable-1105.md): "usePowerUsage: `usesMax` input … VttPage:
  // `playerUsesMax` (a LAZY computed)" — the per-encounter use counts ride last, after the item powers. The two maps
  // still sit in their slots, which is what this row proves.
  // 0.8.362 (C1KXpVa5): the cards' printed groups and Enhancement lines ride last (playerItemCards).
  // 0.8.365 (c7XKR4Cp): the options also ask for every basic action at a campaign table (allBasicActions).
  assert.match(src, /usePowerUsage\(playerBuild, powerDetailMap, playerAbilities, playerGrantedPowers, playerStamp, provingEngineBar, playerPowerModifications, playerItemDice, playerItemProficiency(?:, playerItemPowers(?:, playerUsesMax(?:, playerItemCards(?:, \{ promoteFollowUp: true(?:, allBasicActions: \(\) => !isProving\.value)? \})?)?)?)?\)/);
  // Re-read whenever the held rows or the stamped proficiencies change (a character picked, a gear save).
  assert.match(src, /watch\(\(\) => `\$\{heldWeaponKey\(playerBuild\.value\)\}#\$\{\(playerStamp\.value\?\.proficiencies \?\? \[\]\)\.join\('\|'\)\}`/);
  assert.match(src, /fetchHeldWeaponCards\(build\)/);
  assert.match(src, /weaponCardMaps\(cards, proficiencies\)/);
  // The seat reads the same helper.
  const seat = readFileSync(new URL('../../packages/client/src/proving/heroSetup.ts', import.meta.url), 'utf8');
  assert.match(seat, /weaponCardMaps\(sources\.items, stamp\?\.proficiencies\)/);
});
