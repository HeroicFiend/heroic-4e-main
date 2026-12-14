/**
 * GAP HUNT (pass69) — charging.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement / Charge) + RC p.240, PHB p.287.
 * Findings: rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-charge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, rect, runner,
  type Runner,
} from './harness.js';
import type { WeaponInfo } from '../../src/combat/index.js';

/** A longspear: melee reach 2 (PHB p.219). heroSetup puts the reach on the
 *  WEAPON and on the power's area, never on PcSetup.reach — mirrored here. */
const longspear: WeaponInfo = {
  name: 'Longspear', dieExpr: '1d10', groups: ['spear'], properties: ['reach'], reach: 2, enhancement: 0,
};

/** Hero at (2,5), orc at (8,5): six squares of open floor between them. */
function chargeField(extra: Parameters<typeof arena>[2] = {}, over: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14, extra),
    combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, ...over }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ],
  }));
  r.start();
  return r;
}

describe('GAP69 — the charge path (RC p.240)', () => {
  it('a charge must move at least 2 squares', () => {
    // RULE (RC p.240, Charge): "The creature must move at least 2 squares from
    // its starting position."
    // GIVEN the hero already one square short of the orc
    const r = chargeField({}, { pos: { x: 6, y: 5, elev: 0 } });
    // WHEN a one-square charge is proposed
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(7, 5)] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /at least 2 squares/.test(x)), leg.reasons.join('; '));
  });

  it('every square of the charge must bring the charger closer', () => {
    // RULE (RC p.240): "Each square of movement must bring the creature closer
    // to the target."
    // GIVEN
    const r = chargeField();
    // WHEN the path goes round the orc to its far side, a square no closing route reaches
    // (0.8.330: a drawn path to a square some closing route DOES reach is charged along that route — `chargeRouteTo`)
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(3, 6), cell(4, 6), cell(5, 6), cell(6, 6), cell(7, 6), cell(8, 6)] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /closer/.test(x)), leg.reasons.join('; '));
    // AND a path that detours away first, to a square the straight charge reaches, is charged straight
    const detour = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(2, 4), cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 4), cell(7, 5)] });
    assert.equal(detour.legal, true, detour.reasons.join('; '));
    assert.deepEqual(detour.preview?.pathCosts?.map(st => st.cell), pathTo(cell(2, 5), cell(7, 5)));
  });

  it('a charge must end within reach of the target', () => {
    // RULE (RC p.240): "The creature must end its move in a square from which
    // it can attack the target."
    // GIVEN
    const r = chargeField();
    // WHEN the path stops two squares short
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(6, 5)) });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /adjacent/.test(x)), leg.reasons.join('; '));
  });

  it('a charge across difficult terrain is legal and pays for the terrain', () => {
    // RULE (RC p.240 / p.204): 4e puts no terrain restriction on a charge; the
    // squares just cost what they cost, inside the charging speed.
    // GIVEN two squares of rubble on the way — a band across the room, so no route goes round it (0.8.330: a charge
    // takes a route round rubble to the same square when there is one, `chargeRouteTo`)
    const r = chargeField({ difficult: rect(4, 1, 5, 12) });
    // WHEN the hero charges 5 squares (cost 7) with speed 6
    const tooFar = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN the terrain is counted, and the charge is refused for distance
    assert.equal(tooFar.legal, false);
    assert.ok(tooFar.reasons.some(x => /costs 7|a charge moves up to your speed/.test(x)), tooFar.reasons.join('; '));
    // AND with only one rubble square (cost 6) the same charge is legal
    const r2 = chargeField({ difficult: [`4,5`] });
    assert.equal(r2.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) }).legal, true);
  });

  it('a prone creature cannot charge', () => {
    // RULE (RC p.231, Prone): a prone creature can only crawl; it cannot charge.
    // GIVEN
    const r = chargeField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'prone', duration: 'permanent' } });
    // WHEN
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /prone/.test(x)), leg.reasons.join('; '));
  });

  it('a charge provokes opportunity attacks like any other move', () => {
    // RULE (RC p.240): a charge is movement; only shifting and teleporting
    // avoid opportunity attacks (RC p.246).
    // GIVEN a second orc adjacent to the hero start square
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('guard', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3, 12);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(ev(events, 'OAProvoked').byId, 'guard');
  });
});

describe('GAP69 — charging with a reach weapon (RC p.240)', () => {
  it('a reach-2 charger may end the charge 2 squares from the target', () => {
    // RULE (RC p.240, Charge): "The creature must end the move in a square from
    // which it can attack the target" — for a reach-2 weapon that is 2 squares
    // away, not adjacent. Closing to adjacent is not the printed charge.
    // GIVEN a longspear hero at (2,5) and the orc at (8,5)
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', {
        pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, weapon: longspear,
        powers: [mba(8, '1d10+4', { area: { kind: 'melee', reach: 2, weapon: true } })],
      }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // WHEN it charges to (6,5), two squares from the orc, where it can swing
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(6, 5)) });
    // THEN the charge is legal
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('the same reach-2 charger can reach the orc from 2 squares with a plain attack', () => {
    // RULE (RC p.200, Reach): the longspear attack itself reaches 2 squares —
    // the reach is real; only the charge refuses it.
    // GIVEN the hero already standing 2 squares away
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', {
        pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, weapon: longspear,
        powers: [mba(8, '1d10+4', { area: { kind: 'melee', reach: 2, weapon: true } })],
      }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // THEN the ordinary attack is legal at 2 squares
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });
});

describe('GAP69 — the charge attack (RC p.240)', () => {
  it('a charge grants +1 to the attack roll', () => {
    // RULE (RC p.240): "The creature gains a +1 bonus to the attack roll."
    // GIVEN
    const r = chargeField();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN the roll carries a +1 charge term
    const roll = evs(events, 'AttackResolved').find(a => a.attackerId === 'hero');
    assert.ok(roll, 'the charge made an attack');
    assert.ok(roll.terms.some(t => t.label === 'charge' && t.value === 1), JSON.stringify(roll.terms));
  });

  it('the charge attack is the melee basic attack', () => {
    // RULE (RC p.240): "The creature makes a melee basic attack against the
    // target" (or a power that can be used as a charge attack).
    // GIVEN
    const r = chargeField();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN
    const declared = evs(events, 'AttackDeclared').find(a => a.attackerId === 'hero');
    assert.ok(declared);
    assert.equal(declared.powerName, 'Melee Basic Attack');
    assert.equal(ev(events, 'Charged').targetId, 'orc');
  });
});

describe('GAP69 — what a charge costs (RC p.240)', () => {
  it('a charge spends the standard action and leaves no standard, move or minor', () => {
    // RULE (RC p.240, No Further Actions): "After the attack, the creature's
    // turn ends, even if it has actions remaining."
    // GIVEN
    const r = chargeField();
    // WHEN
    r.d20(12);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN nothing further is payable
    assert.equal(r.at('hero').actions.charged, true);
    const move = r.check({ type: 'Move', actorId: 'hero', path: [cell(7, 6)], mode: 'walk' });
    assert.equal(move.legal, false);
    assert.ok(move.reasons.some(x => /after charging/.test(x)), move.reasons.join('; '));
  });

  it('free actions remain available after a charge', () => {
    // RULE (RC p.240): "the creature can still take free actions".
    // CORRECTED (pass69 GAP-3): this test used SpendActionPoint as its exemplar
    // free action. Spending the point IS a free action (RC p.106), but the only
    // thing it buys is an extra STANDARD action, and RC p.240 leaves no action
    // to take -- so the engine now refuses the spend up front (see the two tests
    // below). Dropping prone is a free action that is genuinely still available,
    // so the rule this test exists for is asserted with that instead.
    // GIVEN a charged hero
    const r = chargeField({}, { actionPoints: 1 });
    r.d20(12);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN the free action is still legal
    const leg = r.check({ type: 'FallProne', actorId: 'hero' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'free');
  });

  it('the action point spend is refused after a charge and the point is kept', () => {
    // CORRECTED (pass69 GAP-3, RC p.240 "No Further Actions"): this test used to
    // record the OBSERVED behaviour -- the spend accepted, the once-per-encounter
    // point consumed, an extra standard action granted, and then every use of
    // that action refused by the `charged` gate. That combination is what no
    // reading of the rule supports. The engine keeps its rule choice (RC p.240's
    // turn-ends over the errata'd PHB p.287's extra action, an ADJUDICATION in
    // ENGINE-SEMANTICS.md) and refuses the spend up front instead, so the point
    // is still on the sheet for the next encounter.
    // GIVEN a charged hero holding an action point
    const r = chargeField({}, { actionPoints: 1 });
    r.d20(12);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // WHEN the spend is proposed
    const leg = r.check({ type: 'SpendActionPoint', actorId: 'hero' });
    // THEN it is refused, and said out loud
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /after charging/.test(x)), leg.reasons.join('; '));
    // AND nothing was spent
    assert.equal(r.at('hero').actions.actionPoints, 1);
    assert.equal(r.at('hero').actions.apUsedThisEncounter, false);
    assert.equal(r.at('hero').actions.standard, 0);
  });

  // CORRECTED (pass69 GAP-3). The gap this probe reproduced was the SILENT LOSS:
  // the point spent, the standard action granted, and every use of it refused.
  // The rule question behind it is genuinely contested -- RC p.240's No Further
  // Actions ends the turn; the errata'd PHB p.287 Charge entry allows an action
  // point to buy an extra action -- and the engine's recorded ADJUDICATION picks
  // RC p.240. Under that reading the honest outcome is a refusal BEFORE the
  // resource is touched, which is what this probe now asserts: no point burned,
  // no unusable action granted, and a reason a player can read. The errata
  // reading is not implemented; if it is ever adopted, this probe is the one to
  // flip back, and `canPayAction`'s `charged` gate is what would have to change.
  it('an action point cannot be spent after a charge, and nothing is silently lost', () => {
    // GIVEN a charged hero holding an action point
    const r = chargeField({}, { actionPoints: 1 });
    r.d20(12, 12);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 5), cell(7, 5)) });
    // WHEN the spend is attempted through the ordinary command path
    const leg = r.check({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(leg.legal, false, 'RC p.240: no further actions after charging');
    assert.ok(leg.reasons.some(x => /after charging/.test(x)), leg.reasons.join('; '));
    // THEN the once-per-encounter resource is untouched
    assert.equal(r.at('hero').actions.actionPoints, 1, 'the point was not burned');
    assert.equal(r.at('hero').actions.apUsedThisEncounter, false);
    // AND no unusable standard action was granted
    assert.equal(r.at('hero').actions.standard, 0);
    const attack = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(attack.legal, false);
    assert.ok(attack.reasons.some(x => /after charging/.test(x)), attack.reasons.join('; '));
  });
});
