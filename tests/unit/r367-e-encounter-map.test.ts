/**
 * 0.8.367 lane E — an encounter that carries its own map and starting places (ohCi0atm), and what 0.8.366
 * left: fog painted on a map set up ahead is kept, marks belong to their floor, and the stray tokens from before maps kept
 * their own tokens are reviewed once.
 *
 * Run: node --import tsx --test tests/unit/r367-e-encounter-map.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readEncounterMap, prunePlaces, rosterSlots, canPlace, placeSlot, unplaceSlot, planForSave, startingSquares,
  placedByEncounter, footprint, coveredCells,
} from '../../packages/client/src/utils/encounterMap.ts';
import {
  setMark, clearSquare, withTableMarks, cleanTableMarks, hasMark, marksOnFloor, withEncounterNotes,
} from '../../packages/client/src/utils/tableMarks.ts';
import {
  isStrayToken, strayTokens, strayKind, removeAllButHeroes, heroesToRemove, MAPS_KEPT_TOKENS_SINCE,
} from '../../packages/client/src/utils/strayTokens.ts';
import { readRoster, writeRoster } from '../../packages/client/src/utils/encounterRosterMemory.ts';

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('ohCi0atm: an encounter with no map is what it always was; an old save reads no map and saves none', () => {
  const old = { name: 'Kobold ambush', partySize: 4, partyLevel: 1, roster: [{ key: 'a', name: 'Kobold', level: 1, groupRole: 'standard', xp: 100, qty: 3, source: 'compendium' }], notes: 'x' };
  assert.equal(readEncounterMap(old), null);
  assert.equal(planForSave(null, old.roster), null);
  const page = src('pages/EncounterBuilderPage.vue');
  // The snapshot adds `map` only when there is one (an encounter without a map saves exactly what it saved before).
  assert.match(page, /const map = planForSave\(encMap\.value, roster\.value\);[\s\S]{0,300}\.\.\.\(map \? \{ map \} : \{\}\),/);
  assert.match(page, /encMap\.value = readEncounterMap\(p\);/);
});

test('ohCi0atm: starting squares — one per creature, the whole footprint on the map, no two creatures on a square', () => {
  const rows = [
    { key: 'kob', name: 'Kobold', qty: 2, size: 'small' },
    { key: 'ogre', name: 'Ogre', qty: 1, size: 'large' },
  ];
  assert.deepEqual(rosterSlots(rows).map(s => s.label), ['Kobold 1', 'Kobold 2', 'Ogre']);
  assert.equal(footprint('large'), 2);
  assert.equal(footprint('small'), 1);
  assert.deepEqual(coveredCells(3, 4, 'large'), ['3,4', '4,4', '3,5', '4,5']);
  const grid = { width: 10, height: 8 };
  let places = placeSlot([], { row: 'ogre', n: 0 }, { x: 3, y: 4 });
  // A kobold on the ogre's lower-right square is refused; next to it is fine.
  assert.deepEqual(canPlace(places, rows, { row: 'kob', n: 0 }, { x: 4, y: 5 }, grid), { ok: false, why: 'occupied' });
  assert.deepEqual(canPlace(places, rows, { row: 'kob', n: 0 }, { x: 5, y: 5 }, grid), { ok: true });
  // …on another floor the square is free.
  assert.deepEqual(canPlace(places, rows, { row: 'kob', n: 0 }, { x: 4, y: 5, floor: 1 }, grid), { ok: true });
  // The ogre's 2x2 must be on the map.
  assert.deepEqual(canPlace(places, rows, { row: 'ogre', n: 0 }, { x: 9, y: 0 }, grid), { ok: false, why: 'off-map' });
  // Moving a creature replaces its own square (it does not block itself).
  assert.deepEqual(canPlace(places, rows, { row: 'ogre', n: 0 }, { x: 4, y: 4 }, grid), { ok: true });
  places = placeSlot(places, { row: 'kob', n: 0 }, { x: 5, y: 5 });
  places = placeSlot(places, { row: 'kob', n: 1 }, { x: 6, y: 5 });
  assert.equal(places.length, 3);
  // The roster lowered to one kobold: the second kobold's square goes with it; a row taken out takes its squares.
  assert.deepEqual(prunePlaces(places, [{ ...rows[0], qty: 1 }, rows[1]]).map(p => `${p.row}#${p.n}`).sort(), ['kob#0', 'ogre#0']);
  assert.deepEqual(prunePlaces(places, [rows[0]]).map(p => p.row), ['kob', 'kob']);
  assert.equal(unplaceSlot(places, { row: 'kob', n: 1 }).length, 2);
  // Saved and read back; bad rows are dropped on read.
  const plan = planForSave({ mapId: 'm1', mapName: 'Hall', ownerUid: 'dm', places, pins: [{ id: 'p1', x: 2, y: 2, text: '  Pit trap  ' }, { id: 'p2', x: 1, y: 1, text: ' ' }] }, rows)!;
  assert.deepEqual(plan.pins, [{ id: 'p1', x: 2, y: 2, text: 'Pit trap' }]);
  const back = readEncounterMap({ map: { ...plan, places: [...plan.places, { row: 'kob', n: 0, x: 9, y: 9 }, { row: '', n: 0, x: 1, y: 1 }, { row: 'x', n: -1, x: 1, y: 1 }] } })!;
  assert.equal(back.places.length, 3, 'a duplicate creature and bad rows are dropped');
});

test('ohCi0atm: at the table each creature goes on its square by its roster row; a second set-up replaces only what it placed', () => {
  const plan = readEncounterMap({ map: { mapId: 'hall', mapName: 'Hall', ownerUid: 'dm', places: [{ row: 'kob', n: 1, x: 6, y: 5 }, { row: 'ogre', n: 0, x: 3, y: 4, floor: 1 }], pins: [] } })!;
  const at = startingSquares(plan, ['ogre', 'kob'], { width: 10, height: 8 });
  assert.deepEqual(at(0, 0, 'large'), { x: 3, y: 4, floor: 1 });
  assert.equal(at(1, 0, 'small'), null, 'the first kobold has no square: placed where the DM looks');
  assert.deepEqual(at(1, 1, 'small'), { x: 6, y: 5, floor: 0 });
  assert.equal(startingSquares(plan, ['ogre'], { width: 4, height: 4 })(0, 0, 'large'), null, 'a square the map no longer holds counts as none');
  const tokens = [
    { id: 't1', mapId: 'hall', fromEncounter: 'enc1' }, { id: 't2', mapId: 'street', fromEncounter: 'enc1' },
    { id: 't3', mapId: 'hall', fromEncounter: 'enc2' }, { id: 't4', mapId: 'hall' }, { id: 'hero', mapId: 'hall', fromEncounter: 'enc1', characterId: 'c1' },
  ];
  assert.deepEqual(placedByEncounter(tokens, 'enc1', 'hall'), ['t1']);
  const page = src('pages/VttPage.vue');
  assert.match(page, /const before = placedByEncounter\(tokenSync\.tokensOnMapId\(mapId\), enc\.id, mapId\);\s+if \(before\.length\) \{\s+const ok = await confirmDialog\(/);
  assert.match(page, /const placed = onPlaceEncounterMonsters\(monsters, \[\], \{ hidden, at, fromEncounter: enc\.id \}\);/);
  assert.match(page, /const hidden = placesHidden\(\{ chosen: readPlaceHidden\(placeHiddenKey\(campaignId\)\), settingUpAhead: ahead \}\);/);
  const sync = src('composables/useTokenSync.ts');
  assert.match(sync, /\.\.\.\(token\.fromEncounter \? \{ fromEncounter: token\.fromEncounter \} : \{\}\),/);
  assert.match(sync, /fromEncounter: typeof data\.fromEncounter === 'string'/);
});

test('ohCi0atm: the Encounter tab keeps which saved encounter it loaded and what its map holds', () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  writeRoster('k', { monsters: [{}], traps: [], loadedName: 'Ambush', loadedId: 'enc1', loadedMap: { mapName: 'Hall', places: 3, pins: 1 } });
  assert.deepEqual(readRoster('k')?.loadedMap, { mapName: 'Hall', places: 3, pins: 1 });
  assert.equal(readRoster('k')?.loadedId, 'enc1');
  writeRoster('k', { monsters: [{}], traps: [], loadedName: 'Old' });
  assert.equal(readRoster('k')?.loadedMap, null, 'a roster kept before (no map) reads none');
});

test('0.8.366 owed: a mark belongs to the floor it was drawn on; marks from before are on the ground floor', () => {
  let marks = setMark([], '3,4', 'difficult', true);
  marks = setMark(marks, '3,4', 'difficult', true, undefined, 1);
  marks = setMark(marks, '5,5', 'note', true, 'Up the stairs', 1);
  assert.deepEqual(marks[0], { cell: '3,4', kind: 'difficult' }, 'the ground floor writes no floor (as before)');
  assert.deepEqual(marks[1], { cell: '3,4', kind: 'difficult', floor: 1 });
  assert.equal(hasMark(marks, '3,4', 'difficult', 1), true);
  assert.equal(marksOnFloor(marks, 0).length, 1);
  const g = withTableMarks([], [], marks, 64, { floor: 0 });
  assert.equal(g.terrainMarkers.length, 1);
  assert.equal(g.labels.length, 0, "floor 1's note is not on the ground floor");
  const up = withTableMarks([], [], marks, 64, { floor: 1 });
  assert.equal(up.terrainMarkers.length, 1);
  assert.equal(up.labels[0].text, 'Up the stairs');
  // The eraser clears one floor's square.
  assert.equal(clearSquare(marks, '3,4', 1).length, 2);
  // An old record (no floors) reads as the ground floor; the same square on two floors is two marks.
  assert.deepEqual(cleanTableMarks([{ cell: '1,1', kind: 'cover' }, { cell: '1,1', kind: 'cover', floor: 2 }, { cell: '1,1', kind: 'cover' }]),
    [{ cell: '1,1', kind: 'cover' }, { cell: '1,1', kind: 'cover', floor: 2 }]);
  const marksSrc = src('composables/useTableMarks.ts');
  assert.match(marksSrc, /withTableMarks\(store\.terrainMarkers, store\.labels, marks\.value, store\.cellSize \|\| 64, \{ floor, dm: opts\.dm\?\.\(\) \?\? true \}\)/);
  const page = src('pages/VttPage.vue');
  assert.match(page, /mapRuntime\.onLocalFloorSwitch\(\);\s+rebuildAll\(\);\s+tableMarks\.floorChanged\(\);/);
});

test('ohCi0atm: an encounter\'s notes are the DM\'s only, and a second set-up replaces them', () => {
  let marks = setMark([], '2,2', 'note', true, 'For everyone');
  marks = withEncounterNotes(marks, 'enc1', [{ x: 4, y: 4, text: 'Pit trap: Perception DC 20' }, { x: 6, y: 1, floor: 1, text: 'Lever' }]);
  marks = withEncounterNotes(marks, 'enc1', [{ x: 4, y: 4, text: 'Pit trap: Perception DC 20' }]);
  assert.deepEqual(marks.filter(m => m.kind === 'dmnote').map(m => m.cell), ['4,4'], 'set up twice: one note, not two; the dropped note goes');
  const dm = withTableMarks([], [], marks, 64, { floor: 0, dm: true });
  assert.ok(dm.labels.some(l => l.dmOnly && l.text.startsWith('Pit trap')));
  const player = withTableMarks([], [], marks, 64, { floor: 0, dm: false });
  assert.deepEqual(player.labels.map(l => l.text), ['For everyone'], 'a player\'s screen is not given the DM\'s notes');
  assert.equal(cleanTableMarks(marks).find(m => m.kind === 'dmnote')?.enc, 'enc1');
});

test('0.8.366 owed: fog painted on a map set up ahead is kept in that map\'s own record and put back when the DM returns', () => {
  const fog = src('composables/useFogSync.ts');
  assert.match(fog, /if \(opts\?\.holdWrites\?\.\(\)\) \{ await writeMapFog\(!opts\?\.seatOwnsExplored\?\.\(\)\); return; \}/);
  assert.match(fog, /'mapState', `fog-\$\{mapId\}`/);
  assert.match(fog, /\/\/ 0\.8\.367: and the map's own record[^\n]*\n\s+await writeMapFog\(true\);/);
  const page = src('pages/VttPage.vue');
  assert.match(page, /if \(!isDelve\.value && isDm\.value && !opts\.resumeSession\) \{\s+await fogSync\.restoreMapFog\(mapId\);/);
  assert.match(page, /perMapFog: \(\) => !isDelve\.value,/);
});

test('0.8.366 owed: tokens claimed by the first open are marked and reviewed once (keep, move, remove; heroes by name)', () => {
  const old = MAPS_KEPT_TOKENS_SINCE - 86_400_000;
  assert.equal(isStrayToken({ id: 'a', stray: true }), true);
  assert.equal(isStrayToken({ id: 'b', stray: false, mapId: 'm', updatedAtMs: old }), false, 'reviewed');
  assert.equal(isStrayToken({ id: 'c', mapId: 'm', updatedAtMs: old }), true, 'claimed by 0.8.366 (mapId written alone, no new updatedAt)');
  assert.equal(isStrayToken({ id: 'd', mapId: 'm', updatedAtMs: MAPS_KEPT_TOKENS_SINCE + 1000 }), false, 'written since');
  assert.equal(isStrayToken({ id: 'e', updatedAtMs: old }), false, 'no map yet (claimed on the DM\'s open, marked then)');
  const toks = [
    { id: 'kael', stray: true, characterId: 'c1', name: 'Kael' }, { id: 'kob', stray: true, monsterData: '{}', name: 'Kobold' },
    { id: 'barrel', stray: true, name: 'Barrel' }, { id: 'new', name: 'New' },
  ];
  assert.deepEqual(strayTokens(toks, ['only']), [], 'a one-map campaign has nothing to review');
  assert.deepEqual(strayTokens(toks, ['a', 'b']).map(t => t.id), ['kael', 'kob', 'barrel']);
  assert.deepEqual(toks.slice(0, 3).map(strayKind), ['hero', 'creature', 'marker']);
  const all = removeAllButHeroes(toks.slice(0, 3), { kael: { do: 'keep' } });
  assert.deepEqual(all, { kael: { do: 'keep' }, kob: { do: 'remove' }, barrel: { do: 'remove' } });
  assert.deepEqual(heroesToRemove(toks, { ...all, kael: { do: 'remove' } }).map(t => t.id), ['kael']);
  const sync = src('composables/useTokenSync.ts');
  assert.match(sync, /setDoc\(tokenDocRef\(t\.id\), \{ mapId, stray: true \}, \{ merge: true \}\)/);
  assert.match(sync, /setDoc\(tokenDocRef\(tokenId\), \{ mapId: legacyMap, stray: true \}, \{ merge: true \}\)/);
});
