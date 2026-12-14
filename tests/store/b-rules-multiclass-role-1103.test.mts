/**
 * 0.8.349 lane B-RULES (PgKT7q2vypFXucd6Ufid; a user quoted the Player's Strategy Guide Multiclass and Hybrid FAQ:
 * a multiclass feat for a class of another role makes you that role for prerequisites) — through the REAL store.
 *
 * A level-11 Warforged Fighter with Initiate of the Faith (ID_FMP_FEAT_333, Multiclass Cleric): the builder's paragon
 * path and feat contexts send the Fighter's own role AND the multiclass class; the server folds the Cleric's role in
 * (foldMulticlassRoles) and Warforged Lifeseeker's "Warforged, leader role" is met. Without the feat it is not.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules-multiclass-role-1103.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { checkFeatEligibility, foldMulticlassRoles } from '../../packages/server/src/services/builder.ts';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';

const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

async function fighter(feats: Array<{ internalId: string; name: string; id: string }>) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 11, classInternalId: FIGHTER,
    baseAbilities: { Str: 18, Con: 14, Dex: 10, Int: 10, Wis: 14, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: feats, selectedPowers: {}, selectedEquipment: [],
  }, 'b-rules multiclass role', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  for (let i = 0; i < 60 && feats.length && store.featBundles.length === 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

/** The class roles the server reads from the class list (getClassOptions' Role field), as prod prints them. */
const ROLES = new Map([['cleric', 'Leader'], ['fighter', 'Defender']]);

async function pathCtx(store: Any) {
  const { buildEligibilityParams } = await import('../../packages/client/src/composables/useEligibilityParams.js');
  const params = new URLSearchParams();
  buildEligibilityParams(store, params);
  return params;
}

test('a Fighter with Initiate of the Faith sends its role and the multiclass class; the fold meets "leader role"', async () => {
  const store = await fighter([{ internalId: 'ID_FMP_FEAT_333', name: 'Initiate of the Faith', id: '1658adf9-c165-44c4-97b1-ed74a4710029' }]);
  const params = await pathCtx(store);
  assert.equal(params.get('classRole'), 'Defender');
  assert.equal(params.get('multiclassTargets'), 'Cleric');
  const ctx = foldMulticlassRoles({
    level: 11, className: 'Fighter', raceName: 'Warforged',
    classRole: params.get('classRole')!, multiclassTargets: params.get('multiclassTargets')!.split(','),
  } as Any, ROLES);
  assert.equal(ctx?.classRole, 'Defender,Leader');
  const lifeseeker = checkFeatEligibility('Warforged, leader role', null, 11, ctx);
  assert.equal(lifeseeker.eligible, true, lifeseeker.note);
});

test('without the multiclass feat the Fighter stays a defender only', async () => {
  const store = await fighter([]);
  const params = await pathCtx(store);
  assert.equal(params.get('multiclassTargets'), null);
  const ctx = foldMulticlassRoles({ level: 11, className: 'Fighter', raceName: 'Warforged', classRole: params.get('classRole')!, multiclassTargets: [] } as Any, ROLES);
  assert.equal(checkFeatEligibility('Warforged, leader role', null, 11, ctx).eligible, false);
});
