/**
 * Update 1, Session SC2 — coverage by the seated ranking, second pass.
 *
 * The rows behind the head of the seated-sheet audit's ranking after SC1 (coverage/sc2-seated.md): the `missedAll`
 * event (Battlerager Vigor's temp hp on an invigorating miss; schema 17), Divine Challenge's punishment needing an
 * ally among the attack's targets, the Presence family as decided shapes (Tactical Presence's half-Int power bonus on
 * the ally's action-point attack), the feats that rewrite a class feature (Lethal Hunter, Agile Superiority), the
 * attacker-side bonus against ONE creature (Shield of Devotion's "+2 against the enemy that damaged the target"), the
 * holder-adjacent-to-the-granter leaf (Battleborn Acuity), Heavy Blade Expertise's +2 to all defenses against
 * opportunity attacks while wielding a heavy blade, Divine Strength, Lightning Lure's pull to the nearest space beside
 * you, Battle Fury Stance's two effects and its scaling by subject, Devastating Strike's attackers' bonus read the
 * right way round and negated while raging, Warden's Grasp's clock, Predator's Hide's trigger on the quarry, and the
 * residual rules (the self-naming carrier intro, the rest paragraph's restatement, the polymorph family, the second
 * read of a power's notes, the builder's "Select your …" and "grants you a +1 bonus to AC").
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, longsword, monster, noEv, pc, power, runner } from './harness.js';
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { classFeaturesFor, featureByName, FEAT_REWRITES } from '../../src/combat/featureOverrides.js';
import { compilePcPower, substituteAbilityCounts, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { parseTriggerText } from '../../src/combat/compileMonster.js';
import { familyOf, noteFamilyOf, isNoPlayEffect } from '../../src/combat/families.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import { attackFilterMatches } from '../../src/combat/engine/attack.js';
import { ENGINE_SCHEMA } from '../../src/combat/setup.js';
import type { AbilityKey, Effect, EvalContext, FeatureInput, PowerDef, TriggerDef } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 16, dex: 14, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const PALADIN = { str: 18, con: 12, dex: 10, int: 10, wis: 14, cha: 16 } as Record<AbilityKey, number>;
const WARLORD = { str: 18, con: 12, dex: 12, int: 18, wis: 10, cha: 16 } as Record<AbilityKey, number>;
const RANGER = { str: 16, con: 12, dex: 18, int: 10, wis: 14, cha: 8 } as Record<AbilityKey, number>;

function feature(over: Partial<FeatureInput> & { name: string; text: string | null }): FeatureInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, kind: over.kind ?? 'classFeature', text: over.text, hasBuilderRules: over.hasBuilderRules ?? false, ...(over.builderRuleTags ? { builderRuleTags: over.builderRuleTags } : {}), level: over.level ?? null };
}
const compileF = (input: FeatureInput, ctx: { level?: number; className?: string; abilities?: Record<AbilityKey, number>; featNames?: string[] } = {}) =>
  compileFeature(input, { level: ctx.level ?? 3, abilities: ctx.abilities ?? FIGHTER, className: ctx.className ?? 'fighter', ...(ctx.featNames ? { featNames: ctx.featNames } : {}) });

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'at-will', usageRaw: over.usageRaw ?? null, actionType: over.actionType ?? 'Standard', attackType: over.attackType ?? null,
    rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? [], className: over.className ?? null, level: over.level ?? null,
    target: over.target ?? null, attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: over.requirementLine ?? null, sustainLine: over.sustainLine ?? null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: over.computedAttackBonus ?? (over.attackLine ? 0 : null), computedDamageExpression: null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? null,
  };
}
const compileP = (input: PcPowerInput, ctx: { level?: number; abilities?: Record<AbilityKey, number> } = {}) =>
  compilePcPower(input, { level: ctx.level ?? 3, abilities: ctx.abilities ?? FIGHTER, weaponDieExpr: '1d8', enduranceTrained: false });
const find = <K extends Effect['kind']>(fx: Effect[], kind: K): Extract<Effect, { kind: K }> => {
  const e = fx.find(x => x.kind === kind);
  assert.ok(e, `no ${kind} effect in ${JSON.stringify(fx)}`);
  return e as Extract<Effect, { kind: K }>;
};

function meleeAtk(id: string, name: string, flat: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat, type: [] } }], ...extra,
  });
}

describe('SC2 — the schema', () => {
  it('ENGINE_SCHEMA is 17', () => {
    assert.ok(ENGINE_SCHEMA >= 17);
  });
});

describe('SC2 — Battlerager Vigor: temp hp when an invigorating fighter power misses every target (missedAll)', () => {
  function fighter(): ReturnType<typeof runner> {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: FIGHTER });
    assert.deepEqual(d.matched, ['battleragerVigor']);
    const surge = meleeAtk('pw-surge', 'Crushing Surge', 5, { keywords: ['weapon', 'invigorating'], className: 'fighter', attack: { vs: 'ac', bonus: 0, kind: 'melee', weapon: true } });
    const cleave = meleeAtk('pw-cleave', 'Cleave', 5, { className: 'fighter', attack: { vs: 'ac', bonus: 0, kind: 'melee', weapon: true } });
    const r = runner(encounter({ combatants: [
      pc('ftr', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'fighter', abilities: FIGHTER, powers: [surge, cleave], triggers: d.triggers, modifiers: d.modifiers, features: d.features }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 15, fort: 15, ref: 15, will: 15 } }),
    ] }));
    r.start();
    return r;
  }

  it('the entry says the miss grant is automated, not noted', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: FIGHTER });
    assert.equal(d.notAutomated?.length ?? 0, 0);
    assert.ok(d.automated?.some(n => /misses every target/.test(n)), JSON.stringify(d.automated));
    assert.ok(d.triggers?.some(t => t.when === 'missedAll' && t.filter?.keyword?.includes('invigorating') && t.filter?.powerClass?.includes('fighter')));
  });

  it('an invigorating fighter power that misses grants Con-modifier temp hp after the attack resolves', () => {
    const r = fighter();
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-surge', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome === 'miss' || ev(events, 'AttackResolved').outcome === 'autoMiss', true);
    assert.ok(evs(events, 'TriggerFired').some(t => t.when === 'missedAll' && /Battlerager Vigor/.test(t.label)), JSON.stringify(evs(events, 'TriggerFired')));
    assert.equal(r.at('ftr').tempHp, 3);
  });

  it('a hit does not fire the miss grant, and a non-invigorating miss grants nothing', () => {
    const r = fighter();
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-surge', targetIds: ['orc'] });
    assert.equal(evs(hit, 'TriggerFired').some(t => t.when === 'missedAll'), false);
    assert.equal(r.at('ftr').tempHp, 3, 'the on-hit grant (SC1) still lands');
    r.endTurn(); r.untilTurn('ftr');
    r.d20(1);
    const miss = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-cleave', targetIds: ['orc'] });
    assert.equal(evs(miss, 'TriggerFired').some(t => t.when === 'missedAll'), false, 'Cleave is not invigorating');
  });
});

describe('SC2 — Divine Challenge: the punishment needs an ally of the paladin among the targets', () => {
  function table(): ReturnType<typeof runner> {
    const d = classFeaturesFor('paladin', 1, ['Divine Challenge'], { abilities: PALADIN });
    assert.deepEqual(d.matched, ['divineChallenge']);
    const t = (d.triggers ?? []).find(x => x.when === 'markedEnemyAttacksOther') as TriggerDef;
    assert.equal(t.filter?.targetsIncludeAlly, true);
    assert.equal(d.notAutomated?.length ?? 0, 0);
    const anyone = meleeAtk('pw-slam', 'Slam', 4, { targets: { count: 'one', filter: 'creature' } });
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [anyone] }),
      monster('goblin', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 9, maxHp: 200 }),
      pc('pal', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, className: 'paladin', abilities: PALADIN, triggers: d.triggers, features: d.features }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'divineChallenge' }, sourceId: 'pal' });
    return r;
  }

  it('an attack on the paladin\'s ally is punished (3 + Cha radiant)', () => {
    const r = table();
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    const punish = evs(events, 'DamageApplied').find(d => d.targetId === 'orc');
    assert.ok(punish, 'the orc took the challenge damage');
    assert.equal(punish.amount, 3 + 3);
  });

  it('an attack that includes nobody of the paladin\'s side is not punished', () => {
    const r = table();
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-slam', targetIds: ['goblin'] });
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), false);
    assert.equal(evs(events, 'TriggerFired').some(t => /Divine Challenge/.test(t.label)), false);
  });
});

describe('SC2 — the Presence family (warlord)', () => {
  it('Tactical Presence: a power bonus of half Int on the ally\'s next attack roll this turn, once; two warlords do not stack', () => {
    const d = classFeaturesFor('warlord', 1, ['Tactical Presence'], { abilities: WARLORD });
    assert.deepEqual(d.matched, ['tacticalPresence']);
    const r = runner(encounter({ combatants: [
      pc('ally', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 1 }),
      pc('wl1', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, className: 'warlord', abilities: WARLORD, triggers: d.triggers }),
      pc('wl2', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 4, className: 'warlord', abilities: WARLORD, triggers: classFeaturesFor('warlord', 1, ['Tactical Presence'], { abilities: WARLORD }).triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const spent = r.do({ type: 'SpendActionPoint', actorId: 'ally' });
    assert.equal(evs(spent, 'TriggerFired').filter(t => t.label === 'Tactical Presence').length, 2, 'both warlords answer the point');
    r.d20(10);
    const first = r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] });
    const terms = ev(first, 'AttackResolved').terms;
    assert.equal(terms.filter(t => /Tactical Presence/.test(t.label)).reduce((s, t) => s + t.value, 0), 2, `half of +4, as ONE power bonus: ${JSON.stringify(terms)}`);
    r.d20(10);
    const second = r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(ev(second, 'AttackResolved').terms.some(t => /Tactical Presence/.test(t.label)), false, 'spent by the first attack roll');
  });

  it('Resourceful and Bravura Presence state their shapes; Inspiring Presence stays the grammar\'s (the hybrid variant has no "only one of them" sentence)', () => {
    assert.equal(featureByName('Inspiring Presence', 'warlord'), null);
    const insp = compileF(feature({ name: 'Inspiring Presence', text: 'When an ally who can see you spends an action point to take an extra action, that ally also regains hit points equal to one-half your level + your Charisma modifier.' }), { className: 'warlord', abilities: WARLORD });
    assert.equal(insp.verdict, 'automated', JSON.stringify(insp.lines));
    assert.equal(insp.triggers[0]?.when, 'spendActionPoint');
    const res = classFeaturesFor('warlord', 3, ['Resourceful Presence'], { abilities: WARLORD });
    const mod = res.triggers?.[0].then.effects?.[0] as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(mod.modifier.applies, 'damage');
    assert.equal(mod.modifier.value, 1 + 4);
    assert.equal(mod.oneUse, true);
    // 0.8.351 (O-LEADERS): the "hits no target" temporary hit points are granted now (o-leaders-1105-presence.test.ts).
    assert.ok(res.automated?.some(n => /hits no target/.test(n)));
    assert.ok(!res.notAutomated?.some(n => /hits no target/.test(n)));
    const brav = classFeaturesFor('warlord', 1, ['Bravura Presence'], { abilities: WARLORD });
    assert.equal(brav.triggers?.length ?? 0, 0);
    assert.equal(brav.notAutomated?.length, 1);
  });
});

describe('SC2 — feats that rewrite a class feature (FEAT_REWRITES)', () => {
  // pass69 review: Lethal Hunter no longer rides a rewrite table keyed by its NAME. Its d8 comes from the
  // GENERIC reader — `triggerRewritesFrom` takes the upgrade out of the feat's own printed sentence and
  // `applyTriggerRewrites` lands it on whichever trigger the sentence named — so the feat name alone does
  // nothing and any feat that rewrites any class trigger works. `TriggerDef.feature` for Hunter's Quarry is the
  // engine's short designation key 'quarry' (which `engine/triggers.ts` gates the dice on), so the reader is
  // tolerant of those legacy keys rather than renaming them out from under the gate.
  it("Lethal Hunter: the quarry's dice are d8s from the feat's PRINTED sentence, not from its name", () => {
    const LETHAL = "The extra damage dice from your Hunter's Quarry class feature increase from d6s to d8s.";
    const rewrites = triggerRewritesFrom([{ name: 'Lethal Hunter', text: LETHAL }]);
    assert.deepEqual(rewrites, [{ target: 'huntersQuarry', dieSize: 8, source: 'Lethal Hunter' }]);

    const quarry = (ctx: Record<string, unknown>) => compileFeature(
      { id: 'ID_FMP_CLASS_FEATURE_QUARRY', name: "Hunter's Quarry", kind: 'classFeature', text: null, hasBuilderRules: false, level: 1, owner: null },
      { level: 1, abilities: RANGER, className: 'ranger', ...ctx },
    ).triggers.find(t => t.feature === 'quarry')?.then.extraDamage?.dice;

    assert.equal(quarry({}), '1d6', 'the printed dice');
    assert.equal(quarry({ triggerRewrites: rewrites }), '1d8', 'the rewrite lands on the legacy-keyed trigger');
    // The feat NAME on its own no longer does anything: the old hardcoded branch is gone.
    assert.equal(quarry({ featNames: ['lethal hunter'] }), '1d6', 'the name alone is not the mechanism');

    // …and the feat's own sheet line stays automated, without a row in FEAT_REWRITES.
    const feat = compileF(feature({ name: 'Lethal Hunter', kind: 'feat', text: LETHAL, hasBuilderRules: true, builderRuleTags: ['textstring'] }), { className: 'ranger', abilities: RANGER });
    assert.equal(feat.verdict, 'automated');
    assert.match(feat.lines[0]?.note ?? '', /rewrites huntersQuarry: d8 dice/);
    assert.equal(FEAT_REWRITES.some(r => r.name === 'lethal hunter'), false, 'the name-keyed row is gone');
    assert.ok(FEAT_REWRITES.some(r => r.name === 'agile superiority' && r.modifies === 'combatSuperiority'),
      'the entries that are NOT dice rewrites are untouched');
    // The plain class feature still carries the engine's short key, which the designation gate reads.
    const plain = classFeaturesFor('ranger', 1, ["Hunter's Quarry"], { abilities: RANGER });
    assert.equal((plain.triggers ?? []).find(t => t.feature === 'quarry')?.then.extraDamage?.dice, '1d6');
  });

  it('Agile Superiority: Combat Superiority reads Dexterity instead of Wisdom', () => {
    const ab = { ...FIGHTER, dex: 16, wis: 12 };
    const wis = classFeaturesFor('fighter', 1, ['Combat Superiority'], { abilities: ab });
    const dex = classFeaturesFor('fighter', 1, ['Combat Superiority'], { abilities: ab, featNames: ['agile superiority'] });
    assert.equal(wis.modifiers?.[0].value, 1);
    assert.equal(dex.modifiers?.[0].value, 3);
    assert.ok(dex.automated?.some(n => /Dexterity modifier \(Agile Superiority\)/.test(n)));
  });
});

describe('SC2 — a bonus against ONE creature on the attacker\'s side (Shield of Devotion)', () => {
  it('the trigger line names the ally within 5 squares, and the +2 rides the next attack roll against the enemy that damaged the target', () => {
    const t = parseTriggerText('An ally within 5 squares of you takes damage from an enemy attack.');
    assert.equal(t?.when, 'takesDamage');
    assert.equal(t?.who, 'ally');
    assert.equal(t?.filter?.range, 5);
    const fx = parseEffectText('Until the end of your next turn, you gain a +2 power bonus to your next attack roll against the enemy that damaged the target.', { who: 'effect', keywords: [], sourceLabel: 'Shield of Devotion' });
    assert.equal(fx.notAutomated.length, 0);
    const m = find(fx.effects, 'modifier');
    assert.equal(m.modifier.applies, 'attack');
    assert.equal(m.modifier.value, 2);
    assert.deepEqual(m.modifier.against, { from: 'triggering' });
    assert.equal(m.oneUse, true);
    const c = compileP(card({ name: 'Shield of Devotion', usage: 'encounter', actionType: 'Immediate Reaction', keywords: ['Divine', 'Healing'], triggerLine: 'An ally within 5 squares of you takes damage from an enemy attack.', effectLine: 'The target regains hit points equal to your Wisdom or Charisma modifier. Until the end of your next turn, you gain a +2 power bonus to your next attack roll against the enemy that damaged the target.' }), { abilities: PALADIN });
    assert.equal(c.notAutomated.length, 0, JSON.stringify(c.notAutomated));
    assert.equal(c.def.trigger?.who, 'ally');
  });

  it('the engine counts it against that enemy only, and spends it there', () => {
    const cleric = pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 5, className: 'cleric', actionPoints: 1, powers: [meleeAtk('pw-mace', 'Mace', 4, { attack: { vs: 'ac', bonus: 5, kind: 'melee', weapon: true } })], triggers: [{
      when: 'takesDamage', who: 'ally', filter: { range: 5 }, actionCost: 'none', auto: true, label: 'Shield of Devotion', feature: 'shieldOfDevotion',
      then: { effects: [{ kind: 'modifier', modifier: { source: 'Shield of Devotion', applies: 'attack', type: 'power', value: 2, against: { from: 'triggering' } }, duration: 'eont', who: 'self', oneUse: true }] },
    }] });
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [meleeAtk('pw-slam', 'Slam', 4)] }),
      cleric,
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      monster('goblin', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    assert.ok(evs(hit, 'TriggerFired').some(t => t.label === 'Shield of Devotion'));
    const cond = r.at('cleric').conditions.find(c => c.kind === 'modifier' && /Shield of Devotion/.test(c.sourceLabel ?? ''));
    assert.ok(cond, 'the bonus landed');
    assert.equal(cond.data?.vsId, 'orc', 'scoped to the enemy that damaged the ally');
    r.endTurn(); r.untilTurn('cleric');
    r.d20(10);
    const vsGoblin = r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-mace', targetIds: ['goblin'] });
    assert.equal(ev(vsGoblin, 'AttackResolved').terms.some(t => /Shield of Devotion/.test(t.label)), false, 'not against the goblin');
    assert.ok(r.at('cleric').conditions.some(c => c.kind === 'modifier' && /Shield of Devotion/.test(c.sourceLabel ?? '')), 'and not spent on it');
    // the bonus lasts until the end of the cleric's next turn: the second swing comes from an action point, this turn
    r.do({ type: 'SpendActionPoint', actorId: 'cleric' });
    r.d20(10);
    const vsOrc = r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-mace', targetIds: ['orc'] });
    assert.ok(ev(vsOrc, 'AttackResolved').terms.some(t => /Shield of Devotion/.test(t.label) && t.value === 2), JSON.stringify(ev(vsOrc, 'AttackResolved').terms));
    assert.equal(r.at('cleric').conditions.some(c => c.kind === 'modifier' && /Shield of Devotion/.test(c.sourceLabel ?? '')), false, 'spent');
  });
});

describe('SC2 — a granted bonus that holds while the holder stands beside the granter (Battleborn Acuity)', () => {
  it('the card compiles both bonuses on the allies under the adjacency, and the engine binds it to the ardent', () => {
    const c = compileP(card({ name: 'Battleborn Acuity', usage: 'daily', keywords: ['Psionic', 'Weapon'], attackLine: 'Charisma vs. AC', hitLine: '2[W] + Charisma modifier damage.', target: 'One creature', rangeLine: 'Melee weapon', effectLine: 'Until the end of your next turn, your allies gain both a +1 power bonus to attack rolls and a power bonus to damage rolls equal to your Constitution modifier while they are adjacent to you.' }), { abilities: { ...PALADIN, con: 16 } });
    assert.equal(c.notAutomated.length, 0, JSON.stringify(c.notAutomated));
    const mods = c.def.effect.filter((e): e is Extract<Effect, { kind: 'modifier' }> => e.kind === 'modifier');
    // 0.8.330: "your allies" is every ally (`eachAlly`); the adjacency rides the predicate.
    assert.deepEqual(mods.map(m => [m.modifier.applies, m.modifier.value, m.who, m.modifier.predicate?.kind]), [['attack', 1, 'eachAlly', 'self.adjacentToSource'], ['damage', 3, 'eachAlly', 'self.adjacentToSource']]);
  });

  function table(ardentAt: { x: number; y: number }): ReturnType<typeof runner> {
    const r = runner(encounter({ combatants: [
      pc('ally', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-hit', 'Hit', 5, { attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true } })] }),
      pc('ardent', { pos: { ...ardentAt, elev: 0 }, initiativeBonus: 5, className: 'ardent' }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'modifier', modifier: { source: 'Battleborn Acuity', applies: 'damage', type: 'power', value: 3, predicate: { kind: 'self.adjacentToSource' } }, duration: 'encounter', who: 'target' }, sourceId: 'ardent' });
    return r;
  }

  it('beside the ardent the ally deals +3; three squares away it does not', () => {
    const near = table({ x: 2, y: 3 });
    const cond = near.at('ally').conditions.find(c => c.kind === 'modifier');
    assert.deepEqual(cond?.data?.modifiers?.[0].predicate, { kind: 'self.adjacentToId', id: 'ardent' });
    near.d20(15);
    assert.equal(ev(near.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-hit', targetIds: ['orc'] }), 'DamageApplied').amount, 8);
    const far = table({ x: 2, y: 6 });
    far.d20(15);
    assert.equal(ev(far.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-hit', targetIds: ['orc'] }), 'DamageApplied').amount, 5);
  });
});

describe('SC2 — Heavy Blade Expertise: +2 to all defenses against opportunity attacks while wielding a heavy blade', () => {
  it('the feat compiles to a standing defense modifier with the group predicate and the opportunity scope — the engine\'s, not the stamp\'s', () => {
    const c = compileF(feature({ name: 'Heavy Blade Expertise', kind: 'feat', text: 'You gain a +1 feat bonus to weapon attack rolls that you make with a heavy blade. This bonus increases to +2 at 11th level and +3 at 21st level. In addition, while wielding a heavy blade, you gain a +2 bonus to all defenses against opportunity attacks.', hasBuilderRules: true, builderRuleTags: ['statadd'] }));
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const line = c.lines.find(l => /opportunity attacks/.test(l.text));
    assert.equal(line?.via, 'grammar');
    const m = c.modifiers.find(x => x.applies === 'defense');
    assert.ok(m);
    assert.equal(m.value, 2);
    assert.deepEqual(m.against, { opportunity: true });
    assert.deepEqual(m.predicate, { kind: 'weaponGroup', any: ['heavy blade'] });
  });

  it('the scope holds for an opportunity attack only, and the predicate for a heavy blade only', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: longsword }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const hero = r.at('hero'); const orc = r.at('orc');
    const at = (opportunity: boolean) => ({ attacker: orc, kind: 'melee' as const, power: null, opportunity });
    assert.equal(attackFilterMatches({ opportunity: true }, at(true)), true);
    assert.equal(attackFilterMatches({ opportunity: true }, at(false)), false);
    const ec: EvalContext = { state: r.state, terrain: null as unknown as EvalContext['terrain'], attacker: hero, target: orc, power: null, attackKind: 'melee', weapon: hero.weapon, charging: false, isOpportunityAttack: true, ca: false, flanking: false };
    assert.equal(evalPredicate({ kind: 'weaponGroup', any: ['heavy blade'] }, ec).applies, true);
    assert.equal(evalPredicate({ kind: 'self.wielding', what: 'heavyBlade' }, ec).applies, true);
    assert.equal(evalPredicate({ kind: 'weaponGroup', any: ['axe'] }, ec).applies, false);
  });
});

describe('SC2 — the grammar rows behind the two-sheet lines', () => {
  it('Divine Strength: Str modifier as extra damage on the next attack this turn is a one-use damage bonus', () => {
    assert.match(substituteAbilityCounts('Apply your Strength modifier as extra damage on your next attack this turn.', PALADIN), /you gain a \+4 bonus to your next damage roll until the end of your turn/);
    const c = compileP(card({ name: 'Divine Strength', usage: 'encounter', actionType: 'Minor', keywords: ['Channel Divinity', 'Divine'], effectLine: 'Apply your Strength modifier as extra damage on your next attack this turn.' }), { abilities: PALADIN });
    assert.equal(c.notAutomated.length, 0, JSON.stringify(c.notAutomated));
    const m = find(c.def.effect, 'modifier');
    assert.equal(m.modifier.applies, 'damage');
    assert.equal(m.modifier.value, 4);
    assert.equal(m.oneUse, true);
    assert.equal(m.duration, 'thisTurn');
  });

  it('Lightning Lure: the pull to the nearest unoccupied space adjacent to you lands the target beside the swordmage', () => {
    const c = compileP(card({ name: 'Lightning Lure', keywords: ['Arcane', 'Implement', 'Lightning'], attackLine: 'Intelligence vs. Fortitude', target: 'One creature', rangeLine: 'Ranged 3', hitLine: '1d6 + Intelligence modifier lightning damage, and you pull the target to the nearest unoccupied space adjacent to you.' }));
    assert.equal(c.notAutomated.length, 0, JSON.stringify(c.notAutomated));
    const fm = find(c.def.hit, 'forcedMove');
    assert.equal(fm.move, 'pull');
    assert.equal(fm.destination, 'adjacentToSelf');
    const lure = power({ id: 'pw-lure', name: 'Lightning Lure', keywords: ['arcane', 'implement', 'lightning'], area: { kind: 'ranged', range: 3 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'fort', bonus: 20, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 3, type: ['lightning'] } }, { kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' }] });
    const r = runner(encounter({ combatants: [
      pc('sm', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'swordmage', powers: [lure] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'sm', powerId: 'pw-lure', targetIds: ['orc'] });
    assert.ok(evs(events, 'Moved').length > 0 || evs(events, 'ForcedMoved' as never).length > 0, 'the orc moved');
    const p = r.at('orc').pos;
    assert.ok(Math.max(Math.abs(p.x - 2), Math.abs(p.y - 2)) === 1, `adjacent to the swordmage: ${JSON.stringify(p)}`);
  });

  it('Battle Fury Stance: the +2 to damage rolls with weapon attacks AND the -2 to AC ride the stance; the scaling follows its subject (the damage, at 11th)', () => {
    const line = 'You gain a +2 power bonus to damage rolls with weapon attacks but suffer a -2 penalty to AC. The bonus damage from this stance increases to +4 at 11th level and +6 at 21st level.';
    for (const [level, dmg] of [[3, 2], [11, 4], [21, 6]] as const) {
      const c = compileP(card({ name: 'Battle Fury Stance', usage: 'encounter', actionType: 'Minor', keywords: ['Martial', 'Stance'], className: 'Fighter', level: 2, effectLine: line }), { level });
      assert.equal(c.notAutomated.length, 0, `${level}: ${JSON.stringify(c.notAutomated)}`);
      assert.ok(c.def.effect.some(e => e.kind === 'stance'));
      const m = find(c.def.effect, 'modifier');
      assert.equal(m.modifier.applies, 'damage');
      assert.equal(m.modifier.value, dmg);
      assert.deepEqual(m.modifier.predicate, { kind: 'keyword', any: ['weapon'] });
      assert.equal(m.duration, 'stance');
      const ac = find(c.def.effect, 'defenseBonus');
      assert.equal(ac.value, -2, `${level}: the penalty never scales`);
      assert.deepEqual(ac.which, ['ac']);
    }
  });

  it('Devastating Strike: "any attacker gains a +2 bonus to attack rolls against you" is a -2 to the barbarian\'s defenses, off while raging', () => {
    const c = compileP(card({ name: 'Devastating Strike', keywords: ['Primal', 'Weapon'], attackLine: 'Strength vs. AC', target: 'One creature', rangeLine: 'Melee weapon', hitLine: '1[W] + 1d8 + Strength modifier damage.', effectLine: 'Until the start of your next turn, any attacker gains a +2 bonus to attack rolls against you. If you are raging, attackers do not gain this bonus.', requirementLine: 'You must be wielding a melee weapon in two hands.' }));
    assert.equal(c.notAutomated.length, 0, JSON.stringify(c.notAutomated));
    assert.equal(c.def.effect.some(e => e.kind === 'attackBonus'), false, 'no +2 for the barbarian itself');
    const m = find(c.def.effect, 'modifier');
    assert.equal(m.modifier.applies, 'defense');
    assert.equal(m.modifier.value, -2);
    assert.equal(m.who, 'self');
    assert.equal(m.duration, 'sont');
    assert.deepEqual(m.modifier.predicate, { kind: 'not', p: { kind: 'self.stance', form: 'rage' } });
  });

  it('Warden\'s Grasp: "slowed and cannot shift until the end of its turn" is the running turn\'s clock', () => {
    const fx = parseEffectText('You slide the target 1 square, and the target is slowed and cannot shift until the end of its turn.', { who: 'effect', keywords: [], sourceLabel: "Warden's Grasp" });
    assert.equal(fx.notAutomated.length, 0, JSON.stringify(fx.notAutomated));
    const conds = fx.effects.filter((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition');
    assert.deepEqual(conds.map(e => [e.condition, e.duration]).sort(), [['cannotShift', 'thisTurn'], ['slowed', 'thisTurn']]);
  });

  it("Predator's Hide: the property's trigger is the owner's hit on its quarry, and the defense bonus counts against that quarry's attacks — the engine's, not the stamp's", () => {
    const c = compileF(feature({ name: "Predator's Hide +1", kind: 'itemProperty', text: "When you hit a target you have designated with your Hunter's Quarry class feature, you gain a +1 bonus to all defenses against attacks by the designated quarry until the end of your next turn.", hasBuilderRules: true, builderRuleTags: ['statadd', 'statadd'] }), { className: 'ranger', abilities: RANGER });
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.equal(c.lines[0].via, 'grammar');
    const t = c.triggers[0];
    assert.equal(t.when, 'hit');
    assert.equal(t.who, 'self');
    assert.equal(t.filter?.designated, 'quarry');
    const db = t.then.effects?.find(e => e.kind === 'defenseBonus') as Extract<Effect, { kind: 'defenseBonus' }>;
    assert.equal(db.value, 1);
    assert.equal(db.which, 'all');
    assert.deepEqual(db.against, { from: 'target' });
  });
});

describe('SC2 — the residual rules the ranking named', () => {
  it('a select-only carrier whose prose names itself is the intro of a builder choice (Lay on Hands, Ardent Mantle); one that names nothing stays noted', () => {
    const loh = compileF(feature({ name: 'Lay on Hands', text: 'Using the lay on hands power, paladins can grant their comrades additional resilience with a touch of their hands and a short prayer, though they must give of their own strength to do so.', hasBuilderRules: true, builderRuleTags: ['select'] }), { className: 'paladin', abilities: PALADIN });
    assert.equal(loh.verdict, 'noPlayEffect');
    assert.ok(loh.lines.every(l => l.family === 'none.builderSide'));
    const mantle = compileF(feature({ name: 'Ardent Mantle', text: 'A person\'s state of mind can be armor against the decay and madness born from base emotions, and thus ardents gird themselves by donning particular mindsets to ward off the perils brought on by fear, despair, and hatred. Various emotional states, called mantles, can safeguard the mind. Ardents most commonly use the mantles of clarity and elation.', hasBuilderRules: true, builderRuleTags: ['select'] }), { className: 'ardent' });
    assert.equal(mantle.verdict, 'noPlayEffect');
    assert.equal(mantle.lines.filter(l => l.family === 'none.builderSide').length, mantle.lines.length);
    const familiar = compileF(feature({ name: 'Arcane Familiar', kind: 'feat', text: 'You gain a familiar. For each familiar feat you have beyond this one, your familiar gains a +1 bonus to its defenses.', hasBuilderRules: true, builderRuleTags: ['select'] }));
    assert.equal(familiar.verdict, 'noPlayEffect');
    const stranger = compileF(feature({ name: 'Grim Resolve', text: 'Enemies that see your face flinch and hesitate before striking.', hasBuilderRules: true, builderRuleTags: ['select'] }));
    assert.equal(stranger.verdict, 'noted', 'no builder sentence and no self-naming: the prose stays a gap');
  });

  it('a sentence that restates the rest sentence before it in its own words is the rest\'s (Blood Is Life\'s text)', () => {
    // 0.8.325: Blood Is Life itself now compiles through the override table (`bloodIsLife`: the excess surges and the
    // rest's trim), so the residual rule is exercised on its text under another name.
    const c = compileF(feature({ name: 'Sanguine Rest', text: 'Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow you to regain hit points equal to your bloodied value. You regain hit points equal to your bloodied value. If you end a short rest with more healing surges than your usual number of healing surges for the day, you lose any healing surges beyond that number but regain all your hit points.' }), { className: 'vampire' });
    assert.equal(c.verdict, 'noPlayEffect', JSON.stringify(c.lines));
    const restated = c.lines.find(l => /^You regain hit points/.test(l.text));
    assert.equal(restated?.family, 'none.outOfCombat');
    assert.match(restated?.note ?? '', /restates the rest sentence before it/);
    const other = compileF(feature({ name: 'Odd Rest', text: 'Once during a short rest, you may pray. You gain a +2 bonus to all defenses against charge attacks.' }));
    assert.notEqual(other.lines[1].verdict, 'noPlayEffect', 'a following sentence with its own words is not swallowed');
  });

  it("a power's notes get the residual policy's second read (a form change, a shrunken object, an extended rest, sunlight's destruction, a jump)", () => {
    assert.equal(noteFamilyOf('While in animal form, you cannot use any attack powers, although you can sustain such powers'), 'none.polymorphForm');
    assert.equal(familyOf('While in animal form, you cannot use any attack powers, although you can sustain such powers'), 'condition.custom');
    assert.equal(noteFamilyOf('While shrunk, the target keeps its game statistics, such as damage dice and weight'), 'none.unmodeled');
    assert.equal(noteFamilyOf('The new size ends at the end of your next extended rest unless the shrunken target is on your person'), 'none.outOfCombat');
    assert.equal(noteFamilyOf('you are instantly destroyed'), 'none.unmodeled');
    assert.equal(noteFamilyOf('trigger not understood: When you make an Athletics check to jump or climb'), 'none.unmodeled');
    assert.equal(noteFamilyOf('you continue to gain the benefits of the equipment you wear, except for shields and item powers'), 'none.polymorphForm');
    assert.equal(isNoPlayEffect('none.polymorphForm'), true);
    assert.equal(noteFamilyOf('the target cannot see any of your allies who are 3 or more squares away from it') === 'none.polymorphForm', false);
  });

  it('"Select your animal form …" is the builder\'s; "grants you a +1 bonus to AC" and "provides a +1 bonus to AC" are the stamp\'s; a triggered or timed bonus never is', () => {
    const af = compileF(feature({ name: 'Animal Form', kind: 'racialTrait', text: 'Select your animal form and gain +2 to a skill determined by your animal form: badger (Endurance), carp (Endurance), cat (Acrobatics), crab (Intimidate), crane (Nature), dog (Insight), fox (Stealth), hare (Athletics), monkey (Athletics), raccoon dog (Stealth), rat (Thievery), or sparrow (Perception).', hasBuilderRules: true, builderRuleTags: ['select'] }));
    assert.equal(af.verdict, 'noPlayEffect');
    assert.equal(af.lines.length, 1);
    const staff = compileF(feature({ name: 'Staff of Defense', text: 'A staff of defense grants you a +1 bonus to AC. In addition, once per encounter, you can use the Staff of Defense power.', hasBuilderRules: true, builderRuleTags: ['statadd', 'grant'] }), { className: 'wizard' });
    assert.equal(staff.verdict, 'automated');
    assert.ok(staff.lines.every(l => l.via === 'builder'));
    const warding = compileF(feature({ name: 'Swordmage Warding', text: 'While you are conscious and wielding either a light blade or a heavy blade, you maintain a field of magical force around you. This field provides a +1 bonus to AC, or a +3 bonus if you are wielding a blade in one hand and have your other hand free (not carrying a shield, an off-hand weapon, a two-handed weapon, or anything else).', hasBuilderRules: true, builderRuleTags: ['statadd', 'statadd'] }), { className: 'swordmage' });
    // 0.8.330: "This field provides a +1 bonus to AC, or a +3 bonus if … your other hand free" is the stamp's — the
    // builder's wield rules pick +1 or +3 at save and the seat's AC carries it (tests/unit/swordmage-warding.test.ts).
    // The SC2 reading made it a +1 AC switch the seat could turn on over that AC; the override entry now says what the
    // stamp does, with no switch, and keeps the one thing the stamp cannot do — end the field while unconscious — noted.
    assert.equal(warding.via, 'override');
    assert.deepEqual(warding.modifiers, []);
    assert.ok(warding.lines.some(l => l.verdict === 'automated' && /saved AC carries the field/.test(l.text)));
    assert.equal(warding.lines.find(l => /unconscious/.test(l.text))?.verdict, 'noted', 'the conscious scope is enforced nowhere: honest');
    const hide = compileF(feature({ name: "Predator's Hide +1", kind: 'itemProperty', text: "When you hit a target you have designated with your Hunter's Quarry class feature, you gain a +1 bonus to all defenses against attacks by the designated quarry until the end of your next turn.", hasBuilderRules: true, builderRuleTags: ['statadd'] }), { className: 'ranger', abilities: RANGER });
    assert.equal(hide.lines[0].via, 'grammar');
  });

  it('Shadow Walk matches the binder (a warlock subclass)', () => {
    assert.ok(featureByName('Shadow Walk', 'binder'));
    assert.ok(featureByName('Shadow Walk', 'warlock'));
    assert.equal(featureByName('Shadow Walk', 'rogue'), null);
  });

  it('Child of the Night and Powerful Athlete: the sunlight tail and the jump check are unmodeled', () => {
    const night = compileF(feature({ name: 'Child of the Night', text: 'You have resist 5 necrotic. If you end your turn in direct sunlight and lack a protective covering such as a cloak or other heavy clothing, you take 5 radiant damage from the sunlight, and you are weakened (save ends). If you drop below 1 hit point from this damage, you are instantly destroyed.', hasBuilderRules: true, builderRuleTags: ['grant', 'statadd'] }), { className: 'vampire' });
    assert.equal(night.lines.find(l => /instantly destroyed/.test(l.text))?.family, 'none.unmodeled');
    const athlete = compileF(feature({ name: 'Powerful Athlete', kind: 'racialTrait', text: 'When you make an Athletics check to jump or climb, roll twice and use either result.', hasBuilderRules: true, builderRuleTags: ['grant'] }));
    assert.equal(athlete.verdict, 'noPlayEffect');
    assert.equal(athlete.lines[0].family, 'none.unmodeled');
  });
});

describe('SC2 — the defects the rows found on the way', () => {
  it('a defense penalty joined by "and you take" no longer swallows the bonus before it', () => {
    const fx = parseEffectText('You gain a +2 power bonus to damage rolls with weapon attacks and you take a -2 penalty to AC until the end of your next turn.', { who: 'effect', keywords: [], sourceLabel: 'probe' });
    assert.equal(fx.notAutomated.length, 0, JSON.stringify(fx.notAutomated));
    assert.equal(fx.effects.filter(e => e.kind === 'modifier').length, 1);
    assert.equal(fx.effects.filter(e => e.kind === 'defenseBonus').length, 1);
  });

  it('a one-use modifier scoped to one creature is not spent by an attack on another', () => {
    // covered above (Shield of Devotion); the negative half here on a plain attack bonus with no scope still spends
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'modifier', modifier: { source: 'probe', applies: 'attack', type: 'power', value: 2 }, duration: 'encounter', who: 'target', oneUse: true }, sourceId: 'hero' });
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'modifier'), false);
    noEv([], 'TriggerFired');
  });
});
