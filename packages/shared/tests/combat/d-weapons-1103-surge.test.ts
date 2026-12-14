/**
 * 0.8.348 — lane D-WEAPONS, item 3: the surge-bought damage sentence (Dragon 372), compiled from the prod text.
 *   Living Death Strike (ID_FMP_POWER_6933): "Effect: You can lose a healing surge to deal an additional 2[W] necrotic
 *     damage."
 *   Well of Death (ID_FMP_POWER_6954): "Effect: An ally within 5 squares of you can lose a healing surge to allow you to
 *     deal an additional 2d8 necrotic damage."
 * Before: the printed card ALWAYS lost the surge and ALWAYS dealt the extra damage (as an Effect, hit or miss). Now the
 * printed card is the no-surge use and a sibling of the same power buys the dice (surgeDamageOption.ts).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-surge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, compileSurgeVariants, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { surgeDamageOption, withoutSurgeDamageOption } from '../../src/combat/surgeDamageOption.js';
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

describe('D-WEAPONS 3 — the sentence, read', () => {
  it('Living Death Strike: the user pays, 2[W] necrotic', () => {
    assert.deepEqual(surgeDamageOption(LDS), { sentence: LDS.effectLine, line: 'effectLine', payer: { kind: 'self' }, weaponDice: 2, type: ['necrotic'] });
  });
  it('Well of Death: an ally within 5 pays, 2d8 necrotic', () => {
    assert.deepEqual(surgeDamageOption(WOD), { sentence: WOD.effectLine, line: 'effectLine', payer: { kind: 'ally', within: 5 }, dice: '2d8', type: ['necrotic'] });
  });
  it('a sentence with more after the damage is not taken whole (left to the grammar)', () => {
    assert.equal(surgeDamageOption({ effectLine: 'You can lose a healing surge to deal an additional 2[W] damage and push the target 1 square.' }), null);
  });
  it('the printed card no longer carries the sentence: no surge lost, no extra damage on the plain use', () => {
    assert.equal(withoutSurgeDamageOption(LDS).effectLine, null);
    for (const c of [LDS, WOD]) {
      const plain = compilePcPower(c, CTX);
      assert.equal(JSON.stringify(plain.def).includes('loseSurge'), false, `${c.name}: ${JSON.stringify(plain.def.effect)}`);
      assert.equal(plain.def.effect.some(e => e.kind === 'damage'), false);
      assert.equal(plain.notAutomated.some(n => /surge/.test(n)), false, JSON.stringify(plain.notAutomated));
    }
  });
});

describe('D-WEAPONS 3 — the sibling card', () => {
  it('Living Death Strike: "(lose a healing surge: +2[W] necrotic)" loses the surge first and adds 2[W] on the hit', () => {
    const [sib] = compileSurgeVariants(LDS, CTX);
    assert.equal(sib.def.name, 'Living Death Strike (lose a healing surge: +2[W] necrotic)');
    assert.equal(sib.def.surgeCost, 1);
    assert.deepEqual(sib.def.before?.[0], { kind: 'loseSurge', who: 'self' });
    const extra = sib.def.hit.find(e => e.kind === 'damage' && e.damage.extra);
    // 0.8.351 (O-WEAPONS): printed in the Effect line, the 2[W] is dealt on a miss too (`alsoOnMiss`).
    assert.deepEqual(extra, { kind: 'damage', who: 'target', damage: { weaponDice: 2, type: ['necrotic'], extra: true, alsoOnMiss: true } });
  });

  it('Well of Death: the ally pays — 0.8.351 (O-WEAPONS): asked first; its 2d8 rides that answer, hit or miss', () => {
    const [sib] = compileSurgeVariants(WOD, CTX);
    assert.equal(sib.def.name, 'Well of Death (an ally loses a healing surge: +2d8 necrotic)');
    assert.equal(sib.def.surgeCost, undefined);
    assert.deepEqual(sib.def.surgeCostAlly, { within: 5 });
    const ask = sib.def.before?.[0];
    // 0.8.353 (O-GEAR2): the allies in range with a surge are asked nearest first, a keep asking the next (allySurgeAsk).
    assert.equal(ask?.kind, 'allySurgeAsk');
    assert.equal(ask?.kind === 'allySurgeAsk' && ask.within, 5);
    const primary = sib.def.hit.find(e => e.kind === 'damage');
    assert.equal(primary?.kind === 'damage' && primary.damage.dice, '2d8', 'the printed Hit roll');
    assert.equal(primary?.kind === 'damage' && primary.damage.halfOnMiss, true);
    const gated = sib.def.hit.find(e => e.kind === 'when');
    assert.deepEqual(gated?.kind === 'when' && gated.then, [{ kind: 'damage', who: 'target', damage: { dice: '2d8', type: ['necrotic'], extra: true, alsoOnMiss: true } }]);
  });
});

function board(powers: PowerDef[], ally: { at: number; surges: number } | null): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: SWORD, powers }),
    ...(ally ? [pc('ally', { pos: { x: 2 + ally.at, y: 4, elev: 0 }, initiativeBonus: 0, surges: ally.surges })] : []),
    monster('ogre', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 500 }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(16, 16), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

describe('D-WEAPONS 3 — at the table', () => {
  it('the plain Living Death Strike keeps the surge; the sibling loses it and hits harder', () => {
    const plain = compilePcPower(LDS, CTX).def;
    const [sib] = compileSurgeVariants(LDS, CTX);
    const r1 = board([plain], null);
    const before = r1.at('hero').surges;
    r1.d20(15); r1.die(8, 4, 4);
    const ev1 = r1.do({ type: 'UsePower', actorId: 'hero', powerId: plain.id, targetIds: ['ogre'] });
    assert.equal(r1.at('hero').surges, before);
    const plainHit = evs(ev1, 'DamageApplied').filter(d => d.targetId === 'ogre').reduce((s, d) => s + d.amount, 0);

    const r2 = board([sib.def], null);
    r2.d20(15); r2.die(8, 4, 4, 4, 4);
    const ev2 = r2.do({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    assert.equal(r2.at('hero').surges, before - 1);
    assert.equal(evs(ev2, 'SurgeLost').length, 1);
    const sibHit = evs(ev2, 'DamageApplied').filter(d => d.targetId === 'ogre').reduce((s, d) => s + d.amount, 0);
    assert.equal(sibHit - plainHit, 8, `2[W] = 4 + 4 more (plain ${plainHit}, sibling ${sibHit})`);
  });

  it('Well of Death\'s sibling is refused with no ally in 5 squares that has a surge, and costs the ally (not the user) a surge', () => {
    const [sib] = compileSurgeVariants(WOD, CTX);
    const far = board([sib.def], { at: 9, surges: 4 });
    const refused = far.check({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    assert.equal(refused.legal, false);
    assert.ok(refused.reasons.some(x => /no ally within 5 squares/.test(x)), refused.reasons.join('; '));
    const dry = board([sib.def], { at: 1, surges: 0 });
    assert.equal(dry.check({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] }).legal, false);

    const near = board([sib.def], { at: 1, surges: 4 });
    const mine = near.at('hero').surges;
    near.d20(15);
    near.do({ type: 'UsePower', actorId: 'hero', powerId: sib.def.id, targetIds: ['ogre'] });
    assert.equal(near.at('ally').surges, 3);
    assert.equal(near.at('hero').surges, mine);
  });
});
