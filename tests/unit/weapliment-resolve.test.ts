import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, resolveWeapliments } from '../../packages/shared/src/interpreter/context.ts';
import type { EquippedItem } from '../../packages/shared/src/interpreter/types.ts';

// Weapliment resolution: weapons that double as implements. implementType
// historically kept only the FIRST _ImplementEquiv type ("Rod, Staff, Wand"
// → 'rod'), starving typed conditional buckets ("wand implement:attack" —
// Battle Song Expertise). implementTypes now carries the full list.

function weapon(name: string): EquippedItem {
  return { internalId: `ID_TEST_${name.toUpperCase()}`, name, itemSlot: 'Weapon', enhancementBonus: 2 };
}

test('_ImplementEquiv "this" keeps ALL listed types on implementTypes', () => {
  const ctx = createContext(5);
  ctx.equipment.mainHand = weapon('Songblade');
  ctx.modifications.push({
    field: '_ImplementEquiv', targetName: 'this',
    value: 'Rod, Staff, Wand', sourceEntryId: 'ID_TEST_SRC',
  });
  resolveWeapliments(ctx);
  assert.equal(ctx.equipment.mainHand.implementType, 'rod'); // first (compat)
  assert.deepEqual(ctx.equipment.mainHand.implementTypes, ['rod', 'staff', 'wand']);
  assert.equal(ctx.equipment.implement, ctx.equipment.mainHand); // promoted
});

test('two _ImplementEquiv mods merge their type lists', () => {
  const ctx = createContext(5);
  ctx.equipment.mainHand = weapon('Songblade');
  ctx.modifications.push(
    { field: '_ImplementEquiv', targetName: 'this', value: 'Wand', sourceEntryId: 'A' },
    { field: '_ImplementEquiv', targetName: 'Songblade', value: 'Instrument, Wand', sourceEntryId: 'B' },
  );
  resolveWeapliments(ctx);
  assert.deepEqual(ctx.equipment.mainHand.implementTypes, ['wand', 'instrument']);
});

test('_ImplementForPower promotes the weapon without inventing a type', () => {
  const ctx = createContext(5);
  ctx.equipment.mainHand = weapon("Bard's Songblade +1");
  ctx.modifications.push({
    field: '_ImplementForPower', targetName: 'this',
    value: 'ID_FMP_CLASS_104', sourceEntryId: 'ID_TEST_SRC',
  });
  resolveWeapliments(ctx);
  assert.equal(ctx.equipment.implement, ctx.equipment.mainHand);
  assert.equal(ctx.equipment.mainHand.implementTypes, undefined);
});
