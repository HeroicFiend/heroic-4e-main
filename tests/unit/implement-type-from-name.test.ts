/**
 * Reading an implement's type off its own name.
 *
 * (yoIqs4YskfjEoQUlpLrn): the PHB's mundane implements are bare rows —
 * "Holy Symbol" (ID_FMP_GEAR_27), "Totem" (ID_FMP_GEAR_87), "Ki Focus"
 * (ID_FMP_GEAR_115) — with implementGroup, implementEquiv and magicItemType
 * all null. The readers only knew the " … Implement" suffix form, so a held
 * holy symbol had no type and every typed implement bucket (Versatile
 * Expertise's implement half, the implement Expertise family) failed closed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { implementTypeFromName } from '@heroic4e/shared/rules/attackRiders.js';

test('the bare PHB rows name their own type', () => {
  assert.equal(implementTypeFromName('Holy Symbol'), 'holy symbol');
  assert.equal(implementTypeFromName('Totem'), 'totem');
  assert.equal(implementTypeFromName('Ki Focus'), 'ki focus');
  assert.equal(implementTypeFromName('Wand'), 'wand');
});

test('the suffix form still reads', () => {
  assert.equal(implementTypeFromName('Rod Implement'), 'rod');
  assert.equal(implementTypeFromName('Tome Implement'), 'tome');
  assert.equal(implementTypeFromName('Staff Implement'), 'staff');
});

test('the reading is exact — a name that merely contains the word is not a type', () => {
  // These carry their type in Magic Item Type; a loose search here would
  // also read a type into rows that are not implements at all.
  assert.equal(implementTypeFromName('Staff of Ruin +1'), null);
  assert.equal(implementTypeFromName('Rod of Reaving'), null);
  assert.equal(implementTypeFromName('Symbol of Victory'), null);
  assert.equal(implementTypeFromName('Longsword'), null);
  assert.equal(implementTypeFromName(''), null);
  assert.equal(implementTypeFromName(null), null);
});
