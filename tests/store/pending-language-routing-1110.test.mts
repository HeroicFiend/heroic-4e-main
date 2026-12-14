/**
 * 0.8.354 — a pick is answered on the step that owns what asked for it (WVnUP6qJFzmSsTNJPHEz, "Ghost of
 * the Past grants a language, the UI shows the 1 Choice remaining prompt for the race tab, but the character's race
 * (Kalashtar for me) doesn't have the language selection UI available").
 *
 * Every Language pick was routed to the Race tab by its TYPE, and the Race tab only renders the race's own picks. A
 * theme's (Ghost of the Past), a background's (Dragon Coast), a feat's (Linguist) and a paragon path's own pick (the
 * Kensei's Kensei Focus) are each asserted to land on the step that renders them; the step lists that render them
 * (utils/choiceTypes.ts) are pinned beside.
 *
 * Run: npm run test:store   (fixtures recorded from prod with RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const HUMAN = 'ID_FMP_RACE_7';
const WIZARD = 'ID_FMP_CLASS_9';
const FIGHTER = 'ID_FMP_CLASS_3';
const GHOST_OF_THE_PAST = 'ID_DRAG430_THEME_1';
const GHOST_L1_FEATURE = 'ID_TIV_CLASS_FEATURE_DRAGON_430-1-1';
const DRAGON_COAST = 'ID_FMP_BACKGROUND_10';
const KENSEI = 'ID_FMP_PARAGON_PATH_21';
const LINGUIST = { id: 'linguist', internalId: 'ID_FMP_FEAT_150', name: 'Linguist' };

const settle = async (store: Any) => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 50)); store.recompute(); };

async function hero(classId: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HUMAN);
  await store.setClass(classId);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  const pending = usePendingSelections();
  const stepOf = (type: string, source: string) => {
    const item = pending.pendingItems.value.find((p: Any) => p.selectionType === type && p.sourceEntryId === source);
    return item ? pending.stepForPending(item).id : null;
  };
  return { store, pending, stepOf };
}

test('a theme\'s Language pick (Ghost of the Past) is pending and lands on Details; answering it clears it', async () => {
  const { store, pending, stepOf } = await hero(WIZARD);
  await store.setTheme(GHOST_OF_THE_PAST);
  await settle(store);
  assert.equal(stepOf('Language', GHOST_L1_FEATURE), 'details');
  // The Race step counts nothing for it (a Human's own language pick is its own row, from the race).
  const raceLanguageFromTheme = pending.pendingItems.value.filter((p: Any) => p.selectionType === 'Language' && p.sourceEntryId === GHOST_L1_FEATURE && pending.stepForPending(p).id === 'race');
  assert.deepEqual(raceLanguageFromTheme, []);
  await store.resolveChoice(`Language:${GHOST_L1_FEATURE}`, 'ID_FMP_LANGUAGE_2');
  await settle(store);
  assert.equal(stepOf('Language', GHOST_L1_FEATURE), null, 'answered: no longer pending');
  assert.ok((store.languages as string[]).includes('Draconic'), `languages: ${store.languages}`);
});

test('a background\'s Language pick (Dragon Coast) lands on Details', async () => {
  const { store, stepOf } = await hero(WIZARD);
  await store.setBackground(DRAGON_COAST);
  await settle(store);
  assert.equal(stepOf('Language', DRAGON_COAST), 'details');
});

test('a race\'s own Language pick stays on Race, and a feat\'s (Linguist) lands on Feats', async () => {
  const { store, pending, stepOf } = await hero(WIZARD);
  await settle(store);
  const raceLang = pending.pendingItems.value.find((p: Any) => p.selectionType === 'Language');
  assert.ok(raceLang, 'a Human has a language of choice');
  assert.equal(pending.stepForPending(raceLang).id, 'race');
  await store.setSelectedFeats([LINGUIST]);
  await settle(store);
  const featLang = pending.pendingItems.value.find((p: Any) => p.selectionType === 'Language' && p.sourceEntryId !== raceLang.sourceEntryId);
  assert.ok(featLang, 'Linguist asks for languages');
  assert.equal(pending.stepForPending(featLang).id, 'feats');
  void stepOf;
});

test('a paragon path\'s own pick (the Kensei\'s Kensei Focus) lands on Paragon, not Class', async () => {
  const { store, pending } = await hero(FIGHTER);
  store.setLevel(11);
  await store.setParagonPath(KENSEI);
  await settle(store);
  const bundleIds = new Set((store.paragonPathBundle as Any[]).map(e => e.internalId));
  const own = pending.pendingItems.value.filter((p: Any) => bundleIds.has(p.sourceEntryId));
  assert.ok(own.length >= 1, 'the Kensei asks for its focus weapon');
  for (const p of own) assert.equal(pending.stepForPending(p).id, 'paragon', `${p.selectionType} from ${p.sourceEntryId}`);
});

test('the steps render the types their sources ask for (source anchors)', async () => {
  const { THEME_CHOICE_TYPES, BACKGROUND_CHOICE_TYPES, PATH_CHOICE_TYPES } = await import('../../packages/client/src/utils/choiceTypes.js');
  assert.ok(THEME_CHOICE_TYPES.includes('Language'));
  // 0.8.358: a background's own picks too (the race of "Birth - Among Another Race", a printed benefit's skill or weapon).
  assert.deepEqual(BACKGROUND_CHOICE_TYPES, ['Language', 'Background Choice', 'Proficiency']);
  for (const t of ['Class Feature', 'Trait Package', 'Power', 'Racial Trait', 'Language', 'Proficiency', 'Familiar']) assert.ok(PATH_CHOICE_TYPES.includes(t), t);
  const details = readFileSync('packages/client/src/components/builder/steps/DetailsStep.vue', 'utf8');
  assert.match(details, /:selection-types="THEME_CHOICE_TYPES"\s+source-bundle="theme"/);
  assert.match(details, /:selection-types="BACKGROUND_CHOICE_TYPES"\s+source-bundle="background"/);
  for (const [file, tag] of [['ParagonStep.vue', 'paragon'], ['EpicStep.vue', 'epic']] as const) {
    const src = readFileSync(`packages/client/src/components/builder/steps/${file}`, 'utf8');
    assert.match(src, new RegExp(`:selection-types="PATH_CHOICE_TYPES"\\s+source-bundle="${tag}"`));
  }
});
