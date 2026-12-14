/**
 * Rules battery — Session F, "the table, the phone, the partner": the
 * engine pieces the table needed. One reaction window per trigger moment
 * (every legal immediate on it), the one door-reach geometry, the Hide DC
 * preview, and the small-party swarm gate.
 * Contract: ENGINE-SEMANTICS.md (Session F).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, monster, noEv, pc, runner,
  type Runner,
} from './harness.js';
import { doorInReach } from '../../src/combat/engine.js';
import { kitEligible, swarmLike } from '../../src/proving/budget.js';
import type { TriggerDef } from '../../src/combat/types.js';

const powerIdOf = (r: Runner, id: string): string => r.at(id).powers[0].def.id;

const WARD: TriggerDef = {
  when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Retaliatory Ward', interruptEffect: 'none',
  then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] },
};
const SHIELD: TriggerDef = {
  when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Shield', interruptEffect: 'none',
  then: { effects: [{ kind: 'defenseBonus', value: 4, which: 'all', duration: 'eont', who: 'self' }] },
};

describe('Session F — one reaction window per trigger moment', () => {
  /** A seated hero with TWO immediate interrupts that answer "attacked". */
  function seated(): Runner {
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [WARD, SHIELD] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    return r;
  }

  it('two matching immediates open ONE decision listing both', () => {
    // GIVEN
    const r = seated();
    // WHEN — the orc swings at the hero
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN
    const opened = evs(events, 'DecisionOpened');
    assert.equal(opened.length, 1);
    const d = opened[0].decision;
    assert.equal(d.kind, 'reaction');
    if (d.kind !== 'reaction') return;
    assert.deepEqual(d.options.map(o => o.powerId).sort(), ['Retaliatory Ward', 'Shield']);
    assert.equal(r.state.pendingDecisions.length, 1);
    assert.deepEqual(ev(events, 'ReactionWindow').options.sort(), ['Retaliatory Ward', 'Shield']);
  });

  it('picking one option fires that trigger, spends the immediate once, and closes the window', () => {
    // GIVEN
    const r = seated();
    r.d20(3);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Retaliatory Ward' });
    // THEN
    const fired = evs(events, 'TriggerFired');
    assert.equal(fired.length, 1);
    assert.equal(fired[0].label, 'Retaliatory Ward');
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.at('hero').actions.immediateUsedRound, r.state.round);
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'defenseBonus'), false);
  });

  it('declining declines every option on the window', () => {
    // GIVEN
    const r = seated();
    r.d20(3);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN
    const events = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    // THEN
    noEv(events, 'TriggerFired');
    assert.equal(ev(events, 'DecisionResolved').choice, 'decline');
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.at('hero').actions.immediateUsedRound, null);
  });

  it('a choice that is not on the window is refused and the window stays open', () => {
    // GIVEN
    const r = seated();
    r.d20(3);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    // WHEN — a seat asks for a power it was never offered
    const res = r.tryDo({ type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Not A Power' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /not offered/);
    noEv(res.events, 'TriggerFired');
    assert.equal(r.state.pendingDecisions.length, 1);
    assert.equal(r.at('hero').actions.immediateUsedRound, null);
  });

  it('a lone matching immediate still opens a one-option window', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [WARD] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind === 'reaction' && d.options.length, 1);
  });
});

describe('Session F — free-action triggers keep their own windows (only immediates are exclusive)', () => {
  const STRIKE: TriggerDef = {
    when: 'attacked', who: 'enemy', actionCost: 'free', label: 'Riposte Strike', interruptEffect: 'none',
    then: { effects: [{ kind: 'damage', damage: { flat: 2, type: [] }, who: 'triggering' }] },
  };
  const BRACE: TriggerDef = {
    when: 'attacked', who: 'enemy', actionCost: 'free', label: 'Brace', interruptEffect: 'none',
    then: { effects: [{ kind: 'defenseBonus', value: 1, which: 'all', duration: 'eont', who: 'self' }] },
  };

  it('two free-action triggers on one hit open two windows, and answering one leaves the other', () => {
    // GIVEN — a seated hero with two free-action triggers on "attacked" (Power Strike + Backstab shape)
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [STRIKE, BRACE] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(3);
    // WHEN — the orc swings
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    // THEN — two one-option windows, not one two-option window
    const opened = evs(events, 'DecisionOpened');
    assert.equal(opened.length, 2);
    assert.deepEqual(opened.map(o => o.decision.kind === 'reaction' ? o.decision.options.length : -1), [1, 1]);
    const strike = opened.find(o => o.decision.kind === 'reaction' && o.decision.options[0].powerId === 'Riposte Strike')!.decision;
    // AND — answering one fires only that trigger and leaves the other window open
    const fired = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: strike.id, powerId: 'Riposte Strike' });
    assert.deepEqual(evs(fired, 'TriggerFired').map(t => t.label), ['Riposte Strike']);
    assert.equal(r.state.pendingDecisions.length, 1);
    assert.equal(r.state.pendingDecisions[0].kind === 'reaction' && r.state.pendingDecisions[0].options[0].powerId, 'Brace');
    // free actions spend no immediate
    assert.equal(r.at('hero').actions.immediateUsedRound, null);
  });
});

describe('Session F — the one door-reach geometry', () => {
  const medium = (x: number, y: number) => ({ pos: { x, y }, sizeCells: 1 });
  const edgeDoor = { cells: [] as Array<{ x: number; y: number }>, edge: { a: cell(4, 4), b: cell(4, 5) } };
  const cellDoor = { cells: [cell(7, 7)] };

  it('an edge door is in reach from either flank cell and from nowhere else', () => {
    assert.equal(doorInReach(edgeDoor, medium(4, 4)), true);
    assert.equal(doorInReach(edgeDoor, medium(4, 5)), true);
    assert.equal(doorInReach(edgeDoor, medium(3, 4)), false);
    assert.equal(doorInReach(edgeDoor, medium(5, 5)), false);
  });

  it('a cell door is in reach from any adjacent square, diagonals included', () => {
    assert.equal(doorInReach(cellDoor, medium(6, 6)), true);
    assert.equal(doorInReach(cellDoor, medium(8, 7)), true);
    assert.equal(doorInReach(cellDoor, medium(7, 7)), true);
    assert.equal(doorInReach(cellDoor, medium(9, 7)), false);
  });

  it('a Large creature reaches with any cell of its footprint', () => {
    // Footprint (5,6)–(6,7): its far corner (6,7) is adjacent to the door cell (7,7).
    assert.equal(doorInReach(cellDoor, { pos: { x: 5, y: 6 }, sizeCells: 2 }), true);
    // Footprint (4,6)–(5,7): two squares short.
    assert.equal(doorInReach(cellDoor, { pos: { x: 4, y: 6 }, sizeCells: 2 }), false);
    // Footprint (3,4)–(4,5) covers the flank cell (4,4).
    assert.equal(doorInReach(edgeDoor, { pos: { x: 3, y: 4 }, sizeCells: 2 }), true);
  });
});

describe('Session F — Hide previews its Stealth DC', () => {
  it('propose(Hide) from cover reports the highest passive Perception among enemies that see you', () => {
    // GIVEN — the hero shifts into a SUPERIOR cover cell in view of the orc (0.8.340, RC p.152: plain cover keeps a
    // creature hidden but does not let it hide in the first place)
    const r = runner(encounter({
      battlefield: arena(12, 12, { superiorCover: [key(2, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 2)], mode: 'shift' });
    // WHEN
    const leg = r.check({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    assert.equal(leg.preview?.stealthDc, 10 + r.at('orc').perception);
  });
});

describe('Session F — no swarms for parties of one or two', () => {
  const zombies = {
    name: 'Weak Kruthik Zombies', level: 4, groupRole: 'Minion', role: 'Brute', keywords: ['natural animate (undead)'],
    hp: 1, ac: 18, fortitude: 16, reflex: 16, will: 16,
    powers: [{ actionType: 'standard', defense: 'AC', hitDamage: '5', attackBonus: 9 }],
  };
  const kobold = { ...zombies, name: 'Kobold Minion', keywords: ['natural humanoid'] };
  const ratSwarm = { ...zombies, name: 'Rat Swarm', groupRole: 'Standard', keywords: ['natural beast (swarm)'], hp: 40 };

  it('a plural-named minion group reads as a swarm; a lone minion does not', () => {
    assert.equal(swarmLike(zombies), true);
    assert.equal(swarmLike(kobold), false);
    assert.equal(swarmLike(ratSwarm), true);
  });

  it('swarms are out of the pool at party size 1–2 and back at 3', () => {
    assert.equal(kitEligible(zombies, 1), false);
    assert.equal(kitEligible(zombies, 2), false);
    assert.equal(kitEligible(zombies, 3), true);
    assert.equal(kitEligible(ratSwarm, 2), false);
    assert.equal(kitEligible(kobold, 1), true);
  });
});
