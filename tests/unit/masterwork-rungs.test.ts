/**
 * Which masterwork a suit of magic armor lands on at a given bonus.
 *
 * (0.8.314 wave): "one does not buy masterwork armor and magic armor
 * separately; buying magic armor at a level where masterwork is available
 * should be automatic — you should buy the magic armor and then the builder
 * should ask you what kind of masterwork it is that [is] legal at that level
 * of enchantment." The PHB ladder starts at +4 and has one more rung at +6,
 * so per family a bonus reaches at most one rung and the builder can name it
 * rather than ask. The list form is kept for a ladder that ever does put two
 * rungs within the same reach.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  masterworkRungsAt, masterworkRungFor,
} from '@heroic4e/shared/rules/masterworkArmor.js';

test('below the ladder there is nothing to pick', () => {
  for (const enh of [0, 1, 2, 3]) {
    assert.deepEqual(masterworkRungsAt('chain', enh), [], `+${enh} is below the PHB's first rung`);
    assert.equal(masterworkRungFor('chain', enh), null);
  }
});

test("a user's chainmail: forgemail at +4, spiritmail at +6", () => {
  assert.equal(masterworkRungFor('chain', 4)?.name, 'Forgemail');
  assert.equal(masterworkRungFor('chain', 5)?.name, 'Forgemail', 'no +5 rung — it sits on +4');
  assert.equal(masterworkRungFor('chain', 6)?.name, 'Spiritmail');
  assert.equal(masterworkRungFor('Chainmail', 6)?.name, 'Spiritmail', 'the Full Text spelling too');
});

test('every family answers, best rung first', () => {
  for (const [category, four, six] of [
    ['cloth', 'Feyweave', 'Starweave'],
    ['leather', 'Feyleather', 'Starleather'],
    ['hide', 'Darkhide', 'Elderhide'],
    ['scale', 'Wyrmscale', 'Elderscale'],
    ['plate', 'Warplate', 'Godplate'],
  ] as const) {
    assert.equal(masterworkRungFor(category, 4)?.name, four);
    assert.equal(masterworkRungFor(category, 6)?.name, six);
    const both = masterworkRungsAt(category, 6);
    assert.deepEqual(both.map(r => r.name), [six, four], 'best first, both qualify');
  }
});

test('a family with no PHB ladder is never upgraded', () => {
  assert.deepEqual(masterworkRungsAt('Light Shields', 6), []);
  assert.deepEqual(masterworkRungsAt('Studded Leather', 6), []);
  assert.deepEqual(masterworkRungsAt(null, 6), []);
  assert.deepEqual(masterworkRungsAt('plate', null), []);
});
