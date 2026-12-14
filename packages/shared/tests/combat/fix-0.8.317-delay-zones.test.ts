/**
 * 0.8.317 (round 2) — Delay and the zones the delayer made (RC p.241, "Effects that Last Until the End of Your
 * Turn"). Round 1 swept the delayer's beneficial end-of-turn CONDITIONS, on itself and on its own side, and left
 * zones alone ("Zones are not swept"). A zone "until the end of your next turn" is an effect that would end at the
 * end of the delayer's turn, so the same split applies: a zone that only helps the delayer's side ends the moment
 * it delays; a zone that hinders anyone waits for the delayed turn (the delayed turn's end ends it, as before).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-delay-zones.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';
import { zoneHarmfulOnDelay, zoneHelpsDelayerSideOnDelay } from '../../src/combat/engine/turns.js';
import type { Command, ZoneEffects } from '../../src/combat/types.js';

function zoneCard(id: string, effects: ZoneEffects): PowerDef {
  return power({
    id, name: id, usage: { kind: 'encounter' }, action: 'minor', keywords: ['zone'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'creature' },
    effect: [{ kind: 'zone', label: id, shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'eont', effects }],
  });
}

const WARD: ZoneEffects = { whileInside: [{ kind: 'modifier', modifier: { applies: 'defense', value: 2, source: 'Ward', type: 'power' }, duration: 'encounter' }], filter: 'allyOrSelf' };
const BURN: ZoneEffects = { onStartTurn: [{ kind: 'damage', damage: { flat: 3, type: ['fire'] } }], filter: 'enemy' };
const VEXING: ZoneEffects = { attackPenalty: 2, concealment: true, filters: { attackPenalty: 'enemy', concealment: 'ally' } };

function table(cards: PowerDef[]): Runner {
  return runner(encounter({ combatants: [
    pc('hero', { initiativeBonus: 10, pos: { x: 2, y: 5, elev: 0 }, powers: cards }),
    pc('ally', { initiativeBonus: 8, pos: { x: 3, y: 5, elev: 0 } }),
    monster('orc', { initiativeBonus: 5, pos: { x: 9, y: 9, elev: 0 }, maxHp: 80 }),
  ] }));
}

/** Round 1: lay the zone on the hero's own turn (so its clock arms next turn); round 2: stop at the hero. */
function layThenReturn(r: Runner, powerId: string): void {
  r.start();
  assert.equal(r.turn(), 'hero');
  r.do({ type: 'UsePower', actorId: 'hero', powerId, origin: cell(6, 5) });
  r.endTurn();
  r.untilTurn('hero');
}

const zoneLabels = (r: Runner): string[] => r.state.zones.map(z => z.label);

describe('0.8.317 (round 2) — Delay ends the delayer\'s beneficial zones and keeps its harmful ones', () => {
  it('an allies-only ward "until the end of your next turn" ends the moment the hero delays', () => {
    const r = table([zoneCard('Ward', WARD)]);
    layThenReturn(r, 'Ward');
    assert.deepEqual(zoneLabels(r), ['Ward'], 'still standing at the start of the hero\'s next turn');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(zoneLabels(r), [], 'a boon keyed to the delayer\'s turn end is not extended by delaying');
  });

  it('0.8.365: a zone that burns only enemies helps the delayer\'s side, so it ends the moment the hero delays', () => {
    const r = table([zoneCard('Burn', BURN)]);
    layThenReturn(r, 'Burn');
    assert.deepEqual(zoneLabels(r), ['Burn']);
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(zoneLabels(r), [], 'a harm on the other side is beneficial to the delayer and its allies');
  });

  it('0.8.365: a zone that hinders ANY creature (its own side too) waits for the delayed turn, and ends at the end of it', () => {
    const r = table([zoneCard('Burn', { ...BURN, filter: 'creature' })]);
    layThenReturn(r, 'Burn');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(zoneLabels(r), ['Burn'], 'a harm that can land on its own side: it waits');
    r.endTurn();                                  // the ally's turn goes by
    assert.deepEqual(zoneLabels(r), ['Burn']);
    r.do({ type: 'ResumeDelayed', actorId: 'hero' } as Command);
    assert.equal(r.turn(), 'hero');
    assert.deepEqual(zoneLabels(r), ['Burn'], 'still there during the delayed turn');
    r.endTurn();
    assert.deepEqual(zoneLabels(r), [], 'and gone at its end');
  });

  it('0.8.365: a zone that helps allies AND hinders only enemies (Vexing Cloud) ends at the delay as a whole', () => {
    const r = table([zoneCard('Vexing', VEXING)]);
    layThenReturn(r, 'Vexing');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(zoneLabels(r), []);
  });

  it('an ALLY\'s ward, clocked to the ally\'s own turn, is untouched by the hero\'s delay', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, pos: { x: 2, y: 5, elev: 0 } }),
      pc('ally', { initiativeBonus: 8, pos: { x: 3, y: 5, elev: 0 }, powers: [zoneCard('Ward', WARD)] }),
      monster('orc', { initiativeBonus: 5, pos: { x: 9, y: 9, elev: 0 }, maxHp: 80 }),
    ] }));
    r.start();
    r.endTurn();
    assert.equal(r.turn(), 'ally');
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'Ward', origin: cell(6, 5) });
    r.untilTurn('hero');
    r.do({ type: 'Delay', actorId: 'hero' } as Command);
    assert.deepEqual(zoneLabels(r), ['Ward'], 'not the delayer\'s zone, not the delayer\'s clock');
  });

  it('the classifier: boons are not harmful, hindrances and unreadable effects are', () => {
    assert.equal(zoneHarmfulOnDelay(WARD), false);
    assert.equal(zoneHarmfulOnDelay({ concealment: true, filter: 'ally' }), false);
    assert.equal(zoneHarmfulOnDelay({ onStartTurn: [{ kind: 'heal', amount: 5 }], filter: 'ally' }), false);
    assert.equal(zoneHarmfulOnDelay(BURN), true);
    assert.equal(zoneHarmfulOnDelay(VEXING), true);
    assert.equal(zoneHarmfulOnDelay({ difficult: true, filter: 'enemy' }), true);
    assert.equal(zoneHarmfulOnDelay({ whileInside: [{ kind: 'condition', condition: 'slowed', duration: 'encounter' }], filter: 'enemy' }), true);
    assert.equal(zoneHarmfulOnDelay({ onEnter: [{ kind: 'custom', text: 'something odd' }] }), true, 'unreadable counts as harmful');
  });

  it('0.8.365: the delayer\'s-side reading, field by field', () => {
    assert.equal(zoneHelpsDelayerSideOnDelay(WARD), true);
    assert.equal(zoneHelpsDelayerSideOnDelay(BURN), true, 'harm on enemies only');
    assert.equal(zoneHelpsDelayerSideOnDelay(VEXING), true, 'enemies hindered, allies concealed');
    assert.equal(zoneHelpsDelayerSideOnDelay({ ...BURN, filter: 'creature' }), false, 'harm on any creature');
    assert.equal(zoneHelpsDelayerSideOnDelay({ difficult: true }), true, 'no filter = enemies (zoneFilterMatches)');
    assert.equal(zoneHelpsDelayerSideOnDelay({ blocksSight: true, filter: 'enemy' }), false, 'sight blocked for everyone');
    assert.equal(zoneHelpsDelayerSideOnDelay({ onStartTurn: [{ kind: 'heal', amount: 5 }], filter: 'enemy' }), false, 'a boon for the other side');
    assert.equal(zoneHelpsDelayerSideOnDelay({ onEnter: [{ kind: 'custom', text: 'something odd' }], filter: 'ally' }), false, 'unreadable on allies');
  });
});
