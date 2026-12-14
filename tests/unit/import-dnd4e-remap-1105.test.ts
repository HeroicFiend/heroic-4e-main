/**
 * 0.8.351 (lane E-EXPORT2, owed list item 37): importing a Character Builder save whose ids our data files elsewhere.
 * An option outside the class's grant closure (Bow Hunter, chosen under the Hunter's Archery Style) is matched among
 * its parent's own select options, read by the parent's id, before any name search; the reverse direction (a save
 * built with a community .part, our data under official ids) on a real file; and a subscribed homebrew pack's own ids
 * are never re-keyed onto an official element by name.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { closureTwins, optionTwins, parseDnd4eFile, remapUnknownIds, type ClosureEntry } from '../../packages/client/src/utils/importDnd4e.ts';
import { needsFiles } from './helpers/needs-files.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

/** Prod's answers for the Hunter (the 2026-11-03 closure fixture; Archery Style's options read 2026-11-05 from
 *  /api/interpreter/category-options/ID_DBB_CLASS_FEATURE_100010). */
const HUNTER_CLOSURE = (JSON.parse(readFileSync('tests/data/cb/hunter-closure-1103.json', 'utf8')) as { entries: ClosureEntry[] }).entries;
const ARCHERY_STYLE_RULES = [{ tag: 'select', attrs: { type: 'Class Feature', number: '1', category: 'ID_DBB_CLASS_FEATURE_100010' } }];
const ARCHERY_OPTIONS = [
  { internalId: 'ID_DBB_CLASS_FEATURE_100032', name: 'Bow Hunter', elementType: 'Class Feature' },
  { internalId: 'ID_DBB_CLASS_FEATURE_100033', name: 'Crossbow Hunter', elementType: 'Class Feature' },
];

test('optionTwins: Bow Hunter is found among Archery Style\'s own options, by the parent\'s (mapped) id', () => {
  const named = new Map([['ID_FMP_CLASS_FEATURE_3323', { name: 'Bow Hunter', type: 'Class Feature' }]]);
  const options = new Map([['ID_DBB_CLASS_FEATURE_100010', ARCHERY_OPTIONS]]);
  const parent = () => 'ID_DBB_CLASS_FEATURE_100010';
  assert.deepEqual([...optionTwins(named, ['ID_FMP_CLASS_FEATURE_3323'], parent, options)], [['ID_FMP_CLASS_FEATURE_3323', 'ID_DBB_CLASS_FEATURE_100032']]);
  // Two options of that name, or a parent we hold no options for: left for the search.
  const twice = new Map([['ID_DBB_CLASS_FEATURE_100010', [...ARCHERY_OPTIONS, { ...ARCHERY_OPTIONS[0], internalId: 'ID_X_1' }]]]);
  assert.equal(optionTwins(named, ['ID_FMP_CLASS_FEATURE_3323'], parent, twice).size, 0);
  assert.equal(optionTwins(named, ['ID_FMP_CLASS_FEATURE_3323'], () => 'ID_OTHER', options).size, 0);
});

/** A fetch that answers from the recorded prod rows and counts what it was asked. */
function stubFetch(answer: (path: string, body: { ids?: string[] } | null) => unknown) {
  const calls: string[] = [];
  const prev = globalThis.fetch;
  globalThis.fetch = (async (u: string, init?: { body?: string }) => {
    const path = String(u);
    calls.push(path);
    const body = init?.body ? JSON.parse(init.body) : null;
    return new Response(JSON.stringify(answer(path, body)), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

test('Hunter_1.dnd4e (a real official-pack save): Bow Hunter comes through its parent\'s options, never the name search', needsFiles('tests/parity/files/Hunter_1.dnd4e'), async () => {
  const parsed = parseDnd4eFile(readFileSync('tests/parity/files/Hunter_1.dnd4e', 'utf8'));
  const stub = stubFetch((path, body) => {
    if (path.includes('/api/interpreter/entry-bundles')) {
      const ids = body?.ids ?? [];
      if (ids.includes('ID_FMP_CLASS_788')) return { entries: HUNTER_CLOSURE };
      if (ids.includes('ID_DBB_CLASS_FEATURE_100010')) return { entries: [{ internalId: 'ID_DBB_CLASS_FEATURE_100010', name: 'Archery Style', elementType: 'Class Feature', rules: ARCHERY_STYLE_RULES }] };
      return { entries: [] };
    }
    if (path.includes('/api/interpreter/category-options/ID_DBB_CLASS_FEATURE_100010')) return { options: ARCHERY_OPTIONS };
    if (path.includes('/api/interpreter/category-options/')) return { options: [] };
    return { items: [] };
  });
  try {
    const out = await remapUnknownIds([...(parsed.treeChoices ?? []), ...(parsed.grantsChildren ?? [])], ['Hunter'], ['ID_FMP_CLASS_788', 'ID_FMP_RACE_4']);
    assert.equal(out.get('ID_FMP_CLASS_FEATURE_3322'), 'ID_DBB_CLASS_FEATURE_100010', 'Archery Style by the closure');
    assert.equal(out.get('ID_FMP_CLASS_FEATURE_3323'), 'ID_DBB_CLASS_FEATURE_100032', 'Bow Hunter by its parent\'s options');
    assert.ok(!stub.calls.some(c => c.includes('/api/search') && /Bow%20Hunter/.test(c)), 'Bow Hunter was never searched by name');
  } finally { stub.restore(); }
});

test('the reverse direction on a real .part-built file: a community-pack Hexblade (ID_WOG_*) onto official-id twins', () => {
  // CB_Gold_L21_Hexblade.dnd4e was built in the offline builder with CBLoader's community Hexblade part (95 ID_WOG_*
  // references). Our data files the Hexblade under those same ids today, so prod maps nothing (measured 2026-11-05:
  // 0 mappings, 7 bundle reads, no search). Here our data is made to file the same class under OFFICIAL ids — the
  // direction E-EXPORT could not test — and every class feature and pact the file chose finds its official twin.
  const parsed = parseDnd4eFile(readFileSync('tests/parity/files/CB_Gold_L21_Hexblade.dnd4e', 'utf8'));
  const wog = [...(parsed.treeChoices ?? []), ...(parsed.grantsChildren ?? [])].filter(c => /^ID_WOG_HEXBLADE_(CLASS_FEATURE|TRAIT_PACKAGE)/.test(c.internalId));
  const named = new Map<string, { name: string; type: string }>();
  for (const c of wog) if (c.name) named.set(c.internalId, { name: c.name, type: c.type });
  // A twin is matched only when exactly one candidate carries the name.
  const nameCount = new Map<string, number>();
  for (const { name } of named.values()) nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  const closure: ClosureEntry[] = [...named].map(([, n], i) => ({ internalId: `ID_FMP_CLASS_FEATURE_9${String(i).padStart(4, '0')}`, name: n.name, elementType: n.type }));
  const twinOf = new Map([...named.keys()].map((id, i) => [id, closure[i].internalId]));
  const unique = [...named].filter(([, n]) => nameCount.get(n.name) === 1).map(([id]) => id);
  assert.ok(unique.length >= 20, `${unique.length} uniquely named features`);
  // Unknown to our data: mapped by name and type within the class closure.
  const out = closureTwins(named, new Set(), closure);
  for (const id of unique) assert.equal(out.get(id), twinOf.get(id), id);
  // Known to our data too (both families present): still mapped, across the id families.
  const known = closureTwins(named, new Set(named.keys()), closure);
  for (const id of unique) assert.equal(known.get(id), twinOf.get(id), `${id} (known)`);
});

test('a homebrew pack\'s own ids (a .part shaped like a user\'s races pack) are never re-keyed onto an official element by name', async () => {
  const part = readFileSync('tests/fixtures/races-pack-sample.part', 'utf8');
  const els = [...part.matchAll(/<RulesElement\s[^>]*>/g)].map(m => {
    const a = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(m[0])?.[1] ?? '';
    return { name: a('name'), type: a('type'), id: a('internal-id') };
  }).filter(e => e.id);
  const race = els.find(e => e.type === 'Race')!;
  const choices = els.filter(e => e.type === 'Racial Trait' || e.type === 'Feat').map((e, i) => ({
    type: e.type, internalId: e.id, name: e.name, index: i, parentType: 'Race', parentInternalId: race.id, parentName: race.name,
  }));
  assert.ok(choices.length >= 4, `${choices.length} homebrew picks`);
  // The worst case: an official element of each name exists, so the name search would find one every time.
  const stub = stubFetch((path) => {
    if (path.includes('/api/search')) {
      const q = decodeURIComponent(/q=([^&]*)/.exec(path)?.[1] ?? '');
      return { items: [{ entry: { name: q, internalId: `ID_FMP_OFFICIAL_${q.length}` } }] };
    }
    return path.includes('category-options') ? { options: [] } : { entries: [] };
  });
  try {
    const homebrew = new Set(els.map(e => e.id));
    const guarded = await remapUnknownIds(choices, [], [race.id], id => homebrew.has(id));
    assert.equal(guarded.size, 0, 'the subscribed pack knows them: left as they are');
    assert.equal(stub.calls.filter(c => c.includes('/api/search')).length, 0);
    // Without the pack (not subscribed) the name search runs, as before.
    const open = await remapUnknownIds(choices, [], [race.id]);
    assert.ok(open.size > 0);
  } finally { stub.restore(); }
});
