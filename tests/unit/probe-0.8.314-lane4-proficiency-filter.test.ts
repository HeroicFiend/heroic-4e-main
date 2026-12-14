/**
 * Lane-4 adversarial probe for filterAlreadyProficient
 * (packages/client/src/utils/proficiencySummary.ts), beyond what
 * tests/unit/proficiency-choice-filter.test.ts already pins (that file
 * covers a Warlock offered White Lotus Dueling Expertise, and the
 * already-resolved-pick-is-kept case).
 *
 * Adds: a Cleric on the same picker (Holy Symbol should drop), and a
 * "Weapon Proficiency" feat's own picker against a class whose weapon
 * proficiencies arrive as an EXPANDED raw grant list — which is what
 * store.proficiencies (packages/client/src/stores/builder-v3.ts, the
 * `proficiencies` computed) actually feeds this function in production: it
 * reads every id containing "PROFICIENCY" out of context.value.grantedIds,
 * and the engine grants one such id per INDIVIDUAL weapon inside a held
 * category, not just the category itself (proficiencySummary.ts's own
 * top-of-file comment: "a level-1 Fighter carries 71 proficiency grants").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterAlreadyProficient } from '../../packages/client/src/utils/proficiencySummary.js';

const WHITE_LOTUS_WITH_HOLY_SYMBOL = [
  { id: 'ORB', name: 'White Lotus Dueling Expertise (Orb)', shortDescription: 'You gain proficiency with the Orb implement' },
  { id: 'ROD', name: 'White Lotus Dueling Expertise (Rod)', shortDescription: 'You gain proficiency with the Rod implement' },
  { id: 'WAND', name: 'White Lotus Dueling Expertise (Wand)', shortDescription: 'You gain proficiency with the Wand implement' },
  { id: 'HOLY_SYMBOL', name: 'White Lotus Dueling Expertise (Holy Symbol)', shortDescription: 'You gain proficiency with the Holy Symbol implement' },
  { id: 'STAFF', name: 'White Lotus Dueling Expertise (Staff)', shortDescription: 'You gain proficiency with the Staff implement' },
];

test('a Cleric on the same picker sees Holy Symbol dropped, keeps what it lacks', () => {
  const clericProfs = [
    'Implement Proficiency (Holy Symbol)',
    'Simple Melee', 'Simple Ranged', 'Armor Proficiency (Cloth)', 'Armor Proficiency (Leather)',
    'Armor Proficiency (Hide)', 'Armor Proficiency (Chainmail)', 'Shield Proficiency (Light)',
  ];
  const left = filterAlreadyProficient(WHITE_LOTUS_WITH_HOLY_SYMBOL, clericProfs);
  assert.deepEqual(left.map(o => o.id), ['ORB', 'ROD', 'WAND', 'STAFF'],
    'Holy Symbol must be the only row dropped for a Cleric');
});

test('a weapon-proficiency feat drops weapons the class already has (via an EXPANDED category grant), keeps superior ones', () => {
  // A "Weapon Proficiency" feat's own picker: options for a longsword
  // (already covered by a Fighter's Military Melee category — and the
  // engine expands that category into individual weapon PROFICIENCY grants,
  // per store.proficiencies), a superior heavy blade the Fighter was never
  // granted, and a superior polearm likewise never granted.
  const options = [
    { id: 'longsword', name: 'Weapon Proficiency (Longsword)', shortDescription: 'You gain proficiency with the longsword' },
    { id: 'fullblade', name: 'Weapon Proficiency (Fullblade)', shortDescription: 'You gain proficiency with the fullblade' },
    { id: 'spiked-chain', name: 'Weapon Proficiency (Spiked chain)', shortDescription: 'You gain proficiency with the spiked chain' },
  ];
  // The expanded raw list a Fighter's Military Melee category grant would
  // actually produce (mirrors what store.proficiencies assembles from
  // grantedIds — one PROFICIENCY-bearing name per weapon in the category,
  // not just the category label).
  const fighterRawProfs = [
    'Military Melee', 'Simple Melee', 'Simple Ranged',
    'Weapon Proficiency (Longsword)', 'Weapon Proficiency (Battleaxe)', 'Weapon Proficiency (Warhammer)',
    'Armor Proficiency (Cloth)', 'Armor Proficiency (Leather)', 'Armor Proficiency (Hide)',
    'Armor Proficiency (Chainmail)', 'Armor Proficiency (Scale)', 'Armor Proficiency (Plate)',
    'Shield Proficiency (Light)', 'Shield Proficiency (Heavy)',
  ];
  const left = filterAlreadyProficient(options, fighterRawProfs);
  assert.deepEqual(left.map(o => o.id), ['fullblade', 'spiked-chain'],
    'the longsword (already proficient via the expanded category grant) must drop; the two superior weapons must stay');
});

test('the already-resolved weapon pick is kept even though the class now "owns" it via the same feat', () => {
  const options = [
    { id: 'longsword', name: 'Weapon Proficiency (Longsword)', shortDescription: 'You gain proficiency with the longsword' },
    { id: 'fullblade', name: 'Weapon Proficiency (Fullblade)', shortDescription: 'You gain proficiency with the fullblade' },
  ];
  // The character already resolved this slot to Fullblade, and the grant
  // list now (correctly) includes it.
  const rawProfs = ['Military Melee', 'Weapon Proficiency (Fullblade)'];
  const left = filterAlreadyProficient(options, rawProfs, 'fullblade');
  assert.ok(left.some(o => o.id === 'fullblade'), 'the resolved pick must not vanish from its own picker');
});
