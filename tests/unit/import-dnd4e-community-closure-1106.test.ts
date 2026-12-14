/**
 * 0.8.353 (lane E-EXPORT3, OWED-0.8.351 E-EXPORT2 "unverified"): importing a save whose class is COMMUNITY-built while
 * our data files the same class under OFFICIAL ids — the closure direction E-EXPORT2 could only test with a real file
 * against a constructed closure (import-dnd4e-remap-1105.test.ts, the Hexblade).
 *
 * No such save exists among the 13 real files: the three community families in them (ID_WOG_ Hexblade, ID_TIV_
 * Domination domain, ID_DRU_ dwarf subrace) are filed under those same community ids in prod (checked 2026-11-06:
 * /api/search "Channel Divinity (Domination)" → ID_TIV_CLASS_FEATURE_DRAGON_409-1), so prod maps nothing for them. This
 * test therefore builds the file from a real one's shape — CB_Gold_L15_Slayer.dnd4e, every class feature re-keyed to a
 * community prefix the way CBLoader's community parts key theirs (the Hexblade file: an official class id, ID_WOG_*
 * features) — and runs the importer's remap against PROD's real Slayer closure (tests/data/cb/slayer-closure-1106.json,
 * recorded once). A second file also re-keys the class itself; before 0.8.353 that file's closure came back empty (the
 * closure was read by the file's own, unknown, class id) and every feature fell to the name search.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { parseDnd4eFile, remapUnknownIds, type ClosureEntry } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

const CLOSURE = (JSON.parse(readFileSync('tests/data/cb/slayer-closure-1106.json', 'utf8')) as { entries: ClosureEntry[] }).entries;
const REAL = readFileSync('tests/parity/files/CB_Gold_L15_Slayer.dnd4e', 'utf8');

/** The real file with its official class-feature ids re-keyed to a community prefix (and the class too, `classToo`). */
function communityFile(classToo: boolean): { xml: string; rekeyed: Map<string, string> } {
  const rekeyed = new Map<string, string>();
  let xml = REAL.replace(/internal-id="ID_FMP_CLASS_FEATURE_([^"]+)"/g, (_m, n: string) => {
    const to = `ID_CMTY_SLAYER_CLASS_FEATURE_${n}`;
    rekeyed.set(to, `ID_FMP_CLASS_FEATURE_${n}`);
    return `internal-id="${to}"`;
  });
  if (classToo) {
    xml = xml.replace(/internal-id="ID_FMP_CLASS_716"/g, 'internal-id="ID_CMTY_CLASS_SLAYER"');
    rekeyed.set('ID_CMTY_CLASS_SLAYER', 'ID_FMP_CLASS_716');
  }
  return { xml, rekeyed };
}

/** Prod's answers: the Slayer closure for the class id, our known ids for a known-check, the class by name; every other
 *  name search answers a WRONG same-named element (the worst case: another class files a feature of that name), so a
 *  match that came from the search instead of the closure shows. */
function stubFetch() {
  const calls: string[] = [];
  const prev = globalThis.fetch;
  const ours = new Map(CLOSURE.map(e => [e.internalId, e]));
  globalThis.fetch = (async (u: string, init?: { body?: string }) => {
    const path = String(u);
    calls.push(path);
    const body = init?.body ? JSON.parse(init.body) as { ids?: string[] } : null;
    let answer: unknown = { items: [] };
    if (path.includes('/api/interpreter/entry-bundles')) {
      const ids = body?.ids ?? [];
      answer = { entries: ids.includes('ID_FMP_CLASS_716') ? CLOSURE : ids.map(id => ours.get(id)).filter(Boolean) };
    } else if (path.includes('/api/interpreter/category-options/')) {
      answer = { options: [] };
    } else if (path.includes('/api/search')) {
      const q = decodeURIComponent(/q=([^&]*)/.exec(path)?.[1] ?? '');
      const category = /category=([^&]*)/.exec(path)?.[1] ?? '';
      answer = category === 'class' && q === 'Slayer'
        ? { items: [{ entry: { name: 'Slayer', internalId: 'ID_FMP_CLASS_716' } }] }
        : { items: [{ entry: { name: q, internalId: `ID_WRONG_${q.length}` } }] };
    }
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

/** The re-keyed features a closure match can find: named once in the closure, under that type. */
function findable(parsedNames: Map<string, { name: string; type: string }>, rekeyed: Map<string, string>): string[] {
  return [...rekeyed.keys()].filter(id => {
    const n = parsedNames.get(id);
    if (!n) return false;
    return CLOSURE.filter(e => e.elementType === n.type && e.name.trim().toLowerCase() === n.name.trim().toLowerCase()).length === 1;
  });
}

async function run(classToo: boolean) {
  const { xml, rekeyed } = communityFile(classToo);
  const parsed = parseDnd4eFile(xml);
  const choices = [...(parsed.treeChoices ?? []), ...(parsed.grantsChildren ?? [])];
  const names = new Map<string, { name: string; type: string }>();
  for (const c of choices) {
    if (c.name) names.set(c.internalId, { name: c.name, type: c.type });
    if (c.parentName) names.set(c.parentInternalId, { name: c.parentName, type: c.parentType });
  }
  const rootEls = [...xml.matchAll(/<RulesElement name="([^"]*)" type="(Class|Race)" internal-id="([^"]+)"/g)].map(m => ({ name: m[1], type: m[2], internalId: m[3] }));
  const roots = rootEls.map(r => r.internalId);
  const stub = stubFetch();
  try {
    const out = await remapUnknownIds(choices, ['Slayer'], [...new Set(roots)], undefined, rootEls);
    return { out, rekeyed, names, calls: stub.calls };
  } finally { stub.restore(); }
}

test('a community-keyed Slayer (official class id) maps its features onto prod\'s official ids through the closure', async (t) => {
  const { out, rekeyed, names } = await run(false);
  const want = findable(names, rekeyed);
  const seen = [...rekeyed.keys()].filter(id => names.has(id));
  assert.ok(want.length >= 10, `${want.length} of ${seen.length} re-keyed features the file names are findable in the closure`);
  const right = want.filter(id => out.get(id) === rekeyed.get(id));
  t.diagnostic(`re-keyed ids the file names: ${seen.length}; findable in the closure: ${want.length}; mapped right: ${right.length}; mapped at all: ${seen.filter(id => out.has(id)).length}`);
  assert.equal(right.length, want.length, `mapped right: ${right.length} of ${want.length}`);
  // None of them came from the (deliberately wrong) name search.
  assert.ok(![...out.values()].some(v => v.startsWith('ID_WRONG_') && want.some(id => out.get(id) === v)));
});

test('the class itself community-keyed: found by name, and its closure is read from OUR id (empty before 0.8.353)', async () => {
  const { out, rekeyed, names, calls } = await run(true);
  assert.equal(out.get('ID_CMTY_CLASS_SLAYER'), 'ID_FMP_CLASS_716', 'the class by its exact name');
  assert.ok(calls.some(c => /category=class/.test(c) && /q=Slayer/.test(c)));
  const want = findable(names, rekeyed).filter(id => id !== 'ID_CMTY_CLASS_SLAYER');
  const right = want.filter(id => out.get(id) === rekeyed.get(id));
  assert.ok(want.length >= 10);
  assert.equal(right.length, want.length, `mapped right: ${right.length} of ${want.length}`);
});
