/**
 * A quantified power prerequisite (h3PD0V1h — "Rapid Infusion (Artificer) not recognising Healing Infusion
 * powers"). Prereq strings VERBATIM from prod (printPrereqs, 2026-11-29) and combined.dnd40.xml:
 *   Rapid Infusion      "11th level, artificer, at least one Healing Infusion power"
 *   Psionic Defiling    "11th level, at least one psionic daily attack power"
 *   Elemental Anchorite "Any elemental attack power"
 * The artificer's Healing Infusion class feature grants "Healing Infusion: Curative Admixture" and "Healing Infusion:
 * Resistive Formula" at 1st level; the client sends granted names as grantedPowerNames (useEligibilityParams.ts).
 *
 * Run: node --import tsx --test tests/unit/feat-prereq-quantified-power-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, type BuildContext } from '../../packages/server/src/services/builder.js';

const granted = ['Artificer', 'Healing Infusion', 'Healing Infusion: Curative Admixture', 'Healing Infusion: Resistive Formula'];
const artificer: BuildContext = {
  level: 11, className: 'Artificer', classId: 'ID_FMP_CLASS_300', raceName: 'Human', trainedSkills: [], selectedFeatNames: [],
  classFeatureNames: granted, grantedPowerNames: granted,
} as BuildContext;

const RAPID = '11th level, artificer, at least one Healing Infusion power';

test('Rapid Infusion: an artificer with the class-granted Healing Infusion powers qualifies', () => {
  const r = checkFeatEligibility(RAPID, 'Paragon', 11, artificer);
  assert.equal(r.eligible, true, r.note);
});

test('Rapid Infusion: still refused without any Healing Infusion power, and below 11th level', () => {
  const none = { ...artificer, classFeatureNames: ['Artificer', 'Arcane Empowerment'], grantedPowerNames: ['Artificer', 'Arcane Empowerment'] };
  const r = checkFeatEligibility(RAPID, 'Paragon', 11, none);
  assert.equal(r.eligible, false);
  assert.equal(r.confidence, 'full');
  assert.match(r.note, /Healing Infusion/);
  assert.equal(checkFeatEligibility(RAPID, 'Paragon', 10, { ...artificer, level: 10 }).eligible, false);
});

test('a description by keyword and kind is not looked up as a name: it stays unchecked, not refused outright', () => {
  for (const p of ['11th level, at least one psionic daily attack power', 'Any elemental attack power']) {
    const r = checkFeatEligibility(p, null, 11, artificer);
    assert.notEqual(r.confidence, 'full', `${p}: ${JSON.stringify(r)}`);
  }
});

test('an unquantified named power prerequisite reads as before', () => {
  const r = checkFeatEligibility('Healing Infusion: Curative Admixture power', null, 11, artificer);
  assert.equal(r.eligible, true, r.note);
  const miss = checkFeatEligibility('wild shape power', null, 11, artificer);
  assert.equal(miss.eligible, false);
});
