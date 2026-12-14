/**
 * 0.8.342 (a user's Forgotten Heroes: Scythe and Shroud .part): a character built on a part-imported class saved its
 * class bundle with every other element of the pack (673 of them, about 700 KB of a 1 MB document), and on reopening
 * the save was regrouped by id, so the class came back as its bare entry: the implement pick vanished, and the delve's
 * headless derivation could not find a picked build. Now the save keeps the elements the character uses, each marked
 * with its root, and both the live cache and the headless runtime file them back under that root.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { groupSnapshotEntries, homebrewSnapshotSources, SNAPSHOT_ROOT_FIELD } from '../../packages/client/src/utils/homebrewSnapshotSources.ts';
import {
  seedHomebrewCache,
  getCachedHomebrewEntries,
  bundleForAttachedSource,
  homebrewSnapshotEntries,
  payloadIdTokens,
  __clearHomebrewCache,
} from '../../packages/client/src/utils/homebrewResolve.ts';
import { createCharacterSnapshotData } from '../../packages/client/src/api/characterSnapshotData.ts';

type E = { internalId: string; name: string; rules: Array<{ tag: string; attrs: Record<string, string> }>; specifics: Record<string, string>; [k: string]: unknown };
const ROOT = 'homebrew:ss:dw';
const g = (name: string, type = 'Class Feature') => ({ tag: 'grant', attrs: { name, type } });
const sel = (Category: string, type: string) => ({ tag: 'select', attrs: { type, Category, number: '1' } });
const el = (internalId: string, name: string, rules: E['rules'] = []): E => ({ internalId, name, rules, specifics: { '_Homebrew Pack': 'Scythe' } });

// The class bundle as the live resolver builds it: the root (aliasing its original id) and every pack sibling.
function classBundle(): E[] {
  return [
    el(ROOT, 'Deathwarden', [g('ID_TIV_CLASS_1', 'Alias'), g('ID_INTERNAL_GRANTS_DW', 'Grants'), sel('$$CLASS', 'Build')]),
    el(`${ROOT}#trait0`, 'Deathwarden trait'),
    el('ID_INTERNAL_GRANTS_DW', 'Deathwarden grants', [g('ID_TIV_FEATURE_1'), sel('ID_INTERNAL_GRANTS_DW_IMPLEMENTS', 'Class Feature')]),
    el('ID_TIV_FEATURE_1', 'Shroud of Dust', [g('ID_TIV_POWER_1', 'Power')]),
    el('ID_TIV_POWER_1', 'Chill of Tartarus'),
    el('ID_TIV_BUILD_1', 'Channeling Deathwarden', [g('ID_TIV_FEATURE_B1')]),
    el('ID_TIV_FEATURE_B1', 'Channel Grave'),
    el('ID_TIV_BUILD_2', 'Portal Deathwarden'),
    el('ID_TIV_IMPL_1', 'Heavy Shield Attunement'),
    el('ID_TIV_IMPL_2', 'Scythe Attunement'),
    el('ID_TIV_UNRELATED', 'A Necromancer power'),
  ];
}

beforeEach(() => __clearHomebrewCache());

test('the save keeps what the character uses: the grant chain, the picks the payload names, and what those grant', () => {
  seedHomebrewCache(classBundle() as never); // a legacy save: siblings follow their root
  assert.equal(getCachedHomebrewEntries([ROOT]).length, 11, 'regrouped under the root, not filed under their own ids');
  const payload = { classInternalId: ROOT, resolvedChoices: { [`Build:${ROOT}`]: 'ID_TIV_BUILD_1', 'Class Feature:ID_INTERNAL_GRANTS_DW_IMPLEMENTS': 'ID_TIV_IMPL_1' }, homebrewSnapshot: { entries: [{ internalId: 'ID_TIV_BUILD_2' }] } };
  const saved = homebrewSnapshotEntries([ROOT], payloadIdTokens(payload)) as E[];
  assert.deepEqual(saved.map(e => e.internalId), [
    ROOT, `${ROOT}#trait0`, 'ID_INTERNAL_GRANTS_DW', 'ID_TIV_FEATURE_1', 'ID_TIV_POWER_1', 'ID_TIV_BUILD_1', 'ID_TIV_FEATURE_B1', 'ID_TIV_IMPL_1',
  ]);
  assert.ok(saved.filter(e => !e.internalId.startsWith('homebrew:')).every(e => e[SNAPSHOT_ROOT_FIELD] === ROOT), 'each carried element names its root');
  assert.equal(saved[0][SNAPSHOT_ROOT_FIELD], undefined, 'pack entries themselves are not marked');
});

test('a reopened save files each carried element back under its root, and a pick by original id is found', () => {
  seedHomebrewCache(classBundle() as never);
  const saved = homebrewSnapshotEntries([ROOT], payloadIdTokens({ resolvedChoices: { b: 'ID_TIV_BUILD_1' } }));
  __clearHomebrewCache();
  // Out of order on purpose: the mark, not the position, decides.
  seedHomebrewCache([...saved].reverse() as never);
  const bundle = getCachedHomebrewEntries([ROOT]);
  assert.ok(bundle.some(e => e.internalId === 'ID_TIV_FEATURE_1'));
  assert.equal(bundleForAttachedSource('ID_TIV_BUILD_1')?.some(e => e.internalId === ROOT), true);
});

test('grouping: marked entries follow their mark, older saves follow the root before them, junk is dropped', () => {
  const { byRoot, carrierOf } = groupSnapshotEntries([
    { internalId: 'ID_BEFORE_ANY_ROOT', rules: [] },
    { internalId: 'homebrew:p:a', rules: [] },
    { internalId: 'ID_A_1', rules: [] },
    { internalId: 'homebrew:p:b', rules: [] },
    { internalId: 'ID_A_2', rules: [], [SNAPSHOT_ROOT_FIELD]: 'homebrew:p:a' },
    { internalId: 'ID_B_1', rules: [] },
    null, 'x', { internalId: 'ID_NO_RULES' },
  ]);
  assert.deepEqual([...byRoot.keys()], ['homebrew:p:a', 'homebrew:p:b']);
  assert.deepEqual(byRoot.get('homebrew:p:a')!.map(e => e.internalId), ['homebrew:p:a', 'ID_A_1', 'ID_A_2']);
  assert.deepEqual(byRoot.get('homebrew:p:b')!.map(e => e.internalId), ['homebrew:p:b', 'ID_B_1']);
  assert.equal(carrierOf.get('ID_A_2'), 'homebrew:p:a');
  assert.equal(carrierOf.has('ID_BEFORE_ANY_ROOT'), false);
});

test('the delve\'s headless derivation serves a picked build from the save, never asking the compendium', async () => {
  seedHomebrewCache(classBundle() as never);
  const saved = homebrewSnapshotEntries([ROOT], payloadIdTokens({ resolvedChoices: { b: 'ID_TIV_BUILD_1' } }));
  const { entries, roots } = homebrewSnapshotSources({ homebrewSnapshot: { entries: saved } });
  assert.deepEqual([...roots], [ROOT]);
  let asked = 0;
  const runtime = createCharacterSnapshotData({
    homebrewEntries: entries,
    fetch: (async () => { asked++; throw new Error('the compendium was asked'); }) as never,
  });
  try {
    const build = await runtime.loadEntryBundles(['ID_TIV_BUILD_1']);
    assert.ok(build.some(e => e.internalId === 'ID_TIV_BUILD_1'));
    const cls = await runtime.loadEntryBundles([ROOT]);
    assert.ok(cls.some(e => e.internalId === 'ID_TIV_FEATURE_1'), 'the class keeps its granted feature');
    assert.equal(asked, 0);
  } finally {
    runtime.dispose();
  }
});
