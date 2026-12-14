/**
 * 0.8.348 (lane D-TRAITS) — a user's Gloom hexblade (ticket mmPvpUic2JpWNR7aqtdI): Spirit Flay refused a creature
 * 2 squares away ("out of reach (reach 1, distance 2)") with the Scourge of Exquisite Agony — the Gloom Pact Weapon, a
 * Reach flail — in hand. The card has both the Weapon and the Implement keyword, so the engine rolled it through the
 * implement, which has no reach. And the family: a feature sentence that gives a named weapon a weapon property.
 *
 * Card text: production API, 2026-11-03 — Spirit Flay /api/entries/039c241e-ef39-44c0-b76d-61a6aa7dfb7b; Gloom Pact
 * Weapon (weapon row) 3cf02d26-64a8-4c30-b4c1-87d5dc020644; Halfling Short Bow Hunter c0bb27aa-a7cf-416b-8224-f9886cbfeff6;
 * Brutal Bludgeon 9ad5da5e-448a-4129-9a6a-3a6775245985; Deadeye Slinger c4261a03-3378-49c6-81bb-e27ae5682241.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-traits-1103-weapon-properties.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { weaponPropertiesFrom } from '../../src/combat/compileItemPower.js';
import { applyWeaponPropertyGrants } from '../../src/combat/traitSentences.js';
import type { WeaponInfo } from '../../src/combat/types.js';
import { encounter, monster, pc, runner } from './harness.js';

const GLOOM_PACT_WEAPON_FIELDS = { Group: 'Flail', Damage: '1d10', Properties: 'Reach', 'Hands Required': 'One-Handed', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '2' };

function spiritFlay() {
  return compilePcPower({
    id: 'spirit-flay', name: 'Spirit Flay', level: 1, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard Action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Arcane', 'Implement', 'Necrotic', 'Psychic', 'Shadow', 'Weapon'],
    className: 'Warlock', target: 'One or two creatures', attackLine: 'Charisma vs. Reflex',
    hitLine: '1[W] + Charisma modifier necrotic and psychic damage, and the target is dazed until the end of your next turn.',
    missLine: null, effectLine: 'You gain partial concealment until the end of your next turn.', triggerLine: null,
    requirementLine: 'You must use this power with your scourge of exquisite agony.',
    computedAttackBonus: 6, computedDamageExpression: '1d10+4', targetDefense: 'Reflex',
  } as never, { level: 1, abilities: { str: 10, con: 14, dex: 12, int: 10, wis: 10, cha: 18 }, weaponDieExpr: '1d10' } as never).def;
}

const scourge: WeaponInfo = { name: 'Scourge of Exquisite Agony', dieExpr: '1d10', groups: ['flail'], ...weaponPropertiesFrom(GLOOM_PACT_WEAPON_FIELDS), enhancement: 0, proficiency: 2 } as WeaponInfo;
const rod: WeaponInfo = { name: 'Rod of Corruption +1', dieExpr: '', groups: [], properties: [], reach: 1, ranged: null, enhancement: 1 };

describe('D-TRAITS — a weapon-and-implement melee card reaches with the weapon in hand (Gloom Pact Weapon)', () => {
  it('the Gloom Pact Weapon row reads as a Reach weapon', () => {
    assert.equal(scourge.reach, 2);
  });

  it('Spirit Flay reaches a creature 2 squares away with the scourge in hand and the rod as the resolved implement', () => {
    const flay = spiritFlay();
    assert.equal(flay.area.kind, 'melee');
    const r = runner(encounter({ combatants: [
      pc('hex', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'hexblade', weapon: scourge, offHand: null, implement: rod, implementResolved: true, powers: [flay] } as never),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 } }),
    ] }));
    r.start();
    const legal = r.check({ type: 'Attack', actorId: 'hex', powerId: flay.id, targetIds: ['orc'] });
    assert.equal(legal.legal, true, legal.legal ? '' : legal.reasons.join('; '));
  });

  it('…the same card with the scourge in the off hand (the rod in the main hand) reaches too', () => {
    const flay = spiritFlay();
    const r = runner(encounter({ combatants: [
      pc('hex', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'hexblade', weapon: null, offHand: scourge, implement: rod, implementResolved: true, powers: [flay] } as never),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 } }),
    ] }));
    r.start();
    const legal = r.check({ type: 'Attack', actorId: 'hex', powerId: flay.id, targetIds: ['orc'] });
    assert.equal(legal.legal, true, legal.legal ? '' : legal.reasons.join('; '));
  });

  it('an implement-only melee card (no Weapon keyword) keeps reach 1', () => {
    const flay = spiritFlay();
    flay.keywords = flay.keywords.filter(k => k !== 'weapon');
    flay.area = { kind: 'melee', reach: 1 };
    const r = runner(encounter({ combatants: [
      pc('hex', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'hexblade', weapon: scourge, implement: rod, implementResolved: true, powers: [flay] } as never),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 } }),
    ] }));
    r.start();
    assert.equal(r.check({ type: 'Attack', actorId: 'hex', powerId: flay.id, targetIds: ['orc'] }).legal, false);
  });
});

describe('D-TRAITS — a feature sentence that gives a named weapon a property', () => {
  const compile = (name: string, text: string) => compileFeature({ id: name, name, kind: 'feat', text } as never, { level: 1, abilities: { str: 2, con: 1, dex: 3, int: 0, wis: 1, cha: 0 } } as never);

  it('Halfling Short Bow Hunter: brutal 2 and range 20/40 on a short bow', () => {
    const c = compile('Halfling Short Bow Hunter', 'When you use a short bow, it gains the brutal 2 property and its range increases to 20/40 squares.');
    assert.equal(c.verdict, 'automated');
    const bow: WeaponInfo = { name: 'Shortbow', dieExpr: '1d8', groups: ['bow'], properties: [], ranged: { normal: 15, long: 30 }, enhancement: 0 };
    // "a short bow" against the compendium's "Shortbow" (one word).
    const shortBow: WeaponInfo = { ...bow };
    assert.deepEqual(applyWeaponPropertyGrants(shortBow, c.weaponPropertyGrants!), ['Halfling Short Bow Hunter']);
    assert.equal(shortBow.brutal, 2);
    assert.deepEqual(shortBow.ranged, { normal: 20, long: 40 });
    const longbow: WeaponInfo = { ...bow, name: 'Longbow', ranged: { normal: 20, long: 40 } };
    assert.deepEqual(applyWeaponPropertyGrants(longbow, c.weaponPropertyGrants!), []);
    assert.equal(longbow.brutal, undefined);
  });

  it('Brutal Bludgeon: brutal 1 on a club or a mace (group or name)', () => {
    const c = compile('Brutal Bludgeon', 'When you hit with a club or a mace, you treat the weapon as though it had the brutal 1 property: Reroll any damage die result of 1 until the die shows 2 or higher.');
    assert.equal(c.verdict, 'automated');
    const mace: WeaponInfo = { name: 'Morningstar', dieExpr: '1d10', groups: ['mace'], properties: [], enhancement: 0 };
    applyWeaponPropertyGrants(mace, c.weaponPropertyGrants!);
    assert.equal(mace.brutal, 1);
    const sword: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0 };
    applyWeaponPropertyGrants(sword, c.weaponPropertyGrants!);
    assert.equal(sword.brutal, undefined);
  });

  it('Deadeye Slinger: high crit on slings; the +3 proficiency half keeps its own reading', () => {
    const c = compile('Deadeye Slinger', 'You treat slings as having a +3 proficiency bonus and the high crit weapon property.');
    const sling: WeaponInfo = { name: 'Sling', dieExpr: '1d6', groups: ['sling'], properties: [], ranged: { normal: 10, long: 20 }, enhancement: 0 };
    applyWeaponPropertyGrants(sling, c.weaponPropertyGrants!);
    assert.equal(sling.highCrit, true);
    assert.equal(c.lines.length, 2);
    assert.equal(c.lines[0].verdict, 'automated');
  });

  it('a conditional head ("While wielding a rapier and an off-hand light blade, … any rapier you use gains the high crit property") is not granted unconditionally', () => {
    const c = compile('Bladestorm Technique', 'While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property.');
    // 0.8.351 (O-TRAITS): granted now, but only while the two hands hold a rapier and an off-hand light blade
    // (`whileWielding`, read by applyWeaponPropertyGrants from the hands) — never unconditionally.
    assert.ok((c.weaponPropertyGrants ?? []).every(g => !!g.whileWielding), JSON.stringify(c.weaponPropertyGrants));
    const rapier: WeaponInfo = { name: 'Rapier', dieExpr: '1d8', groups: ['light blade'], properties: [], enhancement: 0 };
    assert.deepEqual(applyWeaponPropertyGrants(rapier, c.weaponPropertyGrants ?? []), []);
    assert.equal(rapier.highCrit, undefined);
  });
});
