/**
 * 0.8.349 (lane D-ITEMS — lIaMPYTEGukkq3SOTukQ, Bracers of Archery's daily "not on the sheet"): an equipped item's DAILY
 * power is a card on the campaign table's powers bar (0.8.344's carried-item cards read dailies as well as consumables),
 * with the item's own action and text; the sheet's Powers → Item group carries it too (tests/store/builder-flows.test.mts
 * "E1 (lIaMPYTE)"). A psionic item's "Augment N:" tiers stay in the card's text (the delve's bar offers them as tiers).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carriedItemPowers, itemPowerVttCard, printedItemPowers } from '../../packages/client/src/utils/itemPowerCards.ts';

// ID_FMP_MAGIC_ITEM_3183 (Bracers of Archery (epic tier)), production text 2026-11-03.
const BRACERS = {
  Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.',
  Property: 'Gain a +6 item bonus to damage rolls when attacking with a bow or crossbow.',
};
// ID_FMP_MAGIC_ITEM_9674 (Psyweave Cloak +1)
const PSYWEAVE = { Power: 'Power (Daily • Augmentable): Minor Action. You gain resist 5 to all damage until the start of your next turn.Augment 1: Increase the resistance by 5.' };

test('Bracers of Archery: the daily reads as a daily minor-action card with its own text; the property is not a card', () => {
  const powers = printedItemPowers(BRACERS);
  assert.equal(powers.length, 1);
  assert.equal(powers[0].usage, 'daily');
  assert.equal(powers[0].actionType, 'Minor');
  assert.match(powers[0].text, /^Ignore cover on your next attack this turn when using a bow or crossbow\.$/);
});

test('the carried bracers put one daily card on the bar, used like a daily power', () => {
  const build = { selectedEquipment: [{ id: 'row-1', internalId: 'ID_FMP_MAGIC_ITEM_3183', name: 'Bracers of Archery (epic tier)', magicItemType: 'Arms Slot Item', equippedSlot: 'arms' }] };
  const cards = carriedItemPowers(build, new Map([['ID_FMP_MAGIC_ITEM_3183', BRACERS]]));
  assert.equal(cards.length, 1);
  const card = itemPowerVttCard(cards[0]);
  assert.equal(card.usage, 'daily');
  assert.equal(card.usageRaw, 'Daily');
  assert.equal(card.actionType, 'Minor');
  assert.equal(card.effectLine, 'Ignore cover on your next attack this turn when using a bow or crossbow.');
});

test('Psyweave Cloak: an augmentable daily is a daily card; its tier stays in the printed text', () => {
  const [p] = printedItemPowers(PSYWEAVE);
  assert.equal(p.usage, 'daily');
  assert.deepEqual(p.keywords, ['Augmentable']);
  assert.match(p.text, /Augment 1: Increase the resistance by 5\./);
});
