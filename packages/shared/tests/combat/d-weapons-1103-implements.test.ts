/**
 * 0.8.348 — lane D-WEAPONS, item 9: implement and spirit properties, compiled from prod text.
 *   Symbol of Divine Reach +1 (AV): "When using this holy symbol to deliver a ranged or area prayer, add the symbol's
 *     enhancement bonus to the range." → `implementRange:divine:<N>:<item>`, applied by the seat to divine implement cards.
 *   Totemic Spear +1 (AV2): "You can target any enemy within 2 squares of your spirit companion with attacks that have a
 *     range of 'Melee spirit.'" → `spiritReach:2:<item>`, a "Melee spirit" card's reach while the spear is in hand.
 *   Guardian staff (PHB3 superior implement, Properties "Energized (force), Shielding"): Shielding is seated as a hit
 *     trigger (+1 shield bonus to AC and Reflex until the start of the next turn) for a build with Superior Implement
 *     Training (Guardian staff). The two "+1 Guardian staff" rule nodes are Energized's paragon and epic steps
 *     (`requires: Paragon Tier / Epic Tier`), not an always-on defense bonus.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-implements.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem, weaponPropertiesFrom } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { hasSuperiorImplementTraining, shieldingTriggers, withImplementRange, withSpiritReach } from '../../src/combat/weaponFeatureRules.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 10, con: 12, dex: 10, int: 10, wis: 18, cha: 14 };
const item = (name: string, fields: Record<string, string>) => compileItem({ id: name, name, level: 3, category: 'item', hasBuilderRules: false, fields } as never, { level: 5, abilities: AB } as never);

const reachSymbol = () => item('Symbol of Divine Reach +1', {
  Property: 'When using this holy symbol to deliver a ranged or area prayer, add the symbol\'s enhancement bonus to the range. For example, a +3 symbol of divine reach would increase “area burst 5 within 10 squares” to “area burst 5 within 13 squares.” On a critical hit you deal +1d10 damage instead of +1d6 with ranged and area attacks.',
  Critical: '+1d6 damage', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Holy Symbol',
});
const spear = () => item('Totemic Spear +1', {
  Property: 'Shamans can use this weapon as an implement for shaman powers and shaman paragon path powers. You can target any enemy within 2 squares of your spirit companion with attacks that have a range of “Melee spirit.”',
  Weapon: 'Spear', Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
});

const prayer = (area: PowerDef['area'], keywords = ['divine', 'implement', 'radiant']) => power({ id: 'p', name: 'Lance of Faith', keywords, area, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 8, kind: area.kind === 'ranged' ? 'ranged' : 'area', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: ['radiant'] } }] });

describe('D-WEAPONS 9 — Symbol of Divine Reach', () => {
  it('the Property compiles to the range flag at the symbol\'s plus (the example sentence and the crit clause stay noted)', () => {
    assert.deepEqual(reachSymbol().property?.features, ['implementRange:divine:1:Symbol of Divine Reach +1']);
  });

  it('a divine implement card through a +3 symbol reaches 3 farther ("area burst 5 within 10" becomes "within 13")', () => {
    const flags = ['implementRange:divine:3:Symbol of Divine Reach +3'];
    const held = ['Holy Symbol', 'Symbol of Divine Reach +3'];
    assert.deepEqual(withImplementRange(prayer({ kind: 'ranged', range: 5 }), held, flags).area, { kind: 'ranged', range: 8 });
    assert.deepEqual(withImplementRange(prayer({ kind: 'areaBurst', size: 5, within: 10 }), held, flags).area, { kind: 'areaBurst', size: 5, within: 13 }, 'the card’s own example');
    const arcane = prayer({ kind: 'ranged', range: 5 }, ['arcane', 'implement']);
    assert.equal(withImplementRange(arcane, held, flags), arcane, 'not a prayer');
    const close = prayer({ kind: 'closeBurst', size: 1 });
    assert.equal(withImplementRange(close, held, flags), close, 'a close burst has no range');
    const other = prayer({ kind: 'ranged', range: 5 });
    assert.equal(withImplementRange(other, ['Holy Symbol'], flags), other, 'another symbol in hand');
  });
});

describe('D-WEAPONS 9 — Totemic Spear', () => {
  it('compiles to the spirit reach flag', () => {
    assert.deepEqual(spear().property?.features, ['spiritReach:2:Totemic Spear +1']);
  });
  it('a "Melee spirit 1" card reaches 2 from the spirit while the spear is in hand; nothing else changes', () => {
    const card = power({ id: 'w', name: 'Haunting Spirits', keywords: ['primal', 'implement'], area: { kind: 'melee', reach: 1, origin: 'spirit' }, targets: { count: 'one', filter: 'creature' } });
    assert.deepEqual(withSpiritReach(card, ['Spear', 'Totemic Spear +1'], ['spiritReach:2:Totemic Spear +1']).area, { kind: 'melee', reach: 2, origin: 'spirit' });
    assert.equal(withSpiritReach(card, ['Longspear'], ['spiritReach:2:Totemic Spear +1']), card);
    const own = power({ id: 'm', name: 'Spear Thrust', area: { kind: 'melee', reach: 1, weapon: true } });
    assert.equal(withSpiritReach(own, ['Totemic Spear +1'], ['spiritReach:2:Totemic Spear +1']), own, 'a melee card from your own square');
  });
});

describe('D-WEAPONS 9 — Guardian staff: Shielding', () => {
  it('the Properties field reads Shielding (Energized stays a noted line — the builder stamps its damage)', () => {
    const p = weaponPropertiesFrom({ Properties: 'Energized (force), Shielding', Group: 'Staff' });
    assert.equal(p.shielding, true);
  });

  it('the training gate is the named Superior Implement Training feat', () => {
    assert.equal(hasSuperiorImplementTraining(['Superior Implement Training (Guardian staff)'], 'Guardian staff'), true);
    assert.equal(hasSuperiorImplementTraining(['Superior Implement Training (Accurate orb)'], 'Guardian staff'), false);
  });

  it('a hit with an implement power through the staff gives +1 shield AC and Reflex until the start of the next turn', () => {
    const triggers = shieldingTriggers('Guardian staff', 5);
    assert.equal(triggers.length, 1);
    assert.deepEqual(triggers[0].then.effects, [{ kind: 'defenseBonus', value: 1, which: ['ac', 'ref'], duration: 'sont', who: 'self', bonusType: 'shield' }]);
    const staff = { name: 'Guardian staff', dieExpr: '1d8', groups: ['staff'], properties: ['shielding'], shielding: true, enhancement: 0, reach: 1, ranged: null };
    const bolt = power({ id: 'bolt', name: 'Force Orb', keywords: ['arcane', 'implement', 'force'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '2d8', type: ['force'] } }] });
    const combatants: Array<PcSetup | MonsterSetup> = [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, implement: staff, implementResolved: true, powers: [bolt], triggers }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ];
    const setup: EncounterSetup = { seed: 42, battlefield: arena(12, 8), combatants, objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true } };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start(); r.untilTurn('wiz');
    const acBefore = r.at('wiz').conditions.length;
    r.d20(15);
    const ev = r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'bolt', targetIds: ['orc'] });
    assert.ok(evs(ev, 'DamageApplied').some(d => d.targetId === 'orc'));
    const bonus = r.at('wiz').conditions.slice(acBefore).find(c => c.kind === 'defenseBonus');
    assert.ok(bonus, `the shield bonus lands: ${JSON.stringify(r.at('wiz').conditions.map(c => c.kind))}`);
  });
});
