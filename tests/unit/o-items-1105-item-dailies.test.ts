/**
 * 0.8.351 (lane O-ITEMS — lIaMPYTEGukkq3SOTukQ, Bracers of Archery's daily "used" state). The campaign table keeps an item
 * power's used mark in the character's live doc (`powersUsed`, read back on a reload) under `item:<row>:<n>`; the sheet's
 * session cards marked the same daily under `item:<row>#<card>#<n>`, so one place never saw the other's mark. The sheet
 * now uses the table's key for the card the table reads (useSheetData `itemPowerItems` → utils/itemPowerCards).
 *
 * Run: node --import tsx --test tests/unit/o-items-1105-item-dailies.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carriedItemPowers, itemPowerUseKey, tableCardFor } from '../../packages/client/src/utils/itemPowerCards.ts';

// ID_FMP_MAGIC_ITEM_3183 (Bracers of Archery (epic tier)), production text 2026-11-05.
const BRACERS = {
  Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.',
  Property: 'Gain a +6 item bonus to damage rolls when attacking with a bow or crossbow.',
};

test('Bracers of Archery: the sheet marks its daily under the very key the table does', () => {
  const build = { selectedEquipment: [{ id: 'row-1', internalId: 'ID_FMP_MAGIC_ITEM_3183', name: 'Bracers of Archery (epic tier)', magicItemType: 'Arms Slot Item', equippedSlot: 'arms' }] };
  const [tableCard] = carriedItemPowers(build, new Map([['ID_FMP_MAGIC_ITEM_3183', BRACERS]]));
  const sheetTable = tableCardFor([{ cardId: 'ID_FMP_MAGIC_ITEM_3183', enchantment: false, hasPowers: true }]);
  assert.equal(itemPowerUseKey('row-1', 'ID_FMP_MAGIC_ITEM_3183', 0, sheetTable), tableCard.cardId);
  assert.equal(tableCard.cardId, 'item:row-1:0');
});

test('an enchanted item: the enchantment\'s power is the table\'s card; the base card keeps the sheet\'s own key', () => {
  const t = tableCardFor([{ cardId: 'BASE', enchantment: false, hasPowers: true }, { cardId: 'ENCH', enchantment: true, hasPowers: true }]);
  assert.equal(t, 'ENCH');
  assert.equal(itemPowerUseKey('row-2', 'ENCH', 0, t), 'item:row-2:0');
  assert.equal(itemPowerUseKey('row-2', 'BASE', 0, t), 'item:row-2#BASE#0');
  assert.equal(tableCardFor([{ cardId: 'BASE', enchantment: false, hasPowers: true }, { cardId: 'ENCH', enchantment: true, hasPowers: false }]), 'BASE');
  assert.equal(tableCardFor([{ cardId: 'BASE', enchantment: false, hasPowers: false }]), null);
});
