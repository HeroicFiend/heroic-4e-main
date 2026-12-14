/**
 * 0.8.351 (B-RULES2, from T-RULES' flagged gap): death saves outside the engine follow the 4e rule.
 *   Prod glossary "Dying and Death": 9 or lower = one failure, three before a short or an extended rest = dead;
 *   10–19 = no change; 20+ = may spend a healing surge (hit points count from 0). "Healing the Dying" / Heal:
 *   a DC 15 Heal check stabilizes — no death saves until damaged. There is no "three 10+ stabilize".
 * Covers the shared reducers (the sheet's session controls, live doc) and useCombatResources (the table's HP drawer).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import {
  judgeDeathSave, healCheckStabilizes, deathSaveRollPatch, deathSaveFailurePatch, stabilizePatch, unstabilizePatch,
  isStabilized, deathSaveLine,
} from '../../packages/shared/src/rules/deathSaves.ts';
import { applyDamage, applyHealing, shortRestPatch, extendedRestPatch } from '../../packages/shared/src/rules/liveState.ts';
import type { CharacterLiveState } from '../../packages/shared/src/types.ts';
import { useCombatResources } from '../../packages/client/src/composables/useCombatResources.ts';

function live(over: Partial<CharacterLiveState> = {}): CharacterLiveState {
  return {
    characterId: 'c', currentHp: 0, maxHp: 40, tempHp: 0, surgesUsed: 2, maxSurges: 8, surgeValue: 10,
    actionPoints: 1, milestones: 0, conditions: ['bloodied', 'dying'], saveEnds: [], ongoingDamage: [],
    powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '', updatedAt: null, updatedBy: 'u',
    ...over,
  } as CharacterLiveState;
}
function apply(s: CharacterLiveState, p: Partial<CharacterLiveState> | null): CharacterLiveState {
  return { ...s, ...(p ?? {}) } as CharacterLiveState;
}

test('judgeDeathSave: 9 or lower fails, 10–19 nothing, 20+ surge; the third failure kills', () => {
  assert.deepEqual(judgeDeathSave(9, 0), { total: 9, result: 'fail', failures: 1, dead: false, toDie: 3 });
  assert.deepEqual(judgeDeathSave(10, 1), { total: 10, result: 'none', failures: 1, dead: false, toDie: 3 });
  assert.deepEqual(judgeDeathSave(19, 2), { total: 19, result: 'none', failures: 2, dead: false, toDie: 3 });
  assert.deepEqual(judgeDeathSave(20, 2), { total: 20, result: 'surge', failures: 2, dead: false, toDie: 3 });
  assert.deepEqual(judgeDeathSave(1, 2), { total: 1, result: 'fail', failures: 3, dead: true, toDie: 3 });
  assert.equal(healCheckStabilizes(14), false);
  assert.equal(healCheckStabilizes(15), true);
});

// 0.8.360: a character who dies after failing FOUR death saving throws (Former Gladiator, Wandering Mercenary, Never
// Surrender to Darkness, Death's Brink Armor) — the by-hand surfaces counted three for everyone.
test('a character who dies after four: the third failure does not kill, the fourth does', async () => {
  const { deathSavesToDieOf, deathSaveOrdinal } = await import('../../packages/shared/src/rules/deathSaves.js');
  assert.deepEqual(judgeDeathSave(1, 2, 4), { total: 1, result: 'fail', failures: 3, dead: false, toDie: 4 });
  assert.deepEqual(judgeDeathSave(1, 3, 4), { total: 1, result: 'fail', failures: 4, dead: true, toDie: 4 });
  assert.equal(deathSaveLine('Kael', judgeDeathSave(1, 2, 4)), 'Kael death save: 1 — 9 or lower, failure 3 of 4.');
  assert.equal(deathSaveLine('Kael', judgeDeathSave(1, 3, 4)), 'Kael death save: 1 — fourth failure: dies.');
  assert.equal(deathSaveLine('Kael', judgeDeathSave(1, 2)), 'Kael death save: 1 — third failure: dies.');
  assert.deepEqual([undefined, null, 3, 4, '4', 2, 'x', 4.9].map(deathSavesToDieOf), [3, 3, 3, 4, 4, 3, 3, 4]);
  assert.deepEqual([3, 4].map(deathSaveOrdinal), ['third', 'fourth']);
});

test('live doc: three 10–19 saves never stabilize (the old "three successes" rule is gone)', () => {
  let s = live();
  for (let i = 0; i < 3; i++) {
    const r = deathSaveRollPatch(s, 12);
    assert.equal(r.patch, null);
    assert.equal(r.judgement?.result, 'none');
    s = apply(s, r.patch);
  }
  assert.equal(isStabilized(s), false);
  assert.equal(s.currentHp, 0);
  assert.equal(s.surgesUsed, 2);
});

test('live doc: failures add up to death; a 20 spends a surge from 0 hp and wakes; none left = nothing', () => {
  let s = live();
  s = apply(s, deathSaveRollPatch(s, 5).patch);
  s = apply(s, deathSaveRollPatch(s, 9).patch);
  assert.equal(s.deathSaves.failures, 2);
  const nat20 = deathSaveRollPatch(s, 20);
  assert.equal(nat20.surgeSpent, true);
  s = apply(s, nat20.patch);
  assert.equal(s.currentHp, 10, 'surge value from 0');
  assert.equal(s.surgesUsed, 3);
  assert.ok(!s.conditions.includes('dying'));
  assert.equal(s.deathSaves.failures, 2, 'failures stand until a rest');
  // No surge left: nothing happens.
  const broke = live({ surgesUsed: 8 });
  const r = deathSaveRollPatch(broke, 20);
  assert.equal(r.patch, null);
  assert.equal(r.surgeSpent, false);
  assert.match(deathSaveLine('Bo', r.judgement!), /no healing surge left: nothing happens/);
  // Third failure.
  let d = live({ deathSaves: { successes: 0, failures: 2 } });
  const third = deathSaveRollPatch(d, 3);
  d = apply(d, third.patch);
  assert.equal(third.judgement?.dead, true);
  assert.equal(d.deathSaves.failures, 3);
});

test('live doc: a DC 15 Heal check by hand stabilizes; under 15 does not; damage ends it; no saves while stable', () => {
  const s0 = live({ deathSaves: { successes: 0, failures: 1 } });
  assert.equal(stabilizePatch(s0, 14), null);
  const s1 = apply(s0, stabilizePatch(s0, 15));
  assert.equal(isStabilized(s1), true);
  assert.equal(s1.currentHp, 0, 'stabilizing does not change hit points');
  assert.equal(s1.deathSaves.failures, 1);
  assert.equal(deathSaveRollPatch(s1, 1).judgement, null, 'a stabilized character makes no death save');
  assert.equal(deathSaveFailurePatch(s1), null);
  const hit = apply(s1, applyDamage(s1, 3));
  assert.equal(isStabilized(hit), false, 'damage ends the stabilize');
  // Temp hp soaking all of it is not damage to hit points.
  const soaked = apply(live({ tempHp: 5, deathSaves: { successes: 0, failures: 0, stabilized: true } }), null);
  assert.equal(isStabilized(apply(soaked, applyDamage(soaked, 3))), true);
  // Healing wakes them and drops the mark.
  const healed = apply(s1, applyHealing(s1, 4));
  assert.equal(healed.deathSaves.stabilized, false);
  assert.equal(healed.currentHp, 4);
  // Not dying: nothing to stabilize. Undo by hand.
  assert.equal(stabilizePatch(live({ currentHp: 5, conditions: [] }), 20), null);
  assert.equal(apply(s1, unstabilizePatch(s1)).deathSaves.stabilized, false);
});

test('live doc: a short or an extended rest clears failed death saves (healing alone does not)', () => {
  const s = live({ currentHp: 6, conditions: ['bloodied'], deathSaves: { successes: 0, failures: 2 } });
  assert.equal(applyHealing(s, 4)?.deathSaves, undefined, 'healing leaves the failures');
  assert.deepEqual(apply(s, shortRestPatch(s, 0)).deathSaves, { successes: 0, failures: 0 });
  assert.deepEqual(apply(s, shortRestPatch(s, 1)).deathSaves, { successes: 0, failures: 0 });
  assert.deepEqual(extendedRestPatch(s).deathSaves, { successes: 0, failures: 0 });
});

test('useCombatResources (table HP drawer): the same rule; a Heal check stabilizes; healing counts from 0', () => {
  const c = useCombatResources(ref(null), ref({ currentHp: -3, maxHp: 40, surgesPerDay: 8, surgesRemaining: 2 }));
  c.initialize();
  for (let i = 0; i < 3; i++) assert.equal(c.rollDeathSave(15).result, 'none');
  assert.equal(c.isStabilized.value, false, 'three 10+ no longer stabilize');
  assert.equal(c.rollDeathSave(4).failures, 1);
  assert.equal(c.stabilize(12), false);
  assert.equal(c.stabilize(17), true);
  assert.equal(c.isStabilized.value, true);
  assert.equal(c.rollDeathSave(1).result, 'stable');
  assert.equal(c.deathSaves.value.failures, 1);
  c.applyDamage(2);
  assert.equal(c.isStabilized.value, false, 'damage ends it');
  const r = c.rollDeathSave(20);
  assert.equal(r.surgeSpent, true);
  assert.equal(c.currentHp.value, 10, 'surge value (40/4) from 0, not from -5');
  assert.equal(c.surgesRemaining.value, 1);
  assert.equal(c.deathSaves.value.failures, 1, 'failures stand until a rest');
  c.shortRest(0);
  assert.equal(c.deathSaves.value.failures, 0);
  // Third failure kills.
  const d = useCombatResources(ref(null), ref({ currentHp: 0, maxHp: 20, deathSaves: { successes: 0, failures: 2 } }));
  d.initialize();
  assert.equal(d.rollDeathSave(2).dead, true);
  assert.equal(d.isDead.value, true);
  // No surge on a 20: nothing.
  const e = useCombatResources(ref(null), ref({ currentHp: 0, maxHp: 20, surgesPerDay: 8, surgesRemaining: 0 }));
  e.initialize();
  const n = e.rollDeathSave(20);
  assert.equal(n.surgeSpent, false);
  assert.equal(e.currentHp.value, 0);
});
