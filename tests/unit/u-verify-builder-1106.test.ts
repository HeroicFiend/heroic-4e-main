/**
 * 0.8.353 (U-VERIFY-BUILDER): pins for the breakages the lane's headless runs found on the merged tree.
 *
 * 1. SheetPage's Poisons prepared panel (B-HYB3): opened by link (/sheet?load=<id>) the stamp read ran before the class
 *    and choice bundles had loaded, found no recipe, and was never re-run — 0 panels in 2 deep-link loads of a saved
 *    Executioner (1 when the same build was restored in the builder first). The watch key now follows the bundles.
 *    (A full SheetPage mount is out of reach of the unit harness, so this is a source anchor.)
 * 2. The print sheet's compact power list prints the weapon range line through the cards' own helper.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

test('SheetPage: the poison-stamp watch re-runs when the class and choice bundles arrive (source anchor)', () => {
  const src = readFileSync('packages/client/src/pages/SheetPage.vue', 'utf8');
  const key = src.match(/watch\(\(\) => `\$\{store\.level\}#[^\n]*`, async \(\) => \{\r?\n\s*const read = \+\+poisonStampRead;/);
  assert.ok(key, 'the poison-stamp watch is where it was');
  assert.match(key[0], /\$\{store\.classBundle\.length\}/);
  assert.match(key[0], /\$\{store\.choiceBundles\.length\}/);
});

test('SheetPrintPage: the power list prints cards.weaponRangeLine(p.attackType, p.keywords) and loads entry details for any equipment (source anchor)', () => {
  const src = readFileSync('packages/client/src/pages/SheetPrintPage.vue', 'utf8');
  assert.match(src, /\{\{ cards\.weaponRangeLine\(p\.attackType, p\.keywords\) \?\? p\.attackType \}\}/);
  assert.match(src, /watch\(\(\) => sheet\.equipment\.value\.length, \(n\) => \{\r?\n\s*if \(n > 0\) void cards\.loadEntryDetails\(\);/);
});
