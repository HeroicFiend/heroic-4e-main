/**
 * 0.8.294 / ENGINE_SCHEMA 63 — a user's monk, tracker bEtI7TbMCAzHATCBBwjv (reopened) and d56XpjknuvjFC1x4ekwd.
 *
 *  - A delve SEAT gets the single-subject chooser: "one enemy of your choice within 5 squares" (Starblade Flurry's
 *    added target) opened a chooseTarget decision only in table mode; in a delve the engine picked, the packet
 *    landed where the seat did not aim, and the feat read as absent.
 *  - Unarmored Defense ("while wearing cloth armor or no armor and aren't using a shield, +2 AC") is a builder rule
 *    already in the stamped AC; the negated shield clause made the seat compile it AGAIN as an engine modifier,
 *    and the monk stood at AC 33 where the sheet says 31.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema63-delve-chooser-unarmored.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey } from '../../src/combat/types.js';
import { encounter, evs, monster, pc, power, runner } from './harness.js';

const AB = { str: 12, con: 14, dex: 22, int: 10, wis: 18, cha: 10 } as Record<AbilityKey, number>;

describe('0.8.294 — a builder-ruled defense bonus with a negated build-time scope stays the builder\'s', () => {
  it('Unarmored Defense compiles via builder, with no engine modifier', () => {
    const c = compileFeature({ id: 'ud', name: 'Unarmored Defense', kind: 'classFeature', text: "While you are wearing cloth armor or no armor and aren't using a shield, you gain a +2 bonus to AC.", hasBuilderRules: true, level: 1 }, { level: 15, abilities: AB, className: 'monk' });
    assert.equal(c.modifiers.length, 0, JSON.stringify(c.modifiers));
    assert.ok(c.lines.some(l => l.via === 'builder' && l.verdict === 'automated'), JSON.stringify(c.lines));
  });

  it('"wearing either cloth armor or no armor" is the same build-time scope (Unarmored Agility)', () => {
    const c = compileFeature({ id: 'ua', name: 'Unarmored Agility', kind: 'feat', text: 'You gain a +2 feat bonus to AC while wearing either cloth armor or no armor.', hasBuilderRules: true, level: null }, { level: 15, abilities: AB, className: 'monk' });
    assert.equal(c.modifiers.length, 0, JSON.stringify(c.modifiers));
    assert.ok(c.lines.some(l => l.via === 'builder'), JSON.stringify(c.lines));
  });
});

const rider = () => power({
  id: 'pw-rider', name: 'Thrown Flurry', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'damage', damage: { dice: '7', type: [], auto: true }, who: 'oneEnemyWithin5' }],
});

describe('Schema 63 — a delve seat chooses "one enemy of your choice within 5"', () => {
  it('opens the chooser for a player seat and lands where the seat aimed', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, controller: 'player:alice', powers: [rider()] }),
      monster('near', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
      monster('far', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-rider', targetIds: ['monk'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget');
    assert.ok(d, 'the chooser opened in a delve');
    assert.deepEqual([...(d as { candidates: string[] }).candidates].sort(), ['far', 'near']);
    const events = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: d!.id, targetId: 'far' });
    const hit = evs(events, 'DamageApplied');
    assert.equal(hit.length, 1);
    assert.equal(hit[0].targetId, 'far', 'the packet landed on the chosen enemy, not the nearest');
  });

  it('a brain-run hero still lets the engine pick', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, controller: 'brain', powers: [rider()] }),
      monster('near', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
      monster('far', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    ] }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-rider', targetIds: ['monk'] });
    assert.equal(r.state.pendingDecisions.filter(x => x.kind === 'chooseTarget').length, 0);
    assert.equal(evs(events, 'DamageApplied').length, 1);
  });
});
