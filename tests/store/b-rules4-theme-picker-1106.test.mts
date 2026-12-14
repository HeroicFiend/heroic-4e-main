/**
 * 0.8.353 (B-RULES4 item 1; owed from B-RULES2): the theme picker sends the build context and the server judges each
 * theme's prerequisite — through the REAL store and the REAL route (Fastify inject, the database answered by a stub
 * that serves the three prod theme rows below as the compendium prints them, Nov 6).
 *
 *   Melee-Magthere Champion (ID_TIV_THEME_DRAGON_MAGAZINE_413-5): "Drow, any martial class or defender role"
 *   Renegade Red Wizard: "ID_FMP_CLASS_722" (Mage)
 *   Courtier: "trained in Diplomacy"
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules4-theme-picker-1106.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import Fastify from 'fastify';
import { initPool, getPool } from '../../packages/server/src/db.ts';
import { builderRoutes } from '../../packages/server/src/routes/builder.ts';

type Any = any;

const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

const THEMES = [
  { id: 't1', internal_id: 'ID_TIV_THEME_DRAGON_MAGAZINE_413-5', name: 'Melee-Magthere Champion', category: 'theme', source_book: 'Dragon Magazine 413', prereqs: 'Drow, any martial class or defender role' },
  { id: 't2', internal_id: 'ID_TIV_THEME_RRW', name: 'Renegade Red Wizard', category: 'theme', source_book: 'Neverwinter Campaign Setting', prereqs: 'ID_FMP_CLASS_722' },
  { id: 't3', internal_id: 'ID_TIV_THEME_COURTIER', name: 'Courtier', category: 'theme', source_book: 'Dragon Magazine 400', prereqs: 'trained in Diplomacy' },
  { id: 't4', internal_id: 'ID_TIV_THEME_PLAIN', name: 'Noble', category: 'theme', source_book: 'Dragon Magazine 399', prereqs: null },
];

async function app() {
  initPool('postgresql://stub:stub@127.0.0.1:1/stub');
  (getPool() as Any).query = async (sql: string) => {
    if (sql.includes(`e.category = 'theme'`)) return { rows: THEMES };
    if (sql.includes(`category = 'class' AND internal_id`)) return { rows: [{ display: 'Mage', iid: 'id_fmp_class_722' }, { display: 'Fighter', iid: 'id_fmp_class_3' }] };
    return { rows: [] };
  };
  const a = Fastify();
  await builderRoutes(a);
  return a;
}

async function character(classInternalId: string, raceInternalId: string, trainedSkills: string[] = []) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 11, classInternalId, raceInternalId,
    baseAbilities: { Str: 18, Con: 14, Dex: 10, Int: 10, Wis: 14, Cha: 10 },
    resolvedChoices: {}, trainedSkills, selectedFeats: [], selectedPowers: {}, selectedEquipment: [],
  }, 'b-rules4 theme picker', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

async function themesFor(store: Any) {
  const { buildThemeRequestBody } = await import('../../packages/client/src/composables/themeEligibility.js');
  const body = buildThemeRequestBody(store);
  const a = await app();
  const res = await a.inject({ method: 'POST', url: '/api/builder/themes', payload: body });
  assert.equal(res.statusCode, 200, res.body);
  await a.close();
  return { body, rows: new Map((JSON.parse(res.body) as Any[]).map(r => [r.name, r])) };
}

test('a drow fighter: the body carries race, class id, role and source; Melee-Magthere Champion is met, Renegade Red Wizard is not', async () => {
  const store = await character('ID_FMP_CLASS_3', 'ID_FMP_RACE_16');
  const { body, rows } = await themesFor(store);
  assert.equal(body.raceName, 'Drow');
  assert.equal(body.classId, 'ID_FMP_CLASS_3');
  assert.match(body.classRole ?? '', /Defender/);
  assert.match(body.classPowerSource ?? '', /Martial/);
  assert.equal(rows.get('Melee-Magthere Champion').eligible, true, rows.get('Melee-Magthere Champion').eligibilityNote);
  const rrw = rows.get('Renegade Red Wizard');
  assert.equal(rrw.eligible, false);
  assert.match(rrw.eligibilityNote, /Requires Mage/);
  assert.equal(rows.get('Noble').eligible, true);
});

test('a human fighter misses Melee-Magthere Champion on the race half; a bare request stays unjudged', async () => {
  const store = await character('ID_FMP_CLASS_3', 'ID_FMP_RACE_7');
  const { rows } = await themesFor(store);
  const mmc = rows.get('Melee-Magthere Champion');
  assert.equal(mmc.eligible, false);
  assert.ok(mmc.eligibilityNote);
  const a = await app();
  const bare = JSON.parse((await a.inject({ method: 'POST', url: '/api/builder/themes', payload: {} })).body) as Any[];
  await a.close();
  assert.equal(bare.find(r => r.name === 'Melee-Magthere Champion').eligible, undefined, 'no context: no verdict (the Power Card Studio list)');
});

test('Courtier follows the trained skills the store sends', async () => {
  const trained = await character('ID_FMP_CLASS_3', 'ID_FMP_RACE_7', ['Diplomacy']);
  const t = await themesFor(trained);
  // A fighter's class skill list has no Diplomacy; the human bonus skill or a background would train it. Whatever
  // the store makes of the saved list, the verdict must follow the body it sends.
  const sent = (t.body.trainedSkills ?? '').split(',');
  assert.equal(t.rows.get('Courtier').eligible, sent.includes('Diplomacy'));
});
