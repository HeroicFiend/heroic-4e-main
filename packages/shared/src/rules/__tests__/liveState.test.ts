/**
 * Unit tests for live-session state reducers.
 *
 * Run: npx tsx --test packages/shared/src/rules/__tests__/liveState.test.ts
 *
 * Several cases reproduce bugs reported from real table play (2026-07):
 * stale maxima after leveling, temp HP not absorbing, overheal persisting.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';

import {
  applyDamage, applyHealing, setHpDirect, spendSurge, adjustSurgesUsed,
  addMilestone, removeMilestone, spendActionPoint, setActionPoints,
  extendedRestPatch, shortRestPatch, resyncFromBuild, autoConditions, surgeValueOf,
} from '../liveState.js';
import type { CharacterLiveState } from '../../types.js';

function makeState(overrides: Partial<CharacterLiveState> = {}): CharacterLiveState {
  return {
    currentHp: 44,
    maxHp: 44,
    tempHp: 0,
    surgesUsed: 0,
    maxSurges: 9,
    actionPoints: 1,
    milestones: 0,
    conditions: [],
    saveEnds: [],
    ongoingDamage: [],
    powersUsed: {},
    itemsUsed: {},
    deathSaves: { successes: 0, failures: 0 },
    notes: '',
    updatedAt: null,
    updatedBy: 'test',
    ...overrides,
  };
}

describe('applyDamage — temp HP absorbs first (PHB 293)', () => {
  test('THP absorbs fully when damage < THP', () => {
    const p = applyDamage(makeState({ tempHp: 5 }), 3)!;
    assert.equal(p.tempHp, 2);
    assert.equal(p.currentHp, 44);
  });

  test('THP absorbs partially, remainder hits HP', () => {
    const p = applyDamage(makeState({ tempHp: 5 }), 8)!;
    assert.equal(p.tempHp, 0);
    assert.equal(p.currentHp, 41);
  });

  test('no THP — damage goes straight to HP', () => {
    const p = applyDamage(makeState(), 10)!;
    assert.equal(p.currentHp, 34);
    assert.equal(p.tempHp, 0);
  });

  test('damage to 0 applies dying + bloodied; THP absorbing all does not', () => {
    const dead = applyDamage(makeState({ currentHp: 5 }), 10)!;
    assert.equal(dead.currentHp, 0);
    assert.ok(dead.conditions!.includes('dying'));
    assert.ok(dead.conditions!.includes('bloodied'));

    const saved = applyDamage(makeState({ currentHp: 30, tempHp: 12 }), 10)!;
    assert.equal(saved.currentHp, 30);
    assert.ok(!saved.conditions!.includes('dying'));
  });

  test('crossing the bloodied threshold applies bloodied', () => {
    const p = applyDamage(makeState(), 23)!; // 44 → 21, bloodied at ≤22
    assert.ok(p.conditions!.includes('bloodied'));
  });

  test('zero or negative damage is a no-op', () => {
    assert.equal(applyDamage(makeState(), 0), null);
    assert.equal(applyDamage(makeState(), -5), null);
  });
});

describe('applyHealing — clamps to max, never touches THP', () => {
  test('heal clamps to maxHp even with THP active (overheal bug repro: 28/23)', () => {
    // Old clamp was maxHp + tempHp, which parked HP above max permanently.
    const p = applyHealing(makeState({ currentHp: 20, maxHp: 23, tempHp: 5 }), 8)!;
    assert.equal(p.currentHp, 23);
    assert.equal(p.tempHp, undefined); // patch must not touch the THP pool
  });

  test('healing out of dying removes dying (and bloodied when past threshold)', () => {
    const p = applyHealing(makeState({ currentHp: 0, conditions: ['dying', 'bloodied', 'dazed'] }), 30)!;
    assert.equal(p.currentHp, 30);
    assert.ok(!p.conditions!.includes('dying'));
    assert.ok(!p.conditions!.includes('bloodied'));
    assert.ok(p.conditions!.includes('dazed')); // manual conditions preserved
  });
});

describe('setHpDirect', () => {
  test('clamps to [0, maxHp] — direct entry cannot overheal', () => {
    assert.equal(setHpDirect(makeState(), 999)!.currentHp, 44);
    assert.equal(setHpDirect(makeState(), -5)!.currentHp, 0);
  });
});

describe('spendSurge', () => {
  test('spend & heal uses cached surgeValue when present', () => {
    const p = spendSurge(makeState({ currentHp: 20, surgeValue: 13 }), { heal: true })!;
    assert.equal(p.surgesUsed, 1);
    assert.equal(p.currentHp, 33);
  });

  test('falls back to ¼ maxHp without cached value', () => {
    const p = spendSurge(makeState({ currentHp: 20 }), { heal: true })!; // 44/4 = 11
    assert.equal(p.currentHp, 31);
  });

  test('spend without healing burns the surge only', () => {
    const p = spendSurge(makeState({ currentHp: 20 }), { heal: false })!;
    assert.equal(p.surgesUsed, 1);
    assert.equal(p.currentHp, undefined);
  });

  test('no surges left → no-op', () => {
    assert.equal(spendSurge(makeState({ surgesUsed: 9 }), { heal: true }), null);
  });

  test('extraHp adds on top of surge value', () => {
    const p = spendSurge(makeState({ currentHp: 10, surgeValue: 11 }), { heal: true, extraHp: 6 })!;
    assert.equal(p.currentHp, 27);
  });
});

describe('adjustSurgesUsed — correction stepper', () => {
  test('clamps to [0, maxSurges]', () => {
    assert.equal(adjustSurgesUsed(makeState({ surgesUsed: 9 }), 1), null);
    assert.equal(adjustSurgesUsed(makeState({ surgesUsed: 0 }), -1), null);
    assert.equal(adjustSurgesUsed(makeState({ surgesUsed: 3 }), -1)!.surgesUsed, 2);
  });
});

describe('milestones & action points (PHB 259)', () => {
  test('milestone grants an action point', () => {
    const p = addMilestone(makeState({ milestones: 1, actionPoints: 0 }))!;
    assert.equal(p.milestones, 2);
    assert.equal(p.actionPoints, 1);
  });

  test('removing a milestone takes its AP back, floored at 0', () => {
    const p = removeMilestone(makeState({ milestones: 1, actionPoints: 0 }))!;
    assert.equal(p.milestones, 0);
    assert.equal(p.actionPoints, 0);
    assert.equal(removeMilestone(makeState({ milestones: 0 })), null);
  });

  test('spending an AP never changes milestones (old inverted-logic bug)', () => {
    const p = spendActionPoint(makeState({ actionPoints: 2, milestones: 1 }))!;
    assert.equal(p.actionPoints, 1);
    assert.equal(p.milestones, undefined);
    assert.equal(spendActionPoint(makeState({ actionPoints: 0 })), null);
  });

  test('setActionPoints floors at 0 and no-ops on same value', () => {
    assert.equal(setActionPoints(makeState({ actionPoints: 1 }), 3)!.actionPoints, 3);
    assert.equal(setActionPoints(makeState({ actionPoints: 1 }), -2)!.actionPoints, 0);
    assert.equal(setActionPoints(makeState({ actionPoints: 1 }), 1), null);
  });
});

describe('rests', () => {
  test('extended rest resets AP to exactly 1 (no milestone carry-over)', () => {
    const p = extendedRestPatch(makeState({ milestones: 4, actionPoints: 3, currentHp: 2, tempHp: 7, surgesUsed: 6 }));
    assert.equal(p.actionPoints, 1);
    assert.equal(p.milestones, 0);
    assert.equal(p.currentHp, 44);
    assert.equal(p.tempHp, 0);
    assert.equal(p.surgesUsed, 0);
  });

  test('short rest spends surges and heals, clamped to available surges and maxHp', () => {
    const p = shortRestPatch(makeState({ currentHp: 10, surgesUsed: 8, surgeValue: 11 }), 3)!;
    assert.equal(p.surgesUsed, 9); // only 1 available
    assert.equal(p.currentHp, 21);
    assert.equal(shortRestPatch(makeState(), 0), null);
  });
});

describe('resyncFromBuild — stale live doc repair (bug repro: 23/7 shown for a 44/9 build)', () => {
  test('level-up: current HP rises by the max delta', () => {
    const p = resyncFromBuild(
      makeState({ currentHp: 18, maxHp: 23, maxSurges: 7 }),
      { maxHp: 44, maxSurges: 9 },
    )!;
    assert.equal(p.maxHp, 44);
    assert.equal(p.currentHp, 39); // 18 + 21
    assert.equal(p.maxSurges, 9);
  });

  test('max lowered (retrain): current clamps to new max, surgesUsed clamps too', () => {
    const p = resyncFromBuild(
      makeState({ currentHp: 44, maxHp: 44, surgesUsed: 9, maxSurges: 9 }),
      { maxHp: 38, maxSurges: 7 },
    )!;
    assert.equal(p.currentHp, 38);
    assert.equal(p.surgesUsed, 7);
  });

  test('self-heals a stale overheal doc even when maxima are unchanged', () => {
    const p = resyncFromBuild(
      makeState({ currentHp: 28, maxHp: 23, maxSurges: 9 }),
      { maxHp: 23, maxSurges: 9 },
    )!;
    assert.equal(p.currentHp, 23);
  });

  test('no change → null (no Firestore write)', () => {
    assert.equal(resyncFromBuild(makeState(), { maxHp: 44, maxSurges: 9 }), null);
  });

  test('unhydrated build (0/null HP) never clobbers the doc', () => {
    assert.equal(resyncFromBuild(makeState(), { maxHp: 0, maxSurges: 9 }), null);
    assert.equal(resyncFromBuild(makeState(), { maxHp: null, maxSurges: null }), null);
  });

  test('caches surgeValue when provided', () => {
    const p = resyncFromBuild(makeState(), { maxHp: 44, maxSurges: 9, surgeValue: 13 })!;
    assert.equal(p.surgeValue, 13);
  });

  test('bloodied recomputed against the new max', () => {
    // 20/23 not bloodied; after resync to max 44 with +21 → 41/44 still not bloodied
    const up = resyncFromBuild(makeState({ currentHp: 20, maxHp: 23 }), { maxHp: 44, maxSurges: 9 })!;
    assert.ok(!up.conditions!.includes('bloodied'));
    // 20/44 (manual doc surgery) → bloodied at ≤22 must appear on repair
    const down = resyncFromBuild(makeState({ currentHp: 30, maxHp: 44, conditions: ['bloodied'] }), { maxHp: 58, maxSurges: 9 })!;
    assert.equal(down.currentHp, 44);
    assert.ok(!down.conditions!.includes('bloodied'));
  });
});

describe('helpers', () => {
  test('autoConditions preserves manual conditions and ordering', () => {
    assert.deepEqual(autoConditions(['dazed', 'bloodied'], 40, 44), ['dazed']);
    assert.deepEqual(autoConditions(['dazed'], 0, 44), ['dazed', 'bloodied', 'dying']);
  });

  test('surgeValueOf prefers the cached build value', () => {
    assert.equal(surgeValueOf(makeState({ surgeValue: 13 })), 13);
    assert.equal(surgeValueOf(makeState()), 11);
  });
});

// ── Turn engine ─────────────────────────────────────────────

import {
  startEncounter, endEncounter, startTurn, endTurn,
  useAction, restoreAction, setConditionDuration, setRegeneration,
  regenApplies, actionKindForPower, conditionsWithDuration,
} from '../liveState.js';

describe('turn engine — encounter lifecycle', () => {
  test('start encounter initializes round 1 with all actions; idempotent', () => {
    const p = startEncounter(makeState())!;
    assert.deepEqual(p.turnState, { inEncounter: true, round: 1, actions: { standard: true, move: true, minor: true, immediate: true } });
    assert.equal(startEncounter(makeState({ turnState: p.turnState })), null);
  });

  test('end encounter clears turnState and expires encounter-tagged conditions only', () => {
    const s = makeState({
      turnState: { inEncounter: true, round: 3, actions: { standard: false, move: true, minor: true, immediate: true } },
      conditions: ['dazed', 'marked', 'slowed'],
      saveEnds: ['dazed'],
      conditionDurations: { marked: 'encounter', slowed: 'endOfMyNextTurn' },
    });
    const p = endEncounter(s)!;
    assert.equal(p.turnState, null);
    assert.deepEqual(p.conditions, ['dazed', 'slowed']);
    assert.deepEqual(p.conditionDurations, { slowed: 'endOfMyNextTurn' });
    assert.equal(endEncounter(makeState()), null); // not in encounter → no-op
  });
});

describe('turn engine — turn cycle', () => {
  const inFight = (extra = {}) => makeState({
    turnState: { inEncounter: true, round: 2, actions: { standard: false, move: false, minor: true, immediate: true } },
    ...extra,
  });

  test('start turn refreshes actions and expires start-of-turn conditions', () => {
    const s = inFight({
      conditions: ['second-wind-defense', 'dazed'],
      conditionDurations: { 'second-wind-defense': 'startOfMyNextTurn' },
    });
    const p = startTurn(s)!;
    assert.deepEqual(p.turnState!.actions, { standard: true, move: true, minor: true, immediate: true });
    assert.equal(p.turnState!.round, 2); // round advances on END, not start
    assert.deepEqual(p.conditions, ['dazed']);
    assert.deepEqual(p.conditionDurations, {});
  });

  test('end turn advances the round and expires end-of-turn conditions', () => {
    const s = inFight({
      conditions: ['slowed', 'dazed'],
      conditionDurations: { slowed: 'endOfMyNextTurn' },
    });
    const p = endTurn(s)!;
    assert.equal(p.turnState!.round, 3);
    assert.deepEqual(p.conditions, ['dazed']);
  });

  test('save-ends bookkeeping is cleaned when an expiring condition was also save-ends', () => {
    const s = inFight({
      conditions: ['ongoing-fire'],
      saveEnds: ['ongoing-fire'],
      conditionDurations: { 'ongoing-fire': 'endOfMyNextTurn' },
    });
    const p = endTurn(s)!;
    assert.deepEqual(p.saveEnds, []);
  });

  test('turn actions outside an encounter are no-ops', () => {
    assert.equal(startTurn(makeState()), null);
    assert.equal(endTurn(makeState()), null);
    assert.equal(useAction(makeState(), 'standard'), null);
  });
});

describe('turn engine — action chips', () => {
  const fresh = () => makeState({
    turnState: { inEncounter: true, round: 1, actions: { standard: true, move: true, minor: true, immediate: true } },
  });

  test('use/restore toggle a single chip; double-use is a no-op', () => {
    const used = useAction(fresh(), 'standard')!;
    assert.equal(used.turnState!.actions.standard, false);
    assert.equal(used.turnState!.actions.move, true);
    assert.equal(useAction(makeState({ turnState: used.turnState }), 'standard'), null);
    const restored = restoreAction(makeState({ turnState: used.turnState }), 'standard')!;
    assert.equal(restored.turnState!.actions.standard, true);
  });

  test('actionKindForPower maps action-type text', () => {
    assert.equal(actionKindForPower('Standard action'), 'standard');
    assert.equal(actionKindForPower('Move Action'), 'move');
    assert.equal(actionKindForPower('Minor Action'), 'minor');
    assert.equal(actionKindForPower('Immediate Interrupt'), 'immediate');
    assert.equal(actionKindForPower('Imm. Reaction'), 'immediate');
    assert.equal(actionKindForPower('Free Action'), null);
    assert.equal(actionKindForPower('No Action'), null);
    assert.equal(actionKindForPower(null), null);
  });
});

describe('turn engine — durations & regeneration', () => {
  test('setConditionDuration sets, changes, clears; no-op on same value', () => {
    const s = makeState({ conditions: ['dazed'] });
    const set = setConditionDuration(s, 'dazed', 'endOfMyNextTurn')!;
    assert.deepEqual(set.conditionDurations, { dazed: 'endOfMyNextTurn' });
    assert.equal(setConditionDuration(makeState({ conditionDurations: { dazed: 'endOfMyNextTurn' } }), 'dazed', 'endOfMyNextTurn'), null);
    const cleared = setConditionDuration(makeState({ conditionDurations: { dazed: 'endOfMyNextTurn' } }), 'dazed', null)!;
    assert.deepEqual(cleared.conditionDurations, {});
  });

  test('conditionsWithDuration only reports ACTIVE conditions with the tag', () => {
    const s = makeState({ conditions: ['dazed'], conditionDurations: { dazed: 'encounter', stale: 'encounter' } });
    assert.deepEqual(conditionsWithDuration(s, 'encounter'), ['dazed']);
  });

  test('regeneration gating: needs HP > 0, and bloodied when whileBloodiedOnly', () => {
    const regen = { amount: 5, whileBloodiedOnly: false };
    assert.equal(regenApplies(makeState({ regeneration: regen, currentHp: 10 })), true);
    assert.equal(regenApplies(makeState({ regeneration: regen, currentHp: 0 })), false);
    const bloodiedOnly = { amount: 5, whileBloodiedOnly: true };
    assert.equal(regenApplies(makeState({ regeneration: bloodiedOnly, currentHp: 44 })), false);
    assert.equal(regenApplies(makeState({ regeneration: bloodiedOnly, currentHp: 20 })), true); // ≤22 bloodied
    assert.equal(regenApplies(makeState({ regeneration: null })), false);
  });

  test('setRegeneration validates amount', () => {
    assert.equal(setRegeneration(makeState(), { amount: 0, whileBloodiedOnly: false }), null);
    assert.deepEqual(setRegeneration(makeState(), { amount: 5, whileBloodiedOnly: true })!.regeneration, { amount: 5, whileBloodiedOnly: true });
    assert.deepEqual(setRegeneration(makeState({ regeneration: { amount: 5, whileBloodiedOnly: false } }), null)!.regeneration, null);
  });

  test('extended rest clears turn engine state', () => {
    const p = extendedRestPatch(makeState({
      turnState: { inEncounter: true, round: 5, actions: { standard: false, move: false, minor: false, immediate: false } },
      conditionDurations: { dazed: 'encounter' },
    }));
    assert.equal(p.turnState, null);
    assert.deepEqual(p.conditionDurations, {});
  });
});
