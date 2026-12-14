/**
 * Rules battery — initiative, the round/turn machine, the start- and
 * end-of-turn pipelines, and the turn-relative durations that hang off
 * them.  Contract: plans/proving-grounds/ENGINE-SEMANTICS.md
 * (Lifecycle, Turn processing) + Rules Compendium (RC) p.194 initiative,
 * p.267 surprise, p.229 durations.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, before, cell, encounter, ev, evs, has, monster, noEv, pathTo, pc, power, rect, runner,
  type Runner,
} from './harness.js';

/** Power id of a combatant's Nth power. */
const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

describe('StartEncounter and the initiative order', () => {
  it('StartEncounter enters combat at round 1 and starts the first turn (RC p.194)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN
    assert.equal(r.state.phase, 'combat');
    assert.equal(r.state.round, 1);
    assert.equal(ev(events, 'RoundStarted').round, 1);
    assert.equal(ev(events, 'TurnStarted').combatantId, 'hero');
    assert.equal(r.turn(), 'hero');
  });

  it('emits OrderSet before RoundStarted before TurnStarted', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { initiativeBonus: 0 }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN
    before(events, 'OrderSet', 'RoundStarted');
    before(events, 'RoundStarted', 'TurnStarted');
  });

  it('take-10 initiative orders combatants by descending initiative bonus', () => {
    // GIVEN — take-10 is the harness default (autoRolls.initiative false)
    const r = runner(encounter({ combatants: [
      pc('slow', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('quick', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 9 }),
      monster('middle', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN
    assert.deepEqual(ev(events, 'OrderSet').order, ['quick', 'middle', 'slow']);
    assert.equal(r.state.initiative['quick'], 19);
    assert.equal(r.state.initiative['slow'], 11);
  });

  it('ties on the initiative value break by Dexterity score, then by a seeded roll-off (RC p.187)', () => {
    // CORRECTED (pass69, rules fidelity). This test asserted seating order as
    // the tiebreak. RC p.187 breaks a tie by DEXTERITY SCORE and, on equal
    // scores, by a d20 roll-off. Two heroes of the same level and the same
    // Dexterity share a bonus, so this pair reaches the roll-off, which the
    // engine derives from the encounter's own seed (deterministic, and it does
    // not disturb the encounter's die stream).
    // GIVEN — identical bonuses, so take-10 gives identical values
    const r = runner(encounter({ combatants: [
      pc('first', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 3 }),
      pc('second', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 3 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN the slow orc is still last, and the two heroes are ordered by their
    // roll-off dice, which the log names.
    const order = ev(events, 'OrderSet').order;
    assert.equal(order[2], 'orc');
    const offs = evs(events, 'RollMade').filter(x => x.label === 'initiative tiebreak');
    const byId = new Map(offs.map(x => [x.combatantId, x.natural]));
    assert.equal(byId.size, 2, `one roll-off die per tied hero: ${JSON.stringify(offs)}`);
    const winner = (byId.get('first') ?? 0) >= (byId.get('second') ?? 0) ? 'first' : 'second';
    assert.equal(order[0], winner, `the higher roll-off goes first (${JSON.stringify([...byId])})`);
  });

  it('a higher Dexterity score beats a tie before any roll-off is needed (RC p.187)', () => {
    const quick = pc('quick', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 3 });
    const slowHand = pc('slowHand', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 3 });
    quick.abilities = { ...quick.abilities, dex: 18 };
    slowHand.abilities = { ...slowHand.abilities, dex: 12 };
    // The lower-Dexterity hero is SEATED FIRST, so seating order cannot be what decides it.
    const r = runner(encounter({ combatants: [slowHand, quick] }));
    const events = r.start();
    assert.deepEqual(ev(events, 'OrderSet').order, ['quick', 'slowHand']);
    assert.equal(evs(events, 'RollMade').filter(x => x.label === 'initiative tiebreak').length, 0, 'no roll-off is needed');
  });

  it('ties on the total break in favour of the higher initiative bonus (RC p.194)', () => {
    // GIVEN — rolled initiative: 10+2 = 12 and 7+5 = 12
    const r = runner(encounter({
      combatants: [
        pc('lowbonus', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2 }),
        pc('highbonus', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5 }),
      ],
      options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } },
    }));
    // WHEN
    r.d20(10, 7);
    const events = r.start();
    // THEN
    assert.deepEqual(ev(events, 'OrderSet').order, ['highbonus', 'lowbonus']);
  });

  it('auto-rolled initiative emits RollMade kind initiative and InitiativeRolled', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [pc('hero', { initiativeBonus: 4 }), monster('orc', { initiativeBonus: 1 })],
      options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } },
    }));
    // WHEN
    r.d20(11, 6);
    const events = r.start();
    // THEN
    const rolls = evs(events, 'RollMade').filter(x => x.kind === 'initiative');
    assert.equal(rolls.length, 2);
    const hero = evs(events, 'InitiativeRolled').find(i => i.combatantId === 'hero');
    assert.ok(hero, 'hero rolled initiative');
    assert.equal(hero.natural, 11);
    assert.equal(hero.bonus, 4);
    assert.equal(hero.value, 15);
    assert.equal(r.state.initiative['hero'], 15);
  });

  it('take-10 initiative consumes no d20 (a queued die survives to the attack roll)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { initiativeBonus: 0 }),
    ] }));
    // WHEN
    r.d20(17);
    r.start();
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').natural, 17);
  });
});

describe('Round and turn advancement', () => {
  it('wrapping the order starts the next round', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.endTurn();                // hero → orc
    // WHEN
    const events = r.endTurn(); // orc → wrap
    // THEN
    assert.equal(ev(events, 'RoundStarted').round, 2);
    assert.equal(ev(events, 'TurnStarted').combatantId, 'hero');
    assert.equal(r.state.round, 2);
    before(events, 'TurnEnded', 'RoundStarted');
  });

  it('TurnEnded names the combatant whose turn ended', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    const ended = ev(events, 'TurnEnded');
    assert.equal(ended.combatantId, 'hero');
    assert.equal(ended.round, 1);
    assert.equal(r.turn(), 'orc');
  });

  it('dead combatants keep their slot in the order but never take a turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orcA', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orcA', effect: { kind: 'damage', damage: { flat: 100, type: [] } } });
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(r.at('orcA').status.dead, true);
    assert.equal(r.turn(), 'orcB');
    assert.ok(r.state.order.includes('orcA'), 'order keeps the slot for replay stability');
    assert.equal(evs(events, 'TurnStarted').some(t => t.combatantId === 'orcA'), false);
  });

  it('a stunned creature still gets TurnStarted but cannot attack (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'TurnStarted').some(t => t.combatantId === 'orc'), true);
    const res = r.tryDo({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /cannot act|stunned/i);
  });

  it('a stunned creature may still end its turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    r.endTurn();
    // WHEN
    const res = r.tryDo({ type: 'EndTurn', actorId: 'orc' });
    // THEN
    assert.equal(res.legality.legal, true);
    assert.equal(r.turn(), 'hero');
  });
});

describe('Delay and Ready', () => {
  it('Delay drops the combatant out of the current pass (RC p.196)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Delay', actorId: 'hero' });
    // THEN
    assert.equal(ev(events, 'Delayed').combatantId, 'hero');
    assert.ok(r.state.delayed.includes('hero'));
    assert.equal(r.turn(), 'orc');
  });

  it('ResumeDelayed re-inserts the delayer before the next combatant (RC p.196)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    r.endTurn();                       // the orc's turn ends → the goblin is next
    // WHEN
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    // THEN
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.delayed.includes('hero'), false);
    assert.ok(r.state.order.indexOf('hero') < r.state.order.indexOf('goblin'));
  });

  it('a readied action fires when its trigger occurs (RC p.196)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyMovesAdjacent', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    r.endTurn();
    // WHEN — the orc walks into the hero's reach
    r.d20(18);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 2), cell(3, 2)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
    assert.equal(evs(events, 'AttackResolved').some(a => a.attackerId === 'hero'), true);
  });

  it('Ready is recorded on the readier before the trigger arrives', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyMovesAdjacent', powerId: pid(r, 'hero') });
    // THEN
    const readied = ev(events, 'Readied');
    assert.equal(readied.combatantId, 'hero');
    assert.equal(readied.trigger, 'enemyMovesAdjacent');
    assert.equal(r.at('hero').actions.readied?.powerId, pid(r, 'hero'));
  });
});

describe('Surprise round (RC p.267)', () => {
  it('attacking a garrison that has not seen the party surprises it', () => {
    // GIVEN — the orc sits in a held room and has not been alerted
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const surprise = ev(events, 'Surprise');
    assert.deepEqual(surprise.surprisedIds, ['orc']);
    assert.equal(surprise.surprisingSide, 'party');
    assert.equal(has(r.at('orc'), 'surprised'), true);
  });

  it('a surprised creature grants combat advantage and cannot act', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'surprised', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
    r.endTurn();
    const illegal = r.tryDo({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    assert.equal(illegal.legality.legal, false);
    assert.match(illegal.legality.reasons.join(' | '), /cannot act|surprised/i);
  });

  it('surprise lasts only the surprise round', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
    }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // WHEN — walk the surprise round out and start round 2
    r.endTurn();
    r.untilTurn('hero');
    r.endTurn();
    // THEN
    assert.equal(has(r.at('orc'), 'surprised'), false);
    assert.equal(r.state.phase, 'combat');
  });
});

describe('Start-of-turn pipeline order (semantics: Turn processing)', () => {
  /** Hero with ongoing fire, regeneration, an expiring effect, an expended
   *  recharge power, standing inside the orc's damaging aura. */
  function pipelineRunner(): Runner {
    const zap = power({
      id: 'pw-zap', name: 'Zap', usage: { kind: 'recharge', value: 5 },
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    });
    const swing = power({
      id: 'pw-mba', name: 'Melee Basic Attack', basic: 'melee', keywords: ['weapon'],
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      monster('orc', {
        pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10,
        passives: { auras: [{ id: 'au-fire', label: 'Fire Aura', radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 3, type: ['fire'] } }], filter: 'enemy' } }] },
      }),
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40, hp: 20,
        powers: [swing, zap], expendedPowerIds: ['pw-zap'], regeneration: { amount: 5 },
      }),
    ] }));
    r.start();                                  // the orc acts first
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilStartOfOwnerNextTurn', ownerId: 'hero' } } });
    return r;
  }

  it('ongoing damage ticks before regeneration', () => {
    // GIVEN
    const r = pipelineRunner();
    // WHEN
    r.die(6, 6);                                // the recharge roll
    const events = r.endTurn();                 // → the hero's turn starts
    // THEN
    before(events, 'OngoingTicked', 'Regenerated');
    assert.equal(ev(events, 'OngoingTicked').amount, 5);
  });

  it('regeneration runs before until-start-of-next-turn effects expire', () => {
    // GIVEN
    const r = pipelineRunner();
    // WHEN
    r.die(6, 6);
    const events = r.endTurn();
    // THEN
    before(events, 'Regenerated', 'ConditionEnded');
    assert.equal(has(r.at('hero'), 'slowed'), false);
  });

  it('until-start-of-next-turn expiry runs before the recharge roll', () => {
    // GIVEN
    const r = pipelineRunner();
    // WHEN
    r.die(6, 6);
    const events = r.endTurn();
    // THEN
    before(events, 'ConditionEnded', 'PowerRecharged');
    assert.equal(ev(events, 'PowerRecharged').powerId, 'pw-zap');
    assert.equal(r.at('hero').powers[1].expended, false);
  });

  it('the recharge roll runs before aura ticks', () => {
    // GIVEN
    const r = pipelineRunner();
    // WHEN
    r.die(6, 6);
    const events = r.endTurn();
    // THEN
    before(events, 'PowerRecharged', 'AuraTicked');
    assert.equal(ev(events, 'AuraTicked').combatantId, 'hero');
  });

  it('a dying creature rolls its death save at turn end, after the start-of-turn aura', () => {
    // GIVEN — the hero is dying inside the orc's aura
    const r = runner(encounter({ combatants: [
      monster('orc', {
        pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10,
        passives: { auras: [{ id: 'au-fear', label: 'Fear Aura', radius: 1, effects: { onStartTurn: [], filter: 'enemy' } }] },
      }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40, hp: 1 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(11);
    const start = r.endTurn();
    assert.equal(evs(start, 'DeathSave').length, 0);
    const events = [...start,...r.endTurn()];
    // THEN
    before(events, 'AuraTicked', 'DeathSave');
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
  });

  it('the action budget is reset at the start of the turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // WHEN
    r.endTurn();
    r.endTurn();
    // THEN
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1);
    assert.equal(hero.actions.move, 1);
    assert.equal(hero.actions.minor, 1);
    assert.equal(hero.actions.charged, false);
    assert.equal(hero.actions.ran, false);
    assert.deepEqual(hero.actions.oaUsedThisTurnAgainst, []);
  });
});

describe('End-of-turn pipeline order (semantics: Turn processing)', () => {
  it('saving throws run before TurnEnded and end the effect on a success', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEndOfThisTurn' } } });
    // WHEN
    r.d20(15);                                  // the save succeeds
    const events = r.endTurn();
    // THEN
    before(events, 'SaveRolled', 'TurnEnded');
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.equal(has(r.at('hero'), 'slowed'), false);
  });

  it('a failed save keeps the condition and still emits SaveRolled before TurnEnded', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // WHEN
    r.d20(4);                                   // the save fails
    const events = r.endTurn();
    // THEN
    before(events, 'SaveRolled', 'TurnEnded');
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(has(r.at('hero'), 'dazed'), true);
  });

  it('unsustained sustain zones end before TurnEnded', () => {
    // GIVEN
    const cloud = power({
      id: 'pw-cloud', name: 'Choking Cloud', usage: { kind: 'daily' }, keywords: ['zone'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' }, sustain: 'minor',
      effect: [{ kind: 'zone', label: 'Choking Cloud', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'sustainMinor', effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['poison'] } }], filter: 'enemy' } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [cloud] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 2) });
    r.endTurn();                                // sustained on the round it was made
    r.untilTurn('hero');
    // WHEN — round 2, no Sustain
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'ZoneEnded').reason, 'notSustained');
    before(events, 'ZoneEnded', 'TurnEnded');
    assert.equal(r.state.zones.length, 0);
  });

  it('Sustain keeps a sustain zone alive past the end of the owner turn', () => {
    // GIVEN
    const cloud = power({
      id: 'pw-cloud2', name: 'Choking Cloud', usage: { kind: 'daily' }, keywords: ['zone'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' }, sustain: 'minor',
      effect: [{ kind: 'zone', label: 'Choking Cloud', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'sustainMinor', effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['poison'] } }], filter: 'enemy' } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [cloud] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud2', origin: cell(6, 2) });
    const zoneId = r.state.zones[0].id;
    r.endTurn();
    r.untilTurn('hero');
    // WHEN
    const sustained = r.do({ type: 'Sustain', actorId: 'hero', effectId: zoneId });
    const events = r.endTurn();
    // THEN
    assert.equal(ev(sustained, 'Sustained').effectId, zoneId);
    noEv(events, 'ZoneEnded');
    assert.equal(r.state.zones.length, 1);
  });
});

describe('Turn-relative durations', () => {
  /** Order: the orc acts first, the hero second — so "own turn" and
   *  "another's turn" application land at distinguishable points. */
  function orcFirst(): Runner {
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('untilEndOfOwnerNextTurn applied on the owner own turn lasts through the owner next turn', () => {
    // GIVEN — the hero applies it during the hero's own turn (round 1)
    const r = orcFirst();
    r.endTurn();                                       // orc → hero (round 1)
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' } } });
    // WHEN
    r.endTurn();                                       // end of the hero's round-1 turn: not armed yet
    // THEN
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.untilTurn('hero');                               // round-2 hero turn (now armed)
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn();                                       // end of the hero's round-2 turn
    assert.equal(has(r.at('orc'), 'dazed'), false);
  });

  it('untilEndOfOwnerNextTurn applied on another turn ends at the end of the owner next turn', () => {
    // GIVEN — applied during the orc's turn, owned by the hero (armed at once)
    const r = orcFirst();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' } } });
    // WHEN
    r.endTurn();                                       // orc → hero (round 1)
    assert.equal(has(r.at('orc'), 'dazed'), true);
    const events = r.endTurn();                        // end of the hero's round-1 turn
    // THEN
    assert.equal(has(r.at('orc'), 'dazed'), false);
    assert.equal(evs(events, 'ConditionEnded').some(c => c.kind === 'dazed' && c.reason === 'expired'), true);
  });

  it('untilStartOfOwnerNextTurn ends at the start of the owner next turn', () => {
    // GIVEN
    const r = orcFirst();
    r.endTurn();                                       // the hero's turn, round 1
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilStartOfOwnerNextTurn', ownerId: 'hero' } } });
    // WHEN
    r.endTurn();                                       // round 2 starts with the orc
    assert.equal(has(r.at('orc'), 'slowed'), true);
    const events = r.untilTurn('hero');                // the hero's round-2 turn begins
    // THEN
    assert.equal(has(r.at('orc'), 'slowed'), false);
    assert.equal(evs(events, 'ConditionEnded').some(c => c.kind === 'slowed' && c.reason === 'expired'), true);
  });

  it('untilEndOfTargetNextTurn ends at the end of the target next turn', () => {
    // GIVEN — applied to the orc on the hero's turn
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfTargetNextTurn', targetId: 'orc' } } });
    // WHEN
    r.endTurn();                                       // the orc's turn begins
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn();                                       // the orc's turn ends
    // THEN
    assert.equal(has(r.at('orc'), 'dazed'), false);
  });

  it('untilEndOfThisTurn ends when the current turn ends', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEndOfThisTurn' } } });
    assert.equal(has(r.at('orc'), 'slowed'), true);
    // WHEN
    r.endTurn();
    // THEN
    assert.equal(has(r.at('orc'), 'slowed'), false);
  });

  it('untilEndOfEncounter survives several rounds', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN — three full rounds
    r.endTurn(); r.endTurn(); r.endTurn(); r.endTurn(); r.endTurn(); r.endTurn();
    // THEN
    assert.equal(r.state.round, 4);
    assert.equal(has(r.at('orc'), 'slowed'), true);
  });

  it('a short rest clears until-end-of-encounter effects (RC p.263)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    const events = r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(ev(events, 'Rested').kind, 'short');
    assert.equal(has(r.at('hero'), 'slowed'), false);
  });
});
