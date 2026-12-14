/**
 * Lane E1 (after 0.8.361) — tracker UtnQLLbf item 2 ("Stamp", L25): "blood moon hunger
 * should only be offered until accepted since you only get one second wind. it wasn't healing me additional times however,
 * instead correctly reporting i didn't have another second wind."
 *
 * Blood Moon Hunger (ID_FMP_CLASS_FEATURE_1228): "When you reduce an enemy to 0 hit points with a melee or a close attack, you
 * can use your second wind as a free action." The run: taken at seq 477 (healed 37), then offered again at seq 570 — taken,
 * "Stamp has already used second wind this encounter" — and again at 608 and 1058. Now an answer that is only the owner's
 * second wind is not offered once it is spent (Epic Recovery's second one still is, until it is spent too).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-blood-moon-hunger.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, minion, pc, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey } from '../../src/combat/index.js';

const AB = { str: 16, con: 12, dex: 14, int: 10, wis: 22, cha: 12 } as Record<AbilityKey, number>;
const HUNGER = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_1228', name: 'Blood Moon Hunger', kind: 'class-feature', hasBuilderRules: false, level: 11,
  text: 'When you reduce an enemy to 0 hit points with a melee or a close attack, you can use your second wind as a free action.' } as never,
{ level: 25, abilities: AB, className: 'druid' } as never);

function table(features: string[] = []): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Stamp', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 120, abilities: AB, controller: 'player:u1', features,
      triggers: HUNGER.triggers, powers: [mba(40, '1d8+50', { id: 'mba-h' })] }),
    minion('m1', { name: 'Minion 1', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
    minion('m2', { name: 'Minion 2', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0 }),
    minion('m3', { name: 'Minion 3', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0 }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  r.at('hero').hp = 40;
  return r;
}
const hungerWindow = (r: Runner) => r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.options.some(o => o.label === 'Blood Moon Hunger'));
function kill(r: Runner, id: string): void {
  r.d20(18);
  r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: [id] });
}
function take(r: Runner): void {
  const w = hungerWindow(r)!;
  r.do({ type: 'Interrupt', actorId: 'hero', decisionId: w.id, powerId: w.options[0].powerId } as never);
}

describe('E1 — Blood Moon Hunger is offered only while there is a second wind to use', () => {
  it('first kill: offered; taken, it heals', () => {
    const r = table();
    kill(r, 'm1');
    assert.ok(hungerWindow(r), 'offered on the kill');
    take(r);
    assert.ok(r.at('hero').hp > 40);
    assert.equal(r.at('hero').history.secondWindUsed, true);
  });

  it('a kill after the second wind is spent: not offered', () => {
    const r = table();
    kill(r, 'm1');
    take(r);
    r.endTurn(); r.untilTurn('hero');
    kill(r, 'm2');
    assert.equal(r.at('m2').status.dead, true);
    assert.equal(hungerWindow(r), undefined);
  });

  it('declined on the first kill: offered again on the next (the second wind is still there)', () => {
    const r = table();
    kill(r, 'm1');
    const w = hungerWindow(r)!;
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: w.id });
    r.endTurn(); r.untilTurn('hero');
    kill(r, 'm2');
    assert.ok(hungerWindow(r));
  });

  it('Epic Recovery (two second winds): offered twice, then not', () => {
    const r = table(['secondWindTwice']);
    kill(r, 'm1'); take(r);
    r.endTurn(); r.untilTurn('hero');
    kill(r, 'm2');
    assert.ok(hungerWindow(r), 'the second one');
    take(r);
    r.endTurn(); r.untilTurn('hero');
    kill(r, 'm3');
    assert.equal(hungerWindow(r), undefined);
  });
});
