/**
 * 0.8.363 (H7cvmyZ4 reopened): "the Religion bonus still does not get applied outside character builder
 * mode. In actual play Religion stays at +4 when it should be +9."
 *
 * The reporter's character: Dragonborn Sorcerer 6 with Binding Initiate (prod ID_FMP_FEAT_3633: `select type="Skill Training"
 * number="1" Category="ID_FMP_CLASS_821"`, the binder's skill list), Religion picked on the Feats step
 * (`Skill Training:ID_FMP_FEAT_3633` → ID_INTERNAL_SKILL_TRAINING_RELIGION, whose rule is `statadd Religion Trained +5`).
 *
 * The interpreter trained Religion (the chosen entry evaluates: "Religion Trained" = 5, which the save's stamp and the
 * table read), but every other reader decided "trained" as `grantedIds ∪ the Skills step's picks`, and a skill trained
 * by a CHOICE was in neither: it never joined grantedIds. The Skills step special-cased it in 0.8.362
 * (utils/featSkillPicks); the sheet, the Powers step's trained-skill gates, the eligibility params sent to the server,
 * the retrain modal, the summary and the .dnd4e export did not.
 *
 * Now: a chosen Skill Training is held like a granted one (store recompute registers it in grantedIds), and the store
 * states one answer — `trainedSkillSet` (every skill the interpreter trains) and `autoTrainedSkillNames` (those not
 * from the Skills step's picks) — that the sheet reads.
 *
 * Fixtures: prod bundles recorded into tests/data/bundles (Dragonborn ID_FMP_RACE_1, Sorcerer ID_FMP_CLASS_128,
 * Binding Initiate ID_FMP_FEAT_3633, Star Pact (Binding Initate) ID_FMP_FEAT_3633_STARPACT).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/binding-initiate-sheet-skill-1205.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const DRAGONBORN = 'ID_FMP_RACE_1';
const SORCERER = 'ID_FMP_CLASS_128';
const BINDING_INITIATE = { id: 'uuid-binding-initiate', internalId: 'ID_FMP_FEAT_3633', name: 'Binding Initiate' };
const RELIGION = 'ID_INTERNAL_SKILL_TRAINING_RELIGION';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function restore(resolvedChoices: Record<string, string>) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 6, raceInternalId: DRAGONBORN, classInternalId: SORCERER,
    baseAbilities: { Str: 15, Con: 14, Dex: 10, Int: 12, Wis: 8, Cha: 17 },
    // The character's four Skills-step picks (Arcana is the sorcerer's own training).
    trainedSkills: ['Athletics', 'Bluff', 'History', 'Intimidate'],
    selectedEquipment: [], selectedFeats: [BINDING_INITIATE], selectedPowers: {},
    resolvedChoices,
  }, 'binding initiate', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && !store.featBundles.some(e => e.internalId === BINDING_INITIATE.internalId); i++) await sleep(50);
  for (let i = 0; i < 10; i++) await sleep(20);
  store.recompute();
  return store;
}

test('Religion picked with Binding Initiate is trained on the sheet (+5), as the interpreter and the stamp have it', async () => {
  const store = await restore({
    [`Skill Training:${BINDING_INITIATE.internalId}`]: RELIGION,
    [`Class Feature:${BINDING_INITIATE.internalId}`]: 'ID_FMP_FEAT_3633_STARPACT',
  });
  const stats = (store.context as { stats: Map<string, number> }).stats;
  assert.ok((stats.get('Religion Trained') ?? 0) > 0, 'the interpreter trains Religion');
  assert.ok(store.grantedIds.has(RELIGION), 'a chosen training is held like a granted one');
  assert.ok(store.trainedSkillSet.has('Religion'));
  assert.ok(store.autoTrainedSkillNames.has('Religion'), 'not one of the Skills step picks');
  assert.ok(!store.autoTrainedSkillNames.has('Bluff'), 'a Skills step pick is not auto');

  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const sheet = useSheetData();
  const religion = sheet.skills.value.find(s => s.name === 'Religion')!;
  assert.equal(religion.trained, true, 'the sheet reads Religion trained');
  assert.equal(religion.trainedBonus, 5);
  // One answer: the sheet's trained skills are the stamp's (what the table and party readiness read).
  const sheetTrained = sheet.skills.value.filter(s => s.trained).map(s => s.name).sort();
  const stamp = store.cachedStatsSnapshot() as { trainedSkills: string[]; skillMods: Record<string, number> };
  assert.deepEqual(sheetTrained, [...stamp.trainedSkills].sort());
  assert.equal(religion.total, stamp.skillMods.Religion, 'the sheet total is the stamped total');
  // The Skills step still counts four picks against four open slots (Religion is the feat's, not a class pick).
  assert.ok(sheetTrained.includes('Arcana') && sheetTrained.includes('Bluff'));
});

test('without the Feats-step answer Religion is not trained anywhere', async () => {
  const store = await restore({ [`Class Feature:${BINDING_INITIATE.internalId}`]: 'ID_FMP_FEAT_3633_STARPACT' });
  assert.ok(!store.grantedIds.has(RELIGION));
  assert.ok(!store.trainedSkillSet.has('Religion'));
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const sheet = useSheetData();
  assert.equal(sheet.skills.value.find(s => s.name === 'Religion')!.trained, false);
});
