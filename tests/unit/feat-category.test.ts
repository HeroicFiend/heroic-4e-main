/**
 * The Feats step's racial / class / multiclass / general split.
 *
 * A user (D&D Discord, 0.8.314 wave): "Hobgoblin Weapon Training & Hobgoblin
 * Phalanx Soldier show up in general, not racial feats." The old test ran
 * against a hand-typed race list that never had the Monster-Manual races on
 * it. The list now comes from the compendium's own race rows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRaceNameSet, categorizeFeat, raceTokens, FALLBACK_RACE_NAMES,
} from '../../packages/client/src/utils/featCategory.js';

const COMPENDIUM_RACES = [
  'Human', 'Dwarf', 'Elf', 'Half-Elf', 'Hobgoblin', 'Longtooth Shifter', 'Razorclaw Shifter',
  'Dragonborn', 'Tiefling', 'Bladeling', 'Gnoll',
];

test('the race set is built from the compendium names, with subrace parents', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.ok(set.has('hobgoblin'), 'hobgoblin is a race');
  assert.ok(set.has('longtooth shifter'), 'the printed subrace name');
  assert.ok(set.has('shifter'), 'and the parent race a prereq may name');
  assert.ok(set.has('half-elf'));
  assert.ok(!raceTokens('Half-Elf').includes('elf'), 'a half-elf is never an elf here');
});

test('an empty compendium list falls back, and the fallback knows hobgoblin', () => {
  const set = buildRaceNameSet([]);
  assert.ok(set.has('hobgoblin'));
  assert.ok(FALLBACK_RACE_NAMES.includes('hobgoblin'));
});

test('hobgoblin feats file under Racial, by name and inside a prereq list', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  // Hobgoblin Phalanx Soldier prints a bare race; Hobgoblin Weapon Training
  // prints an ability score first.
  assert.equal(categorizeFeat({ printPrereqs: 'Hobgoblin' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Str 13, hobgoblin' }, set), 'racial');
});

test('the buckets that already worked keep working', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.equal(categorizeFeat({ printPrereqs: 'Dwarf' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Any divine class' }, set), 'class');
  assert.equal(categorizeFeat({ printPrereqs: 'Assassin' }, set), 'class');
  assert.equal(categorizeFeat({ printPrereqs: 'Wis 13', multiclassTarget: 'Cleric' }, set), 'multiclass');
  assert.equal(categorizeFeat({ printPrereqs: 'Con 15' }, set), 'general');
  assert.equal(categorizeFeat({ printPrereqs: null }, set), 'general');
});

test('a race name inside a longer word is not a race prereq', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  // "elfin" / "humanoid" must not drag a feat into Racial — the old
  // substring test would have.
  assert.equal(categorizeFeat({ printPrereqs: 'Humanoid form' }, set), 'general');
});
