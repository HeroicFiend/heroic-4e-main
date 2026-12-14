/**
 * 0.8.314 — "'charge' is expecting me to end next to exactly 1 enemy, won't let me charge an enemy
 * with another one adjacent to it."
 *
 * The engine never had that rule: `chargeLegality` measures the path and the end square against the ONE target
 * the command names (`cmd.targetId`) and says nothing about the company it keeps. The refusal came from the
 * seat, which inferred the target from the end square and gave up when two enemies touched it (VttPage.vue,
 * `moveMode === 'charge'`). This file pins the engine's half of the contract so the seat can lean on it: a
 * charge that lands between two enemies is legal against EITHER of them, and the swing lands on the one named.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement / Charge) — unchanged; this is the guard rail for the seat's fix.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.314-charge-two-enemies.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, mba, monster, pathTo, pc, runner, type Runner } from './harness.js';

/** Fighter at (2,5) speed 6; two orcs shoulder to shoulder at (8,5) and (8,6). */
function field(): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: [
      pc('glint', {
        pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, level: 3,
        className: 'fighter', powers: [mba(9, '1d8+4')],
      }),
      monster('orcA', { name: 'Orc Raider', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
      monster('orcB', { name: 'Orc Archer', pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
    ],
  }));
  r.start();
  return r;
}

/** (2,5) → (7,5): five squares, each one closer to both orcs, ending adjacent to both. */
const chargePath = pathTo(cell(2, 5), cell(7, 5));

describe('0.8.314 — a charge that lands beside two enemies', () => {
  it('is legal against either of them — the crowd is not a refusal', () => {
    // RULE (RC p.240): a charge moves at least 2 squares, every square closer to the TARGET, and ends where the
    // attack can be made. Nothing forbids a second enemy standing there too.
    const r = field();
    for (const targetId of ['orcA', 'orcB']) {
      const leg = r.check({ type: 'Charge', actorId: 'glint', targetId, path: chargePath });
      assert.equal(leg.legal, true, `${targetId}: ${leg.reasons.join('; ')}`);
      assert.equal(leg.reasons.some(x => /exactly one|exactly 1/i.test(x)), false, 'no such rule exists');
    }
  });

  it('the swing lands on the enemy the command names, not on whoever the end square touches first', () => {
    const r = field();
    r.d20(18);
    const events = r.do({ type: 'Charge', actorId: 'glint', targetId: 'orcB', path: chargePath });
    assert.equal(ev(events, 'Charged').targetId, 'orcB');
    const declared = ev(events, 'AttackDeclared');
    assert.deepEqual(declared.targetIds, ['orcB'], JSON.stringify(declared));
  });

  it('a target the path does not close on is still refused, whatever else stands there', () => {
    // The each-square-closer rule is measured against the named target only: an orc BEHIND the charger is no
    // more chargeable because a legal one stands at the end of the path.
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('glint', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [mba(9, '1d8+4')] }),
        monster('orcA', { name: 'Orc Raider', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
        monster('orcRear', { name: 'Orc Rear', pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
      ],
    }));
    r.start();
    const ok = r.check({ type: 'Charge', actorId: 'glint', targetId: 'orcA', path: chargePath });
    assert.equal(ok.legal, true, ok.reasons.join('; '));
    const no = r.check({ type: 'Charge', actorId: 'glint', targetId: 'orcRear', path: chargePath });
    assert.equal(no.legal, false);
    assert.equal(no.reasons.some(x => /bring you closer/.test(x)), true, no.reasons.join('; '));
  });
});
