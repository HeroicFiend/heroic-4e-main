/**
 * 0.8.306 — Versatile Expertise (ID_FMP_FEAT_2785 and its I–VI chain).
 *
 * What prod actually carries (verified against /api/interpreter/entry-bundle and
 * /api/interpreter/category-options on 2026-09-18): the FEAT rows carry no statadd at all — only two
 * `select`s, `Category: "Versatile Expertise Weapon Group"` and `Category: "Versatile Expertise Implement"`.
 * The 24 PICKED rows are where the printed bonus lives, one bucket each, tiered:
 *   Versatile Expertise (Heavy Blade) → statadd "Heavy Blade group:attack" +1, +2 requires "11 level", +3 at 21
 *   Versatile Expertise (Wand)        → statadd "wand implement:attack"     +1, +2 requires "11 level", +3 at 21
 * and the builder stores the picks as
 *   "Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Weapon Group" → ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(HEAVY_BLADE)
 *   "Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Implement"    → ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)
 * (verbatim from the prod-derived fixture gap-reported-sources.json, families[0]). So the feat DOES stamp —
 * that fixture's L16 swordmage carries four "Versatile Expertise (Heavy Blade) (Feat)" riders — and no data
 * migration is needed.
 *
 * What did NOT work: the stamped scope was only read by the ENGINE (`ridersToModifiers` → weaponGroup /
 * implementType leaves, 0.8.305). The engine-less readers — the sheet's power cards and the delve's quick
 * math — ignored `wg`/`it` entirely, so a Versatile Expertise (Heavy Blade) rider paid a dagger attack and a
 * Versatile Expertise (Wand) rider paid an orb attack. `riderApplies` now tests both against what the reader
 * says is in hand, and leaves the rider alone when the reader says nothing (every existing caller's numbers).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-versatile-expertise.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  exportAttackRiders, riderApplies, stackRiders, type RiderPowerCtx, type RiderWield,
} from '../../src/rules/attackRiders.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import type { TypedBonus } from '../../src/rules/types.js';
import type { Combatant, Modifier, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';

const feat = (src: string, v: number): TypedBonus[] => [{ value: v, type: 'feat', source: src, conditional: null }];

/** The two buckets the picks carry, verbatim. At level 11+ the tier bump is a SECOND bonus in the bucket. */
const VERSATILE = (level = 1): Map<string, TypedBonus[]> => new Map([
  ['Heavy Blade group:attack', level >= 11
    ? [...feat('Versatile Expertise (Heavy Blade) (Feat)', 1), ...feat('Versatile Expertise (Heavy Blade) (Feat)', 2)]
    : feat('Versatile Expertise (Heavy Blade) (Feat)', 1)],
  ['wand implement:attack', level >= 11
    ? [...feat('Versatile Expertise (Wand) (Feat)', 1), ...feat('Versatile Expertise (Wand) (Feat)', 2)]
    : feat('Versatile Expertise (Wand) (Feat)', 1)],
]);

const wield = (over: Partial<RiderWield>): RiderWield => ({
  groups: [], name: null, handsRequired: null, properties: [], implementTypes: [],
  isImplement: false, weaponCategory: null, ...over,
});
const longsword = wield({ groups: ['heavy blade'], name: 'longsword', handsRequired: 'One-handed' });
const dagger = wield({ groups: ['light blade'], name: 'dagger', handsRequired: 'One-handed' });
const wand = wield({ name: 'wand of accuracy', implementTypes: ['wand'], isImplement: true });
const orb = wield({ name: 'orb of mental dominion', implementTypes: ['orb'], isImplement: true });

const ctx = (over: Partial<RiderPowerCtx>): RiderPowerCtx => ({
  keywords: [], attackType: null, usage: 'at-will', className: 'swordmage',
  name: 'sword burst', defense: 'ac', hitLine: '', ...over,
});
const weaponPower = (held: string[] | null): RiderPowerCtx =>
  ctx({ keywords: ['weapon', 'arcane'], attackType: 'melee', weaponGroups: held, implementTypes: null });
const implementPower = (held: string[] | null): RiderPowerCtx =>
  ctx({ keywords: ['implement', 'arcane'], attackType: 'ranged', defense: 'reflex', weaponGroups: null, implementTypes: held });

const WAND_INFO: WeaponInfo = { name: 'Wand of Accuracy', dieExpr: '', groups: [], properties: [], reach: 1, enhancement: 0 };
const ORB_INFO: WeaponInfo = { name: 'Orb of Mental Dominion', dieExpr: '', groups: [], properties: [], reach: 1, enhancement: 0 };
const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], reach: 1, enhancement: 0 };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: [], reach: 1, enhancement: 0 };

/** The restored engine modifiers that apply to one power with one pair of things in hand. */
function applied(mods: Modifier[], power: Partial<PowerDef>, held: { weapon: WeaponInfo | null; implement: WeaponInfo | null }): number {
  const attacker = { weapon: held.weapon, implement: held.implement, conditions: [], passives: { auras: [] } } as unknown as Combatant;
  const ec = {
    attacker, target: null, power, attackKind: 'melee', weapon: held.weapon, ca: false, flanking: false,
  } as unknown as EvalContext;
  let total = 0;
  for (const m of mods) if (m.applies === 'attack' && evalPredicate(m.predicate, ec).applies === true) total += m.value;
  return total;
}

describe('0.8.306 — Versatile Expertise pays its two halves, and only them', () => {
  it('the two picked buckets stamp, each carrying the group or the type it named', () => {
    const riders = exportAttackRiders(VERSATILE(), longsword, wand);
    assert.equal(riders.length, 2, JSON.stringify(riders));
    const weaponHalf = riders.find(r => r.src.includes('Heavy Blade'))!;
    const implHalf = riders.find(r => r.src.includes('Wand'))!;
    assert.deepEqual(weaponHalf.wg, ['heavy blade']);
    assert.equal(weaponHalf.w, 'weapon');
    assert.deepEqual(implHalf.it, ['wand']);
    assert.equal(implHalf.requires, 'implement');
  });

  it('a seat with heavy blade + wand: +1 on a longsword weapon attack and on a wand implement attack', () => {
    const riders = exportAttackRiders(VERSATILE(), longsword, wand);
    assert.equal(stackRiders(riders, weaponPower(['heavy blade']), 'attack').total, 1, 'longsword weapon attack');
    assert.equal(stackRiders(riders, implementPower(['wand']), 'attack').total, 1, 'wand implement attack');
  });

  it('+0 on a dagger and +0 on an orb — the scope the pick named rides the rider', () => {
    const riders = exportAttackRiders(VERSATILE(), longsword, wand);
    assert.equal(stackRiders(riders, weaponPower(['light blade']), 'attack').total, 0, 'a dagger is not a heavy blade');
    assert.equal(stackRiders(riders, implementPower(['orb']), 'attack').total, 0, 'an orb is not a wand');
    // And the same answer from the leaf itself, so the card's reason line says so.
    const weaponHalf = riders.find(r => r.src.includes('Heavy Blade'))!;
    assert.equal(riderApplies(weaponHalf, weaponPower(['light blade'])), false);
  });

  it('a reader that does not know what is held keeps the number it had', () => {
    // The stamp is resolved against the wield at SAVE, so a caller with no wield to offer must not lose the
    // bonus — that is every reader written before this scope existed.
    const riders = exportAttackRiders(VERSATILE(), longsword, wand);
    assert.equal(stackRiders(riders, weaponPower(null), 'attack').total, 1);
    assert.equal(stackRiders(riders, implementPower(null), 'attack').total, 1);
  });

  it('the tier bump is the same feat bonus, not a second one', () => {
    // +1 and +2 are two statadds in one bucket at level 11; same source, same type — the higher stands.
    const riders = exportAttackRiders(VERSATILE(11), longsword, wand);
    assert.equal(stackRiders(riders, weaponPower(['heavy blade']), 'attack').total, 2, 'paragon: +2, not +3');
    assert.equal(stackRiders(riders, implementPower(['wand']), 'attack').total, 2);
  });

  it('nothing stamps for a group or a type the seat is not holding', () => {
    // 0.8.349: they stamp as UNHELD scoped riders (`uh`) for a later swap, and pay nothing to a dagger or an orb.
    const unheld = exportAttackRiders(VERSATILE(), dagger, orb);
    assert.ok(unheld.length > 0 && unheld.every(r => r.uh === 1), JSON.stringify(unheld));
    const mods = ridersToModifiers(unheld);
    const weaponCard = { keywords: ['weapon', 'arcane'], name: 'sword burst', className: 'swordmage' };
    const implementCard = { keywords: ['implement', 'arcane'], name: 'sword burst', className: 'swordmage' };
    assert.equal(applied(mods, weaponCard, { weapon: DAGGER, implement: ORB_INFO }), 0, 'a dagger and an orb satisfy neither bucket');
    assert.equal(applied(mods, implementCard, { weapon: DAGGER, implement: ORB_INFO }), 0);
    assert.equal(applied(mods, weaponCard, { weapon: LONGSWORD, implement: ORB_INFO }), 1, 'a swap to the longsword pays the weapon half');
  });

  it('the engine reads the same two scopes off the restored modifiers', () => {
    const mods = ridersToModifiers(exportAttackRiders(VERSATILE(), longsword, wand));
    const weaponCard = { keywords: ['weapon', 'arcane'], name: 'sword burst', className: 'swordmage' };
    const implementCard = { keywords: ['implement', 'arcane'], name: 'sword burst', className: 'swordmage' };
    assert.equal(applied(mods, weaponCard, { weapon: LONGSWORD, implement: WAND_INFO }), 1, 'longsword weapon attack');
    assert.equal(applied(mods, implementCard, { weapon: LONGSWORD, implement: WAND_INFO }), 1, 'wand implement attack');
    assert.equal(applied(mods, weaponCard, { weapon: DAGGER, implement: WAND_INFO }), 0, 'a dagger earns nothing');
    assert.equal(applied(mods, implementCard, { weapon: LONGSWORD, implement: ORB_INFO }), 0, 'an orb earns nothing');
  });
});
