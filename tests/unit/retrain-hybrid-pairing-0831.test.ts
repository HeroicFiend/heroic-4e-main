/**
 * 0.8.331 (open since 0.8.330's lane tk-builder): the Retrain wizard let a hybrid swap a power for one that breaks
 * PHB3 p.135 — "if you have at least two powers in the same category (at-will attack, encounter attack, daily
 * attack, or utility), at least one of those powers must come from each of your hybrid classes." The Powers step
 * enforces it through utils/hybridPowerPairing.ts; the wizard now asks the same verdict (pairingVerdictForPicks →
 * slotPairingVerdict → hybridPairingVerdict) and greys what it refuses.
 *
 * Run: node --import tsx --test tests/unit/retrain-hybrid-pairing-0831.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  hybridHalfOf, pairingRefuses, pairingVerdictForPicks, slotPairingVerdict,
} from '../../packages/client/src/utils/hybridPowerPairing.ts';

const HALVES = ['Bard', 'Barbarian'];
const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('retraining the level-1 encounter of a Bard|Barbarian whose level-3 encounter is Barbarian: Bard only', () => {
  const v = pairingVerdictForPicks({
    halves: HALVES, queryClasses: HALVES, usage: 'Encounter', slotLevels: [1, 3],
    picks: [{ className: 'Bard' }, { className: 'Barbarian' }], activeIndex: 0,
  });
  assert.equal(pairingRefuses(v, 'barbarian'), true);
  assert.equal(pairingRefuses(v, 'bard'), false);
});

test('both classes already held elsewhere (three dailies, Bard and Barbarian among the others): any retrain', () => {
  const v = pairingVerdictForPicks({
    halves: HALVES, queryClasses: HALVES, usage: 'Daily', slotLevels: [1, 5, 9],
    picks: [{ className: 'Bard' }, { className: 'Barbarian' }, { className: 'Bard' }], activeIndex: 2,
  });
  assert.equal(v.blockedHalf, null);
});

test('a granted encounter ATTACK power counts for its half; a granted utility does not count for encounters', () => {
  // Level-3 encounter retrained while the level-1 encounter is Barbarian: alone that binds the slot to Bard …
  const base = { halves: HALVES, queryClasses: HALVES, usage: 'Encounter', slotLevels: [1, 3],
    picks: [{ className: 'Barbarian' }, { className: 'Bard' }], activeIndex: 1 } as const;
  assert.equal(pairingVerdictForPicks(base).blockedHalf, 'barbarian');
  // … but a granted Bard encounter attack already holds the Bard half, so the retrain is free.
  assert.equal(pairingVerdictForPicks({ ...base, granted: [{ category: 'Encounter', className: 'bard' }] }).blockedHalf, null);
  // A granted Bard UTILITY is another category and changes nothing here.
  assert.equal(pairingVerdictForPicks({ ...base, granted: [{ category: 'Utility', className: 'bard' }] }).blockedHalf, 'barbarian');
});

test('a pick saved without its class (older autosave) is unknown and never makes the rule refuse', () => {
  const v = pairingVerdictForPicks({
    halves: HALVES, queryClasses: HALVES, usage: 'Encounter', slotLevels: [1, 3],
    picks: [{}, { className: 'Barbarian' }], activeIndex: 1,
  });
  assert.equal(v.blockedHalf, null);
});

test('at-wills: only the two starting slots bind; a later at-will retrains freely', () => {
  const l1 = slotPairingVerdict({
    parents: ['ardent', 'battlemind'], usage: 'At-Will', slotLevels: [1, 1, 3],
    pickHalves: ['ardent', 'ardent', 'battlemind'], activeIndex: 1,
  });
  assert.equal(pairingRefuses(l1, 'ardent'), true, 'the other starting at-will is Ardent');
  const l3 = slotPairingVerdict({
    parents: ['ardent', 'battlemind'], usage: 'At-Will', slotLevels: [1, 1, 3],
    pickHalves: ['ardent', 'battlemind', 'ardent'], activeIndex: 2,
  });
  assert.equal(l3.blockedHalf, null);
});

test('an Essentials half: a Sentinel pick stored under Druid counts for the Sentinel half', () => {
  assert.equal(hybridHalfOf('Druid', ['Sentinel', 'Fighter'], ['Druid', 'Fighter']), 'sentinel');
  assert.equal(hybridHalfOf('Athletics', ['Sentinel', 'Fighter'], ['Druid', 'Fighter']), 'athletics');
  const v = pairingVerdictForPicks({
    halves: ['Sentinel', 'Fighter'], queryClasses: ['Druid', 'Fighter'], usage: 'Daily', slotLevels: [1, 5],
    picks: [{ className: 'Druid' }, { className: 'Fighter' }], activeIndex: 1,
  });
  assert.equal(pairingRefuses(v, 'sentinel'), true);
  assert.equal(pairingRefuses(v, 'fighter'), false);
});

test('not a hybrid: never binds', () => {
  const v = pairingVerdictForPicks({
    halves: null, queryClasses: null, usage: 'Encounter', slotLevels: [1, 3],
    picks: [{ className: 'Wizard' }, { className: 'Wizard' }], activeIndex: 0,
  });
  assert.equal(v.blockedHalf, null);
});

test('the wizard and the Powers step ask the one verdict (no copy)', () => {
  const rm = src('components/builder/RetrainModal.vue');
  assert.match(rm, /replacements\.value = await withHybridPairing\(usage, idx, out\);/);
  assert.match(rm, /pairingVerdictForPicks\(\{/);
  assert.match(rm, /pairingRefuses\(verdict, hybridHalfOf\(r\.className, halves, store\.hybridQueryClassNames\)\)/);
  assert.match(rm, /\{ \.\.\.r, eligible: false, eligibilityNote: why \}/, 'refused replacements are greyed; chooseReplacement refuses eligible === false');
  assert.match(rm, /if \(!target\.value \|\| r\.eligible === false\) return;/);
  assert.match(rm, /fetchGrantedPowerMeta\(url, grantedCoverageIds\(store\.grantedIds\), bundles, store\.nameMap\)/);
  const ps = src('components/builder/steps/PowersStep.vue');
  assert.match(ps, /return slotPairingVerdict\(\{/);
  assert.match(ps, /halfOfClass\(powerClass, store\.hybridClassNames, store\.hybridQueryClassNames\)/);
  assert.match(ps, /await fetchGrantedPowerMeta\(url, ids, bundles, store\.nameMap\)/);
});
