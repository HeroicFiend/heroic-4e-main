/**
 * 0.8.358 — 7hTjsLRhOf0zEe8O6MVZ "Adventurer's Scion background choices wrong?": a background with a
 * printed benefit of its own beside its associated skills offers that benefit as one of the picks, and taking
 * it answers the open choice.
 *
 * Run: node --import tsx --test tests/unit/background-own-benefit.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { BACKGROUND_BENEFIT_KEY, ownBenefitOption, readBenefitOption } from '../../packages/shared/src/interpreter/background-benefit.js';

// A slice of the live select's 147 options (GET /api/interpreter/category-options/ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT).
const OPTIONS = [
  { internalId: 'ID_INTERNAL_BACKGROUND_CHOICE_+2_TO_ARCANA', name: '+2 to Arcana' },
  { internalId: 'ID_INTERNAL_BACKGROUND_CHOICE_ARCANA_CLASS_SKILL', name: 'Arcana class skill' },
  { internalId: 'ID_INTERNAL_BACKGROUND_CHOICE_LEARN_ELVEN', name: 'Learn Elven' },
  { internalId: "ID_INTERNAL_BACKGROUND_CHOICE_ADVENTURER'S_SCION_BENEFIT", name: "Adventurer's Scion Benefit" },
  { internalId: 'ID_INTERNAL_BACKGROUND_CHOICE_NOBLE_SCION_BENEFIT', name: 'Noble Scion Benefit' },
  { internalId: 'ID_INTERNAL_BACKGROUND_CHOICE_URBAN_SHAMAN_BENEFIT', name: 'Urban Shaman Benefit' },
];

describe('a background\'s own printed benefit as one of its picks', () => {
  it('is the option named "<background> Benefit" — never another background\'s', () => {
    assert.equal(ownBenefitOption("Adventurer's Scion", OPTIONS)?.internalId, "ID_INTERNAL_BACKGROUND_CHOICE_ADVENTURER'S_SCION_BENEFIT");
    assert.equal(ownBenefitOption('urban shaman ', OPTIONS)?.internalId, 'ID_INTERNAL_BACKGROUND_CHOICE_URBAN_SHAMAN_BENEFIT');
    assert.equal(ownBenefitOption('Scion', OPTIONS), null);
    assert.equal(ownBenefitOption('Auspicious Birth', OPTIONS), null);
    assert.equal(ownBenefitOption('', OPTIONS), null);
    assert.equal(ownBenefitOption(null, OPTIONS), null);
  });

  it('an option reads back as the picker\'s kinds (a Character Builder save carries its pick as an element)', () => {
    assert.deepEqual(readBenefitOption('+2 to Arcana'), { kind: 'bonus', target: 'Arcana' });
    assert.deepEqual(readBenefitOption('Arcana class skill'), { kind: 'class', target: 'Arcana' });
    assert.deepEqual(readBenefitOption('Learn Deep Speech'), { kind: 'lang', target: 'Deep Speech' });
    assert.deepEqual(readBenefitOption("Adventurer's Scion Benefit"), { kind: 'own', target: "Adventurer's Scion" });
    assert.equal(readBenefitOption('Among Another Race (Drow)'), null);
  });

  it('the pick is kept under the Background Benefit select\'s own key, which the open-choices count reads', () => {
    assert.equal(BACKGROUND_BENEFIT_KEY, 'Background Choice:ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT');
    // The count falls through to `${selectionType}:${sourceEntryId}` for any pick its own shortcut does not see.
    const pending = fs.readFileSync('packages/client/src/composables/usePendingSelections.ts', 'utf8');
    assert.match(pending, /const base = `\$\{s\.selectionType\}:\$\{s\.sourceEntryId\}`/);
    assert.match(pending, /if \(rc\[base\] !== undefined/);
  });

  it('a language taken as the benefit closes the open choice too (it stayed open beside a picked language)', () => {
    const pending = fs.readFileSync('packages/client/src/composables/usePendingSelections.ts', 'utf8');
    const at = pending.indexOf("'Background Choice': () => {");
    assert.ok(at > 0);
    assert.match(pending.slice(at, at + 600), /k === 'Language \(Background\)'/);
  });

  it('every write of the picker drops the select\'s key first — one benefit, whichever way it was recorded', () => {
    const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
    const at = store.indexOf('async function setBackgroundBenefit');
    assert.ok(at > 0);
    const body = store.slice(at, at + 1400);
    assert.match(body, /k === BACKGROUND_BENEFIT_KEY\) continue;/);
    assert.match(body, /kind === 'own' && target\) await resolveChoice\(BACKGROUND_BENEFIT_KEY, target\)/);
  });
});

// 0.8.358: the sheet shows the printed benefit when it is the character's (utils/backgroundBenefitText.ts).
import { printedBenefitShown } from '../../packages/client/src/utils/backgroundBenefitText.js';

describe('the printed benefit on the sheet', () => {
  const TEXT = 'Whenever you make a monster knowledge check, you can reroll the check.';
  const EL = "ID_INTERNAL_BACKGROUND_CHOICE_ADVENTURER'S_SCION_BENEFIT";
  it('a background with nothing else to pick: always its benefit', () => {
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: false, ownElementId: 'X', pickedElementId: 'X' }), TEXT);
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: false, ownElementId: 'X', pickedElementId: undefined }), TEXT);
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: false, ownElementId: null, pickedElementId: undefined }), TEXT);
  });
  it('a background that offers it beside its skills: only when it is the pick', () => {
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: true, ownElementId: EL, pickedElementId: EL }), TEXT);
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: true, ownElementId: EL, pickedElementId: undefined }), null, 'a skill was picked, or nothing yet');
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: true, ownElementId: EL, pickedElementId: 'ID_INTERNAL_BACKGROUND_CHOICE_+2_TO_ARCANA' }), null);
  });
  it('skills and a benefit that both apply (no benefit element): shown, as before', () => {
    assert.equal(printedBenefitShown({ text: TEXT, hasPicks: true, ownElementId: null, pickedElementId: undefined }), TEXT);
  });
  it('no words, no line', () => {
    assert.equal(printedBenefitShown({ text: null, hasPicks: false, ownElementId: null, pickedElementId: undefined }), null);
  });
});
