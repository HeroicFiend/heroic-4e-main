/**
 * Rules battery — an interrupt that invalidates the triggering action loses
 * it (RC p.236). A "when attacked" interrupt that shifts the target out of
 * reach must NOT be followed by the swing (2026-09-02: a
 * Lizardfolk Mire Scout sidestepped two squares and still died to a melee
 * hit from two squares away). The action stays spent.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, runner, type Runner } from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A hero whose interrupt sidesteps two squares away from the attacker. */
function sidestepHero(then: { effects: Array<Record<string, unknown>> }): Runner {
  return runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', {
      pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0,
      triggers: [{
        when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true,
        label: 'Sidestep', interruptEffect: 'none',
        then: then as never,
      }],
    }),
  ] }));
}

describe('An interrupt that invalidates the attack (RC p.236)', () => {
  it('a target that sidesteps out of reach is not hit; the standard action is still spent', () => {
    // GIVEN
    const r = sidestepHero({ effects: [{ kind: 'shift', squares: 2, who: 'self', destination: 'awayFromEnemies' }] });
    r.start();
    r.d20(20, 20);
    // WHEN — the orc's melee basic at the adjacent hero
    const res = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN — the interrupt fired and moved the hero, the swing was lost
    assert.equal(evs(res, 'TriggerFired').length, 1);
    assert.ok(r.at('hero').pos.x !== 2 || r.at('hero').pos.y !== 2, 'the hero moved');
    assert.equal(evs(res, 'AttackLost').length, 1);
    assert.equal(evs(res, 'AttackResolved').length, 0, 'no roll against a target out of reach');
    assert.equal(r.at('hero').hp, r.at('hero').maxHp, 'the hero took no damage');
    assert.equal(r.at('orc').actions.standard, 0, 'the standard action is spent');
  });

  it('an interrupt that leaves the target in reach changes nothing', () => {
    // GIVEN — an interrupt that only buffs
    const r = sidestepHero({ effects: [{ kind: 'condition', condition: 'concealed', duration: 'thisTurn', who: 'self' }] });
    r.start();
    r.d20(20, 20);
    // WHEN
    const res = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(evs(res, 'TriggerFired').length, 1);
    assert.equal(evs(res, 'AttackLost').length, 0);
    assert.equal(evs(res, 'AttackResolved').length, 1);
  });
});
