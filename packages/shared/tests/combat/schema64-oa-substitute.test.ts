/**
 * ENGINE_SCHEMA 64 — a card in place of the opportunity attack, and thrown is not ranged.
 *
 * (tracker 2cml3gxi7zZI3mw4ye9P, after 0uaTAKwCwG3svttYmpZk): "Fading Strike still defaults to being a
 * ranged attack even with a melee weapon equipped." and "Hunter Fighting Style's AC bonus vs attacks of opportunity
 * does not seem to be accounted for." Fading Strike's card prints, under the " Hunter Fighting Style" key, "When
 * making an opportunity attack, you can use this power in place of a melee basic attack."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema64-oa-substitute.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, dagger, encounter, evs, longbow, longsword, mba, monster, pathTo, pc, power, rba, runner, type PowerDef } from './harness.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { isRangedWeapon } from '../../src/combat/setup.js';
import type { AbilityKey, Decision, Modifier, WeaponInfo } from '../../src/combat/types.js';

const RANGER: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 14, cha: 8 };
const SWORD: WeaponInfo = { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: [], reach: 1, ranged: null, enhancement: 0 };
const JAVELIN: WeaponInfo = { name: 'Javelin', dieExpr: '1d6', groups: ['spear'], properties: ['heavy thrown'], heavyThrown: true, reach: 1, ranged: { normal: 10, long: 20 }, enhancement: 0 };

function card(over: Partial<Parameters<typeof compilePcPower>[0]> & { name: string }): Parameters<typeof compilePcPower>[0] {
  return {
    id: over.name.toLowerCase().replace(/\W+/g, '-'), usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee', rangeLine: 'Melee weapon',
    keywords: ['Martial', 'Weapon'], className: 'Ranger', level: 1, target: 'One creature', attackLine: 'Dexterity vs. AC',
    hitLine: '1[W] + Dexterity modifier damage.', missLine: null, effectLine: null, triggerLine: null, specialLine: null,
    computedAttackBonus: 6, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
    ...over,
  } as Parameters<typeof compilePcPower>[0];
}

describe('Schema 64 — the compiler reads a stand-in for a basic attack', () => {
  it('Fading Strike under Hunter Fighting Style: an opportunity-attack stand-in, not a charge attack, nothing noted', () => {
    const { def, notAutomated } = compilePcPower(card({
      name: 'Fading Strike', attackType: 'Melee', rangeLine: 'Melee or Ranged weapon',
      hitLine: '1[W] + Dexterity modifier damage, and you shift 2 squares to a square that is not adjacent to the target.',
      // The seat folds the feature-keyed line into the Effect line (withFeatureRiderLines).
      effectLine: 'When making an opportunity attack, you can use this power in place of a melee basic attack.',
    }), { level: 1, abilities: RANGER });
    assert.deepEqual(def.basicSubstitute, { kind: 'melee', when: 'opportunity' });
    assert.equal(def.basic, undefined, 'it is not a basic attack');
    assert.equal(def.chargeable, undefined, 'an opportunity-attack stand-in does not charge');
    assert.deepEqual(notAutomated, [], 'the lifted sentence is not a gap');
    assert.ok(def.hit.some(e => e.kind === 'damage'), 'the hit still compiled');
  });

  it('"You can use this power in place of a melee basic attack" (Hold Fast): any occasion, and it charges', () => {
    const { def } = compilePcPower(card({ name: 'Hold Fast', className: 'Paladin', specialLine: 'You can use this power in place of a melee basic attack.' }), { level: 1, abilities: RANGER });
    assert.deepEqual(def.basicSubstitute, { kind: 'melee', when: 'any' });
    assert.equal(def.chargeable, true);
  });

  it('"This power counts as a melee basic attack" (Eldritch Strike) and "can be used as" (Virtuous Strike)', () => {
    const a = compilePcPower(card({ name: 'Eldritch Strike', className: 'Warlock', specialLine: 'This power counts as a melee basic attack.' }), { level: 1, abilities: RANGER }).def;
    const b = compilePcPower(card({ name: 'Virtuous Strike', className: 'Paladin', specialLine: 'This power can be used as a melee basic attack.' }), { level: 1, abilities: RANGER }).def;
    assert.deepEqual(a.basicSubstitute, { kind: 'melee', when: 'any' });
    assert.equal(a.chargeable, true);
    assert.deepEqual(b.basicSubstitute, { kind: 'melee', when: 'any' });
    assert.equal(b.chargeable, true);
  });

  it('"When charging, you can use this power in place of a melee basic attack" (Ardent Strike): a charge stand-in', () => {
    const { def } = compilePcPower(card({ name: 'Ardent Strike', className: 'Paladin', specialLine: 'When charging, you can use this power in place of a melee basic attack.' }), { level: 1, abilities: RANGER });
    assert.deepEqual(def.basicSubstitute, { kind: 'melee', when: 'charge' });
    assert.equal(def.chargeable, true);
  });

  it('"you can use this power as a ranged basic attack" (Magic Missile): a ranged stand-in, never offered for the opportunity attack', () => {
    const { def } = compilePcPower(card({
      name: 'Magic Missile', className: 'Wizard', attackType: 'Ranged', rangeLine: 'Ranged 20', keywords: ['Arcane', 'Force', 'Implement'],
      attackLine: null, hitLine: null, effectLine: '2 + Intelligence modifier force damage.',
      specialLine: 'In addition, you can use this power as a ranged basic attack.',
    }), { level: 1, abilities: RANGER });
    assert.deepEqual(def.basicSubstitute, { kind: 'ranged', when: 'any' });
    assert.equal(def.chargeable, undefined);
  });

  it('"make the following attack in place of a melee basic attack" (Coordinated Charge) stays PowerDef.basic', () => {
    const { def } = compilePcPower(card({
      name: 'Coordinated Charge', effectLine: 'You can make the following attack in place of a melee basic attack.',
    }), { level: 1, abilities: RANGER });
    assert.equal(def.basic, 'melee');
    assert.equal(def.basicSubstitute, undefined);
  });
});

describe('Schema 64 — thrown is not ranged', () => {
  it('a bow, a crossbow and a sling are ranged weapons; a dagger and a javelin are not', () => {
    assert.equal(isRangedWeapon(longbow), true);
    assert.equal(isRangedWeapon({ name: 'Crossbow', dieExpr: '1d8', groups: ['crossbow'], properties: ['load minor'], ranged: { normal: 15, long: 30 } }), true);
    assert.equal(isRangedWeapon({ name: 'Sling', dieExpr: '1d6', groups: ['sling'], properties: ['load free'], ranged: { normal: 10, long: 20 } }), true);
    assert.equal(isRangedWeapon(dagger), false);
    assert.equal(isRangedWeapon(JAVELIN), false);
    // A card-less seat: the name alone.
    assert.equal(isRangedWeapon({ name: 'Handaxe', dieExpr: '1d6', groups: ['axe'], properties: [], ranged: { normal: 5, long: 10 } }), false);
    assert.equal(isRangedWeapon(SWORD), false);
  });

  it('SwapWeapon to a dagger keeps a "Melee or Ranged weapon" card melee; to a bow makes it ranged', () => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [fadingStrike()] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const cardDef = () => r.at('ranger').powers.find(p => p.def.id === 'pw-fading')!.def;
    assert.equal(cardDef().area.kind, 'ranged');
    r.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: dagger, offHand: null });
    assert.equal(cardDef().attack!.kind, 'melee');
    assert.deepEqual(cardDef().area, { kind: 'melee', reach: 1, weapon: true });
    r.d20(15);
    const atk = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-fading', targetIds: ['orc'] });
    assert.equal(evs(atk, 'OAProvoked').length, 0, 'a dagger swing adjacent provokes nothing');
  });
});

/** The card as the seat compiles it at Start for the weapon in hand (heroSetup picks the half; the engine re-aims it on SwapWeapon). */
function fadingStrike(mode: 'melee' | 'ranged' = 'ranged'): PowerDef {
  const base = power({
    id: 'pw-fading', name: 'Fading Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
    area: mode === 'ranged' ? { kind: 'ranged', range: 20, long: 40, weapon: true } : { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 6, kind: mode, weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }, { kind: 'shift', squares: 2, who: 'self' }],
  });
  return { ...base, dualWeapon: true, basicSubstitute: { kind: 'melee', when: 'opportunity' } };
}

function grapplingStrike(): PowerDef {
  return power({
    id: 'pw-grapple', name: 'Grappling Strike', kind: 'attack', action: 'standard', usage: { kind: 'encounter' },
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }],
    basicSubstitute: { kind: 'melee', when: 'opportunity' },
  });
}

describe('Schema 64 — "+4 bonus to AC against opportunity attacks you provoke by making a ranged attack" (Hunter Fighting Style)', () => {
  const TEXT = "You gain Quick Draw as a bonus feat, even if you don't meet the prerequisites. In addition, you can sheathe a weapon as a free action and gain a +4 bonus to AC against opportunity attacks you provoke by making a ranged attack.";
  const HFS: Modifier = { source: 'Hunter Fighting Style', applies: 'defense', type: 'untyped', value: 4, predicate: { kind: 'always' }, defenses: ['ac'], against: { opportunity: true, provokedBy: 'ranged' } };

  it('the feature compiles to a scoped defense modifier; the free-action sheathe is reported on its own', () => {
    const f = compileFeature(
      { id: 'hfs', name: 'Hunter Fighting Style', kind: 'classFeature', text: TEXT, hasBuilderRules: true, level: 1, owner: null } as Parameters<typeof compileFeature>[0],
      { level: 1, abilities: RANGER, className: 'ranger', hasShield: false, armorCategory: null, armorType: null, shield: null } as unknown as Parameters<typeof compileFeature>[1],
    );
    assert.deepEqual(f.modifiers.map(m => ({ applies: m.applies, value: m.value, defenses: m.defenses, against: m.against })), [{ applies: 'defense', value: 4, defenses: ['ac'], against: { provokedBy: 'ranged', opportunity: true } }]);
    const noted = f.lines.filter(l => l.verdict === 'noted').map(l => l.text);
    assert.deepEqual(noted, [], 'the free-action sheathe is the swap\'s price (freeSheathe), nothing is left over');
    assert.ok(f.features.includes('freeSheathe'));
    assert.ok(f.lines.some(l => l.verdict === 'automated' && /\+4 bonus to AC/.test(l.text)));
  });

  it("the orc's opportunity attack against a point-blank shot meets AC +4; the one for walking away does not", () => {
    const build = () => runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: longbow, defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, modifiers: [HFS], powers: [rba(6, '1d10+4', { id: 'pw-rba' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    let r = build();
    r.start();
    r.d20(10); r.d20(10);
    let events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-rba', targetIds: ['orc'] });
    assert.equal(evs(events, 'OATaken').length, 1, 'shooting adjacent provokes');
    const shot = evs(events, 'AttackResolved').find(e => e.attackerId === 'orc');
    assert.ok(shot, 'the orc rolled its opportunity attack');
    assert.equal(shot!.defenseValue, 22, '+4 against the opportunity attack a ranged attack provoked');

    r = build();
    r.start();
    r.d20(10);
    events = r.do({ type: 'Move', actorId: 'ranger', path: [{ x: 1, y: 2 }], mode: 'walk' });
    const walk = evs(events, 'AttackResolved').find(e => e.attackerId === 'orc');
    assert.ok(walk, 'walking away provokes');
    assert.equal(walk!.defenseValue, 18, 'no bonus against the opportunity attack a move provoked');
  });
});

describe('Schema 64 — a card in place of the opportunity attack', () => {
  const setup = (weapon: WeaponInfo, extra: PowerDef[] = []) => {
    const r = runner(encounter({
      combatants: [
        pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, weapon, powers: [mba(6, '1d6+4', { id: 'pw-mba' }), fadingStrike(isRangedWeapon(weapon) ? 'ranged' : 'melee'), ...extra] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 6 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    // The orc's turn: it walks away from the adjacent ranger and provokes.
    const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }, { x: 5, y: 2 }], mode: 'walk' });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }> | undefined;
    assert.ok(opened, 'the seat is asked about the opportunity attack');
    return { r, d: opened! };
  };

  it('with a sword in hand the window offers Fading Strike; TakeOA with it swings the card and its shift', () => {
    const { r, d } = setup(SWORD);
    assert.deepEqual(d.options, [{ powerId: 'pw-fading', label: 'Fading Strike' }]);
    r.d20(15);
    const events = r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: d.id, powerId: 'pw-fading' });
    assert.equal(evs(events, 'CommandRejected').length, 0, JSON.stringify(evs(events, 'CommandRejected')));
    assert.equal(evs(events, 'OATaken').length, 1);
    const used = evs(events, 'PowerUsed');
    assert.equal(used[0]?.powerId, 'pw-fading', 'the opportunity attack is Fading Strike');
    assert.equal(evs(events, 'AttackDeclared')[0]?.kind, 'melee');
    assert.equal(r.at('ranger').actions.oaUsedThisTurnAgainst.includes('orc'), true, 'the opportunity action is spent');
  });

  it('TakeOA without a powerId, or a timeout, is the basic attack', () => {
    const { r, d } = setup(SWORD);
    r.d20(15);
    const events = r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: d.id });
    assert.equal(evs(events, 'PowerUsed')[0]?.powerId, 'pw-mba');
  });

  it('with a bow in hand Fading Strike is a ranged attack and is not offered; a card not offered is refused', () => {
    const { r, d } = setup(longbow);
    assert.equal(d.options, undefined, 'no melee stand-in with a bow');
    assert.throws(() => r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: d.id, powerId: 'pw-fading' }), /cannot stand in/);
  });

  it('an encounter stand-in (Grappling Strike) is offered once and spends its use', () => {
    const { r, d } = setup(SWORD, [grapplingStrike()]);
    assert.deepEqual(d.options?.map(o => o.powerId), ['pw-fading', 'pw-grapple']);
    r.d20(15);
    const events = r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: d.id, powerId: 'pw-grapple' });
    assert.equal(evs(events, 'PowerUsed')[0]?.powerId, 'pw-grapple');
    assert.equal(r.at('ranger').powers.find(p => p.def.id === 'pw-grapple')!.expended, true, 'the encounter use is spent');
  });

  it('an auto-reacting seat (a bot) keeps the basic attack', () => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, weapon: SWORD, powers: [mba(6, '1d6+4', { id: 'pw-mba' }), fadingStrike('melee')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 6 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }, { x: 5, y: 2 }], mode: 'walk' });
    assert.equal(evs(events, 'OATaken').length, 1);
    assert.equal(evs(events, 'PowerUsed')[0]?.powerId, 'pw-mba');
  });
});

// ── The rest of the ticket, same release ──────────────────────────────────

const WEAPON_ATWILL = (): PowerDef => power({
  id: 'pw-cleave', name: 'Cleave', kind: 'attack', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial', 'weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }],
});

describe('Schema 64 — a FEAT lets a card stand in for the basic attack', () => {
  const HBO = 'When you make an opportunity attack with a heavy blade, you can use an at-will attack that has the weapon keyword instead of a basic attack.';
  const RCR = "When you are attacking with a longsword, a rapier, or a short sword and you have proficiency with that weapon, you gain the following two benefits. When you score a critical hit against an enemy, that enemy grants combat advantage to you until the end of your next turn. You can use a power associated with this feat in place of a melee basic attack when making an opportunity attack.";
  const fctx = { level: 11, abilities: RANGER, className: 'fighter', hasShield: false, armorCategory: null, armorType: null, shield: null } as unknown as Parameters<typeof compileFeature>[1];

  it('Heavy Blade Opportunity compiles to an at-will weapon-keyword stand-in scoped to a heavy blade in hand', () => {
    const f = compileFeature({ id: 'hbo', name: 'Heavy Blade Opportunity', kind: 'feat', text: HBO, hasBuilderRules: false, level: null, owner: null } as Parameters<typeof compileFeature>[0], fctx);
    assert.equal(f.basicStandIns?.length, 1, JSON.stringify(f.lines));
    const si = f.basicStandIns![0];
    assert.equal(si.when, 'opportunity'); assert.equal(si.atWill, true); assert.equal(si.weaponKeyword, true);
    assert.ok(si.predicate, 'the heavy-blade scope is a predicate'); assert.equal(si.scopeNote, undefined);
    assert.ok(f.lines.some(l => l.verdict === 'automated' && l.text === HBO));
  });

  it('Red Cloak Rake compiles its Associated Powers into an opportunity-attack stand-in', () => {
    const f = compileFeature({ id: 'rcr', name: 'Red Cloak Rake', kind: 'feat', text: RCR, hasBuilderRules: false, level: null, owner: null, associatedPowers: ['Flamboyant Strike', "Fool's Opportunity", 'Tendon Tear', 'Skirmishing Strike'] } as Parameters<typeof compileFeature>[0], fctx);
    assert.equal(f.basicStandIns?.length, 1, JSON.stringify(f.lines));
    assert.deepEqual(f.basicStandIns![0].powers, ['Flamboyant Strike', "Fool's Opportunity", 'Tendon Tear', 'Skirmishing Strike']);
    assert.equal(f.basicStandIns![0].when, 'opportunity');
  });

  it('with a longsword in hand the window offers Cleave under Heavy Blade Opportunity; with a dagger it does not', () => {
    const f = compileFeature({ id: 'hbo', name: 'Heavy Blade Opportunity', kind: 'feat', text: HBO, hasBuilderRules: false, level: null, owner: null } as Parameters<typeof compileFeature>[0], fctx);
    const build = (weapon: WeaponInfo) => {
      const r = runner(encounter({ combatants: [
        pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, weapon, powers: [mba(6, '1d8+4', { id: 'pw-mba' }), WEAPON_ATWILL()], basicStandIns: f.basicStandIns }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 6 }),
      ], options: { autoPlayerReactions: false } }));
      r.start();
      const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }, { x: 5, y: 2 }], mode: 'walk' });
      return evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }>;
    };
    assert.deepEqual(build(longsword).options, [{ powerId: 'pw-cleave', label: 'Cleave' }]);
    assert.equal(build(dagger).options, undefined, 'a light blade is not a heavy blade');
  });

  it('a Greater Style charge stand-in (Hunting Spear Warder) makes its associated power a legal charge attack', () => {
    const si = { source: 'Hunting Spear Warder', when: 'charge' as const, kind: 'melee' as const, powers: ['Cleave'] };
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, weapon: longsword, powers: [mba(6, '1d8+4', { id: 'pw-mba' }), WEAPON_ATWILL()], basicStandIns: [si] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const leg = r.check({ type: 'Charge', actorId: 'fighter', targetId: 'orc', powerId: 'pw-cleave', path: pathTo(cell(2, 2), cell(4, 2)) });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const without = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, weapon: longsword, powers: [mba(6, '1d8+4', { id: 'pw-mba' }), WEAPON_ATWILL()] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    without.start();
    assert.match(without.check({ type: 'Charge', actorId: 'fighter', targetId: 'orc', powerId: 'pw-cleave', path: pathTo(cell(2, 2), cell(4, 2)) }).reasons.join('; '), /cannot be used when charging/);
  });
});

describe('0.8.295 — what a change of hands costs', () => {
  const setup = (features: string[] = []) => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [mba(6, '1d8+4', { id: 'pw-mba' })], features }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  };
  it('with the minor spent, the swap pays the move action instead of going free', () => {
    const r = setup();
    r.at('ranger').actions.minor = 0;
    const move = r.at('ranger').actions.move;
    const leg = r.check({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'move');
    r.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null });
    assert.equal(r.at('ranger').actions.move, move - 1);
    assert.equal(r.at('ranger').actions.minor, 0, 'the minor budget never goes negative');
  });
  it('with no action left the swap is refused', () => {
    const r = setup();
    Object.assign(r.at('ranger').actions, { minor: 0, move: 0, standard: 0 });
    assert.throws(() => r.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null }));
  });
  it('Quick Draw alone: drawing is free but putting the bow away is still a minor; with a free sheathe too the swap is free', () => {
    const a = setup(['quickDraw']);
    assert.equal(a.check({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null }).cost.action, 'minor');
    const b = setup(['quickDraw', 'freeSheathe']);
    const minor = b.at('ranger').actions.minor;
    assert.equal(b.check({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null }).cost.action, 'free');
    b.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null });
    assert.equal(b.at('ranger').actions.minor, minor);
    // Quick Draw alone, nothing in hand to stow: free.
    const c = setup(['quickDraw']);
    c.at('ranger').weapon = null;
    assert.equal(c.check({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null }).cost.action, 'free');
  });
  it('Quick Draw and Hunter Fighting Style compile to the flags', () => {
    const fctx = { level: 1, abilities: RANGER, className: 'ranger', hasShield: false, armorCategory: null, armorType: null, shield: null } as unknown as Parameters<typeof compileFeature>[1];
    const qdText = 'You can draw a weapon (or an object, such as a potion, stored in a belt pouch, a bandolier, or a similar container) as part of the same action used to attack with the weapon or use the object.\r\tYou also gain a +2 feat bonus to initiative checks.';
    const qd = compileFeature({ id: 'qd', name: 'Quick Draw', kind: 'feat', text: qdText, hasBuilderRules: true, level: null, owner: null } as Parameters<typeof compileFeature>[0], fctx);
    assert.ok(qd.features.includes('quickDraw'), JSON.stringify(qd.lines));
    const hfsText = "You gain Quick Draw as a bonus feat, even if you don't meet the prerequisites. In addition, you can sheathe a weapon as a free action and gain a +4 bonus to AC against opportunity attacks you provoke by making a ranged attack.";
    const hfs = compileFeature({ id: 'hfs', name: 'Hunter Fighting Style', kind: 'classFeature', text: hfsText, hasBuilderRules: true, level: 1, owner: null } as Parameters<typeof compileFeature>[0], fctx);
    assert.ok(hfs.features.includes('freeSheathe'), JSON.stringify(hfs.lines));
    assert.deepEqual(hfs.lines.filter(l => l.verdict === 'noted'), [], 'nothing left over');
  });
});

describe('0.8.295 — Wind Fury Assault', () => {
  const WFA = () => card({
    name: 'Wind Fury Assault', className: 'Windlord', usage: 'Encounter', attackType: 'Melee', rangeLine: 'Melee or Ranged weapon', keywords: ['Elemental', 'Weapon'],
    attackLine: 'Primary ability vs. AC', hitLine: '1[W] + ability modifier damage, and you can slide the target 1 square.',
    effectLine: 'You can fly up to your speed. At any point during this movement, you can make the following attack.',
  });
  it('the flight compiles as the optional move before the attack; the "any point" nuance is said, not dropped', () => {
    const { def, notAutomated } = compilePcPower(WFA(), { level: 2, abilities: RANGER, primaryAbility: 'dex' });
    const fly = def.before?.find(e => e.kind === 'move') as Extract<PowerDef['effect'][number], { kind: 'move' }> | undefined;
    assert.ok(fly, JSON.stringify({ before: def.before, effect: def.effect, notAutomated }));
    assert.equal(fly!.mode, 'fly'); assert.equal(fly!.optional, true); assert.equal(fly!.squares, 'speed');
    // 0.8.351 (O-ITEMS): flying on after the attack is the card's Effect line now (`remainder`), not a note.
    assert.ok(!notAutomated.some(n => /moving on after the attack/.test(n)) && def.effect.some(e => e.kind === 'move' && e.remainder));
    assert.ok(def.hit.some(e => e.kind === 'forcedMove' && e.move === 'slide'));
  });
  it('a delve seat chooses the slide square', () => {
    const slider = power({
      id: 'pw-wfa', name: 'Wind Fury Assault', kind: 'attack', action: 'standard', usage: { kind: 'encounter' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 1 }],
    });
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: SWORD, powers: [slider] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-wfa', targetIds: ['orc'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d, `the seat is asked where the orc slides; saw ${[...new Set(events.map(e => e.type))].join(',')}`);
  });
  it('as a readied action the seat is not flown anywhere by the engine', () => {
    const flier = power({
      id: 'pw-wfa', name: 'Wind Fury Assault', kind: 'attack', action: 'standard', usage: { kind: 'encounter' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }],
      before: [{ kind: 'move', squares: 'speed', mode: 'fly', optional: true, who: 'self', timing: 'before' }],
    });
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, weapon: SWORD, powers: [flier] }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, speed: 6 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'Ready', actorId: 'ranger', trigger: 'enemyEntersReach', powerId: 'pw-wfa' });
    r.endTurn();
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 6, y: 2 }, { x: 5, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 2 }], mode: 'walk' });
    assert.ok(evs(events, 'ReadiedTriggered').length, 'the readied action fires');
    assert.deepEqual({ x: r.at('ranger').pos.x, y: r.at('ranger').pos.y }, { x: 2, y: 2 }, 'the seat was not moved');
    // 0.8.342 (round 2): a readied attack a seat's Move sets off can wait for its windows now — the seat is ASKED where to
    // fly (it used to stay put with a note, the use unable to wait); staying put, the attack is made from where it stands.
    const where = r.state.pendingDecisions.find(d => d.kind === 'moveDestination' && d.forId === 'ranger');
    assert.ok(where, 'the seat places its own flight');
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'ranger', decisionId: where!.id, cell: { x: 2, y: 2 } });
    assert.deepEqual({ x: r.at('ranger').pos.x, y: r.at('ranger').pos.y }, { x: 2, y: 2 });
    assert.ok(evs(after, 'AttackDeclared').some(a => a.attackerId === 'ranger'), 'the attack is made from where it stands');
  });
});

describe('0.8.295 — a basic attack an ally grants may be swung with an any-occasion stand-in', () => {
  it("the warlord's granted basic attack asks the ally's seat: Eldritch Strike or the basic attack", () => {
    const eldritch = power({
      id: 'pw-eldritch', name: 'Eldritch Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'cha', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 1 }],
      basicSubstitute: { kind: 'melee', when: 'any' },
    });
    const commander = power({
      id: 'pw-cmd', name: "Commander's Strike", kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
      effect: [{ kind: 'usePower', power: '$mba', by: 'ally', who: 'target' }],
    });
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: SWORD, powers: [mba(6, '1d8+4', { id: 'pw-mba-w' }), commander] }),
      pc('warlock', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, weapon: SWORD, powers: [mba(6, '1d8+4', { id: 'pw-mba-l' }), eldritch] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const events = r.do({ type: 'Attack', actorId: 'warlord', powerId: 'pw-cmd', targetIds: ['orc'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }> | undefined;
    assert.ok(d, `the ally is asked; saw ${[...new Set(events.map(e => e.type))].join(',')}`);
    assert.equal(d!.forId, 'warlock');
    assert.deepEqual(d!.options.map(o => o.label), ['Melee Basic Attack', 'Eldritch Strike']);
    r.d20(15);
    const answered = r.do({ type: 'ChooseEffect', actorId: 'warlock', decisionId: d!.id, option: '1' });
    assert.ok(evs(answered, 'PowerUsed').some(p => p.powerId === 'pw-eldritch' && p.combatantId === 'warlock'), 'Eldritch Strike swings');
  });
});
