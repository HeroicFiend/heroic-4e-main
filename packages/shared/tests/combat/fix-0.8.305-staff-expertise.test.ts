/**
 * 0.8.305 — Staff Expertise never reached an implement power (a user's druid, ID_FMP_FEAT_3151), and
 * "with beast form powers" lost its scope (a user's Form of the Primeval Bear residual).
 *
 * Printed (prod /api/builder/entry-details, ID_FMP_FEAT_3151, Heroes of the Fallen Lands):
 *   "You gain a +1 feat bonus to the attack rolls of implement powers and weapon powers that you use with a
 *    staff. This bonus increases to +2 at 11th level and +3 at 21st level."
 * EITHER keyword, and only with a staff. The compendium already splits it into two interpreter buckets
 * (`staff implement,implement:attack` and `weapon,staff group:attack`); the rider stamp then broke both:
 *   - the implement half demanded an implement TYPE, and a quarterstaff in the implement slot is a
 *     weapon-as-implement whose type the save drops, so it stamped nothing;
 *   - the weapon half matched the quarterstaff sitting in the IMPLEMENT slot, so the restored modifier ANDed
 *     the slot it came from with the keyword the bucket asked for and read `implement AND weapon` — a power
 *     with both keywords, which is nothing. Seat evidence (druid Vultryx L7):
 *       {"source":"Staff Expertise (Feat)","applies":"attack","type":"feat","value":1,
 *        "predicate":{"kind":"and","all":[{"kind":"keyword","any":["implement"]},{"kind":"keyword","any":["weapon"]}]}}
 *     Magic Stones (Implement only) never got the +1.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.305-staff-expertise.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { exportAttackRiders, riderApplies, type RiderWield, type StampedRider } from '../../src/rules/attackRiders.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';
import type { AbilityKey, Combatant, Modifier, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import type { TypedBonus } from '../../src/rules/types.js';

const feat = (src: string, v = 1): TypedBonus[] => [{ value: v, type: 'feat', source: src, conditional: null }];

/** The two buckets prod's interpreter bundle carries for Staff Expertise (ID_FMP_FEAT_3151), verbatim. */
const STAFF_EXPERTISE = (): Map<string, TypedBonus[]> => new Map([
  ['staff implement,implement:attack', feat('Staff Expertise (Feat)')],
  ['weapon,staff group:attack', feat('Staff Expertise (Feat)')],
]);

const wield = (over: Partial<RiderWield>): RiderWield => ({
  groups: [], name: null, handsRequired: null, properties: [], implementTypes: [],
  isImplement: false, weaponCategory: null, ...over,
});

/** A quarterstaff in the implement slot: a weapon used as an implement, so the save stamps NO implement type. */
const staffImplement = wield({ groups: ['staff'], name: 'quarterstaff', handsRequired: 'Two-handed', isImplement: true });
const staffWeapon = wield({ groups: ['staff'], name: 'quarterstaff', handsRequired: 'Two-handed' });
const handCrossbow = wield({ groups: ['crossbow'], name: 'hand crossbow', handsRequired: 'Two-handed' });
const wand = wield({ name: 'wand of accuracy', implementTypes: ['wand'], isImplement: true });

const QUARTERSTAFF: WeaponInfo = { name: 'Quarterstaff', dieExpr: '1d8', groups: ['staff'], properties: [], reach: 1, enhancement: 0 };
const WAND: WeaponInfo = { name: 'Wand of Accuracy', dieExpr: '', groups: [], properties: [], reach: 1, enhancement: 0 };

const DRUID = { str: 12, con: 14, dex: 12, int: 10, wis: 20, cha: 10 } as Record<AbilityKey, number>;

const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'at-will', usageRaw: null,
  actionType: 'Standard', attackType: null, rangeLine: null, keywords: [], className: 'Druid', level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
});

/** Magic Stones (PHB2 druid at-will): Implement, Primal — no weapon keyword. */
const magicStones = (): PowerDef => compilePcPower(card({
  name: 'Magic Stones', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Implement', 'Primal'],
  target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d6 + Wisdom modifier damage.',
}), { level: 7, abilities: DRUID, primaryAbility: 'wis' }).def;

/** A quarterstaff weapon attack: Weapon, Primal — no implement keyword. */
const staffStrike = (): PowerDef => compilePcPower(card({
  name: 'Staff Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Weapon', 'Primal'],
  target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
}), { level: 7, abilities: DRUID, primaryAbility: 'str' }).def;

/** Evaluate the restored modifiers against one power and one pair of wields; returns the total that applies. */
function applied(mods: Modifier[], power: PowerDef, opts: { weapon: WeaponInfo | null; implement: WeaponInfo | null }): number {
  const attacker = {
    weapon: opts.weapon, implement: opts.implement, conditions: [], passives: { auras: [] },
  } as unknown as Combatant;
  const ec = {
    attacker, target: null, power, attackKind: power.attack?.kind ?? 'melee',
    weapon: opts.weapon, ca: false, flanking: false,
  } as unknown as EvalContext;
  let total = 0;
  for (const m of mods) {
    if (m.applies !== 'attack') continue;
    if (evalPredicate(m.predicate, ec).applies === true) total += m.value;
  }
  return total;
}

describe('0.8.305 — Staff Expertise reaches both halves of the feat', () => {
  it("a user's seat: a hand crossbow in hand and a quarterstaff as the implement", () => {
    // GIVEN the two printed buckets and that seat's wields
    const riders = exportAttackRiders(STAFF_EXPERTISE(), handCrossbow, staffImplement);
    // THEN both halves stamp, and neither asks for two keywords at once
    assert.equal(riders.length, 2, JSON.stringify(riders));
    assert.ok(riders.some(r => r.requires === 'implement' && r.it?.includes('staff')), JSON.stringify(riders));
    assert.ok(riders.some(r => r.requires === 'weapon' && r.wg?.includes('staff')), JSON.stringify(riders));
    // AND the engine-less reader (the sheet card, the delve quick math) applies the implement half
    const implHalf = riders.find(r => r.requires === 'implement')!;
    assert.equal(riderApplies(implHalf, {
      keywords: ['implement', 'primal'], attackType: 'ranged', usage: 'at-will',
      className: 'druid', name: 'magic stones', defense: 'reflex', hitLine: '',
    }), true, 'an implement power takes the implement half');
    // AND the restored modifier is the printed feat: either keyword, with a staff
    const mods = ridersToModifiers(riders);
    assert.equal(mods.length, 1, 'one modifier, the two scopes unioned');
    assert.equal(mods[0].predicate.kind, 'or');
    assert.equal(JSON.stringify(mods[0].predicate).includes('"and":'), false);
    // AND the +1 reaches Magic Stones with the staff in the implement slot
    assert.equal(applied(mods, magicStones(), { weapon: null, implement: QUARTERSTAFF }), 1, 'implement power, staff implement');
  });

  it('a quarterstaff weapon attack takes the weapon half', () => {
    const mods = ridersToModifiers(exportAttackRiders(STAFF_EXPERTISE(), staffWeapon, staffImplement));
    assert.equal(applied(mods, staffStrike(), { weapon: QUARTERSTAFF, implement: QUARTERSTAFF }), 1, 'weapon power, staff in hand');
    assert.equal(applied(mods, magicStones(), { weapon: QUARTERSTAFF, implement: QUARTERSTAFF }), 1, 'implement power, staff in hand');
  });

  it('a wand in hand gets nothing — the feat says "with a staff"', () => {
    // 0.8.349: neither bucket's wield-half matches a crossbow or a wand, so the stamp carries them only as UNHELD
    // scoped riders (`uh`) — kept for a later swap to a staff — and nothing applies to the wand.
    const unheld = exportAttackRiders(STAFF_EXPERTISE(), handCrossbow, wand);
    assert.ok(unheld.length > 0 && unheld.every(r => r.uh === 1), JSON.stringify(unheld));
    assert.equal(applied(ridersToModifiers(unheld), magicStones(), { weapon: null, implement: WAND }), 0, 'a wand is not a staff (unheld)');
    assert.equal(applied(ridersToModifiers(unheld), magicStones(), { weapon: null, implement: QUARTERSTAFF }), 1, 'after a swap to the staff');
    // And a stamp made with a staff, restored on a seat that has since swapped to a wand, stays off:
    // the scope rides the rider now instead of being forgotten at save time.
    const mods = ridersToModifiers(exportAttackRiders(STAFF_EXPERTISE(), handCrossbow, staffImplement));
    assert.equal(applied(mods, magicStones(), { weapon: null, implement: WAND }), 0, 'a wand is not a staff');
  });

  it('the same reading fixes the siblings that print the two-keyword scope', () => {
    // Ki Focus Expertise (ID_FMP_FEAT_3566): "Ki Focuses implement,weapon:attack" — a WEAPON power made with a
    // ki focus, stamped off the implement slot. It read `implement AND weapon` and applied to nothing.
    const kiFocus = wield({ name: 'iron soul ki focus', implementTypes: ['ki focus'], isImplement: true });
    const longsword = wield({ groups: ['heavy blade'], name: 'longsword', handsRequired: 'One-handed' });
    const riders = exportAttackRiders(new Map([
      ['Ki Focuses implement,implement:attack', feat('Ki Focus Expertise (Feat)')],
      ['Ki Focuses implement,weapon:attack', feat('Ki Focus Expertise (Feat)')],
    ]), longsword, kiFocus);
    assert.equal(riders.length, 2);
    const weaponHalf = riders.find(r => r.requires === 'weapon')!;
    assert.deepEqual(weaponHalf.it, ['ki focus']);
    assert.equal(riderApplies(weaponHalf, {
      keywords: ['weapon', 'martial'], attackType: 'melee', usage: 'encounter',
      className: 'monk', name: 'stone fist', defense: 'ac', hitLine: '',
    }), true, 'a weapon power made with a ki focus');
    // Eldritch Fusillade Expertise (ID_FMP_FEAT_3739): "implement,crossbow group:attack" — the mirror case,
    // an IMPLEMENT power stamped off the weapon slot.
    const ef = exportAttackRiders(new Map([['implement,crossbow group:attack', feat('Eldritch Fusillade Expertise (Feat)')]]),
      wield({ groups: ['crossbow'], name: 'hand crossbow', handsRequired: 'One-handed' }), null);
    assert.equal(ef.length, 1);
    assert.equal(riderApplies(ef[0], {
      keywords: ['implement', 'arcane'], attackType: 'ranged', usage: 'at-will',
      className: 'warlock', name: 'eldritch blast', defense: 'reflex', hitLine: '',
    }), true, 'an implement power made with a crossbow');
  });

  it('a rider with no explicit keyword still reads its slot, and an old stamp without the scope fields still works', () => {
    // No `requires`: `w` is the only keyword word the bucket has, and it still speaks.
    const legacy: StampedRider = { t: 'attack', v: 3, type: 'feat', src: 'Bow Expertise (Feat)', w: 'weapon' };
    assert.equal(riderApplies(legacy, {
      keywords: ['weapon', 'martial'], attackType: 'ranged', usage: 'at-will',
      className: 'ranger', name: 'nimble strike', defense: 'ac', hitLine: '',
    }), true);
    assert.equal(riderApplies(legacy, {
      keywords: ['implement', 'arcane'], attackType: 'ranged', usage: 'at-will',
      className: 'wizard', name: 'magic missile', defense: 'reflex', hitLine: '',
    }), false, 'an implement power does not take a weapon rider');
    // A stamp made before `wg`/`it` existed keeps the GAP-8 reading of the parenthesised source name.
    const old: StampedRider = { t: 'attack', v: 3, type: 'feat', src: 'Weapon Expertise (Heavy Blade)', w: 'weapon', requires: 'weapon' };
    const mods = ridersToModifiers([old]);
    assert.ok(JSON.stringify(mods[0].predicate).includes('heavy blade'), JSON.stringify(mods[0].predicate));
  });
});

describe('0.8.305 — "with beast form powers" is a keyword scope', () => {
  it("Form of the Primeval Bear's +1 damage rides beast form powers only", () => {
    // GIVEN the prod card verbatim (ID_FMP_POWER_10840)
    const def = compilePcPower(card({
      name: 'Form of the Primeval Bear', usage: 'daily', actionType: 'Minor', attackType: 'Personal',
      keywords: ['Beast Form', 'Implement', 'Primal'],
      effectLine: 'You assume the form of the primeval bear until the end of the encounter, or until you use the wild shape power again. While you are in this form, you gain a +1 bonus to damage rolls with beast form powers. Once before the end of the encounter, you can use the Primeval Bear Attack power.',
    }), { level: 1, abilities: DRUID, primaryAbility: 'wis' }).def;
    // THEN the bonus carries the printed scope instead of applying to every damage roll in the form
    const mod = def.effect.find(e => e.kind === 'modifier');
    assert.ok(mod && mod.kind === 'modifier');
    assert.equal(mod.modifier.applies, 'damage');
    assert.deepEqual(mod.modifier.predicate, { kind: 'keyword', any: ['beast form'] });
    // AND the scope is no longer reported as unread
    assert.equal((def.notAutomated ?? []).some(n => /beast form powers/.test(n)), false, JSON.stringify(def.notAutomated));
  });

  it('the keyword matches a beast form card and not an ordinary one', () => {
    const p: Predicate = { kind: 'keyword', any: ['beast form'] };
    const at = (keywords: string[]): boolean => evalPredicate(p, {
      attacker: { conditions: [], passives: { auras: [] } }, target: null,
      power: { keywords, name: 'x', className: 'druid' }, weapon: null, ca: false, flanking: false,
    } as unknown as EvalContext).applies === true;
    assert.equal(at(['beast form', 'implement', 'primal']), true);
    assert.equal(at(['implement', 'primal']), false);
    // "beast" alone is a different printed keyword (the ranger's beast companion cards) and must not answer it.
    assert.equal(at(['beast', 'primal']), false);
  });
});

type Predicate = Modifier['predicate'];
