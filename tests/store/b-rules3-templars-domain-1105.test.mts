/**
 * 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): Templar's Domain removes Healer's Lore when taken.
 *
 * Prod ID_FMP_FEAT_3589 (Nov 5): "You lose Healer's Lore and gain that 1st-level domain feature"; rules `drop
 * ID_FMP_CLASS_FEATURE_395` + a Trait Package select of the Warpriest's domains. A real PHB cleric (Healer's Lore picked
 * for ID_INTERNAL_GRANTS_CLERIC) takes it with the Sun Domain (ID_FMP_TRAIT_PACKAGE_708):
 *  - the builder: Healer's Lore is off grantedIds/grantedNames and never evaluated (no applied entry);
 *  - the stamp (deriveCharacterSnapshot) and the delve seat (loadHeroSources/buildHeroSetup) carry no Healer's Lore;
 *  - the feats request no longer names Healer's Lore, so the server greys the taken feat — and the list's note for it
 *    says why and that it stays taken (rules/elementDrops.takenFeatDropNote).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules3-templars-domain-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const PREREQ = "Cleric, Healer's Lore class feature, !Warpriest, !ID_FMP_CLASS_FEATURE_4058";
const TEMPLARS_DOMAIN = { internalId: 'ID_FMP_FEAT_3589', name: "Templar's Domain", id: 'ID_FMP_FEAT_3589' };
const HEALERS_LORE = 'ID_FMP_CLASS_FEATURE_395';
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

function cleric(feats: Any[], choices: Record<string, string> = {}) {
  return {
    version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_2',
    baseAbilities: { Str: 12, Con: 12, Dex: 10, Int: 10, Wis: 18, Cha: 14 },
    resolvedChoices: { 'Class Feature:ID_INTERNAL_GRANTS_CLERIC': HEALERS_LORE, ...choices }, trainedSkills: [], selectedFeats: feats,
    selectedPowers: {}, selectedEquipment: [],
  };
}
const TAKEN = () => cleric([TEMPLARS_DOMAIN], { 'Trait Package:ID_FMP_FEAT_3589': 'ID_FMP_TRAIT_PACKAGE_708' });

async function seat(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(structuredClone(payload), 'b-rules3 templar', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  const feats = payload.selectedFeats as Any[];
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

test("Templar's Domain: the builder drops Healer's Lore (not granted, not evaluated); without the feat it stays", async () => {
  const before = await seat(cleric([]));
  assert.ok(before.grantedNames.has("Healer's Lore"), "a PHB cleric has Healer's Lore");
  assert.ok(before.context.appliedEntries.some((a: Any) => a.entryId === HEALERS_LORE), 'and it is evaluated');

  const after = await seat(TAKEN());
  assert.ok(after.grantedIds.has('ID_FMP_FEAT_3589'), 'the feat is taken');
  assert.ok(!after.grantedNames.has("Healer's Lore"), "Healer's Lore is gone from the granted names");
  assert.ok(!after.grantedIds.has(HEALERS_LORE), "…and from the granted ids");
  assert.ok(!after.context.appliedEntries.some((a: Any) => a.entryId === HEALERS_LORE), '…and never evaluated');
  assert.ok(after.context.droppedIds.has(HEALERS_LORE), 'the drop is recorded');
  assert.equal(after.resolvedChoices['Class Feature:ID_INTERNAL_GRANTS_CLERIC'], HEALERS_LORE, 'the saved pick is kept (removing the feat restores it)');
});

test("…the feats list greys the taken feat honestly: no Healer's Lore in the request, and a note that it stays taken", async () => {
  const { buildCharacterCtxParams } = await import('../../packages/client/src/composables/useEligibilityParams.js');
  const { checkFeatEligibility, setClassFeatureIdsForTest } = await import('../../packages/server/src/services/builder.js');
  const { dropsByHolder, takenFeatDropNote } = await import('../../packages/shared/src/rules/elementDrops.js');
  setClassFeatureIdsForTest([['ID_FMP_CLASS_FEATURE_4058', "Battle Cleric's Lore"], [HEALERS_LORE, "Healer's Lore"]]);

  const before = await seat(cleric([]));
  assert.equal(checkFeatEligibility(PREREQ, 'Heroic', 1, ctxFrom(buildCharacterCtxParams(before))).eligible, true, 'eligible before it is taken');

  const after = await seat(TAKEN());
  const p = buildCharacterCtxParams(after);
  assert.ok(!(p.classFeatureNames ?? '').split(',').includes("Healer's Lore"), 'the request no longer names Healer\'s Lore');
  const verdict = checkFeatEligibility(PREREQ, 'Heroic', 1, ctxFrom(p));
  assert.equal(verdict.eligible, false, 'the taken feat greys (its prerequisite is no longer met)');
  const drops = dropsByHolder(after.featBundles, ['ID_FMP_FEAT_3589']);
  const names = (drops.get('ID_FMP_FEAT_3589') ?? []).map((id: string) => after.nameMap[id] ?? id);
  assert.deepEqual(names, ["Healer's Lore"]);
  assert.equal(takenFeatDropNote(names), "Taken — it replaced Healer's Lore, which its prerequisite names, so it greys here; it stays on your character.");
});

test("…the stamp and the delve seat carry no Healer's Lore after the feat", async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const run = async (payload: Any) => {
    const derived: Any = await deriveCharacterSnapshot(payload);
    const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 1)]);
    const built = buildHeroSetup({ name: 'Templar', level: 1, className: 'Cleric', payload: derived.payload }, derived.stamp, details,
      { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Templar' } as Any, sources);
    return { derived, sources, built };
  };
  const plain = await run(cleric([]));
  assert.ok(plain.sources.features.some((f: Any) => f.name === "Healer's Lore"), "the plain cleric's seat has Healer's Lore");
  assert.ok(plain.built.lines.some((l: Any) => l.source === "Healer's Lore"), '…and a line for it');

  const taken = await run(TAKEN());
  assert.ok(!taken.sources.features.some((f: Any) => f.id === HEALERS_LORE || f.name === "Healer's Lore"), 'no Healer\'s Lore on the seat');
  assert.ok(!taken.built.lines.some((l: Any) => l.source === "Healer's Lore"), '…and no line for it');
  assert.ok(taken.sources.features.some((f: Any) => f.name === "Templar's Domain"), 'the feat is on the seat');
  assert.ok(!JSON.stringify(taken.derived.stamp).includes("Healer's Lore"), "the stamp names no Healer's Lore");
});
