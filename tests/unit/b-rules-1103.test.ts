/**
 * 0.8.349 lane B-RULES — roles, proficiencies, Dilettante, coin weight.
 *
 *   PgKT7q2vypFXucd6Ufid  a multiclass feat confers its class's ROLE for role prerequisites
 *
 * Run: node --import tsx --test tests/unit/b-rules-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../../packages/shared/src/interpreter/context.js';
import { evaluatePrereqs } from '../../packages/shared/src/interpreter/prereqs.js';
import { checkFeatEligibility, foldMulticlassRoles, foldMulticlassPowerSources, setClassFeatureIdsForTest } from '../../packages/server/src/services/builder.ts';

type Any = any;

// ── 1. multiclass role (PSG Multiclass and Hybrid FAQ) ───────────────────

const ROLES = new Map([['cleric', 'Leader'], ['fighter', 'Defender'], ['rogue', 'Striker'], ['wizard', 'Controller']]);

test('multiclass role: a Fighter with Initiate of the Faith (Multiclass Cleric) meets "leader role"', () => {
  const ctx = foldMulticlassRoles(
    { level: 11, className: 'Fighter', classRole: 'Defender', raceName: 'Warforged', multiclassTargets: ['Cleric'] } as Any, ROLES);
  assert.equal(ctx?.classRole, 'Defender,Leader');
  // Warforged Lifeseeker (ID_FMP_PARAGON_PATH_132): "Warforged, leader role"
  const path = checkFeatEligibility('Warforged, leader role', null, 11, ctx);
  assert.equal(path.eligible, true, path.note);
  // Spirit of Hestavar (ID_FMP_FEAT_3021): printPrereqs "Leader role, must worship Erathis" — the role clause only.
  const feat = checkFeatEligibility('leader role', 'Heroic', 1, { ...ctx, level: 1 } as Any);
  assert.equal(feat.eligible, true, feat.note);
});

test('multiclass role: without the multiclass feat the Fighter is still refused', () => {
  const ctx = foldMulticlassRoles(
    { level: 11, className: 'Fighter', classRole: 'Defender', raceName: 'Warforged', multiclassTargets: [] } as Any, ROLES);
  assert.equal(ctx?.classRole, 'Defender');
  const r = checkFeatEligibility('Warforged, leader role', null, 11, ctx);
  assert.equal(r.eligible, false);
});

test('multiclass role: no base role sent stays as sent (the clause stays unchecked, never a confident verdict)', () => {
  const ctx = foldMulticlassRoles({ level: 11, multiclassTargets: ['Cleric'] } as Any, ROLES);
  assert.equal(ctx?.classRole, undefined);
});

test('multiclass role: the power-source fold and the role fold compose (both widen)', () => {
  const SOURCES = new Map([['cleric', 'Divine']]);
  const ctx = foldMulticlassRoles(foldMulticlassPowerSources(
    { level: 11, classPowerSource: 'Martial', classRole: 'Defender', multiclassTargets: ['Cleric'] } as Any, SOURCES), ROLES);
  assert.equal(ctx?.classPowerSource, 'Martial,Divine');
  assert.equal(ctx?.classRole, 'Defender,Leader');
  // a repeat role is not duplicated
  const same = foldMulticlassRoles({ level: 1, classRole: 'Defender', multiclassTargets: ['Fighter'] } as Any, ROLES);
  assert.equal(same?.classRole, 'Defender');
});

test('shared prereqs: ctx.multiclassRoles meets the role clause', () => {
  const c = createContext(11);
  c.grantedNames.add('Defender');
  assert.equal(evaluatePrereqs('Leader role', c).eligible, false);
  c.multiclassRoles = new Set(['Leader']);
  const r = evaluatePrereqs('Warforged, leader role', c);
  assert.equal(r.clauses.find(x => /leader role/i.test(x.text))!.met, true);
});

// ── 4. Heavy Shield Proficiency sees a feat-granted light shield proficiency ──

test('proficiency split: shield proficiencies go with armor (gPTwE3LqaW1sVqM0PUaw)', async () => {
  const { splitProficiencies } = await import('../../packages/client/src/composables/useEligibilityParams.ts');
  // A wizard who took Shield Proficiency: Light (ID_FMP_FEAT_162 grants ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT))
  const profs = ['Armor Proficiency (Cloth)', 'Shield Proficiency (Light)', 'Weapon Proficiency (Dagger)', 'Implement Proficiency (Orb)', 'Simple Melee'];
  const split = splitProficiencies(profs);
  assert.deepEqual(split.armor, ['Armor Proficiency (Cloth)', 'Shield Proficiency (Light)']);
  assert.deepEqual(split.weapon, ['Weapon Proficiency (Dagger)']);
  assert.deepEqual(split.implement, ['Implement Proficiency (Orb)']);
  // Shield Proficiency: Heavy (ID_FMP_FEAT_161) prereqs "Str 15, proficiency with light shields"
  const ok = checkFeatEligibility('Str 15, proficiency with light shields', 'Heroic', 1,
    { level: 1, abilities: { Str: 15, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 }, armorProficiencies: split.armor, weaponProficiencies: split.weapon } as Any);
  assert.equal(ok.eligible, true, ok.note);
  const without = splitProficiencies(['Armor Proficiency (Cloth)']);
  const no = checkFeatEligibility('Str 15, proficiency with light shields', 'Heroic', 1,
    { level: 1, abilities: { Str: 15, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 }, armorProficiencies: without.armor } as Any);
  assert.equal(no.eligible, false);
});

// ── raw class-feature ids in a prerequisite (from the data lane, after migration 088) ──

test('raw class-feature id: resolved to the feature and checked against the class features, ! form too', async () => {
  setClassFeatureIdsForTest([['ID_FMP_CLASS_FEATURE_395', "Healer's Lore"]]);
  const cleric = { level: 1, className: 'Cleric', classFeatureNames: ["Healer's Lore", 'Channel Divinity'], selectedFeatNames: [] } as Any;
  const fighter = { level: 1, className: 'Fighter', classFeatureNames: ['Combat Challenge'], selectedFeatNames: [] } as Any;
  const yes = checkFeatEligibility('ID_FMP_CLASS_FEATURE_395', 'Heroic', 1, cleric);
  assert.equal(yes.eligible, true, yes.note);
  assert.equal(yes.confidence, 'full', yes.note);
  const no = checkFeatEligibility('ID_FMP_CLASS_FEATURE_395', 'Heroic', 1, fighter);
  assert.equal(no.eligible, false);
  assert.match(no.note, /Healer's Lore/);
  // exclusion form
  assert.equal(checkFeatEligibility("!ID_FMP_CLASS_FEATURE_395", 'Heroic', 1, cleric).eligible, false);
  assert.equal(checkFeatEligibility("!ID_FMP_CLASS_FEATURE_395", 'Heroic', 1, fighter).eligible, true);
  // an id the reader cannot resolve is never guessed as a feat name ("May require: ID_…")
  const unknown = checkFeatEligibility('ID_FMP_CLASS_FEATURE_999999', 'Heroic', 1, fighter);
  assert.equal(unknown.eligible, true, unknown.note);
  assert.equal(unknown.confidence, 'partial');
});

// ── 5. Twin Strike with a bow (PstQkdRzTJiZsDGhe4fF) ──

test('Twin Strike: the sheet icon reads the engine predicate — a bow, or two melee weapons', async () => {
  const { checkRequirement } = await import('../../packages/client/src/utils/requirementCheck.ts');
  const { requirementPredicate } = await import('../../packages/shared/src/combat/compilePcPower.ts');
  // Twin Strike (4b6ce218-94be-4509-b83b-26e3397091e0) prints exactly this Requirement:
  const REQ = 'You must be wielding two melee weapons or a ranged weapon.';
  assert.equal(requirementPredicate(REQ)?.kind, 'or');
  const longbow = { name: 'Longbow', equippedSlot: 'mainHand', weaponGroup: 'Bow', handsRequired: 'Two-Handed' };
  const crossbow = { name: 'Crossbow', equippedSlot: 'mainHand', weaponGroup: 'Crossbow', handsRequired: 'Two-Handed' };
  const longsword = { name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed' };
  const shortSword = { name: 'Short sword', equippedSlot: 'offHand', weaponGroup: 'Light Blade', handsRequired: 'One-Handed' };
  const shield = { name: 'Light Shield', equippedSlot: 'shield', shieldBonus: 1 };
  assert.equal(checkRequirement(REQ, [longbow]), 'met', 'a bow');
  assert.equal(checkRequirement(REQ, [crossbow]), 'met', 'a crossbow');
  assert.equal(checkRequirement(REQ, [longsword, shortSword]), 'met', 'two melee weapons');
  assert.equal(checkRequirement(REQ, [longsword, shield]), 'unmet', 'one melee weapon and a shield');
  assert.equal(checkRequirement(REQ, [longsword]), 'unmet', 'one melee weapon');
});

// ── 6. Dilettante (qewUw6Zj0nWbsbU5zYrm) ──

test('Dilettante: the pick is Encounter; Versatile Master makes it At-Will again whatever the order read', async () => {
  const { selectScopedPowerUsages, selectScopedAbilityAlternatives } = await import('../../packages/shared/src/rules/selectPowerUsage.ts');
  // Rule nodes as prod serves them (2026-11-03).
  const DILETTANTE = { internalId: 'ID_FMP_RACIAL_TRAIT_643', rules: [
    { tag: 'select', attrs: { name: 'Dilettante', type: 'Power', number: '1', Category: '$$NOT_CLASS,at-will,1' } },
    { tag: 'modify', attrs: { Field: 'Power Usage', value: 'Encounter', select: 'Dilettante' } },
  ] };
  const VERSATILE_MASTER = { internalId: 'ID_FMP_FEAT_1082', rules: [
    { tag: 'modify', attrs: { Field: 'Power Usage', value: 'At-Will', select: 'Dilettante' } },
  ] };
  const ADEPT = { internalId: 'ID_FMP_FEAT_2871', rules: [
    { tag: 'textstring', attrs: { name: 'dilettante:key ability', value: 'Con,Wis,Cha' } },
  ] };
  const rc = { 'Power:ID_FMP_RACIAL_TRAIT_643': 'ID_FMP_POWER_7406' };
  assert.equal(selectScopedPowerUsages([DILETTANTE], rc).get('ID_FMP_POWER_7406')?.usage, 'Encounter');
  assert.equal(selectScopedPowerUsages([DILETTANTE, VERSATILE_MASTER], rc).get('ID_FMP_POWER_7406')?.usage, 'At-Will');
  assert.equal(selectScopedPowerUsages([VERSATILE_MASTER, DILETTANTE], rc).get('ID_FMP_POWER_7406')?.usage, 'At-Will');
  assert.equal(selectScopedPowerUsages([DILETTANTE], {}).size, 0, 'no pick yet: nothing');
  assert.deepEqual(selectScopedAbilityAlternatives([DILETTANTE, ADEPT], rc).get('ID_FMP_POWER_7406')?.abilities, ['Constitution', 'Wisdom', 'Charisma']);
  assert.equal(selectScopedAbilityAlternatives([ADEPT], rc).size, 0, 'without the trait there is no Dilettante pick to scope');
});

test('Adept Dilettante: the printed ability widens on the Attack and Hit lines; usage folds', async () => {
  const { applyPowerFieldModifications } = await import('../../packages/shared/src/combat/compilePcPower.ts');
  const out = applyPowerFieldModifications(
    { Attack: 'Intelligence vs. Fortitude', Hit: 'Intelligence modifier cold damage.', 'Power Usage': 'At-Will', Effect: 'Increase damage to twice Intelligence modifier at 21st level.' },
    [{ field: 'Power Usage', value: 'Encounter', usageOverride: true, source: 't' }, { field: 'Ability', abilityAlternatives: ['Constitution', 'Wisdom', 'Charisma'], source: 't' }]);
  assert.equal(out.Attack, 'Intelligence or Constitution or Wisdom or Charisma vs. Fortitude');
  assert.equal(out.Hit, 'Intelligence or Constitution or Wisdom or Charisma modifier cold damage.');
  assert.equal(out['Power Usage'], 'Encounter');
  // A plain replacement value without the flag is still left to its reader (no silent rewrite).
  const plain = applyPowerFieldModifications({ 'Power Usage': 'At-Will' }, [{ field: 'Power Usage', value: 'Daily', source: 't' }]);
  assert.equal(plain['Power Usage'], 'At-Will');
  // An inline bonus before "vs." keeps the widening ("Charisma +2 vs. Reflex")
  const inline = applyPowerFieldModifications({ Attack: 'Strength +2 vs. AC' }, [{ field: 'Ability', abilityAlternatives: ['Wisdom'], source: 't' }]);
  assert.equal(inline.Attack, 'Strength or Wisdom +2 vs. AC');
});

// ── 7. Coin weight (#4e-discussion) ──

test('coins: fifty to the pound, astral diamonds 500 to the pound; loads Str x10 / x20 (RC p.263, PHB p.222)', async () => {
  const { coinWeight, purseWeight, carryingCapacity } = await import('../../packages/client/src/utils/inventory.ts');
  assert.equal(coinWeight({ gp: 100 }), 2);
  assert.equal(coinWeight({ ad: 500 }), 1, 'diamonds weigh something');
  assert.deepEqual(carryingCapacity(16), { normal: 160, heavy: 320, drag: 800 });
  // 0.8.351 (B-RULES2, decision 12 — RAW): the "gold weighed as platinum" reading of 0.8.349 is reverted; every coin
  // weighs the same. The relief for a heavy purse is the stash (tests/unit/b-rules2-1105-coins.test.ts).
  assert.equal(purseWeight({ gp: 32000, sp: 0, cp: 0, pp: 0, ad: 0 }), 640);
  assert.equal(purseWeight({ gp: 150, sp: 5, cp: 5, pp: 2, ad: 0 }), (150 + 5 + 5 + 2) / 50);
  assert.equal(purseWeight({ gp: 99 }), 99 / 50);
});

// ── 8a. Implement Expertise's "<group> implement" picks (owed since 0.8.331) ──

test('Implement Expertise (Light Blade): "Light Blade implement group:attack" reaches an implement power through a dagger', async () => {
  const { bucketApplies } = await import('../../packages/shared/src/powerMath.ts');
  const { exportAttackRiders } = await import('../../packages/shared/src/rules/attackRiders.ts');
  const dagger = { name: 'Dagger', baseName: 'Dagger', groups: ['light blade'], isImplement: true, implementTypes: ['dagger'], proficiencyBonus: 3, proficient: true, damageDice: '1d4', enhancement: 0 } as Any;
  const implementPower = { keywords: ['arcane', 'implement'], attackType: 'ranged', attackLine: 'Charisma vs. Reflex', hitLine: null } as Any;
  const weaponPower = { keywords: ['weapon'], attackType: 'melee', attackLine: 'Strength vs. AC', hitLine: null } as Any;
  const cond = ['Light Blade implement group'];
  assert.equal(bucketApplies(cond, implementPower, dagger), true);
  assert.equal(bucketApplies(cond, weaponPower, { ...dagger, isImplement: false }), false, 'a weapon attack is not an implement attack');
  assert.equal(bucketApplies(cond, implementPower, { ...dagger, groups: ['heavy blade'] }), false, 'another group');
  // The save stamp carries it for the table and the delve.
  const riders = exportAttackRiders(new Map([['Light Blade implement group:attack', [{ value: 1, type: 'feat', source: 'Implement Expertise (Light Blade) (Feat)', conditional: null }]]]) as Any,
    null, { groups: ['light blade'], name: 'dagger', handsRequired: 'One-handed', properties: [], implementTypes: [], isImplement: true, weaponCategory: null } as Any);
  assert.equal(riders.length, 1, JSON.stringify(riders));
  assert.equal(riders[0].requires, 'implement');
});

// ── 8b. A feat bonus tied to one weapon follows a swap (owed since 0.8.319) ──

test('Weapon Expertise (Bow) saved with the longsword out: stamped unheld, pays after a swap to the bow only', async () => {
  const { exportAttackRiders, riderApplies } = await import('../../packages/shared/src/rules/attackRiders.ts');
  const buckets = new Map([['weapon,bow group:attack', [{ value: 1, type: 'feat', source: 'Weapon Expertise (Bow) (Feat)', conditional: null }]]]);
  const longsword = { groups: ['heavy blade'], name: 'longsword', handsRequired: 'One-handed', properties: [], implementTypes: [], isImplement: false, weaponCategory: null };
  const riders = exportAttackRiders(buckets as Any, longsword as Any, null);
  assert.equal(riders.length, 1, JSON.stringify(riders));
  assert.equal(riders[0].uh, 1);
  const card = (groups: string[] | null) => ({ keywords: ['weapon'], attackType: 'ranged', usage: 'at-will', className: 'ranger', name: 'twin strike', defense: 'ac', hitLine: null, weaponGroups: groups, implementTypes: null });
  assert.equal(riderApplies(riders[0], card(['bow'])), true, 'the bow in hand');
  assert.equal(riderApplies(riders[0], card(['heavy blade'])), false, 'the longsword in hand');
  assert.equal(riderApplies(riders[0], card(null)), false, 'unknown hand: off');
  // Held at save: stamped as before, no unheld flag.
  const bow = { ...longsword, groups: ['bow'], name: 'longbow', handsRequired: 'Two-handed' };
  const held = exportAttackRiders(buckets as Any, bow as Any, null);
  assert.equal(held.length, 1);
  assert.equal(held[0].uh, undefined);
});
