/**
 * 0.8.331 (owed since 0.8.330): "Skill Training: …" picks from an entry the build no longer has persisted on saves.
 *
 * A resolved choice is keyed `<type>:<source entry>` and the source is the entry whose select asked (a feat, a class
 * feature). When the source left the build — a removed feat, a changed class, a pick made while 0.8.330's batch
 * bundle bug scoped a feat to the race and class chains — the `Skill Training:<source>` pick stayed: the restore
 * fetches every choice VALUE's bundle, so the skill went on being trained and the pick rode every save.
 * utils/orphanedChoices.ts: recompute skips such a pick (as it already skipped orphaned `Power:` picks), the restore
 * strips it once the build's bundles have loaded (a load-time heal, payloadHealedAt), and serializePayload never
 * writes one back.
 *
 * Fixtures: Human (ID_FMP_RACE_7) Wizard (ID_FMP_CLASS_9), Toughness and Undead Hunter (tests/data/bundles); the
 * leaked value is ID_INTERNAL_SKILL_TRAINING_STREETWISE (scaffolding) — Streetwise is no wizard class skill.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/orphaned-skill-training-0831.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const ABILITIES = { Str: 10, Con: 13, Dex: 14, Int: 18, Wis: 12, Cha: 10 };
const HUMAN = 'ID_FMP_RACE_7';
const WIZARD = 'ID_FMP_CLASS_9';
const TOUGHNESS = { id: 'uuid-toughness', internalId: 'ID_FMP_FEAT_171', name: 'Toughness' };
const UNDEAD_HUNTER = { id: 'uuid-undead', internalId: 'ID_FMP_FEAT_1101', name: 'Undead Hunter' };
const PICK = `Skill Training:${UNDEAD_HUNTER.internalId}`;
const STREETWISE = 'ID_INTERNAL_SKILL_TRAINING_STREETWISE';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** The +5 a Skill Training entry adds ("Streetwise Trained") — what a trained skill reads. */
const streetwiseTrained = (store: { context: unknown }) =>
  ((store.context as { stats?: Map<string, number> } | null)?.stats?.get('Streetwise Trained') ?? 0) > 0;

async function restore(selectedFeats: Array<typeof TOUGHNESS>, label: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 2, raceInternalId: HUMAN, classInternalId: WIZARD,
    baseAbilities: { ...ABILITIES },
    trainedSkills: ['Arcana', 'History', 'Insight', 'Religion'],
    selectedEquipment: [], selectedFeats, selectedPowers: {},
    resolvedChoices: { [`Race Ability Bonus:${HUMAN}`]: 'Int', [PICK]: STREETWISE },
  }, label, null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  // The feat bundles load in the background; the strip waits for them.
  for (let i = 0; i < 60 && !selectedFeats.every(f => store.featBundles.some(e => e.internalId === f.internalId)); i++) await sleep(50);
  for (let i = 0; i < 10; i++) await sleep(20);
  return store;
}

test('a Skill Training pick whose feat is not taken is stripped on load, trains nothing, and is not saved', async () => {
  const store = await restore([TOUGHNESS], 'orphan on load');
  assert.equal(store.resolvedChoices[PICK], undefined, 'stripped from the state once the bundles landed');
  assert.ok(!streetwiseTrained(store), 'Streetwise is not trained by a feat the character does not have');
  const saved = store.serializePayload() as { resolvedChoices: Record<string, string> };
  assert.equal(saved.resolvedChoices[PICK], undefined, 'not in the payload');
  assert.equal(saved.resolvedChoices[`Race Ability Bonus:${HUMAN}`], 'Int', 'the other picks stay');
  assert.ok(store.payloadHealedAt > 0, 'a load-time heal: the page re-baselines instead of cloud-saving it');
});

test('the same pick under a TAKEN feat stays; removing the feat takes it out of the payload', async () => {
  const store = await restore([TOUGHNESS, UNDEAD_HUNTER], 'live then removed');
  assert.equal(store.resolvedChoices[PICK], STREETWISE, 'a live source keeps its pick');
  assert.ok(streetwiseTrained(store), 'and it trains the skill');
  let saved = store.serializePayload() as { resolvedChoices: Record<string, string> };
  assert.equal(saved.resolvedChoices[PICK], STREETWISE);

  await store.setSelectedFeats([TOUGHNESS]);
  for (let i = 0; i < 20; i++) await sleep(25); // the prune runs after the change (fire-and-forget)
  saved = store.serializePayload() as { resolvedChoices: Record<string, string> };
  assert.equal(saved.resolvedChoices[PICK], undefined, 'gone from the payload');
  assert.ok(!streetwiseTrained(store));
});

test('the save drops a pick left behind by a path that never pruned it', async () => {
  const store = await restore([TOUGHNESS], 'orphan on save');
  // A pick that reached the state without its feat (an older client, an import): put it back by hand.
  store.resolvedChoices = { ...store.resolvedChoices, [PICK]: STREETWISE };
  store.recompute();
  assert.ok(!streetwiseTrained(store), 'recompute skips it, as it skips an orphaned Power: pick');
  const saved = store.serializePayload() as { resolvedChoices: Record<string, string> };
  assert.equal(saved.resolvedChoices[PICK], undefined, 'and the save does not write it back');
});
