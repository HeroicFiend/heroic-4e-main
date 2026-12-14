/**
 * 0.8.344 (tracker mdZNdqj2NjsJTxJgqZjG — "Potions don't seem to work"): a carried item's limited-use
 * power is a card on the play-session powers bar. A Potion of Vigor (official, or the reporter's homebrew copy with
 * its own price) had no card to use at a campaign's table and nothing in the Gear tab; a delve's engine bar was the
 * only place item powers appeared.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { printedItemPowers, carriedItemPowers, itemPowerVttCard, itemRowsWithPowers, itemRowFieldIds } from '../../packages/client/src/utils/itemPowerCards.ts';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';

// The compendium's own Potion of Vigor (heroic tier) fields, and the reporter's homebrew copy (same Power line).
const VIGOR = { Gold: '160', Level: '9', Power: 'Power (Consumable): Minor Action. Drink this potion and spend a healing surge. You do not gain hit points as normal. Instead, gain 15 temporary hit points.' };
const HB = 'homebrew:samplePack0000000001:sampleEntry000000001';

test('the power line reads the same whether the usage words sit in the field name or at the head of the text', () => {
  const [a] = printedItemPowers(VIGOR);
  assert.equal(a.usage, 'consumable');
  assert.equal(a.actionType, 'Minor');
  assert.match(a.text, /^Drink this potion and spend a healing surge/);
  const [b] = printedItemPowers({ 'Power (Daily ✦ Healing)': 'Minor Action. You regain hit points as if you had spent a healing surge.' });
  assert.equal(b.usage, 'daily');
  assert.deepEqual(b.keywords, ['Healing']);
  const [c] = printedItemPowers({ 'Power (Encounter)': 'Immediate Interrupt. Trigger: An enemy hits you.' });
  assert.equal(c.actionType, 'Immediate Interrupt');
  assert.equal(printedItemPowers({ Property: 'You gain a +1 item bonus to Athletics checks.' }).length, 0, 'a property is no power');
  assert.equal(printedItemPowers({ 'Power (At-Will)': 'Free Action. Change the weapon\'s damage type.' }).length, 0, 'nothing to track at will');
});

test('a carried potion (homebrew or official) becomes one counted card; mundane gear does not', () => {
  const build = { selectedEquipment: [
    { id: 'kit', name: "Adventurer's Kit" },
    { id: HB, internalId: HB, name: 'Potion of Vigor (heroic tier)', magicItemType: 'Potion', quantity: 2 },
    { id: '3b7ac457', internalId: 'ID_FMP_MAGIC_ITEM_3952', name: 'Potion of Vigor (heroic tier)', magicItemType: 'Potion' },
  ] };
  assert.deepEqual(itemRowsWithPowers(build).map(r => r.id), [HB, '3b7ac457']);
  assert.deepEqual(itemRowFieldIds(itemRowsWithPowers(build)[1]), ['ID_FMP_MAGIC_ITEM_3952']);
  const powers = carriedItemPowers(build, new Map([[HB, VIGOR], ['ID_FMP_MAGIC_ITEM_3952', VIGOR]]));
  assert.deepEqual(powers.map(p => [p.cardId, p.quantity]), [[`consumed:${HB}`, 2], ['consumed:3b7ac457', 1]]);
  const card = itemPowerVttCard(powers[0], 2);
  assert.equal(card.name, 'Potion of Vigor (heroic tier) — 2 of 2 left');
  assert.equal(card.usage, 'daily');
  assert.equal(card.usageRaw, 'Consumable');
  assert.equal(card.actionType, 'Minor');
  assert.equal(card.itemRowId, HB);
});

test('on a play-session bar a stack counts down, a spent potion stays spent through an extended rest, and a mis-click comes back', () => {
  const build = ref({ level: 1, selectedEquipment: [{ id: HB, internalId: HB, name: 'Potion of Vigor (heroic tier)', magicItemType: 'Potion', quantity: 2 }] } as never);
  const items = ref(carriedItemPowers(build.value, new Map([[HB, VIGOR]])));
  const pu = usePowerUsage(build, ref(new Map()), undefined, undefined, undefined, undefined, undefined, undefined, undefined, items);
  const card = () => pu.powers.value.find(p => p.itemRowId === HB) as VttPower;
  assert.ok(card(), 'the potion is on the bar');
  pu.usePower(card());
  assert.equal(pu.consumableLeft(card().id), 1);
  assert.equal(pu.isPowerUsed(card().id), false, 'one left, still usable');
  assert.match(card().name, /1 of 2 left/);
  pu.usePower(card());
  assert.equal(pu.isPowerUsed(card().id), true, 'both drunk');
  pu.extendedRest();
  assert.equal(pu.isPowerUsed(card().id), true, 'a drunk potion stays drunk after a rest');
  pu.unmarkPowerUsed(card().id);
  assert.equal(pu.consumableLeft(card().id), 1, 'a mis-click is taken back one at a time');
});

test('a delve keeps its own engine bar: no item cards are added there', () => {
  const build = ref({ level: 1, selectedEquipment: [{ id: HB, internalId: HB, name: 'Potion of Vigor (heroic tier)', magicItemType: 'Potion' }] } as never);
  const items = ref(carriedItemPowers(build.value, new Map([[HB, VIGOR]])));
  const engineBar = ref({ powers: [] });
  const pu = usePowerUsage(build, ref(new Map()), undefined, undefined, undefined, engineBar as never, undefined, undefined, undefined, items);
  assert.equal(pu.powers.value.some(p => p.itemRowId), false);
});
