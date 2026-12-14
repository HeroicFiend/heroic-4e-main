/**
 * The vitals breakdown can never disagree with the number it explains.
 *
 * `hp` and `surges` are the SUMS of `hpParts` / `surgeParts`, so the identity
 * is structural — but only if nothing downstream recomputes them a second
 * way. This runs real builds through the real store and checks the identity
 * on every one, along with the captions bloodied and surge value are read
 * from, across the class shapes the panel fixtures cover: a martial class, a
 * divine one, a controller, an essentials build, a psionic one, and the same
 * character at heroic, paragon and epic.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const BUILDS: Array<{ id: string; classId: string; level: number }> = [
  { id: 'fighter 1', classId: 'ID_FMP_CLASS_3', level: 1 },
  { id: 'fighter 12', classId: 'ID_FMP_CLASS_3', level: 12 },
  { id: 'fighter 30', classId: 'ID_FMP_CLASS_3', level: 30 },
  { id: 'wizard 1', classId: 'ID_FMP_CLASS_9', level: 1 },
  { id: 'wizard 21', classId: 'ID_FMP_CLASS_9', level: 21 },
  { id: 'cleric 8', classId: 'ID_FMP_CLASS_2', level: 8 },
  { id: 'rogue 5', classId: 'ID_FMP_CLASS_6', level: 5 },
  { id: 'warlock 12', classId: 'ID_FMP_CLASS_7', level: 12 },
  { id: 'artificer 3', classId: 'ID_FMP_CLASS_125', level: 3 },
  { id: 'slayer 5', classId: 'ID_FMP_CLASS_716', level: 5 },
  { id: 'psion 3', classId: 'ID_FMP_CLASS_437', level: 3 },
  { id: 'swordmage 16', classId: 'ID_FMP_CLASS_53', level: 16 },
];

const ABILITIES = { Str: 16, Con: 14, Dex: 13, Int: 16, Wis: 12, Cha: 10 };

async function seat(classId: string, level: number, extra: Record<string, unknown> = {}) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level, classInternalId: classId,
    baseAbilities: { ...ABILITIES },
    resolvedChoices: {}, trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    ...extra,
  }, 'stat parts', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const sum = (parts: Array<{ value: number }>) => parts.reduce((s, p) => s + p.value, 0);

test('every build: max HP is the sum of hpParts, and surges the sum of surgeParts', async () => {
  for (const build of BUILDS) {
    const store = await seat(build.classId, build.level);
    assert.ok(store.hpParts.length > 0, `${build.id}: a breakdown exists at all`);
    assert.equal(sum(store.hpParts), store.hp,
      `${build.id}: hpParts ${JSON.stringify(store.hpParts)} must add to ${store.hp}`);
    assert.ok(store.surgeParts.length > 0, `${build.id}: surges have a breakdown`);
    assert.equal(sum(store.surgeParts), store.surges,
      `${build.id}: surgeParts ${JSON.stringify(store.surgeParts)} must add to ${store.surges}`);

    // Every term is a real, finite, named contribution.
    for (const part of [...store.hpParts, ...store.surgeParts]) {
      assert.ok(Number.isFinite(part.value), `${build.id}: ${part.label} has a numeric value`);
      assert.ok(part.label && part.label.trim().length > 0, `${build.id}: every term is labelled`);
      assert.ok(part.type, `${build.id}: ${part.label} carries a display type`);
    }
    // The class base and the Constitution score are always named apart — the
    // two a player most often asks about.
    assert.ok(store.hpParts.some((p: { type: string }) => p.type === 'base'), `${build.id}: a base term`);
    assert.ok(store.hpParts.some((p: { type: string }) => p.type === 'ability'), `${build.id}: an ability term`);
  }
});

/** The Sentinel/Ranger hybrid the companions lane re-cuts its fixtures from. */
const HYBRID = {
  version: 3,
  classInternalId: 'ID_INTERNAL_CLASS_HYBRID',
  raceInternalId: 'ID_FMP_RACE_7',
  baseAbilities: { Str: 11, Con: 13, Dex: 16, Int: 10, Wis: 14, Cha: 12 },
  resolvedChoices: {
    'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0': 'ID_FMP_HYBRID_CLASS_894',
    'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:1': 'ID_FMP_HYBRID_CLASS_355',
  },
  trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
};

test('PHB3 p.136: a hybrid averages its two classes\' surges and rounds DOWN', async () => {
  // Regression: surges became the sum of their parts, and the two class
  // shares average to a half — the sheet read 7.5 at 10 and 8.5 at 14 where
  // getStat had always floored them to 7 and 8. The rounding is a term now,
  // so the list still adds to the number the sheet shows.
  for (const [level, expected] of [[10, 7], [14, 8]] as Array<[number, number]>) {
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store = useBuilderV3Store();
    await store.init();
    const ok = await store.restoreFromPayload({ ...structuredClone(HYBRID), level }, 'hybrid surges', null);
    assert.equal(ok, true, `restore failed — ${store.error}`);
    for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
    store.recompute();

    assert.equal(store.surges, expected, `level ${level}: surges are ${expected}, not ${store.surges}`);
    assert.equal(Number.isInteger(store.surges), true, `level ${level}: and a whole number`);
    assert.equal(sum(store.surgeParts), store.surges,
      `level ${level}: the parts still add to it — ${JSON.stringify(store.surgeParts)}`);

    // The rounding is stated, not hidden inside a share.
    const raw = store.surgeParts.filter((p: { label: string }) => p.label !== 'rounded down');
    if (sum(raw) !== store.surges) {
      const rounding = store.surgeParts.find((p: { label: string }) => p.label === 'rounded down');
      assert.ok(rounding, `level ${level}: the half point is named (${JSON.stringify(store.surgeParts)})`);
      assert.match(rounding.note, /hybrid/i);
      assert.equal(rounding.value, store.surges - sum(raw));
    }

    assert.equal(Number.isInteger(store.hp), true, `level ${level}: max HP is whole too`);
    assert.equal(sum(store.hpParts), store.hp);
  }
});

test('the captions describe the numbers the sheet shows', async () => {
  const store = await seat('ID_FMP_CLASS_3', 12);
  assert.equal(store.bloodiedCaption, `half your maximum hit points (${store.hp})`);
  assert.match(store.surgeValueCaption, new RegExp(`a quarter of your maximum hit points \\(${store.hp}\\)`));
  // The caption explains the number the sheet renders, whatever is added on top.
  const quarter = Math.floor(store.hp / 4);
  assert.ok(store.surgeValue >= quarter, `surge value ${store.surgeValue} is at least the quarter ${quarter}`);
  if (store.surgeValue === quarter) {
    assert.equal(store.surgeValueCaption, `a quarter of your maximum hit points (${store.hp})`,
      'with nothing added, the caption is just the rule');
  }
});

test('a feat that adds hit points becomes its own named term, and the total moves with it', async () => {
  const store = await seat('ID_FMP_CLASS_3', 1);
  const before = store.hp;
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_171');                    // Toughness
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_171', name: 'Toughness' }]);
  store.recompute();
  for (let i = 0; i < 40 && store.hp === before; i++) await new Promise(r => setTimeout(r, 50));

  assert.ok(store.hp > before, `Toughness raised max HP (${before} → ${store.hp})`);
  assert.equal(sum(store.hpParts), store.hp, 'and the breakdown still adds to the number');
  const named = store.hpParts.find((p: { label: string }) => /toughness/i.test(p.label));
  assert.ok(named, `Toughness is its own term (got ${JSON.stringify(store.hpParts.map((p: { label: string }) => p.label))})`);
  assert.equal(named.value, store.hp - before, 'carrying exactly what it added');
});

test('the ghost template shows as the halving it is, not as a smaller class base', async () => {
  const store = await seat('ID_FMP_CLASS_3', 12);
  const before = store.hp;
  store.characterTemplate = { id: 'ghost' };   // isGhost is derived from the template
  store.recompute();
  assert.equal(store.hp, Math.floor(before / 2), 'Dragon 420 p.32: max HP becomes the bloodied value');
  assert.equal(sum(store.hpParts), store.hp, 'the breakdown follows the number');
  const last = store.hpParts[store.hpParts.length - 1];
  assert.equal(last.label, 'Ghost template');
  assert.equal(last.value, store.hp - before, 'the halving is one negative term, so the parts still add up');
  assert.deepEqual(store.surgeParts.map((p: { label: string }) => p.label), ['Ghost template']);
  assert.equal(store.surges, 2, 'and a ghost has two surges');
});
