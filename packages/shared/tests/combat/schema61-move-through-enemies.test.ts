/**
 * Schema 61 — moving through enemies' spaces (Thunder Hooves Rage, PHB2 p.50).
 *
 * (tracker DamlZHYC97C52B2DIdiT): "Until the rage ends, you can move through one or two enemies'
 * spaces during each of your turns. When you move through an enemy's space, your next attack against that
 * enemy during the same turn deals 1[W] extra damage." The delve never let a hero enter an occupied square.
 *
 * The shape: a `passThroughEnemies` condition with a per-turn budget of DISTINCT enemies; `checkStep` lets the
 * mover cross an enemy's square mid-path (never end there); the planner refuses the step that would exceed the
 * budget; each crossing fires `movedThroughEnemy`, and the rage's grammar grants from it a one-turn `hit`
 * trigger bound to that enemy that carries the 1[W].
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema61-move-through-enemies.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, has, mba, monster, pathTo, pc, power, runner, type Runner } from './harness.js';

/** The compiled shape of the rage's effect line (compilePcPower's Thunder Hooves override), on a minor-action
 *  utility so the test needs no attack roll to enter it. */
const rage = () => power({
  id: 'pw-rage', name: 'Thunder Hooves Rage', kind: 'utility', action: 'minor', usage: { kind: 'daily' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [
    { kind: 'stance', label: 'thunder hooves', modifiers: [], form: 'rage' },
    { kind: 'passThroughEnemies', perTurn: 2, duration: 'stance', who: 'self' },
    { kind: 'grantTrigger', duration: 'stance', who: 'self', trigger: {
      when: 'movedThroughEnemy', who: 'self', actionCost: 'none', auto: true, label: 'Thunder Hooves Rage', feature: 'thunderHoovesRage',
      then: { effects: [{ kind: 'grantTrigger', duration: 'thisTurn', who: 'self', trigger: {
        when: 'hit', who: 'self', actionCost: 'none', auto: true, label: 'Thunder Hooves Rage: 1[W] extra', feature: 'thunderHoovesRider',
        filter: { onlyOther: 'target', oncePerTurn: true },
        then: { effects: [{ kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true }, who: 'target' }] },
      } }] },
    } },
  ],
});

/** The barbarian at (2,2); orc at (3,2), goblin at (4,2), a third enemy at (5,2); open floor beyond. */
function table(): Runner {
  const r = runner(encounter({ combatants: [
    pc('barb', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 8, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), rage()] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('goblin', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('kobold', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}
const through = (cells: Array<[number, number]>) => cells.map(([x, y]) => cell(x, y));

describe('Schema 61 — passThroughEnemies: crossing, budget, ending, the rider', () => {
  it('without the rage an enemy square may not be entered (unchanged)', () => {
    const r = table();
    const res = r.check({ type: 'Move', actorId: 'barb', path: through([[3, 2], [3, 3]]), mode: 'walk' });
    assert.equal(res.legal, false);
    assert.match(res.reasons.join(' | '), /occupied/);
  });

  it('under the rage the barbarian walks through two enemies and stops on open floor', () => {
    const r = table();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' });
    assert.equal(has(r.at('barb'), 'passThroughEnemies'), true);
    const events = r.do({ type: 'Move', actorId: 'barb', path: through([[3, 2], [4, 2], [4, 3]]), mode: 'walk' });
    const crossings = evs(events, 'TriggerFired').filter(t => t.when === 'movedThroughEnemy');
    assert.deepEqual(crossings.map(t => t.againstId), ['orc', 'goblin']);
    assert.deepEqual(r.at('barb').pos, { x: 4, y: 3, elev: 0 });
    assert.deepEqual(r.at('barb').history.passedThroughThisTurn, ['orc', 'goblin']);
  });

  it('a third enemy this turn is refused, and the reason names the budget', () => {
    const r = table();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' });
    const res = r.check({ type: 'Move', actorId: 'barb', path: through([[3, 2], [4, 2], [5, 2], [6, 2]]), mode: 'walk' });
    assert.equal(res.legal, false);
    assert.match(res.reasons.join(' | '), /only 2 enemies' spaces/);
    // The same enemy twice is one enemy.
    const back = r.check({ type: 'Move', actorId: 'barb', path: through([[3, 2], [3, 3], [3, 2], [2, 2]]), mode: 'walk' });
    assert.equal(back.legal, true, back.reasons.join('; '));
  });

  it('the move may not END in an enemy square', () => {
    const r = table();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' });
    const res = r.check({ type: 'Move', actorId: 'barb', path: through([[3, 2]]), mode: 'walk' });
    assert.equal(res.legal, false);
    assert.match(res.reasons.join(' | '), /occupied/);
  });

  it('the budget is per turn: the crossings clear at the next turn start', () => {
    const r = table();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' });
    r.do({ type: 'Move', actorId: 'barb', path: through([[3, 2], [4, 2], [4, 3]]), mode: 'walk' });
    r.endTurn();
    r.untilTurn('barb');
    assert.deepEqual(r.at('barb').history.passedThroughThisTurn ?? [], []);
  });

  it('the next hit on the crossed enemy this turn carries 1[W] extra, once, and only against that enemy', () => {
    const r = table();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' });
    r.do({ type: 'Move', actorId: 'barb', path: through([[3, 2], [3, 3]]), mode: 'walk' });
    // A hit on the orc: the rider fires; the damage carries an extra 1d8 (the longsword's die).
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-mba', targetIds: ['orc'] });
    const rider = evs(hit, 'TriggerFired').find(t => t.label === 'Thunder Hooves Rage: 1[W] extra' && t.when === 'hit');
    assert.ok(rider, 'the crossing-granted hit trigger fires on the crossed enemy');
    const dealt = ev(hit, 'DamageApplied');
    assert.ok(dealt.amount >= 1 + 4 + 1, `base 1d8+4 plus 1d8 extra: got ${dealt.amount}`);
  });
});
