import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeLevelUp } from '../../packages/client/src/composables/levelUpSummary.ts';

/**
 * Guided level-up delta enumeration. The wizard is a lens over the builder's
 * existing per-level state (grantedAtLevel / slotLevel), so these lock the
 * pure filter: what a given level introduced, split into inline choices vs
 * rich-picker slots, with correct fill accounting (feats are a global pool,
 * powers are level-keyed).
 */

const sel = (o: Partial<Parameters<typeof summarizeLevelUp>[1][number]> & { selectionType: string }) => ({
  name: undefined, category: undefined, optional: false,
  sourceEntryId: 'ID_X', sourceEntryName: 'X', count: 1, grantedAtLevel: 1,
  ...o,
});

test('ability boost routes to the Abilities step, tracking per-slot resolution', () => {
  // Level 4 grants "pick 2 abilities"; none chosen yet.
  const s = summarizeLevelUp(4, [
    sel({ selectionType: 'Ability Increase (Level 4)', name: 'Ability Increase (Level 4)', count: 2, sourceEntryId: 'ID_L4', grantedAtLevel: 4 }),
  ], {}, 1, 1, {});
  assert.equal(s.inlineChoices.length, 0);
  const ability = s.richSlots.find(r => r.kind === 'ability');
  assert.ok(ability);
  assert.equal(ability.step, 'abilities');
  assert.equal(ability.count, 2);
  assert.equal(s.allResolved, false);
});

test('a fully-resolved ability boost drops off (per-slot keys)', () => {
  const s = summarizeLevelUp(4, [
    sel({ selectionType: 'Ability Increase (Level 4)', count: 2, sourceEntryId: 'ID_L4', grantedAtLevel: 4 }),
  ], { 'Ability Increase (Level 4):ID_L4:0': 'Str', 'Ability Increase (Level 4):ID_L4:1': 'Con' }, 1, 1, {});
  assert.equal(s.richSlots.some(r => r.kind === 'ability'), false);
  assert.equal(s.allResolved, true);
});

test('an inline class-feature choice renders and flips allResolved when resolved', () => {
  const unresolved = summarizeLevelUp(3, [
    sel({ selectionType: 'Class Feature', name: 'Fighter Talent', sourceEntryId: 'ID_CF', grantedAtLevel: 3 }),
  ], {}, 0, 0, {});
  assert.equal(unresolved.inlineChoices.length, 1);
  assert.equal(unresolved.allResolved, false);
  const resolved = summarizeLevelUp(3, [
    sel({ selectionType: 'Class Feature', name: 'Fighter Talent', sourceEntryId: 'ID_CF', grantedAtLevel: 3 }),
  ], { 'Class Feature:ID_CF': 'ID_TALENT' }, 0, 0, {});
  assert.equal(resolved.inlineChoices[0].resolved, true);
  assert.equal(resolved.allResolved, true);
});

test('only the target level is enumerated (grantedAtLevel filter)', () => {
  const pending = [
    sel({ selectionType: 'Ability Increase', name: 'L1 thing', grantedAtLevel: 1 }),
    sel({ selectionType: 'Ability Increase', name: 'L4 thing', sourceEntryId: 'ID_L4', grantedAtLevel: 4 }),
  ];
  const s = summarizeLevelUp(4, pending, {}, 1, 1, {});
  const abilities = s.richSlots.filter(r => r.kind === 'ability');
  assert.equal(abilities.length, 1);
  assert.equal(abilities[0].label, 'L4 thing');
});

test('feat slots are pool-accounted: an open earlier slot does not hide this level\'s feat', () => {
  // L4 grants 1 feat slot; total slots 2 (L1 + L4); only 1 feat chosen.
  // The L4 slot must still show as unfilled.
  const s = summarizeLevelUp(4, [
    sel({ selectionType: 'Feat', name: 'Feat', sourceEntryId: 'ID_INTERNAL_LEVEL_4', grantedAtLevel: 4 }),
  ], {}, /*totalFeatSlots*/ 2, /*filled*/ 1, {});
  const feat = s.richSlots.find(r => r.kind === 'feat');
  assert.ok(feat);
  assert.equal(feat.count, 1);
  assert.equal(feat.step, 'feats');
});

test('feat slot hidden when the global pool is full', () => {
  const s = summarizeLevelUp(4, [
    sel({ selectionType: 'Feat', name: 'Feat', grantedAtLevel: 4 }),
  ], {}, /*totalFeatSlots*/ 2, /*filled*/ 2, {});
  assert.equal(s.richSlots.some(r => r.kind === 'feat'), false);
});

test('power slots are level-keyed: unfilled = total at that level minus filled', () => {
  // Two encounter power selections attributed to level 3 (category level 3),
  // one already filled.
  const s = summarizeLevelUp(3, [
    sel({ selectionType: 'Power', category: '$$CLASS,encounter,3', count: 2, grantedAtLevel: 3 }),
  ], {}, 1, 1, { 3: 1 });
  const power = s.richSlots.find(r => r.kind === 'power');
  assert.ok(power);
  assert.equal(power.count, 1);
  assert.equal(power.slotLevel, 3);
});

test('fully-filled powers produce no rich slot', () => {
  const s = summarizeLevelUp(3, [
    sel({ selectionType: 'Power', category: '$$CLASS,encounter,3', count: 1, grantedAtLevel: 3 }),
  ], {}, 1, 1, { 3: 1 });
  assert.equal(s.richSlots.some(r => r.kind === 'power'), false);
});

test('Skill Training selections are skipped (handled by the Skills grid)', () => {
  const s = summarizeLevelUp(1, [
    sel({ selectionType: 'Skill Training', name: 'Choose Skill', grantedAtLevel: 1 }),
  ], {}, 0, 0, {});
  assert.equal(s.inlineChoices.length, 0);
  assert.equal(s.richSlots.length, 0);
  assert.equal(s.allResolved, true);
});

test('optional bespoke choices are not surfaced and do not block allResolved', () => {
  const s = summarizeLevelUp(2, [
    sel({ selectionType: 'Background', name: 'Background', optional: true, grantedAtLevel: 2 }),
  ], {}, 0, 0, {});
  assert.equal(s.richSlots.length, 0);
  assert.equal(s.allResolved, true);
});

test('a required bespoke choice (e.g. Language) routes and blocks allResolved', () => {
  const s = summarizeLevelUp(2, [
    sel({ selectionType: 'Language', name: 'Choose a language', sourceEntryId: 'ID_LANG', grantedAtLevel: 2 }),
  ], {}, 0, 0, {});
  const other = s.richSlots.find(r => r.kind === 'other');
  assert.ok(other);
  assert.equal(other.step, 'skills');
  assert.equal(s.allResolved, false);
});

test('a level that introduced nothing new is trivially resolved', () => {
  const s = summarizeLevelUp(5, [
    sel({ selectionType: 'Ability Increase', grantedAtLevel: 4 }),
  ], {}, 1, 1, {});
  assert.equal(s.inlineChoices.length, 0);
  assert.equal(s.richSlots.length, 0);
  assert.equal(s.allResolved, true);
});

test('paragon path surfaces at 11 (threshold, not grantedAtLevel) and clears once chosen', () => {
  const need = summarizeLevelUp(11, [], {}, 0, 0, {}, { hasParagonPath: false, hasEpicDestiny: false });
  const pp = need.richSlots.find(r => r.kind === 'paragon-path');
  assert.ok(pp);
  assert.equal(pp.step, 'paragon');
  const done = summarizeLevelUp(11, [], {}, 0, 0, {}, { hasParagonPath: true, hasEpicDestiny: false });
  assert.equal(done.richSlots.some(r => r.kind === 'paragon-path'), false);
  assert.equal(done.allResolved, true);
});

test('epic destiny surfaces at 21 when unchosen', () => {
  const s = summarizeLevelUp(21, [], {}, 0, 0, {}, { hasParagonPath: true, hasEpicDestiny: false });
  assert.ok(s.richSlots.find(r => r.kind === 'epic-destiny'));
});

// ── Optional power swaps (L13 said "all set" while the PHB
//    offers an encounter-power swap there) ──

const MS = { hasParagonPath: true, hasEpicDestiny: false };

test('the L13 encounter swap surfaces as an optional Powers slot', () => {
  const s = summarizeLevelUp(13, [], {}, 0, 0, {}, MS,
    [{ usage: 'encounter', maxLevel: 13 }]);
  const swap = s.richSlots.find(r => r.kind === 'power-swap');
  assert.ok(swap);
  assert.equal(swap.step, 'powers');
  assert.equal(swap.optional, true);
  assert.match(swap.label, /encounter/);
  assert.match(swap.label, /level 13/);
});

test('an optional swap never blocks allResolved', () => {
  const s = summarizeLevelUp(13, [], {}, 0, 0, {}, MS,
    [{ usage: 'encounter', maxLevel: 13 }]);
  assert.equal(s.allResolved, true);
});

test('accumulated earlier swaps do not leak into later levels', () => {
  // A level-15 character carries the L13 encounter swap in its replacement
  // list; the level-15 modal should surface only the daily swap.
  const s = summarizeLevelUp(15, [], {}, 0, 0, {}, MS,
    [{ usage: 'encounter', maxLevel: 13 }, { usage: 'daily', maxLevel: 15 }]);
  const swaps = s.richSlots.filter(r => r.kind === 'power-swap');
  assert.equal(swaps.length, 1);
  assert.match(swaps[0].label, /daily/);
});

test('a swap coexists with required slots without loosening them', () => {
  // L14: ability boost pending + (hypothetical) swap → not resolved.
  const s = summarizeLevelUp(14, [
    sel({ selectionType: 'Ability Increase (Level 14)', count: 2, sourceEntryId: 'ID_L14', grantedAtLevel: 14 }),
  ], {}, 0, 0, {}, MS, [{ usage: 'utility', maxLevel: 14 }]);
  assert.equal(s.allResolved, false);
  assert.ok(s.richSlots.find(r => r.kind === 'ability'));
  assert.ok(s.richSlots.find(r => r.kind === 'power-swap'));
});
