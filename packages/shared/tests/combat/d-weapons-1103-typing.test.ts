/**
 * 0.8.348 — lane D-WEAPONS, item 10: "Roll a d6 to determine the attack's damage type and effect" (Chromatic Orb,
 * ID_FMP_POWER_1163, PHB2; Prismatic Bolt, ID_FMP_POWER_5329). The rows were read in 0.8.331 but the table rolled
 * after the damage, so the type was "noted, not applied". Now the table is rolled with the damage it types and its row
 * names the damage's type (engine/typingTable.ts); the row's other effects land as before, on the same roll.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-typing.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';
import { arena, evs, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 10, con: 12, dex: 16, int: 10, wis: 10, cha: 18 };
const ORB: PcPowerInput = {
  id: 'chromatic-orb', name: 'Chromatic Orb', usage: 'Daily', actionType: 'Standard Action', type: 'Attack', level: 1, className: 'Sorcerer',
  keywords: ['Arcane', 'Implement', 'Varies'], attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One creature', attackLine: 'Charisma vs. Reflex',
  computedAttackBonus: 30, computedDamageExpression: null, targetDefense: 'Reflex',
  hitLine: "3d10 + Charisma modifier damage. Roll a d6 to determine the attack's damage type and effect. 1. Yellow: Radiant damage, and the target is dazed (save ends). 2. Red: Fire damage, and each creature adjacent to the target takes fire damage equal to your Dexterity modifier. 3. Green: Poison damage, and ongoing 5 poison damage (save ends). 4. Turquoise: Lightning damage, and you slide the target a number of squares equal to your Dexterity modifier. 5. Blue: Cold damage, and the target is immobilized (save ends). 6. Violet: Psychic damage, and the target takes a -2 penalty to AC (save ends).",
  missLine: "1d10 damage. Roll a d6 to determine the attack's damage type and effect, as above.", effectLine: null,
} as unknown as PcPowerInput;

const orb = () => compilePcPower(ORB, { level: 1, abilities: AB, weaponDieExpr: '1d8' } as never);

function board(): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('sorc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, powers: [orb().def] }),
    monster('salamander', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, passives: { resist: [{ type: 'fire', value: 10 }] } }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(12, 8), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('sorc');
  return { r, setup };
}

describe('D-WEAPONS 10 — the d6 types the damage', () => {
  it('compiles with nothing noted: each row carries its type, the table is marked typesAttack (hit and miss)', () => {
    const c = orb();
    assert.deepEqual(c.notAutomated, []);
    for (const list of [c.def.hit, c.def.miss]) {
      const t = list.find(e => e.kind === 'rollTable');
      assert.ok(t && t.kind === 'rollTable' && t.typesAttack, JSON.stringify(list));
      assert.deepEqual(t.kind === 'rollTable' && t.rows.map(x => x.damageType?.[0]), ['radiant', 'fire', 'poison', 'lightning', 'cold', 'psychic']);
    }
  });

  it('Red on the d6: the hit is FIRE — the salamander resists 10 of it — and the d6 is rolled once', () => {
    const b = board();
    b.r.d20(15); b.r.die(6, 2); b.r.die(10, 5, 5, 5);
    const ev = b.r.do({ type: 'UsePower', actorId: 'sorc', powerId: 'chromatic-orb', targetIds: ['salamander'] });
    const hit = evs(ev, 'DamageApplied').find(d => d.targetId === 'salamander' && d.amount > 3)!;
    assert.deepEqual(hit.damageType, ['fire']);
    assert.equal(hit.intake.resisted, 10);
    assert.equal(hit.amount, 15 + 4 - 10, '3d10 (15) + Cha 4 − resist 10');
    assert.equal(evs(ev, 'RollMade').filter(x => x.expr === 'd6').length, 1, 'one d6 for type and effect');
    assert.ok(evs(ev, 'Note').some(n => /d6 rolled 2: Fire damage/.test(n.text)));
    assert.equal(b.r.state.rngLog.length > 0, true);
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state, 'the replay rolls the same d6 in the same place');
  });

  it('Yellow on the d6: radiant — no resistance — and the dazed rider lands from the same roll', () => {
    const b = board();
    b.r.d20(15); b.r.die(6, 1); b.r.die(10, 5, 5, 5);
    const ev = b.r.do({ type: 'UsePower', actorId: 'sorc', powerId: 'chromatic-orb', targetIds: ['salamander'] });
    const hit = evs(ev, 'DamageApplied').find(d => d.targetId === 'salamander')!;
    assert.deepEqual(hit.damageType, ['radiant']);
    assert.equal(hit.intake.resisted, 0);
    assert.ok(b.r.at('salamander').conditions.some(c => c.kind === 'dazed'));
  });

  it('a miss rolls its own d6 for the 1d10 ("as above"): Red is fire, resisted', () => {
    const b = board();
    b.r.d20(1); b.r.die(6, 2); b.r.die(10, 8);
    const ev = b.r.do({ type: 'UsePower', actorId: 'sorc', powerId: 'chromatic-orb', targetIds: ['salamander'] });
    const miss = evs(ev, 'DamageApplied').find(d => d.targetId === 'salamander');
    assert.deepEqual(miss?.damageType, ['fire']);
    assert.equal(miss?.amount ?? 0, 0, '8 fire − resist 10');
    assert.equal(evs(ev, 'RollMade').filter(x => x.expr === 'd6').length, 1);
  });
});
