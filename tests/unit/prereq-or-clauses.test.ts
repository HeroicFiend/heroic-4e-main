/**
 * OR-clause prereq parsing — prereq-grammar audit 2026-08-04.
 *
 * Two real bugs plus grammar gaps:
 * - The compound "<feature> <class>" branch swallowed "X or <class>"
 *   clauses (feature = "fighter or"), HARD-BLOCKING eligible characters
 *   ("fighter or rogue" read as feature "fighter or" + class rogue).
 * - Full ability names in OR alternatives ("Constitution 13 or Wisdom 13")
 *   fell through entirely (the branch regex only knew str/dex/... shorts).
 * - Bare skill-name alternatives ("training in Acrobatics or Bluff") and
 *   theme alternatives ("Gladiator theme or fighter") were uncheckable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility } from '../../packages/server/src/services/builder.ts';

const ctx = (over: Record<string, unknown> = {}) => ({
  level: 10, className: 'Fighter', raceName: 'Human',
  abilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 10, Cha: 10 },
  trainedSkills: ['Athletics'], selectedFeatNames: [], grantedFeatNames: [],
  classFeatureNames: ['Combat Challenge'], multiclassTargets: [],
  countsAsClasses: [], hybridClassNames: [], themeName: 'Gladiator',
  ...over,
} as any);

test('"fighter or rogue": class alternative met by the primary class', () => {
  const r = checkFeatEligibility('fighter or rogue', null, 10, ctx());
  assert.equal(r.eligible, true, `note: ${r.note}`);
  assert.equal(r.confidence, 'full');
});

test('"warlord or rogue": neither class matches — decisively ineligible', () => {
  const r = checkFeatEligibility('warlord or rogue', null, 10, ctx());
  assert.equal(r.eligible, false);
});

test('"Gladiator theme or fighter": theme alternative satisfies', () => {
  const r = checkFeatEligibility('Gladiator theme or fighter', null, 10, ctx({ className: 'Wizard' }));
  assert.equal(r.eligible, true, `note: ${r.note}`);
  assert.equal(r.confidence, 'full');
});

test('full ability names in OR: "Constitution 13 or Wisdom 13"', () => {
  const yes = checkFeatEligibility('Constitution 13 or Wisdom 13', null, 10, ctx());
  assert.equal(yes.eligible, true, `note: ${yes.note}`);
  assert.equal(yes.confidence, 'full');
  const no = checkFeatEligibility('Constitution 15 or Wisdom 15', null, 10, ctx());
  assert.equal(no.eligible, false);
});

test('bare skill alternatives: "training in Acrobatics or Bluff or Athletics"', () => {
  const r = checkFeatEligibility('training in Acrobatics or Bluff or Athletics', null, 10, ctx());
  assert.equal(r.eligible, true, `note: ${r.note}`);
  const no = checkFeatEligibility('training in Acrobatics or Bluff', null, 10, ctx());
  assert.equal(no.eligible, false);
});

test('worship clauses tolerate a "you" prefix and trailing period', () => {
  const r = checkFeatEligibility('you must worship the Raven Queen.', null, 10,
    ctx({ deityName: 'The Raven Queen', classPowerSource: 'Divine' }));
  assert.equal(r.eligible, true, `note: ${r.note}`);
});
