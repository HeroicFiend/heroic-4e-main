/**
 * 0.8.293 — "You take damage that would reduce you to 0 hit points or fewer" is an interrupt BEFORE the drop.
 *
 * (tracker rc9DoEu6o1WISaxUNf0m): Embers of Life (Wildfire Genasi, daily immediate interrupt: spend a
 * healing surge) never triggered on lethal damage. The grammar read the line as the owner's DROP, which the engine
 * fires after the owner is dying and unconscious — where no interrupt can be taken. It is now the defender's own
 * hit window with the `wouldDrop` filter: the surge lands before the damage does.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/embers-of-life-would-drop.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

function embers() {
  return compilePcPower({
    id: 'ID_FMP_POWER_1842', name: 'Embers of Life', usage: 'Daily', actionType: 'Immediate Interrupt', attackType: 'Personal', rangeLine: 'Personal',
    keywords: ['Healing'], className: 'Wildfire Genasi', level: null, target: null, attackLine: null, hitLine: null, missLine: null,
    effectLine: 'Spend a healing surge.', triggerLine: 'You take damage that would reduce you to 0 hit points or fewer',
  } as any, { level: 15, abilities: { str: 18, con: 14, dex: 16, int: 10, wis: 14, cha: 10 } } as any);
}

describe('0.8.293 — Embers of Life interrupts the hit that would drop the owner', () => {
  it('compiles as the defender\'s hit window with the would-drop filter', () => {
    const { def } = embers();
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    assert.equal(def.trigger?.filter?.wouldDrop, true);
    assert.equal(def.trigger?.actionCost, 'immediateInterrupt');
    assert.ok((def.trigger?.then.effects ?? []).some(e => e.kind === 'heal' && (e as { surge?: boolean }).surge), 'the surge is the response');
  });

  it('at the table: the surge lands before the damage, and the hero stands', () => {
    const r = runner(encounter({ combatants: [
      pc('genasi', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40, surges: 8, powers: [embers().def, mba(10, '1d8+4', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [mba(20, '15', { id: 'orc-mba' })] }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'genasi', hp: 10 });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-mba', targetIds: ['genasi'] });
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Embers of Life' && t.when === 'hit'), `Embers fired: ${JSON.stringify(evs(events, 'TriggerFired'))}`);
    assert.equal(evs(events, 'Dying').length, 0, 'the hero did not drop');
    assert.equal(r.at('genasi').hp, 10 + r.at('genasi').surgeValue - 15, '10 + a surge − 15');
    assert.equal(r.at('genasi').surges, 7, 'one surge spent');
  });

  it('does not offer itself for a hit that leaves the hero standing', () => {
    const r = runner(encounter({ combatants: [
      pc('genasi', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40, surges: 8, powers: [embers().def, mba(10, '1d8+4', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [mba(20, '15', { id: 'orc-mba' })] }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-mba', targetIds: ['genasi'] });
    assert.ok(!evs(events, 'TriggerFired').some(t => t.label === 'Embers of Life'), 'not offered at 40 hit points');
    assert.equal(r.at('genasi').hp, 25);
  });
});
