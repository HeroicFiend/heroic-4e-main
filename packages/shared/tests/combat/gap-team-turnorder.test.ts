/**
 * pass69 gap hunt — PART A.7: turn order across a party (delay, ready, ties).
 *
 * Printed rules:
 *  - Delay (RC p.195): "When your turn comes up, you can delay ... You act
 *    later in the round. ... You must delay before you take any actions on
 *    your turn." A delaying creature returns at any point after another
 *    combatant's turn, taking its turn immediately.
 *  - Ready an action (RC p.196): "Readying an action is a standard action ...
 *    Your readied action occurs immediately after the specified trigger
 *    finishes. ... Once you take the readied action, you move to directly
 *    before the triggering creature in the initiative order."
 *  - Initiative (RC p.187): "If two or more combatants have the same
 *    initiative check result, the one with the higher Dexterity goes first."
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-turnorder.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs, ev } from './harness.js';
import { hero, pid, foeMelee } from './gap-team-party.js';

function board(bonuses: Partial<Record<'fighter' | 'cleric' | 'rogue' | 'wizard' | 'foe', number>> = {}) {
  return encounter({
    battlefield: arena(18, 14),
    combatants: [
      hero('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: bonuses.fighter ?? 40 }),
      hero('cleric', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: bonuses.cleric ?? 30 }),
      hero('rogue', { pos: { x: 5, y: 8, elev: 0 }, initiativeBonus: bonuses.rogue ?? 20 }),
      hero('wizard', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: bonuses.wizard ?? 10 }),
      foeMelee('foe', { pos: { x: 10, y: 7, elev: 0 }, initiativeBonus: bonuses.foe ?? 5, maxHp: 200, hp: 200 }),
    ],
  });
}

describe('gap-team A.7 — turn order interactions', () => {
  it('the order is deterministic from the initiative bonuses (take-10, autoRolls.initiative off)', () => {
    const r = runner(board()); r.start();
    assert.deepEqual(r.state.order, ['fighter', 'cleric', 'rogue', 'wizard', 'foe']);
    const rolled = evs(r.log, 'InitiativeRolled');
    assert.equal(rolled.every(x => x.natural === 10), true, 'no dice were spent on initiative here');
  });

  it('a hero delays and returns before a later combatant; its turn is inserted, not appended', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'Delay', actorId: 'fighter' });
    assert.equal(r.at('fighter').actions.delaying, true);
    assert.equal(r.turn(), 'cleric', 'the next combatant is up');
    r.endTurn();
    assert.equal(r.turn(), 'rogue');
    r.do({ type: 'ResumeDelayed', actorId: 'fighter' });
    assert.equal(r.turn(), 'fighter', 'the delaying hero steps in');
    assert.equal(r.at('fighter').actions.delaying, false);
    assert.equal(r.state.order.indexOf('fighter') < r.state.order.indexOf('rogue'), true,
      `the Fighter now sits before the creature it stepped in front of: ${JSON.stringify(r.state.order)}`);
    r.endTurn();
    assert.equal(r.turn(), 'rogue', 'and the interrupted creature takes its turn after');
  });

  it('TWO heroes delay, then both resume in the order they choose', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'Delay', actorId: 'fighter' });
    r.do({ type: 'Delay', actorId: 'cleric' });
    assert.deepEqual([...r.state.delayed].sort(), ['cleric', 'fighter']);
    assert.equal(r.turn(), 'rogue');
    r.do({ type: 'ResumeDelayed', actorId: 'cleric' });
    assert.equal(r.turn(), 'cleric');
    r.endTurn();
    assert.equal(r.turn(), 'rogue', 'the rogue still has its turn to take');
    r.do({ type: 'ResumeDelayed', actorId: 'fighter' });
    assert.equal(r.turn(), 'fighter');
    assert.deepEqual(r.state.delayed, [], 'nobody is left delaying');
  });

  it('a hero that has already acted may not delay ("you must delay before you take any actions")', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'Move', actorId: 'fighter', path: [{ x: 5, y: 5 }], mode: 'walk' });
    const p = r.check({ type: 'Delay', actorId: 'fighter' });
    assert.equal(p.legal, false, `delay is only legal before acting; reasons: ${p.reasons.join('; ')}`);
  });

  it('Ready costs a standard action and holds the power', () => {
    const r = runner(board()); r.start();
    const p = r.check({ type: 'Ready', actorId: 'fighter', trigger: 'enemyEntersReach', powerId: pid('fighter', 'Cleave') });
    assert.equal(p.legal, true, `reasons: ${p.reasons.join('; ')}`);
    assert.equal(p.cost.action, 'standard', 'readying is a standard action (RC p.196)');
    r.do({ type: 'Ready', actorId: 'fighter', trigger: 'enemyEntersReach', powerId: pid('fighter', 'Cleave') });
    assert.equal(r.at('fighter').actions.standard, 0, 'the standard is spent');
    assert.equal(r.at('fighter').actions.readied?.powerId, pid('fighter', 'Cleave'));
    assert.ok(evs(r.log, 'Readied').length, 'the table is told');
  });

  it('the readied action fires when the monster walks into reach, and the readier moves before it in the order', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'Ready', actorId: 'fighter', trigger: 'enemyEntersReach', powerId: pid('fighter', 'Cleave') });
    const orderBefore = [...r.state.order];
    assert.ok(orderBefore.indexOf('fighter') < orderBefore.indexOf('foe'), 'the Fighter already precedes the foe here');
    r.endTurn(); r.untilTurn('foe');
    r.d20(20); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 9, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }, { x: 6, y: 7 }], mode: 'walk' });
    assert.ok(evs(events, 'ReadiedTriggered').some(x => x.combatantId === 'fighter'),
      `the readied action fires; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
    assert.ok(evs(events, 'AttackDeclared').some(a => a.attackerId === 'fighter'), 'and it is the readied power that swings');
    assert.equal(r.at('fighter').actions.readied, null, 'the readied action is spent');
    const order = r.state.order;
    assert.equal(order[order.indexOf('foe') - 1], 'fighter', `the readier sits directly before the trigger: ${JSON.stringify(order)}`);
  });

  it('the readied action does NOT fire on a trigger it was not readied for', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'Ready', actorId: 'fighter', trigger: 'doorOpens', powerId: pid('fighter', 'Cleave') });
    r.endTurn(); r.untilTurn('foe');
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 9, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }, { x: 6, y: 7 }], mode: 'walk' });
    assert.deepEqual(evs(events, 'ReadiedTriggered'), [], 'a move is not a door');
    assert.ok(r.at('fighter').actions.readied, 'the action is still held');
  });

  it('initiative ties are deterministic: the same setup gives the same order every time', () => {
    const a = runner(board({ fighter: 5, cleric: 5, rogue: 5, wizard: 5, foe: 5 })); a.start();
    const b = runner(board({ fighter: 5, cleric: 5, rogue: 5, wizard: 5, foe: 5 })); b.start();
    assert.deepEqual(a.state.order, b.state.order, 'no hidden randomness in the tiebreak');
  });

  // CORRECTED (pass69, rules fidelity). This probe recorded an ADJUDICATION: the
  // engine broke an initiative tie by initiative BONUS and then by seating
  // order, while RC p.187 breaks it by DEXTERITY SCORE and then by a roll-off.
  // At heroic tier the bonus is the Dexterity MODIFIER plus half level, so
  // Dex 16 and Dex 17 share a bonus and the printed rule separated them where
  // the engine did not. The engine follows the printed rule now.
  it('an initiative tie goes to the higher Dexterity SCORE (RC p.187)', () => {
    const lowDex = hero('rogue', { id: 'dex16', name: 'Dex 16', pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 5 });
    const highDex = hero('rogue', { id: 'dex17', name: 'Dex 17', pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 5 });
    lowDex.abilities = { ...lowDex.abilities, dex: 16 };
    highDex.abilities = { ...highDex.abilities, dex: 17 };
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [lowDex, highDex, foeMelee('foe', { pos: { x: 10, y: 7, elev: 0 }, initiativeBonus: 1 })],
    }));
    r.start();
    assert.equal(r.state.initiative['dex16'], r.state.initiative['dex17'], 'the two tie on the roll');
    assert.deepEqual(r.state.order.slice(0, 2), ['dex17', 'dex16'],
      'RC p.187: the higher Dexterity score goes first, whatever the seating order was');
  });

  it('equal Dexterity scores are broken by a seeded roll-off, not by seating order (RC p.187)', () => {
    // RC p.187: "If two or more of them have the same Dexterity, they should
    // roll a d20, and the higher roll goes first." The roll comes from the
    // encounter's own seeded RNG, so it is deterministic and replays exactly;
    // it is logged as a `RollMade` labelled "initiative tiebreak", so the table
    // can see which die decided the order.
    const build = (seed: number): Runner => {
      const first = hero('rogue', { id: 'twinA', name: 'Twin A', pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 5 });
      const second = hero('rogue', { id: 'twinB', name: 'Twin B', pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 5 });
      first.abilities = { ...first.abilities, dex: 16 };
      second.abilities = { ...second.abilities, dex: 16 };
      return runner(encounter({
        seed, battlefield: arena(16, 12),
        combatants: [first, second, foeMelee('foe', { pos: { x: 10, y: 7, elev: 0 }, initiativeBonus: 1 })],
      }));
    };
    const r = build(42); r.start();
    assert.equal(r.state.initiative['twinA'], r.state.initiative['twinB'], 'the two tie on the roll');
    const offs = evs(r.log, 'RollMade').filter(x => x.label === 'initiative tiebreak');
    assert.equal(offs.length, 2, `one roll-off die per tied combatant: ${JSON.stringify(offs)}`);
    const byId = new Map(offs.map(x => [x.combatantId, x.natural]));
    const winner = (byId.get('twinA') ?? 0) >= (byId.get('twinB') ?? 0) ? 'twinA' : 'twinB';
    assert.equal(r.state.order[0], winner, `the higher roll-off goes first (${JSON.stringify([...byId])})`);
    // AND it is the same every time for the same seed
    const again = build(42); again.start();
    assert.deepEqual(again.state.order, r.state.order, 'the roll-off is seeded, not random');
  });

  it('a hero cannot act on another hero\'s turn', () => {
    const r = runner(board()); r.start();
    assert.equal(r.turn(), 'fighter');
    const p = r.check({ type: 'Attack', actorId: 'rogue', powerId: pid('rogue', 'Sly Flourish'), targetIds: ['foe'] });
    assert.equal(p.legal, false, 'the Rogue waits its turn');
  });

  it('a round advances only after every combatant in the order has acted', () => {
    const r = runner(board()); r.start();
    assert.equal(r.state.round, 1);
    for (let i = 0; i < 5; i++) r.endTurn();
    assert.equal(r.state.round, 2, 'five turns close the round');
    assert.equal(r.turn(), 'fighter', 'and the order restarts at the top');
    assert.ok(evs(r.log, 'RoundStarted').some(x => x.round === 2));
    assert.equal(ev(r.log, 'OrderSet').order.length, 5);
  });
});
