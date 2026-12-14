/**
 * 0.8.315 lane A, item 2 — a charge suspends with its move.
 *
 * Filed in 0.8.314's move lane and pre-existing before it: `executeCharge` called `executeMove` and then
 * carried straight on, without ever asking whether that move had SUSPENDED on a seat's opportunity-attack
 * window. When it had, the charger was still standing in the square it was leaving: the engine emitted
 * `Charged`, measured the charge attack's reach from that square, found the target four squares away and made
 * no attack at all. The standard action bought a walk and nothing else, and the seat's window resumed the move
 * afterwards with the charge already "finished".
 *
 * RC p.240: a charge is one standard action — a move, and then a melee basic attack from where the move ends.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.315-charge-suspends.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pathTo, pc, runner, type Runner } from './harness.js';
import type { Command } from '../../src/combat/types.js';

/** A bruiser about to charge across the room, past a seated fighter it must leave the side of. */
function table(features: string[]): Runner {
  const r = runner(encounter({
    combatants: [
      monster('bruiser', { name: 'Blackscale Bruiser', pos: cell(3, 2), initiativeBonus: 10, speed: 6, maxHp: 90 }),
      pc('glint', { name: 'Glint', pos: cell(2, 2), initiativeBonus: 0, controller: 'player:u1', features }),
      pc('draemond', { name: 'Draemond', pos: cell(8, 2), initiativeBonus: 0, controller: 'player:u2', features: [] }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

/** The square a combatant stands in, elevation aside. */
function at(r: Runner, id: string): { x: number; y: number } {
  const p = r.at(id).pos;
  return { x: p.x, y: p.y };
}

const charge: Command = { type: 'Charge', actorId: 'bruiser', targetId: 'draemond', path: pathTo(cell(3, 2), cell(7, 2)) };

describe('0.8.315 — a charge whose move is suspended by a seat\'s window keeps its charge attack', () => {
  it('the move parks the charge: nothing is charged, and nothing swings, while the seat is being asked', () => {
    const r = table([]);
    const events = r.do(charge);
    assert.equal(r.state.suspended?.kind, 'move', 'the charge\'s move is suspended on the window');
    assert.equal(evs(events, 'Charged').length, 0, 'the charge has not happened yet');
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'), 'and no swing was made from the square it is leaving');
    assert.deepEqual(at(r, 'bruiser'), { x: 3, y: 2 });
  });

  it('the seat answers, the move finishes, and the charge attack is made from the arrival square', () => {
    const r = table([]);
    const opened = ev(r.do(charge), 'DecisionOpened');
    r.d20(2, 18); // the opportunity attack misses; the charge attack then hits
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.deepEqual(at(r, 'bruiser'), { x: 7, y: 2 }, 'the charger crossed the room');
    const charged = evs(events, 'Charged');
    assert.equal(charged.length, 1, 'the charge is announced once, after the move');
    assert.equal(charged[0].targetId, 'draemond');
    const swing = evs(events, 'AttackDeclared').find(x => x.attackerId === 'bruiser');
    assert.ok(swing, `the charge attack was made: ${JSON.stringify(evs(events, 'AttackDeclared'))}`);
    assert.deepEqual(swing!.targetIds, ['draemond']);
    assert.ok(r.at('draemond').hp < r.at('draemond').maxHp, 'and it landed');
    assert.equal(r.at('bruiser').actions.charged, true, 'the charge closed out');
    assert.equal(r.at('bruiser').actions.chargePending ?? null, null, 'nothing is left parked');
  });

  it('declining the window is the same story — the charge still arrives and swings', () => {
    const r = table([]);
    const opened = ev(r.do(charge), 'DecisionOpened');
    r.d20(18);
    const events = r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.deepEqual(at(r, 'bruiser'), { x: 7, y: 2 });
    assert.equal(evs(events, 'Charged').length, 1);
    assert.ok(evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'));
  });

  it('Combat Superiority stops the charger: no charge attack, and the standard stays spent', () => {
    const r = table(['combatSuperiority']);
    const opened = ev(r.do(charge), 'DecisionOpened');
    r.d20(19); // the opportunity attack hits
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.deepEqual(at(r, 'bruiser'), { x: 3, y: 2 }, 'the charger never crossed the room');
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'), 'no charge attack');
    assert.equal(r.at('draemond').hp, r.at('draemond').maxHp, 'the target took nothing');
    assert.equal(r.at('bruiser').actions.standard, 0, 'the standard action is spent all the same');
    assert.equal(r.at('bruiser').actions.moveInProgress, null, 'and the leftover squares are lost');
    assert.equal(r.at('bruiser').actions.chargePending ?? null, null, 'nothing is left parked');
  });

  it('an uninterrupted charge is unchanged: one Charged, one swing, from the arrival square', () => {
    const r = runner(encounter({
      combatants: [
        monster('bruiser', { name: 'Blackscale Bruiser', pos: cell(3, 2), initiativeBonus: 10, speed: 6, maxHp: 90 }),
        pc('draemond', { name: 'Draemond', pos: cell(8, 2), initiativeBonus: 0, controller: 'player:u2', features: [] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(18);
    const events = r.do(charge);
    assert.equal(r.state.suspended, null);
    const charged = evs(events, 'Charged');
    assert.equal(charged.length, 1);
    assert.deepEqual(charged[0].path[charged[0].path.length - 1], { x: 7, y: 2 }, 'the announced path is the one walked');
    assert.ok(evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'));
    assert.deepEqual(at(r, 'bruiser'), { x: 7, y: 2 });
  });
});

// ── review round (0.8.315): say why a charge swung nothing, and announce what was walked ──────────────────

describe('0.8.315 review round — a charge that arrives and cannot swing says so', () => {
  it('the target died on the way in: the charge ends with a reason in the log, not in silence', () => {
    const r = table([]);
    const opened = ev(r.do(charge), 'DecisionOpened');
    // Draemond is gone before the charger arrives (the seat's opportunity attack is answered first).
    r.state.combatants['draemond'].hp = 0;
    r.state.combatants['draemond'].status.dead = true;
    r.d20(2);
    const events = r.do({ type: 'DeclineOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'bruiser'), 'nothing to swing at');
    assert.ok(evs(events, 'Note').some(n => /charge ends with no attack/.test(n.text)), `a reason was logged: ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
  });

  it('a charge stopped short announces the path it WALKED, not the one it meant to walk', () => {
    const r = table(['combatSuperiority']);
    const opened = ev(r.do(charge), 'DecisionOpened');
    r.d20(19);
    const events = r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id } as Command);
    const charged = evs(events, 'Charged')[0];
    assert.ok(charged, 'the charge still closes out');
    const end = charged.path[charged.path.length - 1];
    assert.deepEqual({ x: end.x, y: end.y }, { x: 3, y: 2 }, 'the announced path ends where the charger stands');
    assert.ok(charged.path.length < 5, `not the full five-square route: ${JSON.stringify(charged.path)}`);
    assert.ok(evs(events, 'Note').some(n => /stopped short/.test(n.text)));
  });
});
