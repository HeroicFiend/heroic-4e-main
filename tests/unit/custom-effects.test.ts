/**
 * Custom timed effects (turn engine v2) — pure reducer tests.
 * Free-text table effects expire on the SAME turn boundaries condition
 * duration tags use; 'manual' persists until removed; extended rest clears.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCustomEffect, removeCustomEffect, customEffectsWithDuration,
  startTurn, endTurn, endEncounter, startEncounter, extendedRestPatch,
} from '../../packages/shared/src/rules/liveState.ts';
import type { CharacterLiveState } from '../../packages/shared/src/types.ts';

function state(over: Partial<CharacterLiveState> = {}): CharacterLiveState {
  return {
    currentHp: 20, maxHp: 20, tempHp: 0, surgesUsed: 0, maxSurges: 8,
    actionPoints: 1, milestones: 0, conditions: [], saveEnds: [],
    turnState: { inEncounter: true, round: 1, actions: { standard: true, move: true, minor: true, immediate: true } },
    powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 },
    notes: '', updatedAt: null, updatedBy: 'test',
    ...over,
  } as CharacterLiveState;
}

const fx = (id: string, duration: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter' | 'manual', label = id) =>
  ({ id, label, duration });

test('add: trims, caps at 80 chars, rejects empty + duplicate ids', () => {
  const s = state();
  const p = addCustomEffect(s, fx('a', 'manual', '  +2 from bard song  '));
  assert.equal(p?.customEffects?.[0].label, '+2 from bard song');
  assert.equal(addCustomEffect(s, fx('b', 'manual', '   ')), null);
  const s2 = state({ customEffects: [fx('a', 'manual')] });
  assert.equal(addCustomEffect(s2, fx('a', 'encounter')), null); // dupe id
  const long = addCustomEffect(s, fx('c', 'manual', 'x'.repeat(200)));
  assert.equal(long?.customEffects?.[0].label.length, 80);
});

test('remove: drops by id; no-op for unknown', () => {
  const s = state({ customEffects: [fx('a', 'manual'), fx('b', 'encounter')] });
  assert.deepEqual(removeCustomEffect(s, 'a')?.customEffects?.map(e => e.id), ['b']);
  assert.equal(removeCustomEffect(s, 'zzz'), null);
});

test('startTurn expires startOfMyNextTurn effects only', () => {
  const s = state({ customEffects: [fx('a', 'startOfMyNextTurn'), fx('b', 'endOfMyNextTurn'), fx('c', 'manual')] });
  const p = startTurn(s);
  assert.deepEqual(p?.customEffects?.map(e => e.id), ['b', 'c']);
});

test('endTurn expires endOfMyNextTurn effects and still advances the round', () => {
  const s = state({ customEffects: [fx('a', 'endOfMyNextTurn'), fx('b', 'encounter')] });
  const p = endTurn(s);
  assert.deepEqual(p?.customEffects?.map(e => e.id), ['b']);
  assert.equal(p?.turnState?.round, 2);
});

test('endEncounter expires encounter effects; manual persists', () => {
  const s = state({ customEffects: [fx('a', 'encounter'), fx('b', 'manual')] });
  const p = endEncounter(s);
  assert.deepEqual(p?.customEffects?.map(e => e.id), ['b']);
  assert.equal(p?.turnState, null);
});

test('no matching effects → patch omits customEffects (no churn writes)', () => {
  const s = state({ customEffects: [fx('a', 'manual')] });
  const p = startTurn(s);
  assert.equal('customEffects' in (p ?? {}), false);
});

test('condition expiry still works alongside custom-effect expiry', () => {
  const s = state({
    conditions: ['dazed'],
    conditionDurations: { dazed: 'endOfMyNextTurn' },
    customEffects: [fx('a', 'endOfMyNextTurn')],
  });
  const p = endTurn(s);
  assert.deepEqual(p?.conditions, []);
  assert.deepEqual(p?.customEffects, []);
});

test('customEffectsWithDuration surfaces the expiring set for prompt panels', () => {
  const s = state({ customEffects: [fx('a', 'encounter'), fx('b', 'manual'), fx('c', 'encounter')] });
  assert.deepEqual(customEffectsWithDuration(s, 'encounter').map(e => e.id), ['a', 'c']);
});

test('extended rest clears all custom effects; startEncounter leaves them alone', () => {
  const s = state({ customEffects: [fx('a', 'manual')], turnState: null });
  assert.deepEqual(extendedRestPatch(s).customEffects, []);
  const p = startEncounter(s);
  assert.equal('customEffects' in (p ?? {}), false);
});
