/**
 * 0.8.315 lane A, item 4 — the feat-power swap is READ, not listed.
 *
 * 0.8.314 bridged Improved Razor Storm with a one-row named registry, because the compendium carries no link
 * between a feat and the power it replaces: the feat has no grant, and the replacement entry (Display "Feat
 * Power") has no class and no feat of its own. The only machine-readable link is the sentence the feat prints.
 *
 * It comes in two shapes, and prod carries both:
 *   • "Replace your razor storm power with the following power."          (ID_FMP_FEAT_1059)
 *     → the replacement carries the FEAT's own name (Improved Razor Storm the power, ID_FMP_POWER_5600).
 *   • "Replace your shadow jaunt racial power with the shade step power." (ID_FMP_FEAT_3462, ID_FMP_FEAT_3460)
 *     → the replacement is named outright (Shade Step ID_FMP_POWER_13472, Demonic Aggression ID_FMP_POWER_13470).
 *
 * And a third shape that is NOT a pair: a SLOT swap ("replaces your level 22 utility power", "replaces one of
 * your 6th-level or higher utility powers"). Which card goes is the builder's choice, and nothing here can
 * resolve it — 41 such entries stand on prod and the reader leaves every one of them alone.
 *
 * Run: npx tsx --test tests/unit/feat-power-swap-reader-20260921.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featPowerSwapsFrom, readFeatPowerSwap } from '../../packages/client/src/proving/featPowerSwaps.js';

/** Three feats, verbatim from /api/entries. */
const IMPROVED_RAZOR_STORM = 'Replace your razor storm power with the following power.';
const SHADE_HERITAGE = 'You gain a +2 feat bonus to Stealth checks.\r\tYou gain darkvision 5.\r\tReplace your shadow jaunt racial power with the shade step power.';
const KRINTH_HERITAGE = 'You gain a +2 feat bonus to Intimidate checks.\r\tImmediately after an enemy scores a critical hit against you, you become insubstantial until the end of your next turn.\r\tReplace your shadow jaunt racial power with the demonic aggression power.';
// Not pairs: the slot swaps.
const WARFORGED_FORTIFICATION = 'You gain the warforged fortification feat power, which replaces your level 22 utility power.';
const ARGENT_FALCON = 'The argent falcon feat power replaces one of your 6th-level or higher utility powers.';
const LEVEL_15_WARPRIEST = 'You gain one of the following powers of your choice. This new power replaces the daily attack power you gained at 1st level.';

test('"…with the following power": the replacement carries the feat\'s own name (ID_FMP_FEAT_1059)', () => {
  const swap = readFeatPowerSwap('Improved Razor Storm', IMPROVED_RAZOR_STORM);
  assert.ok(swap, 'the sentence was read');
  assert.equal(swap!.feat, 'improved razor storm');
  assert.equal(swap!.replaces, 'razor storm');
  assert.equal(swap!.powerName, 'Improved Razor Storm');
  assert.equal(swap!.powerId, undefined, 'read off the text, so the id is looked up by name');
});

test('"…with the shade step power": the replacement is named outright (ID_FMP_FEAT_3462)', () => {
  const swap = readFeatPowerSwap('Shade Heritage', SHADE_HERITAGE);
  assert.ok(swap);
  assert.equal(swap!.replaces, 'shadow jaunt', 'the word "racial" belongs to the sentence, not the name');
  assert.equal(swap!.powerName, 'shade step');
});

test('the same shape on Krinth Heritage (ID_FMP_FEAT_3460), past two sentences of unrelated benefit', () => {
  const swap = readFeatPowerSwap('Krinth Heritage', KRINTH_HERITAGE);
  assert.ok(swap);
  assert.equal(swap!.replaces, 'shadow jaunt');
  assert.equal(swap!.powerName, 'demonic aggression');
});

test('a SLOT swap is not a pair and is left alone', () => {
  assert.equal(readFeatPowerSwap('Warforged Fortification', WARFORGED_FORTIFICATION), null, 'a level, not a name');
  assert.equal(readFeatPowerSwap('Argent Falcon', ARGENT_FALCON), null, '"one of your 6th-level or higher utility powers"');
  assert.equal(readFeatPowerSwap('Level 15 Warpriest Daily Power', LEVEL_15_WARPRIEST), null, 'the builder picks which card goes');
});

test('a feat with no such sentence reads as no swap', () => {
  assert.equal(readFeatPowerSwap('Toughness', 'You gain 5 additional hit points.'), null);
  assert.equal(readFeatPowerSwap('Improved Razor Storm', null), null, 'a description that did not load reads nothing');
  assert.equal(readFeatPowerSwap('', IMPROVED_RAZOR_STORM), null);
});

test('the build\'s swaps come off the features it carries, one row per feat', () => {
  const swaps = featPowerSwapsFrom([
    { name: 'Improved Razor Storm', text: IMPROVED_RAZOR_STORM },
    { name: 'Shade Heritage', text: SHADE_HERITAGE },
    { name: 'Toughness', text: 'You gain 5 additional hit points.' },
    { name: 'Argent Falcon', text: ARGENT_FALCON },
  ]);
  assert.deepEqual(swaps.map(s => s.feat), ['improved razor storm', 'shade heritage']);
  assert.deepEqual(swaps.map(s => s.replaces), ['razor storm', 'shadow jaunt']);
  // The named registry still supplies the compendium id it knows, so that pair skips the lookup.
  assert.equal(swaps[0].powerId, 'ID_FMP_POWER_5600');
  assert.equal(swaps[1].powerId, undefined, 'Shade Step is found by name');
});

test('a feat whose description did not load falls back to the named registry', () => {
  const swaps = featPowerSwapsFrom([{ name: 'Improved Razor Storm', text: null }]);
  assert.deepEqual(swaps.map(s => s.powerId), ['ID_FMP_POWER_5600']);
});

test('a build with none of those feats resolves no swaps at all', () => {
  assert.deepEqual(featPowerSwapsFrom([{ name: 'Toughness', text: 'You gain 5 additional hit points.' }]), []);
  assert.deepEqual(featPowerSwapsFrom([]), []);
});
