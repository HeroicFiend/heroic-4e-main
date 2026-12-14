/**
 * 0.8.354 (tracker aqgYm5lkz9mJR9pkMVZr — "Short rest and long rest do not seem to work from the DM screen"):
 * the called rest's decisions (packages/client/src/utils/tableRest.ts).
 *
 * Run: node --import tsx --test tests/unit/r354-table-rest.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { REST_PROMPT_MAX_AGE_MS, isEncounterUsage, restPromptVerdict, restTakenKey, shortRestLivePatch } from '../../packages/client/src/utils/tableRest.js';

const NOW = 1_800_000_000_000;

describe('0.8.354 — a called rest is taken once per character, and only while it is fresh', () => {
  it('a fresh prompt the character has not taken is taken', () => {
    assert.equal(restPromptVerdict({ id: 'a', type: 'short', at: NOW - 30_000 }, null, NOW), 'take');
    assert.equal(restPromptVerdict({ id: 'b', type: 'extended', at: NOW - 60 * 60 * 1000 }, 'a', NOW), 'take');
  });

  it('the same prompt again — a reload, a second tab — is not', () => {
    assert.equal(restPromptVerdict({ id: 'a', type: 'extended', at: NOW - 30_000 }, 'a', NOW), 'taken');
  });

  it('a prompt from before 0.8.354 carries no time: nobody can say when it was called, so it is not taken (it used to be, on a reload)', () => {
    assert.equal(restPromptVerdict({ id: 'old', type: 'extended' }, null, NOW), 'stale');
  });

  it('a prompt called more than six hours ago is last session\'s', () => {
    assert.equal(restPromptVerdict({ id: 'a', type: 'short', at: NOW - REST_PROMPT_MAX_AGE_MS - 1 }, null, NOW), 'stale');
    assert.equal(restPromptVerdict({ id: 'a', type: 'short', at: NOW - REST_PROMPT_MAX_AGE_MS + 1000 }, null, NOW), 'take');
  });

  it('no prompt, or a clock far in the future, is nothing to take', () => {
    assert.equal(restPromptVerdict(undefined, null, NOW), 'none');
    assert.equal(restPromptVerdict({ id: '', type: 'short', at: NOW }, null, NOW), 'none');
    assert.equal(restPromptVerdict({ id: 'x', type: 'short', at: NOW + 60 * 60 * 1000 }, null, NOW), 'stale');
  });

  it('the remembered id is kept per campaign and character', () => {
    assert.equal(restTakenKey('camp', 'char'), 'vtt-rest-taken-camp-char');
    assert.notEqual(restTakenKey('camp', 'a'), restTakenKey('camp', 'b'));
  });
});

describe('0.8.354 — a short rest on a character the DM runs but does not hold on screen', () => {
  const live = {
    powersUsed: { enc1: true, daily1: true, 'item:ring': true, enc2: true, notUsed: false },
    powerUsesSpent: { healingWord: 2, daily2: 1 },
    conditions: ['dazed', 'blessed', 'slowed'],
    conditionDurations: { blessed: 'encounter', slowed: 'endOfMyNextTurn' },
    deathSaves: { successes: 1, failures: 2 },
    secondWindUsed: true,
  };
  const usage = { enc1: 'Encounter', enc2: 'Encounter (Special)', daily1: 'Daily', healingWord: 'Encounter (Special)', daily2: 'Daily' };

  it('encounter powers come back (their part-spent uses too); dailies stay spent', () => {
    const { patch } = shortRestLivePatch(live, usage);
    assert.deepEqual(patch!.powersUsed, { daily1: true, 'item:ring': true, notUsed: false });
    assert.deepEqual(patch!.powerUsesSpent, { daily2: 1 });
  });

  it('Second Wind returns, death saves are forgotten, effects that last the encounter end — the rest stay', () => {
    const { patch } = shortRestLivePatch(live, usage);
    assert.equal(patch!.secondWindUsed, false);
    assert.deepEqual(patch!.deathSaves, { successes: 0, failures: 0 });
    assert.deepEqual(patch!.conditions, ['dazed', 'slowed']);
    assert.deepEqual(patch!.conditionDurations, { slowed: 'endOfMyNextTurn' });
  });

  it('a used card whose usage could not be looked up stays used, and is named', () => {
    const { patch, unplaced } = shortRestLivePatch(live, usage);
    assert.deepEqual(unplaced, ['item:ring']);
    assert.equal((patch!.powersUsed as Record<string, boolean>)['item:ring'], true);
  });

  it('hit points and surges are never touched; a rested character needs no write', () => {
    const { patch } = shortRestLivePatch(live, usage);
    assert.ok(!('currentHp' in patch!) && !('surgesUsed' in patch!) && !('tempHp' in patch!));
    assert.deepEqual(shortRestLivePatch({ powersUsed: { daily1: true }, secondWindUsed: false }, { daily1: 'Daily' }), { patch: null, unplaced: [] });
  });

  it('a stabilized character stays stabilized', () => {
    assert.deepEqual(shortRestLivePatch({ deathSaves: { successes: 0, failures: 1, stabilized: true } }, {}).patch, { deathSaves: { successes: 0, failures: 0, stabilized: true } });
  });

  it('reads the printed usage', () => {
    assert.equal(isEncounterUsage('Encounter'), true);
    assert.equal(isEncounterUsage('Encounter (Special)'), true);
    assert.equal(isEncounterUsage('Daily'), false);
    assert.equal(isEncounterUsage('At-Will'), false);
    assert.equal(isEncounterUsage(null), false);
  });
});
