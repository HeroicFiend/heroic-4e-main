/**
 * 0.8.348 — lane D-WEAPONS, items 2, 6 and 7: which hand a weapon attack is made with.
 *   2. The hand picker (`weaponChoices`) is offered on basic attacks only; a weapon power that names no hand is made
 *      with the main hand (verified, pinned — no change).
 *   6. Fey Strike Weapon (ade67e1d…, Dragon 381): "You make a melee basic attack as a ranged 20 attack with this
 *      weapon." 0.8.331 made that swing with the granted swing's `noProvoke`; it is the user's own RANGED attack, which
 *      provokes from adjacent enemies (RC p.290).
 *   7. A "Melee or Ranged weapon" card bound to the main hand's ranged weapon (a hand crossbow) can be made as a melee
 *      attack with the off-hand melee weapon (`offHandMeleeHalf`) — the 0.8.342 "left" line.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-hands.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter, dualWeaponArea } from '../../src/combat/setup.js';
import { view as viewFor } from '../../src/combat/view.js';
import { offHandMeleeHalf } from '../../src/combat/engine/offHandMeleeHalf.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, mba, monster, pc, power, rba, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };
const HAND_XBOW: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], load: 'free', enhancement: 0, reach: 1, ranged: { normal: 10, long: 20 } };
const SHORT_SWORD: WeaponInfo = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], offHand: true, enhancement: 0, reach: 1, ranged: null };
const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], versatile: true, enhancement: 1, proficiency: 3, reach: 1, ranged: null, enchantmentName: 'Fey Strike Weapon +1' };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], offHand: true, lightThrown: true, enhancement: 0, reach: 1, ranged: { normal: 5, long: 10 } };

function board(heroes: PcSetup[], monsters: MonsterSetup[], auto = true): Runner {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(24, 12), combatants: [...heroes, ...monsters], objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn(heroes[0].id);
  return r;
}

/** Sly Flourish-style "Melee or Ranged weapon" card, bound as the seat binds it to the weapon in the main hand. */
function dualCard(main: WeaponInfo): PowerDef {
  const def = compilePcPower({
    id: 'sly', name: 'Sly Flourish', usage: 'At-Will', actionType: 'Standard Action', type: 'Attack', level: 1, className: 'Rogue',
    keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon', target: 'One creature',
    attackLine: 'Dexterity vs. AC', targetDefense: 'AC', computedAttackBonus: 30, computedDamageExpression: null,
    hitLine: '1[W] + Dexterity modifier + Charisma modifier damage.', missLine: null, effectLine: null,
  } as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d6', className: 'rogue' } as never).def;
  def.dualWeapon = true;
  def.area = dualWeaponArea(main);
  if (def.attack) def.attack.kind = def.area.kind === 'ranged' ? 'ranged' : 'melee';
  return def;
}

describe('D-WEAPONS 2 — the hand picker is for basic attacks', () => {
  it('a basic attack with a weapon in each hand lists both; a non-basic weapon power lists none and uses the main hand', () => {
    const strike = power({ id: 'strike', name: 'Steel Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }] });
    const r = board([pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: SHORT_SWORD, offHand: DAGGER, powers: [mba(30, '1d6+4', { id: 'mba' }), strike] })],
      [monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 })]);
    const powers = viewFor(r.state, 'party').combatants.find(c => c.id === 'rogue')!.powers!;
    assert.deepEqual(powers.find(p => p.id === 'mba')!.weaponChoices, [{ hand: 'main', name: 'Short Sword' }, { hand: 'offHand', name: 'Dagger' }]);
    assert.equal(powers.find(p => p.id === 'strike')!.weaponChoices, undefined);
    r.d20(15); r.die(6, 3);
    const ev = r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'strike', targetIds: ['orc'] });
    assert.ok(evs(ev, 'RollMade').some(x => /1d6/.test(x.expr)), 'the short sword (main hand, 1d6) is rolled, not the dagger');
  });
});

describe("D-WEAPONS 6 — Fey Strike Weapon's ranged swing provokes", () => {
  const fey = () => compileItem({ id: 'fey', name: 'Fey Strike Weapon +1', level: 5, category: 'item', hasBuilderRules: true, fields: {
    Power: 'Power (Encounter): Standard Action. Effect: The weapon discharges a shimmering mirror of itself that flies toward your enemy. You make a melee basic attack as a ranged 20 attack with this weapon. \rPower (Daily • Teleportation): Free Action. Trigger: You hit an enemy with an attack using this weapon. Effect: Teleport the target 10 squares to a space adjacent to you.',
    Weapon: 'Any melee', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
  } }, { level: 5, abilities: AB });

  it('an enemy adjacent to the user takes its opportunity attack when the mirror flies at a far goblin', () => {
    const [enc] = fey().powers.map(p => p.def);
    const r = board([pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: AB, weapon: LONGSWORD, offHand: null, maxHp: 200, powers: [mba(9, '1d8+5', { id: 'mba' }), enc] })],
      [monster('goblin', { pos: { x: 12, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }), monster('ogre', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 200 })]);
    r.d20(15, 10);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: enc.id, targetIds: ['goblin'] });
    const swings = evs(ev, 'AttackDeclared');
    assert.ok(swings.some(a => a.attackerId === 'hero' && a.targetIds.includes('goblin') && a.kind === 'ranged'), JSON.stringify(swings));
    assert.ok(swings.some(a => a.attackerId === 'ogre' && a.targetIds.includes('hero')), `the ogre's opportunity attack: ${JSON.stringify(swings.map(a => [a.attackerId, a.powerName]))}`);
  });
});

describe('D-WEAPONS 7 — a hand crossbow in the main hand, a short sword in the off hand', () => {
  it('the card bound to the crossbow offers the melee half with the short sword', () => {
    const r = board([pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: HAND_XBOW, offHand: SHORT_SWORD, powers: [dualCard(HAND_XBOW)] })],
      [monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 })]);
    const card = viewFor(r.state, 'party').combatants.find(c => c.id === 'rogue')!.powers!.find(p => p.id === 'sly')!;
    assert.deepEqual(card.attackModes, [{ mode: 'melee', label: 'Melee (Short Sword)' }, { mode: 'ranged', label: 'Ranged (Hand Crossbow)' }]);
  });

  it('named melee: the short sword is swung (its die), no opportunity attack is provoked, the orc is hit', () => {
    const r = board([pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: HAND_XBOW, offHand: SHORT_SWORD, powers: [dualCard(HAND_XBOW)] })],
      [monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 })]);
    r.d20(15); r.die(6, 4);
    const ev = r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'sly', targetIds: ['orc'], options: { mode: 'melee' } } as never);
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'rogue');
    assert.equal(swing?.kind, 'melee');
    assert.equal(evs(ev, 'AttackDeclared').filter(a => a.attackerId === 'orc').length, 0, 'a melee attack provokes nothing');
    assert.ok(evs(ev, 'DamageApplied').some(d => d.targetId === 'orc'));
  });

  it('no melee half without a weapon that can be attacked with in the off hand', () => {
    const base = { weapon: HAND_XBOW, passives: { features: [] as string[] } };
    assert.equal(offHandMeleeHalf({ ...base, offHand: null } as never, dualCard(HAND_XBOW)), null);
    assert.equal(offHandMeleeHalf({ ...base, offHand: { ...LONGSWORD, enchantmentName: undefined } } as never, dualCard(HAND_XBOW)), null, 'a longsword has no Off-Hand property');
    assert.equal(offHandMeleeHalf({ ...base, offHand: SHORT_SWORD } as never, dualCard(SHORT_SWORD)), null, 'a card already bound to melee needs nothing');
    const half = offHandMeleeHalf({ ...base, offHand: SHORT_SWORD } as never, dualCard(HAND_XBOW))!;
    assert.deepEqual(half.area, { kind: 'melee', reach: 1, weapon: true });
    assert.equal(half.attack?.hand, 'offHand');
  });
});

void rba;
