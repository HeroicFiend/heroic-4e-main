/**
 * 0.8.332 — the Oct 3 tracker batch, client side.
 *
 *  - a user, TmFJ5riJWXqk6sS4dAWU: the Mage's Spellbook field is a `<table>` grid and printed as raw markup.
 *  - a user, 5q7iSrscb83CUyYVhOXR: a Short Spear + Alfsair Spear +3 is implement-capable through its enchantment
 *    half; the Gear step's attack-implement star is honoured by the sheet's and the seat's implement resolver.
 *  - a user, DZbvEU9eyNlES8zhtsmD: a familiar's card and another class's cantrip are never slot picks on import.
 *  - a user, 2g9DDpLsIlWVkqyIcONY: a cached-stats field that nests an array inside an array is dropped from the
 *    save instead of refusing the whole document.
 *
 * Run: node --import tsx --test tests/unit/fix-0.8.332-tickets.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gridTableText } from '../../packages/client/src/components/powercards/types.ts';
import { isImplementCapable } from '../../packages/client/src/utils/implementCapable.ts';
import { isFeatGrantedCard } from '../../packages/client/src/utils/importPowerSlots.ts';
import { nestsArrays, withoutUnsaveableStats } from '../../packages/client/src/utils/firestoreSafe.ts';

test('the spellbook table prints as a readable line, other fields untouched', () => {
  const raw = '<table>Level\tEncounter\tDaily\tUtility\r   1            1           1         0\r   2            1           1         1\r  3-4          2           1         1\r 22-30        3           3         5</table>';
  assert.equal(gridTableText(raw), 'Encounter / Daily / Utility by level: 1: 1/1/0; 2: 1/1/1; 3-4: 2/1/1; 22-30: 3/3/5');
  assert.equal(gridTableText('2 + Intelligence modifier force damage.'), '2 + Intelligence modifier force damage.');
  assert.equal(gridTableText('<table>just one row</table>'), 'just one row');
});

test('a composed weapliment is implement-capable through its enchantment half', () => {
  const alfsair = { tag: 'modify', attrs: { name: 'this', Field: '_ImplementForClass', value: 'Druid,Shaman' } };
  const spear = { name: 'Short Spear', weaponGroup: 'Spear', rawRules: [] as Array<{ tag: string; attrs?: Record<string, string> }>,
    enchantment: { name: 'Alfsair Spear +3', internalId: 'ID_FMP_MAGIC_ITEM_5725', rawRules: [{ tag: 'statadd', attrs: { name: 'Nature Misc', type: 'item', value: '+3' } }, alfsair] } };
  assert.equal(isImplementCapable(spear), true);
  assert.equal(isImplementCapable({ ...spear, enchantment: null }), false);
  assert.equal(isImplementCapable({ name: 'Short Spear', weaponGroup: 'Spear', enchantment: { name: 'Flaming Spear +1', rawRules: [] } }), false);
  assert.equal(isImplementCapable({ name: 'Quarterstaff', weaponGroup: 'Staff' }), true);
});

test('the import leaves a familiar card and another class\'s cantrip out of the numbered slots', () => {
  const classes = new Set(['sorcerer']);
  assert.equal(isFeatGrantedCard({ internalId: 'ID_TIV_FAMILIAR-6', name: 'Familiar: Dragonling', className: null, powerType: null, level: null }, classes), true);
  assert.equal(isFeatGrantedCard({ internalId: 'ID_FMP_POWER_1930', name: 'Prestidigitation', className: 'Wizard', powerType: 'Feature', level: null }, classes), true);
  // The class's own feature card stays a pick (Shade Form on an assassin, 0.8.279), as does any attack power.
  assert.equal(isFeatGrantedCard({ internalId: 'ID_FMP_POWER_9', name: 'Shade Form', className: 'Assassin', powerType: 'Feature', level: null }, new Set(['assassin'])), false);
  assert.equal(isFeatGrantedCard({ internalId: 'ID_FMP_POWER_5840', name: 'Blazing Starfall', className: 'Sorcerer', powerType: 'Attack', level: 1 }, classes), false);
  // A leveled feature power of another class (a multiclass pick) is still a pick.
  assert.equal(isFeatGrantedCard({ internalId: 'ID_FMP_POWER_1', name: 'X', className: 'Wizard', powerType: 'Feature', level: 2 }, classes), false);
});

test('a save drops only the cached-stats field that nests arrays, and says which', () => {
  assert.equal(nestsArrays({ a: [1, 2], b: { c: [{ d: [1] }] } }), false);
  assert.equal(nestsArrays({ buckets: [['key', [{ value: 1 }]]] }), true);
  const { stats, dropped } = withoutUnsaveableStats({ maxHp: 84, powerRules: { buckets: [['Aegis,close:size', [{ value: 1 }]]] }, attackRiders: [{ t: 'attack' }] });
  assert.deepEqual(dropped, ['powerRules']);
  assert.deepEqual(stats, { maxHp: 84, attackRiders: [{ t: 'attack' }] });
  assert.deepEqual(withoutUnsaveableStats({ powerRules: { buckets: [{ key: 'k', bonuses: [{ value: 1 }] }] } }).dropped, []);
});
