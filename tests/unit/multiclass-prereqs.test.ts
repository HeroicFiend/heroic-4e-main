/**
 * Class-specific multiclass-feat prerequisites — "Any multiclass sorcerer
 * feat" (Sorcerous Power) fail-closed before and the hide-ineligible
 * default buried the feat entirely (a user's level-30 sweep).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, extractMulticlassTarget } from '../../packages/server/src/services/builder.ts';

const PREREQ = 'Any multiclass sorcerer feat, paragon multiclassing as a sorcerer';

test('with a sorcerer multiclass feat taken: eligible', () => {
  const r = checkFeatEligibility(PREREQ, null, 10, { multiclassTargets: ['Sorcerer'] } as any);
  assert.equal(r.eligible, true);
});

test('with a different multiclass: ineligible with a clear note', () => {
  const r = checkFeatEligibility(PREREQ, null, 10, { multiclassTargets: ['Wizard'] } as any);
  assert.equal(r.eligible, false);
  assert.match(r.note ?? '', /multiclass sorcerer/i);
});

test('with no multiclass at all: ineligible', () => {
  const r = checkFeatEligibility(PREREQ, null, 10, { multiclassTargets: [] } as any);
  assert.equal(r.eligible, false);
});

test('the "paragon multiclassing as a sorcerer" alternative never blocks on its own', () => {
  const r = checkFeatEligibility(PREREQ, null, 12, { multiclassTargets: ['Sorcerer'] } as any);
  assert.equal(r.eligible, true, `expected eligible, note: ${r.note}`);
});

test('"Any class-specific multiclass feat" (Acolyte Power): met by any multiclass, blocked by none', () => {
  const P = 'Any class-specific multiclass feat, 8th level';
  const ok = checkFeatEligibility(P, null, 8, { multiclassTargets: ['Vampire'] } as any);
  assert.equal(ok.eligible, true, `note: ${ok.note}`);
  const no = checkFeatEligibility(P, null, 8, { multiclassTargets: [] } as any);
  assert.equal(no.eligible, false);
  assert.match(no.note ?? '', /class-specific multiclass/i);
});

test('Oxford-comma OR lists: Emergent Primordial passes via elemental origin alone (a user\'s Genasi)', () => {
  const P = '21st level; elemental origin, Born of the Elements feat, or any elemental power';
  const viaOrigin = checkFeatEligibility(P, null, 21, {
    racialTraitNames: ['Elemental Origins', 'Elemental Manifestation'],
    selectedFeatNames: ['Toughness'],
  } as any);
  assert.equal(viaOrigin.eligible, true, `note: ${viaOrigin.note}`);
  const viaFeat = checkFeatEligibility(P, null, 21, {
    racialTraitNames: ['Bold'], selectedFeatNames: ['Born of the Elements'],
  } as any);
  assert.equal(viaFeat.eligible, true, `note: ${viaFeat.note}`);
  // Neither origin nor feat: the "any elemental power" alternative is
  // uncheckable, so the group degrades to advisory rather than blocking.
  const neither = checkFeatEligibility(P, null, 21, {
    racialTraitNames: ['Bold'], selectedFeatNames: ['Toughness'],
  } as any);
  assert.equal(neither.eligible, true);
  assert.equal(neither.confidence, 'partial');
});

test('comma-AND sections still work (Str 13, Cha 13 regression guard)', () => {
  const met = checkFeatEligibility('Str 13, Cha 13', null, 1, { abilities: { Str: 14, Cha: 14 } } as any);
  assert.equal(met.eligible, true);
  const unmet = checkFeatEligibility('Str 13, Cha 13', null, 1, { abilities: { Str: 14, Cha: 10 } } as any);
  assert.equal(unmet.eligible, false);
});

test('power-swap feats are NOT one-multiclass-rule targets ("Already multiclassing into Vampire")', () => {
  // Acolyte/Novice/Adept Power are categorized by the power type they swap
  // (UTILITY/ENCOUNTER/DAILY), not a class — they must not conflict with the
  // character's real multiclass.
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_UTILITY', 'ID_INTERNAL_CATEGORY_MULTICLASS']), undefined);
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_ENCOUNTER', 'ID_INTERNAL_CATEGORY_MULTICLASS']), undefined);
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_DAILY', 'ID_INTERNAL_CATEGORY_MULTICLASS']), undefined);
  // Real class categories still extract (and still conflict).
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_SORCERER', 'ID_INTERNAL_CATEGORY_MULTICLASS']), 'Sorcerer');
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_VAMPIRE']), 'Vampire');
  assert.equal(extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_SPIKED_CHAIN']), 'Spiked Chain');
  // Full path: Acolyte Power for a Vampirism character — eligible, no conflict.
  const r = checkFeatEligibility('Any class-specific multiclass feat, 8th level', null, 8,
    { multiclassTargets: ['Vampire'] } as any,
    extractMulticlassTarget(['ID_INTERNAL_CATEGORY_MULTICLASS_UTILITY', 'ID_INTERNAL_CATEGORY_MULTICLASS']));
  assert.equal(r.eligible, true, `note: ${r.note}`);
  // And a second-class MC feat still blocks (one-multiclass rule intact).
  const conflict = checkFeatEligibility('Cha 13', null, 8,
    { multiclassTargets: ['Vampire'] } as any, 'Sorcerer');
  assert.equal(conflict.eligible, false);
  assert.match(conflict.note ?? '', /Already multiclassing/i);
});

test('generic "any multiclass feat" still works (regression guard)', () => {
  const ok = checkFeatEligibility('Any multiclass feat', null, 10, { multiclassTargets: ['Sorcerer'] } as any);
  assert.equal(ok.eligible, true);
  const no = checkFeatEligibility('Any multiclass feat', null, 10, { multiclassTargets: [] } as any);
  assert.equal(no.eligible, false);
});

// (Discord, 2026-09-26): a Tiefling bard multiclassed into Paladin saw Battle
// Awareness (Multiclass Fighter) refused with "Already multiclassing into Paladin".
// Multiclass Versatility (PHB2 p.67) lets a bard take class-specific multiclass
// feats for more than one class. The CB data grants it as a Bard class feature
// (ID_FMP_CLASS_FEATURE_697) and the client sends every granted name; the class
// name is the backstop for a lighter ctx.
test('Multiclass Versatility: a bard may multiclass into a second class', () => {
  const abilities = { Str: 14, Wis: 14 };
  const byFeature = checkFeatEligibility('Str 13, Wis 13', null, 5,
    { abilities, multiclassTargets: ['Paladin'], classFeatureNames: ['Majestic Word', 'Multiclass Versatility'] } as any,
    'Fighter');
  assert.equal(byFeature.eligible, true, `note: ${byFeature.note}`);
  const byClass = checkFeatEligibility('Str 13, Wis 13', null, 5,
    { abilities, multiclassTargets: ['Paladin'], className: 'Bard' } as any,
    'Fighter');
  assert.equal(byClass.eligible, true, `note: ${byClass.note}`);
  // An ordinary class is still held to one multiclass.
  const warlord = checkFeatEligibility('Str 13, Wis 13', null, 5,
    { abilities, multiclassTargets: ['Paladin'], className: 'Warlord', classFeatureNames: ['Combat Leader'] } as any,
    'Fighter');
  assert.equal(warlord.eligible, false);
  assert.match(warlord.note ?? '', /Already multiclassing into Paladin/);
  // A hybrid bard prints only Skill Versatility in the data — no licence by name alone.
  const hybrid = checkFeatEligibility('Str 13, Wis 13', null, 5,
    { abilities, multiclassTargets: ['Paladin'], className: 'Hybrid', hybridClassNames: ['Bard', 'Warlock'], classFeatureNames: ['Skill Versatility'] } as any,
    'Fighter');
  assert.equal(hybrid.eligible, false);
});
