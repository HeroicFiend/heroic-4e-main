/**
 * 0.8.348 — lane D-WEAPONS, item 11: damage retyping by a weapon's item (engine/damageRetype.ts), compiled from prod text.
 *   Lightning Weapon +1 (ID_FMP_MAGIC_ITEM_724, PHB): "Power (At-Will • Lightning): Free Action. All damage dealt by this
 *     weapon is lightning damage. Another free action returns the damage to normal." — the item's power card is the switch.
 *   Frost Weapon +1: the same, cold.
 *   Crusader's Weapon +2 (ID_FMP_MAGIC_ITEM_2010, AV): "Property: Half the damage dealt with this weapon is radiant damage."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-retype.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { retypePacket } from '../../src/combat/engine/damageRetype.js';
import type { AbilityKey, Combatant, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 14, int: 10, wis: 12, cha: 10 };
const item = (name: string, fields: Record<string, string>) => compileItem({ id: name, name, level: 5, category: 'item', hasBuilderRules: false, fields } as never, { level: 5, abilities: AB } as never);
const LIGHTNING = () => item('Lightning Weapon +1', {
  Power: 'Power (At-Will • Lightning): Free Action. All damage dealt by this weapon is lightning damage. Another free action returns the damage to normal. Power (Daily • Lightning): Free Action. Use this power when you hit with the weapon. The target and each enemy within 2 squares of the target take 1d6 lightning damage.',
  Weapon: 'Any', Critical: '+1d6 lightning damage', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
});
const CRUSADER = () => item("Crusader's Weapon +2", {
  Power: 'Power (Daily): Standard Action. Gain one additional use of Channel Divinity for this encounter.',
  Property: "Half the damage dealt with this weapon is radiant damage. You can use this weapon as a holy symbol. It adds its enhancement bonus to attack rolls and damage rolls when used in this manner. On a critical hit you deal +2d10 damage instead of +2d6 against undead creatures.",
  Weapon: 'Hammer, Mace', Critical: '+2d6 damage', Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
});

const SWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Lightning Weapon +1' };
const MACE: WeaponInfo = { name: 'Mace', dieExpr: '1d8', groups: ['mace'], properties: [], enhancement: 2, reach: 1, ranged: null, enchantmentName: "Crusader's Weapon +2" };

const strike = () => power({ id: 'strike', name: 'Steel Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }] });

function board(weapon: WeaponInfo, powers: PowerDef[], features: string[] = []): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon, powers: [strike(), ...powers], features }),
    monster('elemental', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, passives: { resist: [{ type: 'lightning', value: 5 }] } }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(10, 10), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

function hit(r: Runner) {
  r.d20(15); r.die(8, 5);
  const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'strike', targetIds: ['elemental'] });
  return evs(ev, 'DamageApplied').find(d => d.targetId === 'elemental')!;
}

describe('D-WEAPONS 11 — Lightning Weapon: the item power is the switch', () => {
  it('the at-will compiles whole to the toggle, bound to the item', () => {
    const c = LIGHTNING();
    const toggle = c.powers[0].def;
    assert.deepEqual(toggle.effect.filter(e => e.kind === 'damageRetype'), [{ kind: 'damageRetype', to: 'lightning', item: 'Lightning Weapon +1', toggle: true }]);
    assert.equal(c.lines.some(l => l.verdict === 'noted' && /lightning damage\b(?!.*within)/i.test(l.text) && /all damage/i.test(l.text)), false, JSON.stringify(c.lines.filter(l => l.verdict === 'noted')));
  });

  it('switched on, the sword deals lightning (the elemental resists 5); switched off, untyped again', () => {
    const toggle = { ...LIGHTNING().powers[0].def, id: 'lw-toggle' };
    const r = board(SWORD, [toggle]);
    assert.equal(hit(r).intake.resisted, 0, 'printed damage: untyped, nothing resisted');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'lw-toggle', targetIds: [] } as never);
    assert.ok(r.at('hero').conditions.some(c => c.data?.retype?.to === 'lightning'), 'the switch is on the table');
    r.endTurn(); r.untilTurn('hero');
    const on = hit(r);
    assert.deepEqual(on.damageType, ['lightning']);
    assert.equal(on.intake.resisted, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'lw-toggle', targetIds: [] } as never);
    assert.equal(r.at('hero').conditions.some(c => c.data?.retype), false, 'another free action returns the damage to normal');
  });

  it('another weapon in hand is untouched by the switch', () => {
    const toggle = { ...LIGHTNING().powers[0].def, id: 'lw-toggle' };
    const r = board({ ...SWORD, enchantmentName: undefined, name: 'Battleaxe' }, [toggle]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'lw-toggle', targetIds: [] } as never);
    r.untilTurn('hero');
    assert.equal(hit(r).intake.resisted, 0);
  });
});

describe("D-WEAPONS 11 — Crusader's Weapon: half the damage is radiant", () => {
  it('the Property compiles to the half flag', () => {
    assert.deepEqual(CRUSADER().property?.features, ["damageRetype:half:radiant:Crusader's Weapon +2"]);
  });

  it('a 9-point hit with the mace is 5 untyped + 4 radiant', () => {
    const c = { conditions: [], passives: { features: ["damageRetype:half:radiant:Crusader's Weapon +2"] } } as unknown as Combatant;
    assert.deepEqual(retypePacket(c, MACE, 9, [], undefined), { types: ['radiant'], components: [{ amount: 5, types: [] }, { amount: 4, types: ['radiant'] }] });
    assert.deepEqual(retypePacket(c, SWORD, 9, [], undefined), { types: [], components: undefined }, 'not this weapon');
  });

  it('at the table: a radiant-vulnerable target takes its vulnerability on the radiant half', () => {
    const r = board(MACE, [], CRUSADER().property!.features);
    r.at('elemental').passives.vulnerable = [{ type: 'radiant', value: 5 }];
    const d = hit(r);
    assert.ok(d.damageType.includes('radiant'), JSON.stringify(d));
    assert.equal(d.intake.vulnerable, 5);
  });
});
