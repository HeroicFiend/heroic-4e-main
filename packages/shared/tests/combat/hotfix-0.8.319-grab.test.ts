/**
 * 0.8.319 (tracker mEPIEPEcmSlmbnIPbbil — "Can't move because my Brawler Fighter is grabbing himself"). The
 * clause "you grab the target" (43 cards print it) read its SUBJECT as the creature grabbed, so the user grabbed itself:
 * the run's log says "Grabby grabs Grabby." and the fighter was immobilized by its own grab. The grabbed creature is the
 * object of the active voice and the subject of the passive one ("the target is grabbed").
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, power, runner, type Effect } from './harness.js';
import { parseEffectText } from '../../src/combat/effectText.js';

const grabs = (effects: Effect[]) => effects.filter(e => e.kind === 'grab') as Array<Extract<Effect, { kind: 'grab' }>>;

describe('0.8.319 — "you grab the target" grabs the target, never the user', () => {
  it('the active voice grabs the object; the passive voice its subject', () => {
    const active = grabs(parseEffectText('1[W] + Strength modifier damage, and you grab the target.', { sourceLabel: 'Probe' }).effects);
    assert.equal(active.length, 1, JSON.stringify(active));
    assert.equal(active[0].who ?? 'target', 'target');
    const passive = grabs(parseEffectText('The target is grabbed (until escape).', { sourceLabel: 'Probe' }).effects);
    assert.equal(passive.length, 1, JSON.stringify(passive));
    assert.equal(passive[0].who ?? 'target', 'target');
  });

  it('a hit that says "you grab the target" leaves the hero free and the monster grabbed', () => {
    const effects = parseEffectText('you grab the target.', { sourceLabel: 'Grabbing Strike' }).effects;
    const strike = power({
      id: 'pw-grab', name: 'Grabbing Strike', usage: { kind: 'atWill' }, action: 'standard',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { kind: 'melee', bonus: 30, vs: 'ac' }, hit: effects,
    });
    const r = runner(encounter({ battlefield: arena(10, 8), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 60, powers: [strike] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 90, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: strike.id, targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0]?.outcome, 'hit');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'grabbed'), 'the orc is grabbed');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'grabbed'), 'the hero is not in its own grab');
  });
});
