/**
 * 0.8.351 (B-RULES2, owed 28 — 2rUtimNyqVmzBRgUIc8G; contract changed by B-RULES3): Templar's Domain once taken.
 *
 * A PHB cleric (Healer's Lore, ID_FMP_CLASS_FEATURE_395) takes Templar's Domain (ID_FMP_FEAT_3589, prod rules: `drop
 * ID_FMP_CLASS_FEATURE_395` + a Trait Package select from the Warpriest's domains). The feats request is built from
 * the store (buildCharacterCtxParams) and judged by the server's reader with the prod prerequisite
 * ("Cleric, Healer's Lore class feature, !Warpriest, !ID_FMP_CLASS_FEATURE_4058"), before and after the feat is taken.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules2-templars-domain-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const PREREQ = "Cleric, Healer's Lore class feature, !Warpriest, !ID_FMP_CLASS_FEATURE_4058";
const TEMPLARS_DOMAIN = { internalId: 'ID_FMP_FEAT_3589', name: "Templar's Domain", id: 'ID_FMP_FEAT_3589' };
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

async function seat(feats: Any[], choices: Record<string, string> = {}) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_2',
    baseAbilities: { Str: 12, Con: 12, Dex: 10, Int: 10, Wis: 18, Cha: 14 },
    resolvedChoices: { 'Class Feature:ID_INTERNAL_GRANTS_CLERIC': 'ID_FMP_CLASS_FEATURE_395', ...choices }, trainedSkills: [], selectedFeats: feats, selectedPowers: {}, selectedEquipment: [],
  }, 'b-rules2 templar', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  for (let i = 0; i < 60 && feats.length && !store.grantedIds.has(feats[0].internalId); i++) { await new Promise(r => setTimeout(r, 50)); store.recompute(); }
  store.recompute();
  return store;
}

/** The feats route's context, as routes/builder.ts parseCtx builds it from the request the store sends. */
function ctxFrom(p: Record<string, string>): Any {
  const list = (v?: string) => (v ? v.split(',').filter(Boolean) : []);
  return {
    level: Number(p.level ?? 1), raceName: p.raceName, className: p.ctxClassName ?? p.className, classPowerSource: p.classPowerSource,
    classRole: p.classRole, deityName: p.deityName, classFeatureNames: list(p.classFeatureNames), grantedPowerNames: list(p.grantedPowerNames),
    selectedFeatNames: list(p.selectedFeatNames), grantedFeatNames: list(p.grantedFeatNames), countsAsClasses: list(p.countsAsClasses),
    multiclassTargets: list(p.multiclassTargets), hybridClassNames: list(p.hybridClassNames), classId: p.classId,
    abilities: p.abilities ? JSON.parse(p.abilities) : undefined, trainedSkills: list(p.trainedSkills),
  };
}

test("Templar's Domain: eligible before it is taken; after it, Healer's Lore is dropped and the taken feat greys", async () => {
  const { buildCharacterCtxParams } = await import('../../packages/client/src/composables/useEligibilityParams.js');
  const { checkFeatEligibility, setClassFeatureIdsForTest } = await import('../../packages/server/src/services/builder.js');
  setClassFeatureIdsForTest([['ID_FMP_CLASS_FEATURE_4058', "Battle Cleric's Lore"], ['ID_FMP_CLASS_FEATURE_395', "Healer's Lore"]]);

  const before = await seat([]);
  assert.ok(before.grantedNames.has("Healer's Lore"), 'a PHB cleric has Healer\'s Lore');
  const b = checkFeatEligibility(PREREQ, 'Heroic', 1, ctxFrom(buildCharacterCtxParams(before)));
  assert.equal(b.eligible, true, `before: ${b.note}`);

  // 0.8.351 (B-RULES3): the drop is applied now — Healer's Lore leaves the character, the request no longer names it,
  // and the taken feat greys with its own note (tests/store/b-rules3-templars-domain-1105.test.mts has the rest).
  const after = await seat([TEMPLARS_DOMAIN], { 'Trait Package:ID_FMP_FEAT_3589': 'ID_FMP_TRAIT_PACKAGE_708' });
  assert.ok(after.grantedIds.has('ID_FMP_FEAT_3589'));
  assert.ok(after.context.droppedIds.has('ID_FMP_CLASS_FEATURE_395'), 'the drop is recorded');
  assert.ok(!after.grantedNames.has("Healer's Lore"), 'and applied');
  const a = checkFeatEligibility(PREREQ, 'Heroic', 1, ctxFrom(buildCharacterCtxParams(after)));
  assert.equal(a.eligible, false, 'the taken feat greys honestly');
});
