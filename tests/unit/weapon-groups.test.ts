/**
 * 0.8.359 — PjcL3MPb2OOgDT7wnIh3: the whip's group. A weapon's group text is read through one function, and
 * "Whip" — the value the compendium row carried, and every saved whip still carries — is the flail group.
 *
 * Run: node --import tsx --test tests/unit/weapon-groups.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { weaponGroupList } from '../../packages/client/src/utils/weaponGroups.js';

describe('weaponGroupList', () => {
  it('reads a group, or several, lowercase and in order', () => {
    assert.deepEqual(weaponGroupList('Flail'), ['flail']);
    assert.deepEqual(weaponGroupList('Heavy Blade, Polearm'), ['heavy blade', 'polearm']);
    assert.deepEqual(weaponGroupList('Axe/Spear'), ['axe', 'spear']);
    assert.deepEqual(weaponGroupList(' Light blade '), ['light blade']);
  });
  it('nothing in, nothing out', () => {
    assert.deepEqual(weaponGroupList(''), []);
    assert.deepEqual(weaponGroupList(null), []);
    assert.deepEqual(weaponGroupList(undefined), []);
    assert.deepEqual(weaponGroupList(' , '), []);
  });
  it('a saved whip (group "Whip") is a flail', () => {
    assert.deepEqual(weaponGroupList('Whip'), ['flail']);
    assert.deepEqual(weaponGroupList('whip'), ['flail']);
  });
  it('and is not counted twice beside the real group', () => {
    assert.deepEqual(weaponGroupList('Flail, Whip'), ['flail']);
    assert.deepEqual(weaponGroupList('Whip, Light Blade'), ['flail', 'light blade']);
  });
  it('a group that merely contains the word is left alone', () => {
    assert.deepEqual(weaponGroupList('Whipsword'), ['whipsword']);
  });
});
