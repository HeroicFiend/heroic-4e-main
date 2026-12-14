/**
 * 0.8.330 (tracker ITbF1hcMmEYDz40rT8CF): Balthazar, a human wizard, levelled to 2 and took a feat —
 * and the Feats step grew the race's and the class's choices (Choose Language, Human Power Selection, the
 * wizard's three skill picks shown as "Choose Skill 1/2/3"); unpicking "Bonus At-Will Power" cleared every choice.
 *
 * Root cause: the batch bundle load (api/interpreter.ts loadEntryBundles) cached the WHOLE chunk's merged entries
 * under every id in the chunk. A save restore loads race + class + every entry-shaped resolved choice in one
 * chunk, so each of those ids' cached "bundle" was the race + class + every choice:
 *  - a Human's Bonus Feat record (`Feat:ID_FMP_RACIAL_TRAIT_29` → the feat's id, utils/raceBonusPicks.ts) put a
 *    FEAT id in that chunk, the next feat change (the level-2 pick) handed featBundles the race and class entries,
 *    and the Feats step's InlineChoices (source-bundle="feat") listed their selects;
 *  - deselecting a choice prunes the choices sourced inside the old pick's bundle — the whole batch, so all of them.
 *
 * The deselect test runs FIRST: the module-level bundle cache lives for the whole file, and the symptom needs the
 * restore batch to be the first load of the race and class.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/builder-feat-bundle-scope-0830.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const ABILITIES = { Str: 10, Con: 13, Dex: 14, Int: 18, Wis: 12, Cha: 10 };
const HUMAN = 'ID_FMP_RACE_7';
const WIZARD = 'ID_FMP_CLASS_9';
const BONUS_FEAT = 'Feat:ID_FMP_RACIAL_TRAIT_29';
const TOUGHNESS = { id: 'uuid-toughness', internalId: 'ID_FMP_FEAT_171', name: 'Toughness' };
const UNDEAD_HUNTER = { id: 'uuid-undead', internalId: 'ID_FMP_FEAT_1101', name: 'Undead Hunter' };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function restoreHumanWizard(extra: Record<string, unknown>, label: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, raceInternalId: HUMAN, classInternalId: WIZARD,
    baseAbilities: { ...ABILITIES },
    trainedSkills: ['Arcana', 'History', 'Insight', 'Religion'],
    selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    resolvedChoices: { [`Race Ability Bonus:${HUMAN}`]: 'Int' },
    ...extra,
  }, label, null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  return store;
}

test('unpicking "Bonus At-Will Power" drops only its own sub-choices, not the language or the class pick', async () => {
  // "All choice are unselected when unselecting 'bonus at-will power'": the trait was a choice VALUE in the restore
  // batch, so pruneChoicesDescendedFrom (→ loadEntryBundle) walked the whole batch and dropped every choice.
  const HPS = 'Racial Trait:ID_FMP_RACIAL_TRAIT_2966';
  const LANGUAGE = `Language:${HUMAN}`;
  const MASTERY = 'Class Feature:ID_FMP_CLASS_FEATURE_444';
  const store = await restoreHumanWizard({
    resolvedChoices: {
      [`Race Ability Bonus:${HUMAN}`]: 'Int',
      [HPS]: 'ID_FMP_RACIAL_TRAIT_356', // Human Power Selection → Bonus At-Will Power
      [LANGUAGE]: 'ID_FMP_LANGUAGE_3', // Dwarven
      [MASTERY]: 'ID_FMP_CLASS_FEATURE_769', // Arcane Implement Mastery → Orb of Imposition
    },
  }, 'deselect scope');
  store.recompute();

  store.clearChoice(HPS);
  for (let i = 0; i < 20; i++) await sleep(25); // the prune runs after the clear (fire-and-forget)
  assert.equal(store.resolvedChoices[HPS], undefined, 'the deselected pick is gone');
  assert.equal(store.resolvedChoices[LANGUAGE], 'ID_FMP_LANGUAGE_3', 'the language pick survives');
  assert.equal(store.resolvedChoices[MASTERY], 'ID_FMP_CLASS_FEATURE_769', 'the class pick survives');
  assert.equal(store.resolvedChoices[`Race Ability Bonus:${HUMAN}`], 'Int', 'the ability pick survives');
});

/** The ids of the race's and the class's own entries — none of them is a feat's. */
function raceAndClassIds(store: { raceBundle: Array<{ internalId: string }>; classBundle: Array<{ internalId: string }> }): Set<string> {
  const ids = new Set<string>();
  for (const e of [...store.raceBundle, ...store.classBundle]) {
    if (/^ID_FMP_(RACE|CLASS|RACIAL_TRAIT|CLASS_FEATURE)_/.test(e.internalId)
      || /^ID_INTERNAL_GRANTS_(HUMAN|WIZARD)$/.test(e.internalId)) ids.add(e.internalId);
  }
  return ids;
}

test('levelling a restored human wizard and taking a feat keeps the race and class out of the feat bundles', async () => {
  const store = await restoreHumanWizard({
    // The record a Human's save carries since 0.8.317: which taken feat fills the Bonus Feat.
    resolvedChoices: { [`Race Ability Bonus:${HUMAN}`]: 'Int', [BONUS_FEAT]: TOUGHNESS.internalId },
    selectedFeats: [TOUGHNESS],
  }, 'feat bundle scope');
  for (let i = 0; i < 60 && !store.featBundles.some(e => e.internalId === TOUGHNESS.internalId); i++) await sleep(50);
  store.recompute();
  const foreign = raceAndClassIds(store);
  assert.ok(foreign.has(HUMAN) && foreign.has(WIZARD) && foreign.has('ID_FMP_RACIAL_TRAIT_2966'),
    'the restore loaded the race and class (sanity)');

  store.setLevel(2);
  await store.setSelectedFeats([TOUGHNESS, UNDEAD_HUNTER]);

  const featIds = new Set(store.featBundles.map(e => e.internalId));
  assert.ok(featIds.has(TOUGHNESS.internalId) && featIds.has(UNDEAD_HUNTER.internalId), 'both feats loaded');
  const leaked = [...featIds].filter(id => foreign.has(id));
  assert.deepEqual(leaked, [], 'no race or class entry rides in the feat bundles');

  // What the Feats step renders: pending selections sourced inside the feat bundles. None is the race's
  // (language, Human Power Selection, Bonus Skill) or the class's (the wizard's skill picks).
  const onFeatStep = store.pendingSelections.filter(s => featIds.has(s.sourceEntryId));
  assert.deepEqual(onFeatStep.map(s => `${s.selectionType}:${s.sourceEntryName}`), []);
});

test('a Human\'s Bonus Feat record does not load the feat into the race / class / choice bundles', async () => {
  // Arcane Admixture carries a Power select and a Class Feature select — the Race step lists Power selects and
  // the Class step Class Feature selects from those bundles, so the record put the feat's picks on both steps.
  const ADMIXTURE = { id: 'uuid-admixture', internalId: 'ID_FMP_FEAT_1169', name: 'Arcane Admixture' };
  const store = await restoreHumanWizard({
    resolvedChoices: { [`Race Ability Bonus:${HUMAN}`]: 'Int', [BONUS_FEAT]: ADMIXTURE.internalId },
    selectedFeats: [ADMIXTURE],
  }, 'bonus feat record');
  for (let i = 0; i < 60 && !store.featBundles.some(e => e.internalId === ADMIXTURE.internalId); i++) await sleep(50);
  store.recompute();
  for (const [name, bundle] of [['race', store.raceBundle], ['class', store.classBundle], ['choice', store.choiceBundles]] as const) {
    assert.ok(!bundle.some(e => e.internalId === ADMIXTURE.internalId), `the feat is not in the ${name} bundle`);
  }
  assert.ok(store.featBundles.some(e => e.internalId === ADMIXTURE.internalId), 'it is in the feat bundles');
  assert.equal(store.resolvedChoices[BONUS_FEAT], ADMIXTURE.internalId, 'the record itself is kept');
  assert.ok(store.grantedIds.has(ADMIXTURE.internalId), 'the feat still applies through the feat list');
});

test('a direct batch load followed by a single-id load returns only that id\'s grant chain', async () => {
  const { loadEntryBundles } = await import('../../packages/client/src/api/interpreter.js');
  // Ids no other test in this file loads (the module cache lives for the whole file): Dragonborn + Fighter +
  // Dwarven Durability. Fresh ids, so the batch is the first load of each.
  const DRAGONBORN = 'ID_FMP_RACE_1';
  const FIGHTER = 'ID_FMP_CLASS_3';
  const DURABILITY = 'ID_FMP_FEAT_196';
  const merged = await loadEntryBundles([DRAGONBORN, FIGHTER, DURABILITY]);
  assert.ok(merged.some(e => e.internalId === FIGHTER) && merged.some(e => e.internalId === DURABILITY),
    'the batch still returns every root');
  const alone = await loadEntryBundles([DURABILITY]);
  assert.ok(alone.some(e => e.internalId === DURABILITY));
  assert.deepEqual(alone.map(e => e.internalId).filter(id => id === DRAGONBORN || id === FIGHTER
    || id.startsWith('ID_FMP_RACIAL_TRAIT_') || id.startsWith('ID_FMP_CLASS_FEATURE_')
    || id.startsWith('ID_INTERNAL_GRANTS_')), [], 'the feat\'s cached bundle is the feat\'s own chain');
  // The union is unchanged: the batch's answer is still every root's chain together.
  const again = await loadEntryBundles([DRAGONBORN, FIGHTER, DURABILITY]);
  assert.deepEqual(new Set(again.map(e => e.internalId)), new Set(merged.map(e => e.internalId)));
});
