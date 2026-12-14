/**
 * 0.8.359 — (tracker L5OJ49qVyExG7gEQensG, "Moose" level 25): "Charging past
 * a molt of zehir provoked an opportunity attack despite Badge of the Berserker."
 *
 * Printed (Badge of the Berserker +1…+6, neck slot): "Property: When you charge, your movement made as part of the
 * charge doesn't provoke opportunity attacks."
 *
 * ROOT CAUSE. The property compiles to a standing trigger — `when: 'charged'` → `noProvoke` (scope `move`) — and the
 * `charged` event fires when the charge's ATTACK has been made. Every square of the movement had provoked by then, and
 * what the trigger then laid (`noProvokeMove`, this turn) made the rest of the turn's movement quiet instead. The same
 * for Dodgy Charge (avenger feat: "When you charge your oath of enmity target, your movement during the charge does not
 * provoke opportunity attacks").
 *
 * Now the charge reads such a feature before its first step (`chargeQuietSource` → `quietChargeBy`, the filter judged
 * against the charge's target), and the late trigger is never fired.
 *
 * Every feature below is the entry's printed text, compiled — not a hand-made trigger.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-0.8.359-quiet-charge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, longsword, mba, monster, pathTo, pc, runner, type Runner } from './harness.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { isQuietChargeTrigger } from '../../src/combat/engine/triggers.js';
import type { TriggerDef } from '../../src/combat/index.js';

const AB = { str: 20, con: 16, dex: 14, int: 10, wis: 14, cha: 10 };

const BADGE = compileItem(
  { id: 'ID_FMP_MAGIC_ITEM_BADGE', name: 'Badge of the Berserker +5', fields: { Property: 'When you charge, your movement made as part of the charge doesn\'t provoke opportunity attacks.' }, enhancement: 5, level: 22, slot: 'Neck', category: 'item', hasBuilderRules: true },
  { level: 25, abilities: AB, weaponDieExpr: '1d10' } as never,
);
const DODGY = compileFeature(
  { id: 'dodgy', name: 'Dodgy Charge', kind: 'feat', text: 'When you charge your oath of enmity target, your movement during the charge does not provoke opportunity attacks.', hasBuilderRules: false, level: null } as never,
  { level: 11, abilities: AB, className: 'avenger' } as never,
);
const badgeTriggers = (): TriggerDef[] => (BADGE.property?.triggers ?? []) as TriggerDef[];
const dodgyTriggers = (): TriggerDef[] => (DODGY.triggers ?? []) as TriggerDef[];

const CHARGE_PATH = pathTo(cell(2, 5), cell(7, 5));

/** The hero at (2,5) with a goblin beside it at (2,4) and the orc six squares east: the charge leaves the goblin's reach. */
function table(triggers: TriggerDef[]): Runner {
  const r = runner(encounter({
    battlefield: arena(16, 12),
    combatants: [
      pc('hero', { name: 'Moose', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, level: 25, abilities: AB,
        powers: [mba(30, '1d10+12', { id: 'pw-mba' })], weapon: longsword, triggers: triggers as never }),
      monster('orc', { name: 'Orc', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
      monster('gob', { name: 'Molt', pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: -1, maxHp: 200 }),
      monster('far', { name: 'Far', pos: { x: 14, y: 10, elev: 0 }, initiativeBonus: -2, maxHp: 200 }),
    ],
  }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}
const charge = (targetId = 'orc') => ({ type: 'Charge' as const, actorId: 'hero', targetId, path: CHARGE_PATH, powerId: 'pw-mba' });
const oasBy = (events: ReturnType<Runner['do']>, id: string) => evs(events, 'AttackDeclared').filter(a => a.attackerId === id).length;

describe('0.8.359 — the printed entries, as compiled', () => {
  it('Badge of the Berserker: a standing "when you charge" whose whole answer is that the movement does not provoke', () => {
    const ts = badgeTriggers();
    assert.equal(ts.length, 1);
    assert.equal(ts[0].when, 'charged');
    assert.deepEqual(ts[0].then.effects, [{ kind: 'noProvoke', scope: 'move' }]);
    assert.equal(isQuietChargeTrigger(ts[0]), true);
  });
  it('Dodgy Charge: the same, for a charge at the oath of enmity target', () => {
    const ts = dodgyTriggers();
    assert.equal(ts.length, 1);
    assert.equal(ts[0].filter?.designated, 'oath');
    assert.equal(isQuietChargeTrigger(ts[0]), true);
  });
  it('a "when you charge" that does anything else is not this shape', () => {
    assert.equal(isQuietChargeTrigger({ ...badgeTriggers()[0], then: { effects: [{ kind: 'noProvoke', scope: 'move' }, { kind: 'damage', damage: { flat: 2, type: [] } }] } } as TriggerDef), false);
    assert.equal(isQuietChargeTrigger({ ...badgeTriggers()[0], when: 'hit' } as TriggerDef), false);
    assert.equal(isQuietChargeTrigger({ ...badgeTriggers()[0], auto: false } as TriggerDef), false);
  });
});

describe('0.8.359 — Badge of the Berserker: the movement of a charge does not provoke', () => {
  it('without the badge, the same charge provokes (the table is a real test)', () => {
    const r = table([]);
    assert.deepEqual(r.check(charge()).provokes.map(p => p.by), ['gob']);
    r.d20(2, 15);
    assert.equal(oasBy(r.do(charge()), 'gob'), 1);
  });

  it('with the badge: the legality says nobody is provoked, and nobody swings', () => {
    const r = table(badgeTriggers());
    const leg = r.check(charge());
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.deepEqual(leg.provokes, [], 'said before the move');
    r.d20(15);
    const events = r.do(charge());
    assert.equal(oasBy(events, 'gob'), 0, 'no opportunity attack as the charge leaves the molt');
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'hero').length, 1, 'the charge attack is made');
    assert.ok(evs(events, 'Note').some(n => /movement in this charge does not provoke opportunity attacks/.test(n.text)), 'the log says why, once');
  });

  it('the badge is about the charge: it leaves nothing behind for the rest of the turn', () => {
    const r = table(badgeTriggers());
    r.d20(15);
    r.do(charge());
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'noProvokeMove'), false, 'no "this turn\'s movement does not provoke" left on the charger');
  });

  it('an ordinary walk with the badge still provokes', () => {
    const r = table(badgeTriggers());
    const walk = { type: 'Move' as const, actorId: 'hero', mode: 'walk' as const, path: pathTo(cell(2, 5), cell(5, 5)) };
    assert.deepEqual(r.check(walk).provokes.map(p => p.by), ['gob']);
  });
});

describe('0.8.359 — Dodgy Charge: only a charge at the oath of enmity target', () => {
  it('at the oath target the movement is quiet', () => {
    const r = table(dodgyTriggers());
    r.at('orc').designations.oathOf = 'hero';
    assert.deepEqual(r.check(charge()).provokes, []);
    r.d20(15);
    assert.equal(oasBy(r.do(charge()), 'gob'), 0);
  });
  it('at anyone else it provokes as any charge does', () => {
    const r = table(dodgyTriggers());
    r.at('far').designations.oathOf = 'hero';
    assert.deepEqual(r.check(charge()).provokes.map(p => p.by), ['gob']);
    r.d20(2, 15);
    assert.equal(oasBy(r.do(charge()), 'gob'), 1);
  });
});
