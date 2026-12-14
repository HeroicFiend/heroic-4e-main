/**
 * 0.8.342 (PAvgJySC4y6gJGlCremY): Revenants and the vampire bloodline.
 *
 * - A Revenant is a living creature (its Undead trait counts it as living AND undead) until it takes Death's
 *   Blessing ("You are no longer considered a living creature"). Every Revenant was refused "Living humanoid race".
 * - "Vampire Bloodline feat" (Scent of Blood) names a feat FAMILY — any feat whose data `type` is Vampire Bloodline —
 *   and no feat bears that name, so the "X feat" test refused everyone.
 * - Paragon paths read the same checker; their request now carries the feats (Bloodknight / Deadstalker's
 *   "Vampiric Heritage feat") and the counted-as race (a Revenant's race in life).
 *
 * Prereq strings are verbatim from the compendium.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, setFeatFamiliesForTest, type BuildContext } from '../../packages/server/src/services/builder.js';

const VAMPIRIC_HERITAGE = 'Living humanoid race; !bloodline or Vampire Bloodline';
const SCENT_OF_BLOOD = '21st level, Vampire Bloodline feat; Epic Tier; !bloodline or Vampire Bloodline';
const DEADSTALKER = 'Vampiric Heritage feat';
const SYLVAN_ARCHER = 'Elf, ranger';

setFeatFamiliesForTest([
  ['Vampiric Heritage', 'Vampire Bloodline'],
  ["Night's Sight", 'VampireBloodline'],
  ['Vistani Heritage', 'Vistani Bloodline'],
]);

const revenant = (feats: string[] = [], extra: Partial<BuildContext> = {}): BuildContext => ({
  level: 21, className: 'Ranger', raceName: 'Revenant', countsAsRaces: ['Elf'],
  selectedFeatNames: feats, grantedFeatNames: [], ...extra,
});

test('a Revenant meets "Living humanoid race" until it takes Death\'s Blessing', () => {
  assert.equal(checkFeatEligibility(VAMPIRIC_HERITAGE, 'Heroic', 21, revenant()).eligible, true);
  const blessed = checkFeatEligibility(VAMPIRIC_HERITAGE, 'Heroic', 21, revenant(["Death's Blessing"]));
  assert.equal(blessed.eligible, false);
  assert.match(blessed.note, /Death's Blessing/);
});

test('"Vampire Bloodline feat" is met by any feat of that bloodline, and only by one', () => {
  assert.equal(checkFeatEligibility(SCENT_OF_BLOOD, 'Epic', 21, revenant()).eligible, false);
  assert.equal(checkFeatEligibility(SCENT_OF_BLOOD, 'Epic', 21, revenant(['Vampiric Heritage'])).eligible, true);
  assert.equal(checkFeatEligibility(SCENT_OF_BLOOD, 'Epic', 21, revenant(["Night's Sight"])).eligible, true,
    'the family key ignores the data\'s spacing ("VampireBloodline")');
  assert.equal(checkFeatEligibility(SCENT_OF_BLOOD, 'Epic', 21, revenant(['Vistani Heritage'])).eligible, false,
    'another bloodline does not count');
});

test('paragon paths: a taken feat and a race in life count', () => {
  assert.equal(checkFeatEligibility(DEADSTALKER, null, 11, revenant([], { level: 11 })).eligible, false);
  assert.equal(checkFeatEligibility(DEADSTALKER, null, 11, revenant(['Vampiric Heritage'], { level: 11 })).eligible, true);
  assert.equal(checkFeatEligibility(SYLVAN_ARCHER, null, 11, revenant([], { level: 11 })).eligible, true,
    'an Elf in life is an elf for "Elf, ranger"');
  assert.equal(checkFeatEligibility(SYLVAN_ARCHER, null, 11, revenant([], { level: 11, countsAsRaces: ['Dwarf'] })).eligible, false);
});
