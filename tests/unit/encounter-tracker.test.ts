/**
 * Encounter Tracker — turn order, durations, and hit points.
 *
 * R9uOfKAMtPQZpVBfTsZS asked for "an Encounter Tracker module like
 * 4e TurnTracker with conditions and everything without the need to have a VTT
 * with map". The part worth testing is the part a DM cannot check at the
 * table: which turn an effect actually falls off on.
 *
 * The rule these rows exist for: an effect that lasts "until the end of your
 * next turn", applied on your own turn, does NOT end when that turn ends. Get
 * that wrong and every stun in the game is half as long as the book says.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeCombatant, emptyState, orderedCombatants, setInitiative,
  advanceTurn, rewindTurn, addCondition, removeCondition,
  moveCombatant, reseatAt, activeCombatant,
  savesDueAtEndOfTurn, ongoingAtStartOfTurn,
  rollSave, rollInitiative, rollDeathSave, reviveWithSurge, deathSaveDueAtEndOfTurn,
  applyDamage, applyHealing, setTempHp, isBloodied, isDying, isDead,
  endEncounter, hydrateState, hydrateDoc, readEncounterDraft, expandDraftRow,
  pushSnapshot, undoLast, undoToLastTurn, HISTORY_LIMIT,
  secondWind, spendSurge, surgeValueOf, reviveOnNaturalTwenty,
  rechargeFromPowers, rechargeDueAtStartOfTurn, rollRecharge, setRechargeSpent,
  combatantFromStatblock, conditionReminder, encounterAsText,
  type TrackerState, type Combatant, type TrackerSnapshot,
} from '../../packages/client/src/utils/encounterTracker.ts';

function seed(...combatants: Combatant[]): TrackerState {
  return { ...emptyState(), combatants };
}

const rogue = () => makeCombatant({ id: 'rogue', name: 'Riardon', kind: 'pc', initiative: 24, initiativeBonus: 8, hp: 30, maxHp: 30 });
const ogre = () => makeCombatant({ id: 'ogre', name: 'Ogre Savage', kind: 'monster', initiative: 12, initiativeBonus: 3, hp: 90, maxHp: 90, ac: 22 });
const cleric = () => makeCombatant({ id: 'cleric', name: 'Bereft', kind: 'pc', initiative: 12, initiativeBonus: 1, hp: 28, maxHp: 28 });

/** Walk `n` turns, returning the state and every prompt raised along the way. */
function run(state: TrackerState, n: number) {
  const prompts: ReturnType<typeof advanceTurn>['prompts'] = [];
  let s = state;
  for (let i = 0; i < n; i++) {
    const r = advanceTurn(s);
    s = r.state;
    prompts.push(...r.prompts);
  }
  return { state: s, prompts };
}

// ───────────────────────────── turn order ─────────────────────────────

test('initiative order is highest first, and a tie goes to the bigger modifier', () => {
  const order = orderedCombatants([cleric(), ogre(), rogue()]);
  assert.deepEqual(order.map(c => c.id), ['rogue', 'ogre', 'cleric'],
    'ogre and cleric both rolled 12; the ogre has +3 against the cleric\'s +1');
});

test('a row with no initiative yet waits at the bottom instead of jumping around', () => {
  const blank = makeCombatant({ id: 'blank', name: 'Aaa Guard' });
  const order = orderedCombatants([blank, rogue(), ogre()]);
  assert.deepEqual(order.map(c => c.id), ['rogue', 'ogre', 'blank']);
});

test('Next turn opens round 1 on the top of the order, and wraps into round 2', () => {
  const s0 = seed(rogue(), ogre(), cleric());
  const t1 = advanceTurn(s0);
  assert.equal(t1.state.round, 1);
  assert.equal(t1.state.activeId, 'rogue');
  assert.equal(t1.newRound, true);

  const t2 = advanceTurn(t1.state);
  assert.equal(t2.state.activeId, 'ogre');
  assert.equal(t2.state.round, 1, 'still round 1 — the order has not wrapped');

  const t3 = advanceTurn(t2.state);
  assert.equal(t3.state.activeId, 'cleric');

  const t4 = advanceTurn(t3.state);
  assert.equal(t4.state.activeId, 'rogue');
  assert.equal(t4.state.round, 2);
  assert.equal(t4.newRound, true);
});

test('Previous turn walks the pointer and the round counter back', () => {
  const { state } = run(seed(rogue(), ogre(), cleric()), 4); // round 2, rogue
  assert.equal(state.round, 2);
  const back = rewindTurn(state);
  assert.equal(back.activeId, 'cleric');
  assert.equal(back.round, 1, 'stepping back over the wrap returns to round 1');
  assert.equal(activeCombatant(back)?.name, 'Bereft');
});

// ───────────────────────────── durations ─────────────────────────────

test('"until the end of my next turn", applied on my own turn, survives that turn', () => {
  // The rogue stuns the ogre on the rogue's own turn (round 1, turn 1).
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state;
  assert.equal(s.activeId, 'rogue');
  s = addCondition(s, 'ogre', { label: 'Stunned', conditionId: 'stunned', duration: 'endOfSourceNextTurn', sourceId: 'rogue' });

  // End of the rogue's turn — the effect must still be there.
  s = advanceTurn(s).state;
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 1,
    'the turn it was applied on is not "my next turn"');

  // Ogre's turn, then cleric's — still on.
  s = advanceTurn(s).state;
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 1);

  // Round 2: the rogue's next turn begins...
  const r = advanceTurn(s);
  s = r.state;
  assert.equal(s.activeId, 'rogue');
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 1,
    'it lasts until the END of that turn, not the start');

  // ...and ends. Now it falls off.
  const end = advanceTurn(s);
  assert.equal(end.state.combatants.find(c => c.id === 'ogre')?.conditions.length, 0);
  assert.ok(end.prompts.some(p => p.kind === 'expired' && p.condition.label === 'Stunned'));
});

test('"until the end of the target\'s next turn" ends on the victim\'s turn, not the attacker\'s', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state; // rogue acts
  s = addCondition(s, 'ogre', { label: 'Dazed', conditionId: 'dazed', duration: 'endOfTargetNextTurn', sourceId: 'rogue' });

  s = advanceTurn(s).state; // rogue's turn ends, ogre's begins
  assert.equal(s.activeId, 'ogre');
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 1,
    'the ogre is dazed for its turn — that is the whole point of the daze');

  const end = advanceTurn(s); // ogre's turn ends
  assert.equal(end.state.combatants.find(c => c.id === 'ogre')?.conditions.length, 0);
});

test('"until the start of my next turn" ends before the applier acts again', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state; // rogue acts
  s = addCondition(s, 'ogre', { label: 'Marked', conditionId: 'marked', duration: 'startOfSourceNextTurn', sourceId: 'rogue' });

  s = run(s, 3).state; // ogre, cleric, then round 2 rogue's turn starts
  assert.equal(s.activeId, 'rogue');
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 0,
    'it drops at the start of the rogue\'s next turn');
});

test('"until the end of the encounter" is never expired by the turn engine', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state;
  s = addCondition(s, 'ogre', { label: 'Quarry', conditionId: 'quarry', duration: 'endOfEncounter', sourceId: 'rogue' });
  s = run(s, 9).state; // three full rounds
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 1);
  assert.equal(endEncounter(s).combatants.some(c => c.conditions.length > 0), false,
    'ending the encounter is what clears it');
});

test('a save-ends effect is prompted at the end of the holder\'s turn and is never auto-removed', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state; // rogue acts
  s = addCondition(s, 'ogre', { label: 'Ongoing 5 fire', duration: 'saveEnds', sourceId: 'rogue', ongoing: 5, ongoingType: 'fire' });

  // Not the ogre's turn yet — nothing to save against at the end of the rogue's.
  const t2 = advanceTurn(s);
  assert.equal(t2.prompts.some(p => p.kind === 'save'), false);
  assert.equal(t2.state.activeId, 'ogre');
  // Start of the ogre's turn: the ongoing damage comes due.
  assert.deepEqual(t2.prompts.filter(p => p.kind === 'ongoing').map(p => p.condition.ongoing), [5]);

  const t3 = advanceTurn(t2.state); // ogre's turn ends
  assert.equal(t3.prompts.filter(p => p.kind === 'save').length, 1);
  assert.equal(t3.state.combatants.find(c => c.id === 'ogre')?.conditions.length, 1,
    'the tracker asks for the roll; it does not decide the save on its own');
});

test('a save-ends effect applied on the holder\'s own turn waits for its next turn', () => {
  let s = run(seed(rogue(), ogre(), cleric()), 2).state; // ogre's turn
  assert.equal(s.activeId, 'ogre');
  s = addCondition(s, 'ogre', { label: 'Slowed', conditionId: 'slowed', duration: 'saveEnds', sourceId: 'rogue' });
  assert.deepEqual(savesDueAtEndOfTurn(s, 'ogre'), [], 'no save on the turn it landed');

  s = run(s, 3).state; // cleric, rogue, ogre again
  assert.equal(s.activeId, 'ogre');
  assert.equal(savesDueAtEndOfTurn(s, 'ogre').length, 1);
});

test('ongoing damage is owed at the start of the turn, once per condition', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state;
  s = addCondition(s, 'ogre', { label: 'Ongoing 5 fire', duration: 'saveEnds', sourceId: 'rogue', ongoing: 5 });
  s = addCondition(s, 'ogre', { label: 'Ongoing 10 acid', duration: 'saveEnds', sourceId: 'cleric', ongoing: 10 });
  assert.deepEqual(ongoingAtStartOfTurn(s, 'ogre').map(p => p.condition.ongoing), [5, 10]);
  assert.deepEqual(ongoingAtStartOfTurn(s, 'rogue'), []);
});

test('a saving throw is a flat d20 against 10, plus the modifier', () => {
  assert.equal(rollSave(0, () => 0.45).roll, 10);
  assert.equal(rollSave(0, () => 0.45).success, true, '10 saves');
  assert.equal(rollSave(0, () => 0.4).roll, 9);
  assert.equal(rollSave(0, () => 0.4).success, false, '9 does not');
  assert.equal(rollSave(2, () => 0.4).success, true, '9 + 2 does');
  assert.equal(rollSave(-2, () => 0.45).success, false, '10 - 2 does not');
  assert.equal(rollInitiative(7, () => 0.95), 27, 'd20 + the modifier');
});

test('removing a condition by hand takes it off that row only', () => {
  let s = seed(rogue(), ogre());
  s = addCondition(s, 'ogre', { label: 'Prone' });
  s = addCondition(s, 'rogue', { label: 'Prone' });
  const id = s.combatants.find(c => c.id === 'ogre')!.conditions[0].id;
  s = removeCondition(s, 'ogre', id);
  assert.equal(s.combatants.find(c => c.id === 'ogre')?.conditions.length, 0);
  assert.equal(s.combatants.find(c => c.id === 'rogue')?.conditions.length, 1);
});

// ──────────────────────── delay / ready (manual order) ────────────────────────

test('moving a row down the order puts it below its neighbour and keeps it there', () => {
  const s = moveCombatant(seed(rogue(), ogre(), cleric()), 'rogue', 1);
  assert.deepEqual(orderedCombatants(s.combatants).map(c => c.id), ['ogre', 'rogue', 'cleric'],
    'the rogue delayed to just after the ogre');
});

test('a drag into the middle of a block of tied initiatives holds the slot it was dropped in', () => {
  // ogre and cleric are both on 12; the cleric has the smaller modifier, so
  // the rules order is ogre, cleric. Drop the rogue between them.
  const s = reseatAt(seed(rogue(), ogre(), cleric()), 'rogue', 1);
  assert.deepEqual(orderedCombatants(s.combatants).map(c => c.id), ['ogre', 'rogue', 'cleric']);
  // And it survives a re-sort — this is what the seat tiebreak is for.
  assert.deepEqual(orderedCombatants(s.combatants.slice().reverse()).map(c => c.id), ['ogre', 'rogue', 'cleric']);
});

test('moving a row to the top of the order works', () => {
  const s = reseatAt(seed(rogue(), ogre(), cleric()), 'cleric', 0);
  assert.deepEqual(orderedCombatants(s.combatants).map(c => c.id), ['cleric', 'rogue', 'ogre']);
});

test('typing a fresh initiative gives the rulebook tiebreak back', () => {
  let s = reseatAt(seed(rogue(), ogre(), cleric()), 'cleric', 0);
  assert.equal(orderedCombatants(s.combatants)[0].id, 'cleric');
  s = setInitiative(s, 'cleric', 5);
  assert.deepEqual(orderedCombatants(s.combatants).map(c => c.id), ['rogue', 'ogre', 'cleric']);
});

test('moving past the end of the list is a no-op, not a crash', () => {
  const s = seed(rogue(), ogre());
  assert.equal(moveCombatant(s, 'rogue', -1), s);
  assert.equal(moveCombatant(s, 'ogre', 1), s);
  assert.equal(moveCombatant(s, 'nobody', 1), s);
});

// ───────────────────────────── hit points ─────────────────────────────

test('damage eats temporary hit points first', () => {
  const c = setTempHp(makeCombatant({ hp: 30, maxHp: 30 }), 8);
  const hit = applyDamage(c, 12);
  assert.equal(hit.tempHp, 0);
  assert.equal(hit.hp, 26, '8 soaked, 4 through');
});

test('temporary hit points do not stack — the better set wins', () => {
  const c = setTempHp(setTempHp(makeCombatant({ hp: 30, maxHp: 30 }), 10), 6);
  assert.equal(c.tempHp, 10);
});

test('healing a dying character counts up from 0, not from its negative total', () => {
  const down = applyDamage(makeCombatant({ hp: 4, maxHp: 30, kind: 'pc' }), 12);
  assert.equal(down.hp, -8);
  assert.equal(applyHealing(down, 10).hp, 10, 'not 2');
});

test('healing stops at maximum and keeps the failed death saves until a rest (0.8.353)', () => {
  const c = { ...makeCombatant({ hp: -3, maxHp: 30, kind: 'pc' }), deathSaves: { successes: 0, failures: 2 } };
  const healed = applyHealing(c, 99);
  assert.equal(healed.hp, 30);
  assert.deepEqual(healed.deathSaves, { successes: 0, failures: 2 });
});

test('bloodied, dying and dead read off the hit points the way 4e does', () => {
  assert.equal(isBloodied(makeCombatant({ hp: 15, maxHp: 30 })), true, 'exactly half is bloodied');
  assert.equal(isBloodied(makeCombatant({ hp: 16, maxHp: 30 })), false);
  assert.equal(isBloodied(makeCombatant({ hp: 0, maxHp: 30 })), false, 'down is not bloodied');

  assert.equal(isDying(makeCombatant({ hp: 0, maxHp: 30, kind: 'pc' })), true);
  assert.equal(isDying(makeCombatant({ hp: 0, maxHp: 30, kind: 'monster' })), false, 'a monster at 0 is dead, not dying');

  assert.equal(isDead(makeCombatant({ hp: 0, maxHp: 30, kind: 'monster' })), true);
  assert.equal(isDead(makeCombatant({ hp: -14, maxHp: 30, kind: 'pc' })), false, 'negative bloodied is -15');
  assert.equal(isDead(makeCombatant({ hp: -15, maxHp: 30, kind: 'pc' })), true);
  assert.equal(isDead({ ...makeCombatant({ hp: 12, maxHp: 30, kind: 'pc' }), deathSaves: { successes: 0, failures: 3 } }), true);
});

// ───────────────────────────── death saves ─────────────────────────────

/** A d20 that always shows `n`, for pinning each branch of the rule. */
const d20 = (n: number) => () => (n - 1) / 20 + 0.001;
const downed = () => ({ ...rogue(), hp: 0 });

test('a dying character is asked for a death save at the end of its own turn', () => {
  const s0 = seed(downed(), ogre(), cleric());
  const t1 = advanceTurn(s0); // the encounter starts on the rogue
  assert.equal(t1.prompts.some(p => p.kind === 'death'), false,
    'nothing has ended yet — the save comes at the END of the turn');

  const t2 = advanceTurn(t1.state); // the rogue's turn ends
  const death = t2.prompts.filter(p => p.kind === 'death');
  assert.equal(death.length, 1);
  assert.equal(death[0].combatantName, 'Riardon');
});

test('nobody else is asked: a healthy character, a monster at 0, an unfilled row', () => {
  const s = seed(rogue(), ogre(), cleric());
  assert.deepEqual(deathSaveDueAtEndOfTurn(s, 'rogue'), [], 'a character at full hit points');

  const deadOgre = seed({ ...ogre(), hp: 0 });
  assert.deepEqual(deathSaveDueAtEndOfTurn(deadOgre, 'ogre'), [],
    'a monster at 0 is dead, not dying — it never rolls');

  const blank = seed(makeCombatant({ id: 'blank', name: 'Untyped', kind: 'pc' }));
  assert.deepEqual(deathSaveDueAtEndOfTurn(blank, 'blank'), [],
    'a row still being typed sits at 0/0 and is not dying');

  const gone = seed({ ...downed(), deathSaves: { successes: 0, failures: 3 } });
  assert.deepEqual(deathSaveDueAtEndOfTurn(gone, 'rogue'), [], 'already dead, no more saves');
});

test('9 or lower is one failure', () => {
  const { outcome, combatant } = rollDeathSave(downed(), d20(9));
  assert.equal(outcome.roll, 9);
  assert.equal(outcome.result, 'fail');
  assert.equal(outcome.failures, 1);
  assert.equal(outcome.dead, false);
  assert.equal(combatant.deathSaves.failures, 1);
});

test('10 to 19 is nothing at all — 4e death saves have no success track', () => {
  for (const n of [10, 15, 19]) {
    const { outcome, combatant } = rollDeathSave(downed(), d20(n));
    assert.equal(outcome.roll, n);
    assert.equal(outcome.result, 'none');
    assert.equal(outcome.failures, 0, `a ${n} does not fail`);
    assert.deepEqual(combatant.deathSaves, { successes: 0, failures: 0 },
      `a ${n} banks nothing either`);
  }
});

test('the third failure kills', () => {
  const twoDown = { ...downed(), deathSaves: { successes: 0, failures: 2 } };
  const { outcome, combatant } = rollDeathSave(twoDown, d20(1));
  assert.equal(outcome.failures, 3);
  assert.equal(outcome.dead, true);
  assert.equal(isDead(combatant), true);
});

test('a natural 20 offers a healing surge and costs nothing either way', () => {
  const { outcome, combatant } = rollDeathSave(downed(), d20(20));
  assert.equal(outcome.roll, 20);
  assert.equal(outcome.result, 'surge');
  assert.equal(outcome.failures, 0);
  assert.equal(combatant.hp, 0, 'the tracker does not know their surge value, so it moves nothing');
  assert.deepEqual(combatant.deathSaves, { successes: 0, failures: 0 },
    'declining the surge is simply a roll that did not fail');
});

test('spending the surge puts them on the hit points the DM types; the failures stand until a rest (0.8.353)', () => {
  const hurt = { ...downed(), hp: -4, deathSaves: { successes: 0, failures: 2 } };
  const up = reviveWithSurge(hurt, 7);
  assert.equal(up.hp, 7);
  assert.deepEqual(up.deathSaves, { successes: 0, failures: 2 });

  assert.equal(reviveWithSurge(hurt, 999).hp, 30, 'a surge cannot go past maximum');
  assert.equal(reviveWithSurge(hurt, -5).hp, 0, 'and cannot go below 0');
  assert.equal(reviveWithSurge(hurt, 0).deathSaves.failures, 2,
    'landing on 0 is still dying, so the failures stand');
  assert.equal(reviveWithSurge(hurt, Number.NaN), hurt, 'an empty box changes nothing');
});

test('failed death saves stay when the character is healed above 0 (0.8.353 — they count until a rest)', () => {
  const hurt = { ...downed(), hp: -6, deathSaves: { successes: 0, failures: 2 } };
  assert.deepEqual(applyHealing(hurt, 9).deathSaves, { successes: 0, failures: 2 });
  assert.equal(applyHealing(hurt, 9).hp, 9, 'and the healing still counts up from 0');
  assert.deepEqual(applyHealing(hurt, 0).deathSaves, { successes: 0, failures: 2 },
    'healing nothing heals nothing');
});

test('failed death saves clear when the encounter ends', () => {
  const s = seed({ ...downed(), deathSaves: { successes: 0, failures: 2 } }, ogre());
  const after = endEncounter(s);
  assert.deepEqual(after.combatants.map(c => c.id), ['rogue']);
  assert.deepEqual(after.combatants[0].deathSaves, { successes: 0, failures: 0 });
});

test('the death save rides the same turn as the save-ends rolls, not instead of them', () => {
  let s = advanceTurn(seed(downed(), ogre(), cleric())).state;
  s = addCondition(s, 'rogue', { label: 'Ongoing 5 fire', duration: 'saveEnds', sourceId: 'ogre', ongoing: 5 });
  s = run(s, 2).state; // ogre, cleric
  const back = advanceTurn(s); // round 2 — the rogue's turn begins
  assert.equal(back.state.activeId, 'rogue');
  const end = advanceTurn(back.state); // and ends
  assert.deepEqual(
    end.prompts.map(p => p.kind).filter(k => k === 'save' || k === 'death').sort(),
    ['death', 'save'],
  );
});

// ─────────────────────────── encounter lifecycle ───────────────────────────

test('End encounter keeps the party, drops the monsters, and clears the board', () => {
  let s = advanceTurn(seed(rogue(), ogre(), cleric())).state;
  s = addCondition(s, 'rogue', { label: 'Dazed', duration: 'endOfEncounter', sourceId: 'ogre' });
  s = { ...s, combatants: s.combatants.map(c => (c.id === 'rogue' ? setTempHp(applyDamage(c, 11), 5) : c)) };

  const after = endEncounter(s);
  assert.deepEqual(after.combatants.map(c => c.id), ['rogue', 'cleric'], 'the ogre is gone');
  assert.equal(after.combatants[0].hp, 19, 'the party carries its wounds to the next room');
  assert.equal(after.combatants[0].tempHp, 0);
  assert.equal(after.combatants[0].initiative, null);
  assert.equal(after.combatants[0].conditions.length, 0);
  assert.equal(after.round, 0);
  assert.equal(after.started, false);
  assert.equal(after.activeId, null);
});

// ───────────────────────────── saved trackers ─────────────────────────────

test('a saved tracker comes back, and junk in the slot does not take the session down', () => {
  let s = advanceTurn(seed(rogue(), ogre())).state;
  s = addCondition(s, 'ogre', { label: 'Stunned', conditionId: 'stunned', duration: 'saveEnds', sourceId: 'rogue' });
  const back = hydrateState(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.combatants.map(c => c.id), ['rogue', 'ogre']);
  assert.equal(back.activeId, 'rogue');
  assert.equal(back.round, 1);
  assert.equal(back.combatants[1].conditions[0].duration, 'saveEnds');
  assert.equal(back.combatants[1].ac, 22);

  assert.deepEqual(hydrateState(null).combatants, []);
  assert.deepEqual(hydrateState('garbage').combatants, []);
  assert.deepEqual(hydrateState({ combatants: [null, 7, 'x'] }).combatants, []);
  const partial = hydrateState({ combatants: [{ name: 'Half a row' }], activeId: 'ghost', started: true });
  assert.equal(partial.combatants[0].name, 'Half a row');
  assert.equal(partial.combatants[0].hp, 0);
  assert.equal(partial.activeId, null, 'an active id pointing at nobody is dropped');
  const badDuration = hydrateState({ combatants: [{ id: 'a', name: 'A', conditions: [{ label: 'X', duration: 'forever' }] }] });
  assert.equal(badDuration.combatants[0].conditions[0].duration, 'saveEnds');
});

// ─────────────────────── Encounter Builder hand-off ───────────────────────

test('the Encounter Builder draft is read into rows, and quantities become numbered rows', () => {
  const draft = {
    name: 'Kobold Hall',
    roster: [
      { name: 'Kobold Minion', level: 1, qty: 6, entryId: 'uuid-1', groupRole: 'minion', role: 'Skirmisher' },
      { name: 'Irontooth', level: 3, qty: 1, entryId: 'uuid-2', groupRole: 'elite' },
    ],
  };
  const read = readEncounterDraft(draft)!;
  assert.equal(read.name, 'Kobold Hall');
  assert.equal(read.rows.length, 2);
  assert.equal(read.rows[0].qty, 6);
  assert.equal(read.rows[0].role, 'minion Skirmisher');
  assert.deepEqual(expandDraftRow(read.rows[1]), ['Irontooth'], 'a lone monster keeps its plain name');
  assert.deepEqual(expandDraftRow(read.rows[0]).slice(0, 2), ['Kobold Minion 1', 'Kobold Minion 2']);

  assert.equal(readEncounterDraft(null), null);
  assert.equal(readEncounterDraft({ roster: [] }), null, 'an empty draft is nothing to import');
});

// ────────────────────────────── undo history ──────────────────────────────

test('the undo stack is bounded and gives back one step at a time', () => {
  let h: TrackerSnapshot[] = [];
  for (let i = 0; i < 60; i++) h = pushSnapshot(h, { ...emptyState(), round: i }, `step ${i}`);
  assert.equal(h.length, HISTORY_LIMIT, 'fifty deep, however long the fight runs');
  assert.equal(h[0].state.round, 10, 'the oldest snapshots fall off the front, not the newest');

  const u = undoLast(h)!;
  assert.equal(u.state.round, 59);
  assert.equal(u.label, 'step 59');
  assert.equal(u.history.length, HISTORY_LIMIT - 1);
  assert.equal(undoLast([]), null, 'an empty stack undoes nothing rather than throwing');
  assert.equal(undoToLastTurn(h), null, 'edits alone are not a turn to go back to');
});

test('Previous turn gives back the condition that expired and the ongoing damage applied', () => {
  let s = seed(rogue(), ogre());
  let r = advanceTurn(s); s = r.state;                       // round 1, rogue
  // The rogue dazes the ogre until the end of the rogue's own next turn, and
  // sets it on fire.
  s = addCondition(s, 'ogre', {
    conditionId: 'dazed', label: 'Dazed', duration: 'endOfSourceNextTurn', sourceId: 'rogue',
  });
  s = addCondition(s, 'ogre', {
    label: 'Ongoing 5 fire', duration: 'saveEnds', sourceId: 'rogue', ongoing: 5, ongoingType: 'fire',
  });
  r = advanceTurn(s); s = r.state;                            // ogre's turn
  const burn = r.prompts.find(p => p.kind === 'ongoing')!;
  assert.ok(burn, 'the ogre is asked for its ongoing damage at the start of its turn');
  s = { ...s, combatants: s.combatants.map(c => (c.id === 'ogre' ? applyDamage(c, 5) : c)) };
  r = advanceTurn(s); s = r.state;                            // rogue again (round 2)

  // Here is the turn we will take back: ending the rogue's turn drops the daze.
  const history = pushSnapshot([], s, 'that turn', 'turn');
  const afterTurn = advanceTurn(s).state;
  const ogreAfter = afterTurn.combatants.find(c => c.id === 'ogre')!;
  assert.equal(ogreAfter.conditions.filter(x => x.label === 'Dazed').length, 0, 'the daze expired');
  assert.equal(ogreAfter.hp, 85, 'and the fire had already taken 5');

  const back = undoToLastTurn(history)!;
  const ogreBack = back.state.combatants.find(c => c.id === 'ogre')!;
  assert.equal(ogreBack.conditions.filter(x => x.label === 'Dazed').length, 1, 'the daze is back');
  assert.equal(ogreBack.hp, 85, 'the hit points are exactly where they were, not re-healed');
  assert.equal(back.state.activeId, 'rogue');
  assert.equal(back.history.length, 0, 'the snapshot is consumed, so pressing it twice walks back twice');
});

test('the saved slot opens whether it holds a document or a bare 0.8.308 state', () => {
  const bare = hydrateDoc({ combatants: [{ id: 'a', name: 'A', kind: 'pc', hp: 5, maxHp: 10 }], round: 2 });
  assert.equal(bare.state.combatants.length, 1);
  assert.equal(bare.state.combatants[0].surges, 0, 'a row saved before surges existed reads as none typed');
  assert.deepEqual(bare.history, []);

  const doc = hydrateDoc({
    state: {
      combatants: [{
        id: 'a', name: 'A', surges: 5, surgesPerDay: 8, secondWindUsed: true, minion: true,
        recharge: [{ powerId: 'p', name: 'Breath', value: 12, spent: true }],
      }],
    },
    history: [{ kind: 'turn', label: 'that turn', state: { combatants: [] } }],
  });
  assert.equal(doc.state.combatants[0].surges, 5);
  assert.equal(doc.state.combatants[0].secondWindUsed, true);
  assert.equal(doc.state.combatants[0].minion, true);
  assert.equal(doc.state.combatants[0].recharge[0].value, 6, 'a nonsense recharge die is clamped, not trusted');
  assert.equal(doc.history.length, 1);
  assert.equal(doc.history[0].kind, 'turn');
});

// ──────────────── surges, second wind and action points ────────────────

test('a surge heals its stamped value, or a quarter of maximum when none was stamped', () => {
  const stamped = makeCombatant({ kind: 'pc', hp: 10, maxHp: 40, surges: 8, surgesPerDay: 8, surgeValue: 12 });
  assert.equal(surgeValueOf(stamped), 12);
  const unstamped = makeCombatant({ kind: 'pc', hp: 10, maxHp: 42, surges: 8 });
  assert.equal(surgeValueOf(unstamped), 10, 'a quarter of 42, rounded down');

  const spent = spendSurge(stamped);
  assert.equal(spent.spent, true);
  assert.equal(spent.combatant.hp, 22);
  assert.equal(spent.combatant.surges, 7);

  const empty = spendSurge(makeCombatant({ kind: 'pc', hp: 10, maxHp: 40, surges: 0 }));
  assert.equal(empty.spent, false);
  assert.equal(empty.combatant.hp, 10, 'no surge, no healing');
});

test('second wind spends a surge, heals it, and holds +2 defenses to the start of the next turn', () => {
  const pc = makeCombatant({
    id: 'pc', name: 'Bereft', kind: 'pc', initiative: 20, initiativeBonus: 2,
    hp: 10, maxHp: 40, surges: 8, surgesPerDay: 8, surgeValue: 10,
  });
  let s = seed(pc, ogre());
  let r = advanceTurn(s); s = r.state;                        // the character's turn

  const res = secondWind(s, 'pc');
  assert.equal(res.ok, true);
  s = res.state;
  const after = s.combatants.find(c => c.id === 'pc')!;
  assert.equal(after.hp, 20);
  assert.equal(after.surges, 7);
  assert.equal(after.secondWindUsed, true);
  assert.equal(after.conditions.length, 1, 'the defense bonus rides the condition list, so the table can see it');

  const again = secondWind(s, 'pc');
  assert.equal(again.ok, false, 'second wind is once per encounter');
  assert.match(again.reason, /already/);

  r = advanceTurn(s); s = r.state;                            // the ogre's turn
  assert.equal(s.combatants.find(c => c.id === 'pc')!.conditions.length, 1, 'it survives the enemy turn');
  r = advanceTurn(s); s = r.state;                            // back to the character
  assert.equal(s.combatants.find(c => c.id === 'pc')!.conditions.length, 0, 'and falls off as their turn starts');
  assert.ok(r.prompts.some(p => p.kind === 'expired'), 'the DM is told it ended');

  // Ending the encounter hands second wind back; the surges are the day's.
  const next = endEncounter(s);
  assert.equal(next.combatants[0].secondWindUsed, false);
  assert.equal(next.combatants[0].surges, 7);
});

test('a natural 20 on a death save spends a surge on its own, and only asks when there is none', () => {
  const dying = makeCombatant({ id: 'pc', name: 'Down', kind: 'pc', hp: -3, maxHp: 40, surges: 2, surgeValue: 10 });
  dying.deathSaves = { successes: 0, failures: 2 };

  const spent = reviveOnNaturalTwenty(dying);
  assert.equal(spent.spent, true);
  assert.equal(spent.combatant.hp, 10, 'healing at or below 0 counts from 0, not from -3');
  assert.equal(spent.combatant.surges, 1);
  assert.equal(spent.combatant.deathSaves.failures, 2, 'back up, the failed saves still count until a rest (0.8.353)');

  const none = reviveOnNaturalTwenty({ ...dying, surges: 0 });
  assert.equal(none.spent, false);
  assert.equal(none.combatant.hp, -3, 'nothing moves — the page asks the DM instead');
});

// ─────────────────────────── monster stat blocks ───────────────────────────

test('recharge powers come off the statblock and are asked for at the start of the monster\'s turn', () => {
  const rech = rechargeFromPowers([
    { id: 'p1', name: 'Breath Weapon', usage: 'recharge', rechargeValue: 5 },
    { id: 'p2', name: 'Bite', usage: 'at-will' },
    { id: 'p3', name: 'Frightful Presence', usage: 'recharge' },
  ]);
  assert.equal(rech.length, 2, 'only the recharge powers');
  assert.equal(rech[0].value, 5);
  assert.equal(rech[1].value, 6, 'a power that prints no die gets a 6 so the button still exists');
  assert.deepEqual(rechargeFromPowers(undefined), []);

  const drake = makeCombatant({
    id: 'drake', name: 'Rage Drake', kind: 'monster', initiative: 5,
    hp: 60, maxHp: 60, recharge: rech,
  });
  let s = seed(rogue(), drake);
  let r = advanceTurn(s); s = r.state;                        // rogue
  r = advanceTurn(s); s = r.state;                            // drake
  assert.equal(r.prompts.filter(p => p.kind === 'recharge').length, 0,
    'nothing has been used, so nothing interrupts the DM');

  s = setRechargeSpent(s, 'drake', 'p1', true);
  r = advanceTurn(s); s = r.state;                            // rogue
  r = advanceTurn(s); s = r.state;                            // drake again
  const asked = r.prompts.filter(p => p.kind === 'recharge');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind === 'recharge' && asked[0].power.name, 'Breath Weapon');

  assert.equal(rollRecharge(5, () => 0.9).recharged, true, 'a 6 beats recharge 5');
  assert.equal(rollRecharge(5, () => 0.5).recharged, false, 'a 4 does not');
  assert.equal(rollRecharge(5, () => 0.9).roll, 6);

  s = setRechargeSpent(s, 'drake', 'p1', false);
  assert.equal(rechargeDueAtStartOfTurn(s, 'drake').length, 0, 'a power that is back is not asked about');
});

test('a minion arrives on one hit point, carrying the flag the DM has to read', () => {
  const minion = combatantFromStatblock({
    name: 'Kobold Minion', level: 1, groupRole: 'minion', role: 'skirmisher',
    hp: 24, ac: 15, fortitude: 12, reflex: 14, will: 12, initiative: 5, entryUuid: 'u1', powers: [],
  }, 0, 3);
  assert.equal(minion.hp, 1);
  assert.equal(minion.maxHp, 1);
  assert.equal(minion.minion, true);
  assert.equal(minion.name, 'Kobold Minion 1', 'three of them are numbered');
  assert.equal(minion.ac, 15);
  assert.equal(minion.entryId, 'u1', 'the entry id rides along so the statblock can be opened');

  const solo = combatantFromStatblock({
    name: 'Young White Dragon', groupRole: 'solo', hp: 300, hpOverride: 320,
    powers: [{ id: 'b', name: 'Breath', usage: 'recharge', rechargeValue: 6 }],
  });
  assert.equal(solo.hp, 320, 'an override beats the calculated number');
  assert.equal(solo.minion, false);
  assert.equal(solo.name, 'Young White Dragon', 'a lone monster keeps its plain name');
  assert.equal(solo.recharge.length, 1);
  assert.equal(solo.ac, null, 'a statblock with no AC leaves the box empty rather than printing 0');
});

// ───────────────── condition reminders, and the shareable order ─────────────────

test('a condition carries a short reminder of what it does, never the book\'s wording', () => {
  assert.match(conditionReminder('dazed'), /one action/);
  assert.match(conditionReminder('prone'), /grants CA/);
  assert.equal(conditionReminder('', 'Cannot see. -5 to attack rolls. Enemies have combat advantage.'),
    'cannot see', 'an unmapped id falls back to the first clause of the long form');
  assert.equal(conditionReminder('nonesuch'), '', 'and free text the DM typed gets nothing');
});

test('copy-as-text shows the party its own hit points and the monsters only bloodied', () => {
  let s = seed(rogue(), ogre(), cleric());
  s = { ...s, combatants: s.combatants.map(c => (c.id === 'ogre' ? applyDamage(c, 50) : c)) };
  s = addCondition(s, 'cleric', { conditionId: 'dazed', label: 'Dazed', duration: 'saveEnds' });
  const text = encounterAsText(advanceTurn(s).state);

  assert.ok(text.includes('Round 1'), text);
  assert.ok(text.includes('> 1. 24 Riardon — 30/30 HP'), text);
  assert.ok(text.includes('Ogre Savage — bloodied'), text);
  assert.ok(!text.includes('40/90'), 'the monster\'s exact hit points are the DM\'s business');
  assert.ok(text.includes('Dazed'), 'conditions come across');
  assert.equal(encounterAsText(emptyState()), 'Encounter Tracker — nobody in the order yet.');
});
