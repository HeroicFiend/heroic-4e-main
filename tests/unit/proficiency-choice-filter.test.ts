/**
 * A proficiency pick must not offer what the character already has.
 *
 * (0.8.314 wave): "White Lotus Dueling Expertise (Gain an additional
 * implement) offered Rod and Wand — my warlock has both already." The option
 * rows are per-type feature entries whose own ids are NOT the proficiency
 * ids, so the already-granted filter never saw the overlap. Strings below are
 * verbatim from prod (/api/entries/… for
 * ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_ROD and friends).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  optionProficiencyToken, heldProficiencyTokens, filterAlreadyProficient,
} from '../../packages/client/src/utils/proficiencySummary.js';

const WHITE_LOTUS = [
  { id: 'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_ORB', name: 'White Lotus Dueling Expertise (Orb)', shortDescription: 'You gain proficiency with the Orb implement' },
  { id: 'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_ROD', name: 'White Lotus Dueling Expertise (Rod)', shortDescription: 'You gain proficiency with the Rod implement' },
  { id: 'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_WAND', name: 'White Lotus Dueling Expertise (Wand)', shortDescription: 'You gain proficiency with the Wand implement' },
  { id: 'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_STAFF', name: 'White Lotus Dueling Expertise (Staff)', shortDescription: 'You gain proficiency with the Staff implement' },
];

/** What a warlock's grant list actually reads like. */
const WARLOCK_PROFS = [
  'Implement Proficiency (Rod)', 'Implement Proficiency (Wand)',
  'Simple Melee', 'Simple Ranged', 'Armor Proficiency (Cloth)', 'Armor Proficiency (Leather)',
];

test('the proficiency a row would grant is read off the row', () => {
  assert.equal(optionProficiencyToken(WHITE_LOTUS[1]), 'rod');
  assert.equal(optionProficiencyToken({ name: 'Implement Proficiency (Orb)' }), 'orb');
  assert.equal(optionProficiencyToken({ name: 'Armor Proficiency: Hide' }), 'hide');
  assert.equal(
    optionProficiencyToken({ name: 'Armor Proficiency (Chainmail)', shortDescription: 'You gain proficiency with chainmail.' }),
    'chainmail');
});

test('a row that grants no proficiency is left alone', () => {
  assert.equal(optionProficiencyToken({ name: 'Weapon Focus (Heavy Blade)', shortDescription: '+1 damage with heavy blades' }), null);
  assert.equal(optionProficiencyToken({ name: 'Toughness' }), null);
});

test("the held list answers to both its printed name and the bare type", () => {
  const held = heldProficiencyTokens(WARLOCK_PROFS);
  assert.ok(held.has('rod'));
  assert.ok(held.has('implement proficiency (rod)'));
  assert.ok(held.has('cloth'));
});

test('the warlock is offered only the implements he lacks', () => {
  const left = filterAlreadyProficient(WHITE_LOTUS, WARLOCK_PROFS);
  assert.deepEqual(left.map(o => o.name), [
    'White Lotus Dueling Expertise (Orb)',
    'White Lotus Dueling Expertise (Staff)',
  ]);
});

test('the pick already made stays in its own picker', () => {
  const left = filterAlreadyProficient(WHITE_LOTUS, [...WARLOCK_PROFS, 'Implement Proficiency (Orb)'],
    'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_ORB');
  assert.ok(left.some(o => o.id === 'ID_INTERNAL_CLASS_FEATURE_TIV_FEAT_D402-01_ORB'));
});

test('weapon and armor proficiency picks filter the same way', () => {
  const opts = [
    { id: 'a', name: 'Weapon Proficiency (Bastard sword)', shortDescription: 'You gain proficiency with the bastard sword' },
    { id: 'b', name: 'Weapon Proficiency (Katar)', shortDescription: 'You gain proficiency with the katar' },
    { id: 'c', name: 'Armor Proficiency (Scale)', shortDescription: 'You gain proficiency with scale armor' },
  ];
  const left = filterAlreadyProficient(opts, ['Weapon Proficiency (Bastard sword)', 'Armor Proficiency (Scale)']);
  assert.deepEqual(left.map(o => o.id), ['b']);
});

test('with no proficiency list known, nothing is removed', () => {
  assert.equal(filterAlreadyProficient(WHITE_LOTUS, []).length, WHITE_LOTUS.length);
});
