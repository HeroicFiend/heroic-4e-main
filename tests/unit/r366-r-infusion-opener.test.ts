/**
 * 0.8.366 (Discord Dec 11: "Artificer not so much"). The artificer's armor infusions open with a sentence
 * that only names the infusion — "You infuse the target's armor with an elemental fire spirit." — and the delve listed
 * it as a rule it does not run. The live compendium has nine such openers (seven artificer cards, Battle Engineer's
 * Fleeting Dweomer, Arcane Armorer's Armor of Force); each is now read as flavor (families.ts none.flavor), so the
 * Not-automated list drops it (heroSetup / usePlayableNotes skip no-play-effect notes). A sentence that carries a
 * rule after the opener stays a note.
 *
 * Run: node --import tsx --test tests/unit/r366-r-infusion-opener.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteFamilyOf, isNoPlayEffect } from '../../packages/shared/src/combat/families.ts';

const OPENERS = [
  'You infuse the target with arcane energy.',
  "You infuse the target's armor with an elemental fire spirit.",
  "You infuse the target's armor with an elemental thunder spirit.",
  "You infuse the target's armor with a static charge.",
  "You infuse the target's armor with an elemental cold spirit.",
  "You infuse the target's armor with an elemental lightning spirit.",
  "You infuse the target's armor with dynamic, variable energy.",
  "You infuse the primary target's armor with the power of arcane force.",
  "You infuse the target's armor with radiant energy.",
];

test('every live infusion opener reads as flavor, with or without its full stop', () => {
  for (const s of OPENERS) {
    for (const t of [s, s.replace(/\.$/, '')]) {
      const fam = noteFamilyOf(t);
      assert.equal(fam, 'none.flavor', t);
      assert.ok(isNoPlayEffect(fam), t);
    }
  }
});

test('an opener that runs on into a rule is not swallowed', () => {
  for (const t of [
    "You infuse the target's armor with an elemental fire spirit. Until the end of the encounter, the target gains resist 5 fire",
    "You infuse the target's armor with an elemental fire spirit, and the target gains resist 5 fire",
    "You infuse the target's armor with a static charge until the end of the encounter, and each enemy adjacent to it takes 5 lightning damage",
  ]) assert.ok(!isNoPlayEffect(noteFamilyOf(t)), t);
});

test('an opener with a clause and no number is not swallowed either', () => {
  for (const t of [
    "You infuse the target's armor with a static charge until the end of the encounter",
    "You infuse the target's armor with fire, and it gains resist fire",
  ]) assert.ok(!isNoPlayEffect(noteFamilyOf(t)), t);
});
