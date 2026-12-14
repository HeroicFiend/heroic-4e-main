/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10) — the delve objective's USE action (engine/objectives.ts) and its board
 * points (runTypes `OBJECTIVE_POINTS`, `rankScoreOf`, `replayTupleProblems`, `stampTupleProblems`).
 *
 * Map: one open room 12 × 8 (the "objective room"), the hero at (1,1), the strongbox at (9,5). A guard in a held room
 * far away keeps the delve in exploration.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { replayEvents } from '../../src/combat/replay.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, EncounterEvent, EncounterSetup, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { objectiveUsedOf } from '../../src/combat/engine/objectives.js';
import { view } from '../../src/combat/view.js';
import { DELVE_OBJECTIVE_ID, OBJECTIVE_POINTS, rankScoreOf, replayTupleProblems, stampTupleProblems } from '../../src/proving/runTypes.js';

const W = 20, H = 8;
function setup(): EncounterSetup {
  const room: string[] = [], far: string[] = [];
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x < 12) room.push(`${x},${y}`);
    else if (x >= 14) far.push(`${x},${y}`);
    else blocked.push(`${x},${y}`);
  }
  const bf = {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors: [],
    rooms: [
      { id: 'room-obj', cells: room, status: 'cleared', members: [] },
      { id: 'room-far', cells: far, status: 'held', members: ['guard'] },
    ],
  } as unknown as Battlefield;
  const party = heroParty(3, ['striker'], [{ x: 1, y: 1, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  const guard = quickMonsterSetup(3, 'soldier', 'standard', { id: 'guard', pos: { x: 18, y: 6, elev: 0 }, roomId: 'room-far', alerted: false });
  return {
    seed: 11, battlefield: bf, combatants: [...party, guard],
    objects: [{ id: DELVE_OBJECTIVE_ID, kind: 'chest', label: 'the strongbox', cells: [{ x: 9, y: 5 }], hidden: false, data: { objective: 'chest' } }],
    options: delveOptions(),
  };
}
const hero = (s: EncounterState): string => Object.values(s.combatants).find(c => c.kind === 'pc')!.id;

describe('UseObject — the delve objective', () => {
  it('refused out of reach; used beside it while exploring; once', () => {
    const rng = seededRng(3);
    const events: EncounterEvent[] = [];
    let s = createEncounter(setup());
    const step = (cmd: Parameters<typeof execute>[1]) => { const r = execute(s, cmd, rng); events.push(...r.events); s = r.state; return r; };
    step({ type: 'StartEncounter', actorId: 'host' });
    assert.equal(s.phase, 'exploration');
    const far = step({ type: 'UseObject', actorId: hero(s), objectId: DELVE_OBJECTIVE_ID });
    assert.equal(far.legality.legal, false);
    assert.match(far.legality.reasons.join('|'), /out of reach/);
    // Walk over beside it.
    const walk = step({ type: 'Explore', actorId: hero(s), path: [{ x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 4 }, { x: 8, y: 4 }] });
    assert.equal(walk.legality.legal, true, walk.legality.reasons.join('|'));
    // The view tells the seat there is something to use.
    const before = view(s, 'party').objects.find(o => o.id === DELVE_OBJECTIVE_ID);
    assert.equal(before?.objective, 'chest');
    assert.equal(before?.used, false);
    const use = step({ type: 'UseObject', actorId: hero(s), objectId: DELVE_OBJECTIVE_ID });
    assert.equal(use.legality.legal, true, use.legality.reasons.join('|'));
    assert.ok(use.events.some(e => e.body.type === 'ObjectUsed' && e.body.objectId === DELVE_OBJECTIVE_ID && e.body.kind === 'chest'));
    assert.equal(objectiveUsedOf(s), true);
    assert.equal(view(s, 'party').objects.find(o => o.id === DELVE_OBJECTIVE_ID)?.used, true);
    const again = step({ type: 'UseObject', actorId: hero(s), objectId: DELVE_OBJECTIVE_ID });
    assert.equal(again.legality.legal, false);
    assert.match(again.legality.reasons.join('|'), /already been used/);
    // The record replays to the same state (the server credits the board from the replayed state).
    const replayed = replayEvents(setup(), events, s.rngLog ?? []);
    assert.equal(objectiveUsedOf(replayed.state), true);
    assert.deepEqual(replayed.rejected.map(r => r.command.type), ['UseObject', 'UseObject'], 'the two refusals replay as refusals');
  });

  it('not during a fight', () => {
    let s = execute(createEncounter(setup()), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
    s = structuredClone(s);
    s.combatants[hero(s)].pos = { x: 9, y: 4, elev: 0 };
    s = execute(s, { type: 'Alert', actorId: 'host', roomId: 'room-far', reason: 'manual' }, seededRng(1)).state;
    assert.ok(s.phase === 'combat' || s.phase === 'surprise');
    const r = execute(s, { type: 'UseObject', actorId: hero(s), objectId: DELVE_OBJECTIVE_ID }, seededRng(1));
    assert.equal(r.legality.legal, false);
    assert.match(r.legality.reasons.join('|'), /not during a fight/);
  });

  it('only an objective can be used', () => {
    const su = setup();
    su.objects!.push({ id: 'crate', kind: 'custom', label: 'a crate', cells: [{ x: 1, y: 2 }], hidden: false });
    const s = execute(createEncounter(su), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
    const r = execute(s, { type: 'UseObject', actorId: hero(s), objectId: 'crate' }, seededRng(1));
    assert.equal(r.legality.legal, false);
  });
});

describe('the objective on the board', () => {
  it('is worth five rounds, never a room', () => {
    assert.equal(OBJECTIVE_POINTS, 5_000);
    assert.equal(rankScoreOf(2, 10, 3, true) - rankScoreOf(2, 10, 3), OBJECTIVE_POINTS);
    assert.ok(rankScoreOf(2, 15, 0, true) > rankScoreOf(2, 11, 0), 'beats an equal run up to five rounds faster');
    assert.ok(rankScoreOf(2, 16, 0, true) < rankScoreOf(2, 10, 0), 'not one six rounds faster');
    assert.ok(rankScoreOf(3, 60, 20) > rankScoreOf(2, 1, 0, true), 'a room always outranks it');
    assert.equal(rankScoreOf(3, 12, 4), 3_000_000 - 12_000 - 4, 'the old score is unchanged without it');
  });

  it('is claimed only when the record used it, and never on the stamps alone', () => {
    const d = { roomsCleared: 2, finaleCleared: true, rounds: 9, surgesSpent: 2, knockouts: 0, outcome: 'victory' };
    const r = { roomsCleared: 2, rounds: 9, surgesSpent: 2, knockouts: 0 };
    assert.deepEqual(replayTupleProblems('complete', r, d), []);
    assert.deepEqual(replayTupleProblems('complete', { ...r, objectiveUsed: true }, { ...d, objectiveUsed: true }), []);
    assert.match(replayTupleProblems('complete', { ...r, objectiveUsed: true }, d).join('|'), /not used in the engine record/);
    assert.match(replayTupleProblems('complete', r, { ...d, objectiveUsed: true }).join('|'), /used the objective/);
    // A retreat that used it (a loss with progress) is credited the same way.
    assert.deepEqual(replayTupleProblems('wiped', { roomsCleared: 1, rounds: 5, surgesSpent: 1, knockouts: 0, objectiveUsed: true }, { ...d, roomsCleared: 1, finaleCleared: false, rounds: 5, surgesSpent: 1, outcome: 'retreat', objectiveUsed: true }), []);
    assert.match(stampTupleProblems('wiped', { roomsCleared: 1, rounds: 5, objectiveUsed: true }, [{ order: 1, rounds: 5 }]).join('|'), /engine record/);
    assert.deepEqual(stampTupleProblems('wiped', { roomsCleared: 1, rounds: 5 }, [{ order: 1, rounds: 5 }]), []);
  });
});
