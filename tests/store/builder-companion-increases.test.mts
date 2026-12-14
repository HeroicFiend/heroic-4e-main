/**
 * A companion's own ability increases were unreachable.
 *
 * Martial Power p.39: a beast companion raises two ability scores by 1 at
 * 4th, 8th, 14th, 18th, 24th and 28th level. `companionProviders.ts` reads
 * those picks from the character's own
 * `Companion Ability Increase (Level N):<companion source id>:<i>` choices —
 * but nothing in the builder ever wrote such a key. Nothing emits them as
 * pending selections, the Abilities step filtered on
 * `selectionType.startsWith('Ability Increase')` (which excludes them by
 * name), and no `:selection-types` list named them. A level-14 Ranger's wolf
 * simply never got its earned +1s, and above 3rd level that left the creature
 * unattributed.
 *
 * This drives the REAL builder store: pick Beast Mastery, pick the Wolf, and
 * check that the picker offers what the character earned, that resolving it
 * writes exactly the keys the reader expects, and that the real reader then
 * attributes them to that creature with nothing missing.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const RANGER = 'ID_FMP_CLASS_5';
const FIGHTING_STYLE = 'Class Feature:ID_FMP_CLASS_FEATURE_321:ID_FMP_CLASS_FEATURE_321';
const BEAST_MASTERY = 'ID_FMP_CLASS_FEATURE_1030';
const COMPANION_CHOICE = `Companion:${BEAST_MASTERY}:${RANGER}`;
const WOLF = 'ID_FMP_COMPANION_8';

const settle = (ms = 900) => new Promise(r => setTimeout(r, ms));

/** A Ranger who has taken Beast Mastery and chosen the Wolf. */
async function beastRanger(level: number) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(RANGER);
  store.setLevel(level);
  store.recompute();
  await settle();
  await store.resolveChoice(FIGHTING_STYLE, BEAST_MASTERY);
  store.recompute();
  await settle();
  await store.resolveChoice(COMPANION_CHOICE, WOLF);
  store.recompute();
  await settle();
  store.recompute();
  return store;
}

test('the builder offers a companion the increases it has earned, and only those', async () => {
  const store = await beastRanger(8);
  assert.ok(store.pendingSelections.some((s: { selectionType: string }) => s.selectionType === 'Companion'),
    'the companion provider is live');

  const rows = store.companionAbilityIncreaseSelections;
  assert.deepEqual(rows.map((r: { level: number }) => r.level), [4, 8],
    `a level-8 build has passed 4th and 8th (got ${JSON.stringify(rows)})`);
  for (const row of rows) {
    assert.equal(row.count, 2, 'two +1s at each of them');
    assert.equal(row.sourceEntryId, BEAST_MASTERY, 'keyed by the feature that grants the companion');
    assert.equal(row.companionName, 'Wolf', 'and named for the creature the player picked');
    assert.equal(row.selectionType, `Companion Ability Increase (Level ${row.level})`);
  }
  assert.equal(store.companionAbilityIncreasesPending.length, 2, 'both are unanswered to begin with');
});

test('resolving the picks writes the keys the companion reader expects', async () => {
  const store = await beastRanger(8);
  for (const row of store.companionAbilityIncreaseSelections) {
    await store.resolveChoice(`${row.selectionType}:${row.sourceEntryId}:0`, 'Str');
    await store.resolveChoice(`${row.selectionType}:${row.sourceEntryId}:1`, 'Con');
  }
  store.recompute();
  assert.equal(store.companionAbilityIncreasesPending.length, 0, 'nothing is left open');

  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(payload.resolvedChoices[`Companion Ability Increase (Level 4):${BEAST_MASTERY}:0`], 'Str');
  assert.equal(payload.resolvedChoices[`Companion Ability Increase (Level 8):${BEAST_MASTERY}:1`], 'Con');

  // The real reader, on the real stamp: the creature gets its increases.
  const snapshot = store.cachedStatsSnapshot();
  const provider = (snapshot.selectedCompanionProviders ?? [])[0];
  assert.ok(provider, `the companion is stamped (got ${JSON.stringify(snapshot.selectedCompanionProviders)})`);
  assert.equal(provider.companionId, WOLF);

  const { companionAbilityIncreasesFrom } = await import('../../packages/client/src/utils/companionProviders.js');
  const attributed = companionAbilityIncreasesFrom(payload.resolvedChoices, provider, 8);
  assert.deepEqual(attributed.increases, { Str: 2, Con: 2 }, 'one +1 per slot, per earned level');
  assert.deepEqual(attributed.attributed, [4, 8]);
  assert.deepEqual(attributed.missing, [], 'nothing the creature earned is left unattributed');
});

test('a level-3 companion has earned nothing yet, and is asked for nothing', async () => {
  const store = await beastRanger(3);
  assert.deepEqual(store.companionAbilityIncreaseSelections, [],
    'the first increase is at 4th; below that the picker is silent');
  assert.equal(store.companionAbilityIncreasesPending.length, 0);
});

test('an orphaned companion choice from a class the character no longer has earns nothing', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 8, classInternalId: 'ID_FMP_CLASS_9',      // a Wizard
    baseAbilities: { Str: 10, Con: 14, Dex: 13, Int: 18, Wis: 12, Cha: 10 },
    // …carrying a Ranger's companion choice from an earlier life.
    resolvedChoices: { [COMPANION_CHOICE]: WOLF },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
  }, 'orphan companion', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await settle();
  store.recompute();

  assert.deepEqual(store.companionAbilityIncreaseSelections, [],
    'no live provider, so no increases are offered for it');
  assert.equal(store.resolvedChoices[COMPANION_CHOICE], WOLF,
    'and the stale choice is kept, not discarded — re-taking the class restores it');
});
