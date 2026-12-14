/**
 * 0.8.351 — lane O-WEAPONS, item 4 (the 0.8.348 D-WEAPONS gaps). Prod texts (read 2026-11-05):
 *   Living Death Strike (ID_FMP_POWER_6933): "Hit: 2[W] + Wisdom modifier damage. Miss: Half damage. Effect: You can lose
 *     a healing surge to deal an additional 2[W] necrotic damage."
 *   Well of Death (ID_FMP_POWER_6954): "Hit: 2d8 + Charisma modifier necrotic damage. Miss: Half damage. Effect: An ally
 *     within 5 squares of you can lose a healing surge to allow you to deal an additional 2d8 necrotic damage."
 *
 * 1. Living Death Strike's surge-bought 2[W] is an Effect, so it is dealt on a miss too: it joins the packet the Miss line
 *    halves (0.8.348 dealt it on a hit only).
 * 2. Well of Death: the ally's seat is asked before the attack (a `chooseEffect` window for the ally); "keep" = no surge
 *    lost and no extra dice; "lose" = the ally loses one and the 2d8 rides the attack (on a miss, halved with the rest).
 *    A brain-run ally and a delve with automatic reactions answer "lose" (the 0.8.348 behaviour).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-weapons-1105-surge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, compileSurgeVariants, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 14, int: 10, wis: 18, cha: 18 };
const CTX = { level: 5, abilities: AB, weaponDieExpr: '1d8' };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Daily', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: 30, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 5, ...over,
  };
}

const LDS = card({ name: 'Living Death Strike', keywords: ['Divine', 'Necrotic', 'Weapon'], attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature',
  attackLine: 'Wisdom vs. AC', hitLine: '2[W] + Wisdom modifier damage.', missLine: 'Half damage.',
  effectLine: 'You can lose a healing surge to deal an additional 2[W] necrotic damage.' });
const WOD = card({ name: 'Well of Death', keywords: ['Arcane', 'Implement', 'Necrotic'], attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One creature',
  attackLine: 'Charisma vs. Will', hitLine: '2d8 + Charisma modifier necrotic damage.', missLine: 'Half damage.',
  effectLine: 'An ally within 5 squares of you can lose a healing surge to allow you to deal an additional 2d8 necrotic damage.' });

const SWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0, reach: 1, ranged: null };

function board(powers: PowerDef[], opts: { ally?: Partial<PcSetup>; auto?: boolean; computedAttack?: number } = {}): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: SWORD, powers }),
    ...(opts.ally ? [pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, surges: 4, ...opts.ally })] : []),
    monster('ogre', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 500, powers: [], defenses: { ac: 60, fort: 60, ref: 60, will: 60 } }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(16, 16), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: opts.auto ?? true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

const dealt = (ev: ReturnType<Runner['do']>) => evs(ev, 'DamageApplied').filter(d => d.targetId === 'ogre').reduce((s, d) => s + d.amount, 0);
const types = (ev: ReturnType<Runner['do']>) => [...new Set(evs(ev, 'DamageApplied').filter(d => d.targetId === 'ogre').flatMap(d => d.damageType))];

describe('O-WEAPONS 4 — Living Death Strike: the surge-bought 2[W] on a miss', () => {
  it('a miss with the sibling deals half of (2[W] + Wis) + 2[W] necrotic; the plain miss half of 2[W] + Wis', () => {
    // The ogre's defenses are 60: a natural 2 misses.
    const plain = compilePcPower(LDS, CTX).def;
    const r1 = board([plain]);
    r1.d20(2); r1.die(8, 4, 4);
    const ev1 = r1.do({ type: 'UsePower', actorId: 'hero', powerId: plain.id, targetIds: ['ogre'] });
    assert.equal(dealt(ev1), 6, 'half of 4 + 4 + Wis 4 = 6');

    const [sib] = compileSurgeVariants(LDS, CTX);
    const r2 = board([sib.def]);
    r2.d20(2); r2.die(8, 4, 4, 4, 4);
    const ev2 = r2.do({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    assert.equal(dealt(ev2), 10, 'half of 4 + 4 + 4 + (4 + 4 necrotic) = 10');
    assert.ok(types(ev2).includes('necrotic'), JSON.stringify(types(ev2)));
    assert.equal(evs(ev2, 'SurgeLost').length, 1);
  });
});

describe("O-WEAPONS 4 — Well of Death: the ally's seat is asked", () => {
  const hitWithSibling = (r: Runner, id: string) => { r.d20(15); return r.do({ type: 'UsePower', actorId: 'hero', powerId: id, targetIds: ['ogre'] }); };

  it("a player's ally gets the window; keeping the surge = no surge lost and the printed damage only", () => {
    const [sib] = compileSurgeVariants(WOD, CTX);
    const r = board([sib.def], { ally: { controller: 'host' }, auto: false });
    r.at('ogre').defenses.will = 10;
    r.d20(15); r.die(8, 3, 3);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    const window = evs(ev, 'DecisionOpened').find(d => d.decision.kind === 'chooseEffect');
    assert.ok(window, 'a window opens');
    assert.equal(window!.decision.forId, 'ally', "the ally's seat is asked");
    assert.equal(dealt(ev), 0, 'nothing lands before the answer');
    const after = r.do({ type: 'ChooseEffect', actorId: 'ally', decisionId: window!.decision.id, option: '1' } as never);
    assert.equal(r.at('ally').surges, 4, 'kept');
    assert.equal(dealt(after), 3 + 3 + 4, '2d8 (3+3) + Cha 4, no extra dice');
  });

  it('answering "lose" costs the ally a surge and adds the 2d8 necrotic', () => {
    const [sib] = compileSurgeVariants(WOD, CTX);
    const r = board([sib.def], { ally: { controller: 'host' }, auto: false });
    r.at('ogre').defenses.will = 10;
    r.d20(15); r.die(8, 3, 3, 5, 5);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    const window = evs(ev, 'DecisionOpened').find(d => d.decision.kind === 'chooseEffect')!;
    const after = r.do({ type: 'ChooseEffect', actorId: 'ally', decisionId: window.decision.id, option: '0' } as never);
    assert.equal(r.at('ally').surges, 3);
    assert.equal(dealt(after), 3 + 3 + 4 + 5 + 5);
  });

  it('a brain-run ally (and automatic reactions) gives the surge, as 0.8.348 did', () => {
    const [sib] = compileSurgeVariants(WOD, CTX);
    const r = board([sib.def], { ally: { controller: 'brain' }, auto: false });
    r.at('ogre').defenses.will = 10;
    const ev = hitWithSibling(r, sib.def.id);
    assert.equal(evs(ev, 'DecisionOpened').some(d => d.decision.kind === 'chooseEffect'), false, 'no window for a brain');
    assert.equal(r.at('ally').surges, 3);
    assert.ok(types(ev).includes('necrotic'));
  });
});
