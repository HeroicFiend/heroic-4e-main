/**
 * pass69 — the party's short rest: the surge spend as a DECISION for the table.
 *
 * Printed rules:
 *   Rules Compendium, "Short Rest" (RC p.263, PHB p.263): a short rest is about five minutes; it cannot be
 *     taken during combat; at its end the characters regain the use of their encounter powers; and "during a
 *     short rest, a character can spend as many healing surges as he or she likes", each restoring hit points
 *     equal to the character's healing surge value.
 *   Player Essentials: Heroes of the Forgotten Kingdoms, "Animal Companion": an animal still on the board
 *     "regains all its hit points" at the end of a short rest, free; a DISMISSED one comes back only if its
 *     owner loses a healing surge ("Short or Extended Rest: You lose a healing surge at the end of a rest.
 *     Doing so causes your animal companion to appear in the nearest unoccupied space…").
 *
 * What is under test: every player-controlled seat is ASKED, the answers are exact, an unanswered window
 * takes the host's standing 80% policy and the rest still completes, the recall is the owner's to take or
 * refuse, the rest is refused in combat, and everything the rest does happens exactly once.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/pass69-rest-surges.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, evs, has, monster, pc, power, runner, type Runner } from './harness.js';
import { describeEvents } from '../../src/combat/describe.js';
import { createEncounter, type EncounterSetup } from '../../src/combat/setup.js';
import { execute } from '../../src/combat/engine.js';
import { view } from '../../src/combat/view.js';
import { replayEvents } from '../../src/combat/replay.js';
import { scriptedRng } from '../../src/combat/rng.js';
import type { Command, Decision, EncounterState } from '../../src/combat/types.js';

const encounterStrike = () => power({
  id: 'pw-enc', name: 'Encounter Strike', usage: { kind: 'encounter' },
  attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});

/** A between-rooms board: the delve out of combat, seats that are asked (no `autoPlayerReactions`). */
function table(...heroes: ReturnType<typeof pc>[]): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: heroes,
    options: { exploration: true, autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

function seat(id: string, uid: string, over: Parameters<typeof pc>[1] = {}): ReturnType<typeof pc> {
  return pc(id, { controller: `player:${uid}`, powers: [encounterStrike()], ...over });
}

function restWindows(r: Runner): Array<Extract<Decision, { kind: 'restSurges' }>> {
  return r.state.pendingDecisions.filter((d): d is Extract<Decision, { kind: 'restSurges' }> => d.kind === 'restSurges');
}

function windowFor(r: Runner, id: string): Extract<Decision, { kind: 'restSurges' }> {
  const d = restWindows(r).find(x => x.forId === id);
  assert.ok(d, `no rest window for ${id}`);
  return d;
}

/** A Sentinel animal companion of `ownerId` (the boards below dismiss or wound it themselves). */
function animal(id: string, ownerId: string, x: number, over: Parameters<typeof monster>[1] = {}) {
  return monster(id, {
    side: 'party', controller: 'host', ownerId, maxHp: 20, powers: [],
    companion: { kind: 'animal', acts: 'ownersTurn', sharedMovement: 'sentinel-animal', label: 'Ash' },
    pos: { x, y: 4, elev: 0 },
    ...over,
  });
}

describe('pass69 — the short rest asks the party', () => {
  it('opens one window per player-controlled seat, with that seat\'s own numbers, and parks the rest', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });

    const windows = restWindows(r);
    assert.equal(windows.length, 2, 'one window each');
    assert.equal(r.state.suspended?.kind, 'rest', 'the rest is parked until both answer');

    const ana = windowFor(r, 'ana');
    assert.deepEqual(
      { surges: ana.surges, surgeValue: ana.surgeValue, hp: ana.hp, maxHp: ana.maxHp, maxUseful: ana.maxUseful },
      { surges: 8, surgeValue: 10, hp: 10, maxHp: 40, maxUseful: 3 },
      'ceil(30 missing / 10 per surge) = 3 surges are worth spending',
    );
    assert.equal(ana.defaultSurges, 3, 'the host policy would spend to 80% of 40 = 32');
    const bo = windowFor(r, 'bo');
    assert.equal(bo.maxUseful, 2, 'ceil(11 missing / 7 per surge)');
    assert.equal(bo.defaultSurges, 1, '20 -> 27 clears floor(31 * 0.8) = 24');
    assert.equal(ana.recall, undefined, 'no animal companion, no recall clause');

    // Nothing about the rest has happened yet: the encounter powers are still spent.
    assert.equal(r.at('ana').hp, 10);
    assert.equal(r.at('bo').surges, 11);
  });

  it('two seats, one spends 2 and one 0: hit points and surge counts exact, the rest runs once', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    for (const c of [r.at('ana'), r.at('bo')]) for (const p of c.powers) if (p.def.usage.kind === 'encounter') p.expended = true;

    r.do({ type: 'ShortRest', actorId: 'host' });
    const anaId = windowFor(r, 'ana').id;
    const boId = windowFor(r, 'bo').id;

    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: anaId, surges: 2 });
    assert.equal(r.state.suspended?.kind, 'rest', 'one answer is not the party');
    assert.equal(r.at('ana').hp, 10, 'nothing is spent until every seat has answered');

    const events = r.do({ type: 'ChooseRestSurges', actorId: 'bo', decisionId: boId, surges: 0 });

    assert.equal(r.at('ana').hp, 30, '10 + 2 x 10');
    assert.equal(r.at('ana').surges, 6, '8 - 2');
    assert.equal(r.at('bo').hp, 20, 'spent nothing, healed nothing');
    assert.equal(r.at('bo').surges, 11, 'and kept every surge');

    assert.equal(r.state.suspended, null, 'the rest is done');
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(evs(events, 'Rested').length, 1, 'one rest, not one per seat');
    assert.deepEqual(evs(events, 'Rested').map(e => e.kind), ['short']);
    assert.equal(evs(events, 'PowerRecharged').length, 2, 'each seat gets its encounter power back exactly once');
    assert.equal(r.at('ana').powers.find(p => p.def.id === 'pw-enc')?.expended, false);
    assert.equal(r.at('bo').powers.find(p => p.def.id === 'pw-enc')?.expended, false);
  });

  it('the seat may spend nothing, or everything that would restore anything, and no more', () => {
    const r = table(seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10 }));
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'ana');

    assert.equal(r.check({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: d.id, surges: 4 }).legal, false);
    assert.match(r.check({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: d.id, surges: 4 }).reasons[0], /at most 3 healing surges/);
    assert.equal(r.check({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: d.id, surges: -1 }).legal, false);
    assert.equal(r.check({ type: 'ChooseRestSurges', actorId: 'bo', decisionId: d.id, surges: 1 }).legal, false, 'wrong seat');
    assert.match(r.check({ type: 'ChooseRestSurges', actorId: 'bo', decisionId: d.id, surges: 1 }).reasons[0], /not yours/);

    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: d.id, surges: 3 });
    assert.equal(r.at('ana').hp, 40, 'the last surge value is capped at maximum hit points');
    assert.equal(r.at('ana').surges, 5);
  });

  it('a seat that says nothing takes the host\'s 80% rule, and the rest resumes', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });
    // Exactly what `armDeadline` dispatches when the window runs out.
    for (const d of restWindows(r)) r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });

    assert.equal(r.at('ana').hp, 40, 'to 80% of 40 = 32, one surge value at a time, capped at maximum');
    assert.equal(r.at('ana').surges, 5, '8 - 3');
    assert.equal(r.at('bo').hp, 27, '20 + 7 clears floor(31 * 0.8) = 24');
    assert.equal(r.at('bo').surges, 10, '11 - 1');

    // The pass69 review's P0: a default resolution MUST resume the suspension, or every later command is
    // refused with "a decision is pending; answer it first" and the delve is stuck.
    assert.equal(r.state.suspended, null, 'the parked rest is released');
    assert.equal(r.check({ type: 'ShortRest', actorId: 'host' }).legal, true, 'the table can act again');
  });

  it('a seat answering and a seat timing out mix: each gets what it asked for', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });
    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: windowFor(r, 'ana').id, surges: 0 });
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: windowFor(r, 'bo').id, choice: 'default' });

    assert.equal(r.at('ana').hp, 10, 'said no and meant it');
    assert.equal(r.at('ana').surges, 8);
    assert.equal(r.at('bo').hp, 27, 'said nothing and got the policy');
    assert.equal(r.at('bo').surges, 10);
    assert.equal(r.state.suspended, null);
  });

  it('the brain-run heroes take the policy without being asked', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      pc('bot', { controller: 'brain', maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(restWindows(r).length, 1, 'only the seat is asked');
    assert.equal(restWindows(r)[0].forId, 'ana');

    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: windowFor(r, 'ana').id, surges: 1 });
    assert.equal(r.at('ana').hp, 20, 'the seat spent one');
    assert.equal(r.at('bot').hp, 40, 'the bot took the 80% policy');
    assert.equal(r.at('bot').surges, 5);
  });

  it('the single seat of a solo practice run gets the same prompt', () => {
    const r = table(seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10 }));
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(restWindows(r).length, 1);
    assert.deepEqual(view(r.state, 'u1').decisions.map(d => d.kind), ['restSurges'], 'and sees it on its own seat');
    assert.deepEqual(view(r.state, 'u2').decisions, [], 'and nobody else does');
    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: windowFor(r, 'ana').id, surges: 1 });
    assert.equal(r.at('ana').hp, 20);
  });

  it('a reload mid-rest restores the prompt: the state is one JSON string', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });
    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: windowFor(r, 'ana').id, surges: 2 });

    const reloaded = JSON.parse(JSON.stringify(r.state)) as EncounterState;
    assert.deepEqual(reloaded, r.state, 'nothing on the parked rest survives only in memory');
    assert.equal(reloaded.suspended?.kind, 'rest');
    assert.deepEqual(
      reloaded.suspended?.kind === 'rest' ? reloaded.suspended.answers : null,
      [{ id: 'ana', surges: 2, recall: false }],
      'the answer already given is on the parked rest',
    );
    const open = reloaded.pendingDecisions.filter(d => d.kind === 'restSurges');
    assert.equal(open.length, 1, 'the seat that has not answered still has its prompt');

    const after = execute(reloaded, { type: 'ChooseRestSurges', actorId: 'bo', decisionId: open[0].id, surges: 1 }, scriptedRng(7));
    assert.equal(after.legality.legal, true);
    assert.equal(after.state.combatants.ana.hp, 30, 'the answer from before the reload is still honoured');
    assert.equal(after.state.combatants.bo.hp, 27);
    assert.equal(after.state.suspended, null);
  });

  it('the rest cannot start in combat (RC p.263)', () => {
    const r = runner(encounter({
      combatants: [
        seat('ana', 'u1', { initiativeBonus: 20, pos: { x: 2, y: 2, elev: 0 } }),
        monster('orc', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    assert.equal(r.state.phase, 'combat');
    const leg = r.check({ type: 'ShortRest', actorId: 'host' });
    assert.equal(leg.legal, false);
    assert.deepEqual(leg.reasons, ['cannot rest during combat']);
    assert.equal(restWindows(r).length, 0, 'and no window is opened for a rest that cannot happen');
  });

  it('the answers replay: the same command list spends the same surges', () => {
    const setup: EncounterSetup = {
      seed: 42,
      battlefield: arena(14, 14),
      options: { mode: 'delve', exploration: true, autoPlayerReactions: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false } },
      combatants: [
        seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
        seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.do({ type: 'ShortRest', actorId: 'host' });
    r.do({ type: 'ChooseRestSurges', actorId: 'ana', decisionId: windowFor(r, 'ana').id, surges: 2 });
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: windowFor(r, 'bo').id, choice: 'default' });
    const replay = replayEvents(structuredClone(setup), r.log, r.state.rngLog);
    assert.deepEqual(replay.state, r.state);
  });
});

describe('pass69 — the dismissed animal companion is the owner\'s call', () => {
  function sentinelTable(dismissed: boolean, surges = 5): Runner {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        seat('dru', 'u1', { maxHp: 40, hp: 20, surges, surgeValue: 10, pos: { x: 3, y: 4, elev: 0 } }),
        animal('ash', 'dru', 5),
      ],
      options: { exploration: true, autoPlayerReactions: false },
    }));
    r.start();
    if (dismissed) { r.at('ash').status.removed = true; r.at('ash').hp = 0; }
    else r.at('ash').hp = 4;
    return r;
  }

  it('a dismissed animal puts the recall clause in the window; a present one does not', () => {
    const withPet = sentinelTable(true);
    withPet.do({ type: 'ShortRest', actorId: 'host' });
    assert.deepEqual(windowFor(withPet, 'dru').recall, { companionId: 'ash', label: 'Ash' });
    assert.equal(windowFor(withPet, 'dru').defaultRecall, true, 'the host default still calls it back');

    const present = sentinelTable(false);
    present.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(windowFor(present, 'dru').recall, undefined, 'an animal on the board is healed free, not recalled');
    assert.equal(windowFor(present, 'dru').defaultRecall, false);
  });

  it('opting in spends one MORE surge and the animal comes back at full hit points', () => {
    const r = sentinelTable(true);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const events = r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: windowFor(r, 'dru').id, surges: 1, recall: true });

    assert.equal(r.at('dru').hp, 30, '20 + one surge value');
    assert.equal(r.at('dru').surges, 3, '5 - 1 for hit points - 1 for the recall');
    assert.equal(r.at('ash').status.removed, false);
    assert.equal(r.at('ash').hp, r.at('ash').maxHp);
    const recalled = evs(events, 'CompanionRecalled');
    assert.equal(recalled.length, 1);
    assert.deepEqual(
      { id: recalled[0].combatantId, via: recalled[0].via, surgeLost: recalled[0].surgeLost },
      { id: 'ash', via: 'rest', surgeLost: true },
    );
  });

  it('opting out leaves the animal dismissed and the surge on the sheet', () => {
    const r = sentinelTable(true);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const events = r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: windowFor(r, 'dru').id, surges: 1, recall: false });

    assert.equal(r.at('dru').hp, 30);
    assert.equal(r.at('dru').surges, 4, '5 - 1 for hit points; the recall was refused');
    assert.equal(r.at('ash').status.removed, true, 'Ash stays dismissed');
    assert.equal(evs(events, 'CompanionRecalled').length, 0);
  });

  it('a seat with one surge left cannot spend it twice', () => {
    const r = sentinelTable(true, 1);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'dru');
    assert.equal(r.check({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: d.id, surges: 1, recall: true }).legal, false);
    assert.match(r.check({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: d.id, surges: 1, recall: true }).reasons[0], /only 1 healing surge left/);
    r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: d.id, surges: 0, recall: true });
    assert.equal(r.at('dru').surges, 0);
    assert.equal(r.at('ash').status.removed, false);
  });

  it('an animal still on the board regains all its hit points for free, recall or not', () => {
    const r = sentinelTable(false);
    assert.equal(r.at('ash').hp, 4);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'dru');
    assert.equal(r.check({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: d.id, surges: 0, recall: true }).legal, false, 'nothing to call back');
    r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: d.id, surges: 0 });
    assert.equal(r.at('ash').hp, r.at('ash').maxHp, 'HotFK: "regains all its hit points" at the end of a short rest');
    assert.equal(r.at('dru').surges, 5, 'and it costs nothing');
  });

  it('the recalled animal arrives standing in what it stands in: its own aura is live at once', () => {
    // pass69 (companions): the companions lane found this live on the MINOR-action recall — a called-back
    // Bear stood beside its owner with Guardian Companion intact and the owner's defences stayed 2 lower,
    // because nothing had re-read who stands inside what since the creature left. The rest's recall had the
    // same one-line gap and is this lane's. Here the animal carries an aura that gives its allies cover.
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        seat('dru', 'u1', { maxHp: 40, hp: 20, surges: 5, surgeValue: 10, pos: { x: 3, y: 4, elev: 0 } }),
        animal('ash', 'dru', 4, {
          passives: { auras: [{ id: 'au-guard', label: 'Guardian Companion', radius: 1,
            effects: { whileInside: [{ kind: 'condition', condition: 'cover', duration: 'encounter' }], filters: { whileInside: 'allyOrSelf' }, filter: 'allyOrSelf' } }] },
        }),
      ],
      options: { exploration: true, autoPlayerReactions: false },
    }));
    r.start();
    // Dismissed the way its own rule dismisses it (HotFK: it disappears at 0 hit points), not by hand, so
    // the board is in the state a real dismissal leaves it in.
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'ash', hp: 0 });
    assert.equal(r.at('ash').status.removed, true, 'the animal is off the board');
    assert.equal(has(r.at('dru'), 'cover'), false, 'nothing is projected while the animal is dismissed');

    r.do({ type: 'ShortRest', actorId: 'host' });
    r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: windowFor(r, 'dru').id, surges: 0, recall: true });

    assert.equal(r.at('ash').status.removed, false);
    assert.equal(has(r.at('dru'), 'cover'), true,
      'the owner stands in the recalled animal\'s aura and has its benefit without waiting for something to move');
  });

  it('the rest says the recall out loud: the animal, the surge and the hit points', () => {
    const r = sentinelTable(true);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const events = r.do({ type: 'ChooseRestSurges', actorId: 'dru', decisionId: windowFor(r, 'dru').id, surges: 0, recall: true });

    // The record: one `CompanionRecalled`, which `describe.ts` renders for the feed.
    const recalled = ev(events, 'CompanionRecalled');
    assert.equal(recalled.label, 'Ash');
    assert.equal(recalled.surgeLost, true);
    assert.equal(recalled.hpAfter, r.at('ash').maxHp);
    assert.equal(recalled.via, 'rest');

    // …and the line the party actually reads, rendered from that event by `describe.ts`: WHICH animal came
    // back, that the surge went, and on how many hit points. Said once — the event is the only source, so a
    // note here would double it.
    const line = describeEvents(r.state, events, { side: 'party' }).find(l => /Ash/.test(l.text));
    assert.ok(line, 'the recall renders no feed line');
    assert.match(line.text, /Ash/);
    assert.match(line.text, /losing a healing surge/);
    assert.match(line.text, new RegExp(`${r.at('ash').maxHp} hit points`));
    assert.match(line.text, /at the end of a rest/);
    assert.equal(evs(events, 'Note').filter(n => /Ash/.test(n.text) && /surge/.test(n.text)).length, 0,
      'the recall is narrated once, by the event, not again by a note');
  });

  /** The pass69 review's own scenario: badly hurt, a dismissed animal, and a surge count the 80% floor
   *  would swallow whole. The default has to be a budget the sheet can pay, and the recall is paid first. */
  function budgetTable(surges: number): Runner {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        seat('dru', 'u1', { maxHp: 40, hp: 0, surges, surgeValue: 10, pos: { x: 3, y: 4, elev: 0 } }),
        animal('ash', 'dru', 5),
      ],
      options: { exploration: true, autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'ash', hp: 0 });
    r.at('dru').hp = 0;
    return r;
  }

  it('the default reserves the recall\'s surge: 3 surges buys the animal back AND two surge values', () => {
    // hp 0/40, 3 surges of 10, animal dismissed. The 80% floor is 32, so the policy alone wants all three —
    // and before this fix it took all three and the promised recall silently failed.
    const r = budgetTable(3);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'dru');
    assert.equal(d.defaultRecall, true, 'the default still calls Ash back');
    assert.equal(d.defaultSurges, 2, 'and reserves one of the three for it');

    const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });

    assert.equal(r.at('ash').status.removed, false, 'Ash is back');
    assert.equal(r.at('ash').hp, r.at('ash').maxHp, 'at full hit points');
    assert.equal(r.at('dru').hp, 20, '0 + 2 x 10, the two surges left after the recall');
    assert.equal(r.at('dru').surges, 0, '1 for the recall + 2 for hit points');
    assert.equal(evs(events, 'CompanionRecalled').length, 1);
  });

  it('the default with one surge buys the recall and nothing else', () => {
    const r = budgetTable(1);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'dru');
    assert.equal(d.defaultRecall, true);
    assert.equal(d.defaultSurges, 0, 'the only surge is the recall\'s');

    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(r.at('ash').status.removed, false);
    assert.equal(r.at('dru').hp, 0, 'nothing left for hit points');
    assert.equal(r.at('dru').surges, 0);
  });

  it('the default with no surges promises neither, and the feed says why', () => {
    const r = budgetTable(0);
    r.do({ type: 'ShortRest', actorId: 'host' });
    const d = windowFor(r, 'dru');
    assert.equal(d.defaultRecall, false, 'nothing to reserve, so nothing is promised');
    assert.equal(d.defaultSurges, 0);

    const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(r.at('ash').status.removed, true, 'Ash stays dismissed');
    assert.equal(r.at('dru').hp, 0);
    assert.equal(r.at('dru').surges, 0);
    assert.equal(evs(events, 'CompanionRecalled').length, 0);
    // …and the note is the TRUE one: an empty sheet, not a refusal.
    const notes = evs(events, 'Note').map(n => n.text);
    assert.ok(notes.some(t => /no healing surge to spend/.test(t) && /Ash/.test(t)),
      `the feed did not say why Ash stayed: ${JSON.stringify(notes)}`);
    assert.ok(!notes.some(t => /keeps the healing surge/.test(t)),
      'a sheet with no surges cannot "keep" one');
  });

  it('an automated seat still recalls: the old behaviour with nobody to ask', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('dru', { controller: 'brain', maxHp: 40, hp: 20, surges: 5, surgeValue: 10, pos: { x: 3, y: 4, elev: 0 } }),
        animal('ash', 'dru', 5),
      ],
      options: { exploration: true, autoPlayerReactions: true },
    }));
    r.start();
    r.at('ash').status.removed = true;
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.state.suspended, null, 'with autoPlayerReactions the rest is the command it always was');
    assert.equal(restWindows(r).length, 0);
    assert.equal(r.at('ash').status.removed, false, 'and the recall still runs');
    assert.equal(r.at('dru').surges, 4);
    assert.equal(r.at('dru').hp, 20, 'the caller still spends the hit-point surges itself');
  });
});

describe('pass69 — the parked rest holds the table', () => {
  it('no other command runs while a seat is being asked', () => {
    const r = table(
      seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 8, surgeValue: 10, pos: { x: 2, y: 2, elev: 0 } }),
      seat('bo', 'u2', { maxHp: 31, hp: 20, surges: 11, surgeValue: 7, pos: { x: 4, y: 2, elev: 0 } }),
    );
    r.do({ type: 'ShortRest', actorId: 'host' });
    const blocked: Command = { type: 'Milestone', actorId: 'host' };
    assert.equal(r.check(blocked).legal, false);
    assert.deepEqual(r.check(blocked).reasons, ['a decision is pending; answer it first']);
    assert.equal(r.check({ type: 'ShortRest', actorId: 'host' }).legal, false, 'and the rest cannot be taken twice');

    for (const d of restWindows(r)) r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(r.check(blocked).legal, true);
  });

  it('an extended rest is not asked: it refills every surge and heals to full anyway', () => {
    const r = table(seat('ana', 'u1', { maxHp: 40, hp: 10, surges: 2, surgeValue: 10 }));
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    assert.equal(restWindows(r).length, 0);
    assert.equal(r.state.suspended, null);
    assert.equal(r.at('ana').hp, 40);
    assert.equal(r.at('ana').surges, r.at('ana').surgesPerDay);
  });
});
