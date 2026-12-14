/**
 * Lane O-CONJ-C (0.8.351; O-SIGHT-OA's leftover "a teleport made by a power's effect line still doesn't wait"): an Effect
 * line's teleport parks on a seat's interrupt window at its arrival, as the Move command's teleport does; the rest of the
 * arrival and of the power's list run once the seat answers.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-teleport-window.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, pc, power, runner, type Runner } from './harness.js';
import type { Command, Decision, TriggerDef } from '../../src/combat/types.js';

const grasp: TriggerDef = {
  when: 'enemyMovesAdjacent', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Warden\'s Grasp', filter: { moveMode: ['teleport'] },
  then: { effects: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'triggering' }] },
} as TriggerDef;
const blink = power({ id: 'pw-blink', name: 'Shadow Blink', action: 'standard', usage: { kind: 'encounter' }, area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
  effect: [{ kind: 'teleport', squares: 6, who: 'self', destination: 'adjacentToTarget' }, { kind: 'heal', amount: 0, tempHp: 7, who: 'self' }] } as never);
const orc = {
  kind: 'monster', id: 'orc', name: 'orc', side: 'enemy', controller: 'brain', pos: { x: 2, y: 3, elev: 0 }, level: 1, role: 'skirmisher',
  groupRole: 'standard', size: 'medium', maxHp: 40, speed: 6, defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [blink], initiativeBonus: 20,
} as never;

function board(auto: boolean): Runner {
  const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
    orc,
    pc('warden', { pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [grasp] } as never),
  ], options: { autoPlayerReactions: auto } }));
  r.start();
  return r;
}
const reactionFor = (r: Runner, id: string) => r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === id) as Extract<Decision, { kind: 'reaction' }> | undefined;

describe('O-CONJ-C — an Effect line\'s teleport waits for the seat', () => {
  it('the window opens at the arrival; the power\'s next line waits; taking it immobilizes, then the line runs', () => {
    const r = board(false);
    const used = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-blink', targetIds: ['warden'] } as Command);
    const o = r.at('orc');
    assert.equal(Math.max(Math.abs(o.pos.x - 7), Math.abs(o.pos.y - 3)), 1, 'the orc arrived beside the warden');
    const d = reactionFor(r, 'warden');
    assert.ok(d, `the warden is asked (pending: ${r.state.pendingDecisions.map(x => x.kind).join(',')})`);
    assert.equal(d!.moveMoment, 'arrival');
    assert.equal(r.at('orc').tempHp, 0, 'the line after the teleport waits for the answer');
    assert.equal(evs(used, 'NotAutomated').filter(n => /Warden's Grasp/.test(n.text)).length, 0, 'no "use it by hand"');
    r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Warden\'s Grasp' } as Command);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'immobilized'), 'the interrupt landed');
    assert.equal(r.at('orc').tempHp, 7, 'then the power\'s next line ran');
    assert.equal(r.state.suspended, null);
  });
  it('declined: the line runs and nothing lands', () => {
    const r = board(false);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-blink', targetIds: ['warden'] } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d);
    r.do({ type: 'DeclineReaction', actorId: 'warden', decisionId: d!.id } as Command);
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'immobilized'));
    assert.equal(r.at('orc').tempHp, 7);
    assert.equal(r.state.suspended, null);
  });
  it('an auto-reacting seat answers at once (no window)', () => {
    const r = board(true);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-blink', targetIds: ['warden'] } as Command);
    assert.equal(reactionFor(r, 'warden'), undefined);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'immobilized'));
    assert.equal(r.at('orc').tempHp, 7);
  });
});
