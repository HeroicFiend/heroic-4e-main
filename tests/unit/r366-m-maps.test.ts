/**
 * 0.8.366 lane M — maps at the campaign table.
 *
 * 1lD3s05x: "Reopening the VTT after switching maps results in tokens from the old map reappearing".
 * The campaign's tokens are one collection; until now a token named no map, and a map switch only dropped the old map's
 * tokens from the DM's screen — `syncAllTokensToFirestore` said "Clears existing tokens first" from the first commit
 * (2a1832561) and never did. Every later open (any seat, a reload) laid every document on the new map. Each token now
 * names its map (`mapId`) and a table holds the tokens of the map in view only. These tests fail on the old composable
 * (no `viewMapId`: every document lands in the store).
 *
 * Also pinned: a map set up ahead (ohCi0atm), the encounter path's hidden choice (DQ84dGWq), the table's square marks
 * (Discord Dec 7), the Zone Manager's round (Discord Dec 7) and the Library's map removal (vSSK5Xoj).
 *
 * Run: node --import tsx --test tests/unit/r366-m-maps.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { tokenWriteAllowed, isPermissionDenied } from '../../packages/client/src/utils/vttPermissions.ts';
import { cleanClocks } from '../../packages/client/src/utils/heroPublicState.ts';
import { cleanRevealSteps } from '../../packages/client/src/utils/creatureView.ts';
import { tokenOnMap, tokenMapOf, seedMapTokens } from '../../packages/client/src/utils/tokenMaps.ts';
import { cleanTableMarks, setMark, clearSquare, withTableMarks, hasMark } from '../../packages/client/src/utils/tableMarks.ts';
import { terrainSets } from '../../packages/client/src/engine/measurePath.ts';
import { placesHidden, readPlaceHidden, writePlaceHidden, placeHiddenKey } from '../../packages/client/src/utils/placeHidden.ts';
import { readRoster, writeRoster, encounterRosterKey } from '../../packages/client/src/utils/encounterRosterMemory.ts';

type Change = { type: 'added' | 'modified' | 'removed'; id: string; data?: Record<string, unknown> };

function harness() {
  const src = readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
  const store = {
    tokens: [] as Array<{ id: string; name?: string; mapId?: string | null }>,
    upsertToken(t: { id: string }) { const i = this.tokens.findIndex(x => x.id === t.id); if (i >= 0) this.tokens[i] = { ...this.tokens[i], ...t }; else this.tokens.push(t); },
    removeToken(id: string) { this.tokens = this.tokens.filter(t => t.id !== id); },
  };
  const listeners = new Map<string, { cb: (s: unknown) => void }>();
  const firestore = {
    collection: () => ({ q: 'all' }),
    query: (_ref: unknown, w: { q: string }) => ({ q: w.q }),
    where: (field: string, _op: string, value: unknown) => ({ q: `${field}==${value}` }),
    doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
    serverTimestamp: () => '<ts>',
    onSnapshot: (ref: { q: string }, ...args: unknown[]) => {
      const [cb] = args.filter(a => typeof a === 'function') as [(s: unknown) => void];
      listeners.set(ref.q, { cb });
      return () => { listeners.delete(ref.q); };
    },
    setDoc: async (ref: { path: string }, data: Record<string, unknown>) => { writes.push({ path: ref.path, data }); },
    deleteDoc: async () => {},
  };
  const modules: Record<string, unknown> = {
    vue: { ref: (v: unknown) => ({ value: v }) },
    'firebase/firestore': firestore,
    '../firebase.js': { getDb: () => ({}) },
    '../stores/mapEditor.js': { useMapEditorStore: () => store },
    '../utils/vttPermissions.js': { tokenWriteAllowed, isPermissionDenied },
    '../utils/heroPublicState.js': { cleanClocks },
    '../utils/creatureView.js': { cleanRevealSteps },
  };
  const exports: Record<string, unknown> = {};
  new Function('require', 'exports', code)((m: string) => {
    if (!(m in modules)) throw new Error(`unexpected import ${m}`);
    return modules[m];
  }, exports);
  const useTokenSync = exports.useTokenSync as (cid: string, opts?: unknown) => Record<string, (...a: any[]) => any>;
  const deliver = (q: string, changes: Change[]) => {
    const l = listeners.get(q);
    assert(l, `no listener on ${q}`);
    l.cb({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => changes.map(c => ({ type: c.type, doc: { id: c.id, data: () => c.data ?? {} } })) });
  };
  return { useTokenSync, writes, store, deliver };
}
const ids = (h: ReturnType<typeof harness>) => h.store.tokens.map(t => t.id).sort();

/** A user's campaign as production holds it (shape): the first map's party and its fight, every document without
 *  `mapId` (written before this release), and the session on the first map. */
const TAVERN_DOCS: Change[] = [
  { type: 'added', id: 'sekka', data: { name: 'Sekka', ownerId: 'p1', characterId: 'c1', hidden: false } },
  { type: 'added', id: 'nyx', data: { name: 'Nyx, Esquire', ownerId: 'p2', characterId: 'c2', hidden: false } },
  { type: 'added', id: 'archer', data: { name: 'Vain Hobgoblin Archer', ownerId: 'dm', hidden: false, currentHp: 0 } },
];

test('tokens belong to a map: a reload on the second map shows its tokens only, on the DM seat and a player seat', () => {
  // The DM's tab: the table is on the tavern; the old documents are claimed for it as they arrive.
  const h = harness();
  let view: string | null = 'tavern';
  let session: string | null = 'tavern';
  const dm = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => view, sessionMapId: () => session, newTokenMapId: () => view });
  dm.startSync();
  h.deliver('all', TAVERN_DOCS);
  assert.deepEqual(ids(h), ['archer', 'nyx', 'sekka']);
  assert.deepEqual(h.writes.filter(w => 'mapId' in w.data).map(w => [w.path.split('/').pop(), w.data.mapId]).sort(),
    [['archer', 'tavern'], ['nyx', 'tavern'], ['sekka', 'tavern']], 'the DM tab writes the map onto every older document');
  // Defeated and removed: the archer's document is deleted.
  h.deliver('all', [{ type: 'removed', id: 'archer' }]);
  // The DM puts the street up: nothing of the tavern's is on it.
  view = 'street'; dm.showViewMap(); session = 'street';
  assert.deepEqual(ids(h), [], 'the new map starts empty (as the reporter expected)');
  // Next encounter placed on the street.
  for (const id of ['ogre', 'goblin']) {
    const tok = { id, name: id, x: 1, y: 1, hidden: true, ownerId: 'dm' } as Record<string, unknown>;
    h.store.tokens.push(tok as never);
    void dm.addToken(tok);
    assert.equal(tok.mapId, 'street', 'a new token stands on the map in view');
  }
  dm.stopSync();

  // Reopening the table: a fresh tab on the street, the server's documents as they now stand.
  const h2 = harness();
  const dm2 = h2.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => 'street', sessionMapId: () => 'street', newTokenMapId: () => 'street' });
  dm2.startSync();
  h2.deliver('all', [
    { type: 'added', id: 'sekka', data: { name: 'Sekka', ownerId: 'p1', characterId: 'c1', hidden: false, mapId: 'tavern' } },
    { type: 'added', id: 'nyx', data: { name: 'Nyx, Esquire', ownerId: 'p2', characterId: 'c2', hidden: false, mapId: 'tavern' } },
    { type: 'added', id: 'ogre', data: { name: 'ogre', ownerId: 'dm', hidden: true, mapId: 'street' } },
    { type: 'added', id: 'goblin', data: { name: 'goblin', ownerId: 'dm', hidden: true, mapId: 'street' } },
  ]);
  assert.deepEqual(ids(h2), ['goblin', 'ogre'], "the DM's reload shows the street's tokens and none of the tavern's");
  assert.ok(!ids(h2).includes('archer'), 'the removed archer stays removed');

  // A player seat (sekka's owner) on the street: the shown tokens and their own — their own tavern token is not here.
  const h3 = harness();
  const p = h3.useTokenSync('c', { uid: () => 'p1', runsTable: () => false, viewMapId: () => 'street', sessionMapId: () => 'street' });
  p.startSync();
  h3.deliver('hidden==false', [
    { type: 'added', id: 'sekka', data: { name: 'Sekka', ownerId: 'p1', hidden: false, mapId: 'tavern' } },
    { type: 'added', id: 'nyx', data: { name: 'Nyx, Esquire', ownerId: 'p2', hidden: false, mapId: 'tavern' } },
  ]);
  h3.deliver('ownerId==p1', [{ type: 'added', id: 'sekka', data: { name: 'Sekka', ownerId: 'p1', hidden: false, mapId: 'tavern' } }]);
  assert.deepEqual(ids(h3), [], "a player's seat on the street shows no tavern token, their own included");
  assert.equal(h3.writes.length, 0, 'a player never writes the map field');
});

test('switching the map in view swaps the tokens both ways; a token placed before the server answers stays', () => {
  const h = harness();
  let view = 'a';
  const dm = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => view, sessionMapId: () => 'a', newTokenMapId: () => view });
  dm.startSync();
  h.deliver('all', [
    { type: 'added', id: 'a1', data: { name: 'A1', mapId: 'a', hidden: false } },
    { type: 'added', id: 'b1', data: { name: 'B1', mapId: 'b', hidden: true } },
  ]);
  assert.deepEqual(ids(h), ['a1']);
  view = 'b'; dm.showViewMap();
  assert.deepEqual(ids(h), ['b1']);
  h.store.tokens.push({ id: 'b2', name: 'B2', mapId: 'b' });   // just placed, its write on the way
  dm.showViewMap();
  assert.deepEqual(ids(h), ['b1', 'b2']);
  view = 'a'; dm.showViewMap();
  assert.deepEqual(ids(h), ['a1']);
  assert.deepEqual(dm.tokensOnMapId('b').map((t: { id: string }) => t.id), ['b1']);
});

test('no map in view (a delve, or before the first map loads): every token, as before', () => {
  const h = harness();
  const dm = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => null, sessionMapId: () => null });
  dm.startSync();
  h.deliver('all', [{ type: 'added', id: 'x', data: { mapId: 'a', hidden: false } }, { type: 'added', id: 'y', data: { hidden: false } }]);
  assert.deepEqual(ids(h), ['x', 'y']);
  assert.equal(h.writes.filter(w => 'mapId' in w.data).length, 0, 'nothing is stamped without a session map');
});

test('utils/tokenMaps: the rules, and the composable answers the same', () => {
  assert.equal(tokenMapOf({ mapId: 'b' }, 'a'), 'b');
  assert.equal(tokenMapOf({}, 'a'), 'a');
  assert.equal(tokenMapOf({ mapId: '' }, null), null);
  for (const [tok, view, session, want] of [
    [{ mapId: 'a' }, 'a', 'a', true], [{ mapId: 'a' }, 'b', 'a', false], [{}, 'a', 'a', true], [{}, 'b', 'a', false],
    [{}, 'b', null, true], [{ mapId: 'b' }, null, 'a', true],
  ] as const) {
    assert.equal(tokenOnMap(tok, view, session), want, JSON.stringify([tok, view, session]));
    const h = harness();
    const s = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => view, sessionMapId: () => session });
    s.startSync();
    h.deliver('all', [{ type: 'added', id: 't', data: { ...tok, hidden: false } }]);
    assert.equal(h.store.tokens.length === 1, want, `composable: ${JSON.stringify([tok, view, session])}`);
  }
  assert.equal(seedMapTokens({ mapHasRuntime: false, tokensOnMap: 0, bakedTokens: 3 }), true, 'a map first going up brings its own tokens');
  assert.equal(seedMapTokens({ mapHasRuntime: true, tokensOnMap: 0, bakedTokens: 3 }), false, 'a map played before keeps what play left (removed stays removed)');
  assert.equal(seedMapTokens({ mapHasRuntime: false, tokensOnMap: 2, bakedTokens: 3 }), false);
});

test('page wiring: every load shows the session tokens of the map in view; the switch claims older tokens first', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /if \(perMap\) \{\s+mapBaked = \[\.\.\.store\.tokens\];\s+store\.tokens\.splice\(0, store\.tokens\.length\);\s+tokenViewMapId = mapId;\s+tokenSync\.showViewMap\(\);/);
  // lane F2: the party lands clear of the map's own tokens (counted first), strays come along, rows off the map go.
  assert.match(page, /async function putTableOnMap[\s\S]{0,300}await tokenSync\.claimUnmappedTokens\(was \?\? mapId\);\s+if \(was && was !== mapId && bringParty\.value\) await bringPartyAlong\(was, mapId, seededSquares\);\s+await adoptStrayHeroes\(mapId, seededSquares\);[\s\S]{0,600}await vttSession\.loadMap\(mapId, name\);/);
  assert.match(page, /viewMapId: \(\) => \(isDelve\.value \? null : tokenViewMapId\)/);
  assert.match(page, /seedMapTokens\(\{ mapHasRuntime: hadRuntime,/);
  // Set up ahead: no session pointer, no fog write, no fight.
  assert.match(page, /else if \(!opts\.setUpAhead\) await putTableOnMap\(mapId, data\.meta\.name, seededSquares\);/);
  assert.match(page, /holdWrites: \(\) => !!setUpAheadMapId\.value/);
  assert.match(page, /if \(setUpAheadMapId\.value\) \{ toast\.info\(`You are setting up/);
  const fog = readFileSync(new URL('../../packages/client/src/composables/useFogSync.ts', import.meta.url), 'utf8');
  assert.match(fog, /if \(data\.mapId && currentMapId && data\.mapId !== currentMapId\) return;/, "another map's fog doc is not laid over this one");
  assert.match(fog, /if \(opts\?\.holdWrites\?\.\(\)\) \{ await writeMapFog\(!opts\?\.seatOwnsExplored\?\.\(\)\); return; \}/); // 0.8.367: kept in the map's own record instead
});

test('DQ84dGWq: the encounter panel places hidden by the same remembered choice as Add to the map', () => {
  const mem = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); },
  };
  const key = placeHiddenKey('c1');
  assert.equal(key, 'h4e-place-hidden:c1', 'the key Add to the map has used since 0.8.363');
  assert.equal(readPlaceHidden(key), true, 'never chosen: hidden');
  writePlaceHidden(key, false);
  assert.equal(readPlaceHidden(key), false);
  assert.equal(placesHidden({ chosen: false }), false);
  assert.equal(placesHidden({ chosen: true, ally: true }), false, 'an ally is never hidden');
  assert.equal(placesHidden({ chosen: false, settingUpAhead: true }), true, 'a map set up ahead places hidden');
  const setup = readFileSync(new URL('../../packages/client/src/components/vtt/EncounterSetup.vue', import.meta.url), 'utf8');
  assert.match(setup, /emit\('place-monsters', encounterMonsters\.value, encounterTraps\.value, placeOpts\(\)\)/);
  assert.match(setup, /emit\('start-encounter', encounterMonsters\.value, encounterTraps\.value, placeOpts\(\)\)/);
  const dialog = readFileSync(new URL('../../packages/client/src/components/vtt/AddToMapDialog.vue', import.meta.url), 'utf8');
  assert.match(dialog, /readPlaceHidden\(props\.hiddenKey\)/);
  // ohCi0atm: the roster is kept (the encounter picked from the list included).
  const rk = encounterRosterKey('c1');
  writeRoster(rk, { monsters: [{ monster: { id: 'm', name: 'Ogre' }, count: 2, xpEach: 100 }], traps: [], partySize: 5, partyLevel: 3, loadedName: 'Ogre Ambush' });
  assert.deepEqual(readRoster(rk)?.loadedName, 'Ogre Ambush');
  assert.equal(readRoster(rk)?.monsters.length, 1);
  writeRoster(rk, { monsters: [], traps: [], loadedName: null });
  assert.equal(readRoster(rk), null, 'a cleared roster is forgotten');
});

test('Discord Dec 7: squares marked at the table are read like the Map Builder\'s and kept beside them', () => {
  let marks = setMark([], '3,4', 'difficult', true);
  marks = setMark(marks, '3,5', 'cover', true);
  marks = setMark(marks, '6,6', 'note', true, '  Rubble  ');
  assert.equal(hasMark(marks, '3,4', 'difficult'), true);
  assert.deepEqual(marks.find(m => m.kind === 'note'), { cell: '6,6', kind: 'note', note: 'Rubble' });
  const own = [{ cell: '1,1', type: 'blocking' as const }];
  const merged = withTableMarks(own, [{ id: 'room', x: 0, y: 0, text: 'Hall', fontSize: 14, color: 0xffffff }], marks, 64);
  assert.deepEqual(terrainSets(merged.terrainMarkers).difficult, new Set(['3,4']), 'difficult terrain costs movement');
  assert.deepEqual(terrainSets(merged.terrainMarkers).blocked, new Set(['1,1']), "the builder's own marker stays");
  assert.ok(merged.labels.some(l => l.id === 'table-note:6,6' && l.text === 'Rubble'));
  assert.ok(merged.labels.some(l => l.id === 'room'));
  // Laid again after a change: the table's earlier marks are replaced, not doubled.
  const again = withTableMarks(merged.terrainMarkers, merged.labels, setMark(marks, '3,4', 'difficult', false), 64);
  assert.equal(again.terrainMarkers.filter(m => m.table).length, 1);
  assert.equal(again.labels.length, 2);
  assert.deepEqual(clearSquare(marks, '3,5').map(m => m.cell), ['3,4', '6,6']);
  assert.deepEqual(cleanTableMarks([{ cell: '1,1', kind: 'lava' }, { cell: 'x', kind: 'cover' }, { cell: '2,2', kind: 'note' }, { cell: '2,2', kind: 'cover' }]), [{ cell: '2,2', kind: 'cover' }]);
  const rt = readFileSync(new URL('../../packages/client/src/composables/useMapRuntime.ts', import.meta.url), 'utf8');
  assert.match(rt, /opts\.onMarks\?\.\(remote\.marks \?\? \[\]\);/, 'every seat applies the record\'s marks');
});

test('Discord Dec 7: the Zone Manager at a table counts the fight\'s round and has no Next Round button', () => {
  const zm = readFileSync(new URL('../../packages/client/src/components/mapeditor/ZoneManagerPanel.vue', import.meta.url), 'utf8');
  assert.match(zm, /<div v-if="atTable" class="round-row round-row--table"/);
  assert.match(zm, /store\.updateZone\(zone\.id, \{ lastSustainedRound: roundNow\.value \}\);\s+\/\/[^\n]*\n\s+emit\('change'\);/);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /<ZoneManagerPanel :fight-round=/);
});

test('vSSK5Xoj: a map can be taken out of the campaign from the Library, with the tokens on it', () => {
  const lib = readFileSync(new URL('../../packages/client/src/components/campaign/CampaignLibrary.vue', import.meta.url), 'utf8');
  assert.match(lib, /data-testid="library-map-remove"/);
  assert.match(lib, /await removeMapFromCampaign\(props\.campaign\.id, mapId\)/);
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  // lane F2: the heroes on it are never removed (utils/mapRemoval; tests/unit/f2-table-maps-1211.test.ts).
  assert.match(fc, /export async function removeMapFromCampaign[\s\S]{0,1200}await bringHeroesToMap\(campaignId, plan\.heroIds, plan\.landing[\s\S]{0,900}await unshareMap\(campaignId, mapId\);/);
});

// ── Follow-up (orchestrator): "defeated and removed" must stay gone; the sheet reads the table's map; the party follows ──

test('1lD3s05x: a removed token takes no more partial writes, and a stub a late write leaves is deleted by the DM tab', async () => {
  const h = harness();
  const dm = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => 'a', sessionMapId: () => 'a', newTokenMapId: () => 'a' });
  dm.startSync();
  h.deliver('all', [{ type: 'added', id: 'kob', data: { name: 'Kobold', mapId: 'a', hidden: false, ownerId: 'dm' } }]);
  assert.deepEqual(ids(h), ['kob']);
  await dm.removeToken('kob');
  h.deliver('all', [{ type: 'removed', id: 'kob' }]);
  const before = h.writes.length;
  // An engine-run fight's queued mirror write, a drag, a condition tick: merges that would create the document again.
  assert.equal(await dm.pushTokenMove('kob', 3, 3), false);
  assert.equal(await dm.pushTokenUpdate('kob', { currentHp: 0 }), false);
  assert.equal(h.writes.length, before, 'nothing is written to a removed token');
  // Another seat's late merge landed anyway: a stub (no name). The DM tab deletes it; no seat draws it.
  h.deliver('all', [{ type: 'added', id: 'kob', data: { x: 3, y: 3, currentHp: 0 } }]);
  assert.deepEqual(ids(h), [], 'the stub is not drawn');
  assert.ok(!h.writes.slice(before).some(w => 'hidden' in w.data || 'mapId' in w.data), 'the stub is not filled in (that is what made every seat show it)');
  // A whole token put back (undo) is a token again.
  await dm.addToken({ id: 'kob', name: 'Kobold', x: 3, y: 3, statusEffects: [] });
  assert.equal(await dm.pushTokenMove('kob', 4, 4), true);
});

test('1lD3s05x: the delve\'s "hide the fallen" no longer hides the dead at a campaign table run by the engine', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /const provingFallenIds = computed\(\(\) => \(isDelve\.value \? fallenFoeIds\(/);
});

test('the sheet reads the hero\'s token on the map the table is on (useTableTokenConditions, useSessionInitiative)', () => {
  const cond = readFileSync(new URL('../../packages/client/src/composables/useTableTokenConditions.ts', import.meta.url), 'utf8');
  assert.match(cond, /onSnapshot\(doc\(getDb\(\), 'campaigns', cid, 'session', 'current'\)/);
  assert.match(cond, /\.filter\(t => \{ const at = sessionMap\.get\(t\.cid\) \?\? null; return !at \|\| tokenMapOf\(t, at\) === at; \}\)/);
  const init = readFileSync(new URL('../../packages/client/src/composables/useSessionInitiative.ts', import.meta.url), 'utf8');
  assert.match(init, /if \(sessionMapId && tokenMapOf\(\{ mapId: typeof x\.mapId === 'string' \? x\.mapId : null \}, sessionMapId\) !== sessionMapId\) continue;/);
  assert.match(init, /onSnapshot\(doc\(getDb\(\), 'campaigns', chosen, 'session', 'current'\)/);
});

test('the party follows the table: the same hero token moves (or takes the square set up for it); a hidden hero stays', async () => {
  const h = harness();
  let view = 'b';
  const dm = h.useTokenSync('c', { uid: () => 'dm', runsTable: () => true, viewMapId: () => view, sessionMapId: () => 'a', newTokenMapId: () => view });
  dm.startSync();
  h.deliver('all', [
    { type: 'added', id: 'kael', data: { name: 'Kael', mapId: 'a', characterId: 'k', hidden: false, ownerId: 'p1', currentHp: 7 } },
    { type: 'added', id: 'kob', data: { name: 'Kobold', mapId: 'a', hidden: false, ownerId: 'dm' } },
  ]);
  assert.deepEqual(ids(h), []);
  assert.equal(await dm.moveTokenToMap('kael', 'b', { x: 5, y: 6, hidden: false }), true);
  assert.deepEqual(ids(h), ['kael'], 'the moved hero is on the map in view at once');
  const w = h.writes[h.writes.length - 1];
  assert.equal(w.path.split('/').pop(), 'kael');
  assert.equal(w.data.mapId, 'b'); assert.equal(w.data.x, 5); assert.equal(w.data.y, 6);
  assert.ok(!('currentHp' in w.data), 'the same document: its hit points stay as they are');
  assert.deepEqual(dm.tokensOnMapId('a').map((t: { id: string }) => t.id), ['kob']);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /const heroes = tokenSync\.tokensOnMapId\(from\)\.filter\(t => !!t\.characterId && t\.hidden !== true\);/);
  // lane F2: the squares come from utils/partyArrival (a placeholder's square wins; tests/unit/f2-table-maps-1211.test.ts).
  assert.match(page, /for \(const id of plan\.drop\) await tokenSync\.removeToken\(id\);/);
  assert.match(page, /localStorage\.getItem\(BRING_PARTY_KEY\) !== '0'/, 'on by default');
  void view; view = 'b';
});
