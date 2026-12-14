/**
 * 0.8.351 V-SIGHT-SEAT (OWED-1105 items 3 and 22; plan §3c decision 7) — what one seat is shown of an engine-run fight,
 * and the fog of a campaign table run with the engine.
 *
 *  - `seatHiddenIds` (utils/seatVisibility.ts), read from the real `view()`: an enemy hidden from every one of the seat's
 *    own living creatures is kept from that seat only; what the view does not place (`PlayerView.unseenIds`) is kept from
 *    every seat; the DM sees everything; no view = the shared flag alone; the seat's own side is never kept from it.
 *  - `fogViewerIds` / `engineFogSource` / `fogModeFor` / `fogExploredFor`: a delve keeps the party's viewers; a table
 *    seat sees from its own creatures; an engine-run table shades by sight whatever the DM's fog mode is.
 *  - the real `useFogSync` with the plugged `source` and `mode`: two seats split by a wall see their own halves.
 *  - two seats on the real `useEncounterHost` / `useEncounterClient` of a table run: the seat whose hero a kobold hides
 *    from loses it, the other seat and the DM keep it.
 *  - VttPage source pins: the seat's list rides `renderHiddenIds` (map, taps, targets, the template pool, fog viewers),
 *    the fog source and mode are the module's, and the DM keeps DM sight at an engine table.
 *
 * Run: node --import tsx --test tests/unit/v-sight-seat-1105.test.ts
 */
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { view } from '../../packages/shared/src/combat/view.ts';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { ConditionInstance, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { arena, encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import {
  engineFogSource, fogExploredFor, fogModeFor, fogViewerIds, seatHiddenIds, seatHides, type SeatContext,
} from '../../packages/client/src/utils/seatVisibility.ts';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { clearEngineSight } from '../../packages/client/src/engine/fog/engineSight.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { useEncounterClient } from '../../packages/client/src/composables/useEncounterClient.ts';
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const hiddenVs = (vsId: string | null): ConditionInstance => ({
  id: `hid-${vsId ?? 'all'}`, kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, ...(vsId ? { data: { vsId } } : {}),
} as unknown as ConditionInstance);

const W = 16, H = 10;
/** A wall down column 8 (rows 1–8): the west half and the east half cannot see each other. */
const WALL = Array.from({ length: H - 2 }, (_, i) => `8,${i + 1}`);

/** Two heroes on two seats either side of the wall (u1's Ayla west, u2's Bren east), u1's wolf beside Ayla, and three
 *  enemies: a goblin on the west side (seen), a lurker never seen, an ogre seen. */
function board(): EncounterState {
  const s = encounter({ battlefield: arena(W, H, { blocked: WALL }), combatants: [
    pc('h1', { name: 'Ayla', controller: 'player:u1', pos: { x: 2, y: 5, elev: 0 } }),
    pc('h2', { name: 'Bren', controller: 'player:u2', pos: { x: 13, y: 5, elev: 0 } }),
    monster('wolf', { name: 'Wolf', side: 'party', controller: 'player:u1', pos: { x: 2, y: 6, elev: 0 } }),
    monster('gob', { name: 'Goblin', pos: { x: 5, y: 2, elev: 0 } }),
    monster('lurker', { name: 'Lurker', pos: { x: 5, y: 7, elev: 0 } }),
    monster('ogre', { name: 'Ogre', pos: { x: 12, y: 2, elev: 0 } }),
  ] });
  for (const id of ['gob', 'ogre']) s.combatants[id].status.seenBy = ['enemy', 'party'];
  s.combatants.lurker.status.seenBy = ['enemy'];
  return s;
}
const seat = (s: EncounterState, mine: string[], seesAll = false): SeatContext => ({ view: view(s, 'party'), mine: new Set(mine), seesAll });
const sorted = (ids: Iterable<string>): string[] => [...ids].sort();

test('the view names what it does not place (ids only), and nothing of its own side', () => {
  const s = board();
  const v = view(s, 'party');
  assert.deepEqual(v.unseenIds, ['lurker'], 'the never-seen lurker; the seen goblin and ogre are placed');
  assert.equal(v.combatants.some(c => c.id === 'lurker'), false);
  const gob = s.combatants.gob;
  gob.status.hidden = true; gob.conditions.push(hiddenVs('h1'), hiddenVs('h2'), hiddenVs('wolf'));
  assert.deepEqual(view(s, 'party').unseenIds, ['gob', 'lurker'], 'hidden from every living party creature: out of the view, named by id');
  s.combatants.lurker.status.seenBy = ['enemy', 'party'];
  gob.status.hidden = false; gob.conditions = [];
  assert.equal(view(s, 'party').unseenIds, undefined, 'absent when the side sees everything');
});

test('seatHiddenIds: an enemy hidden from every one of THIS seat\'s creatures is kept from this seat only', () => {
  const s = board();
  const gob = s.combatants.gob;
  gob.status.hidden = true;
  gob.conditions.push(hiddenVs('h1'));
  // u1 still has the wolf, which sees the goblin: the seat sees what any of its creatures sees.
  assert.deepEqual(sorted(seatHiddenIds(seat(s, ['h1', 'wolf']))), ['lurker']);
  gob.conditions.push(hiddenVs('wolf'));
  assert.deepEqual(sorted(seatHiddenIds(seat(s, ['h1', 'wolf']))), ['gob', 'lurker'], 'hidden from Ayla and her wolf');
  assert.deepEqual(sorted(seatHiddenIds(seat(s, ['h2']))), ['lurker'], 'Bren sees the goblin: u2 keeps it');
  assert.equal(seatHides(seat(s, ['h1', 'wolf']), 'gob'), true);
  assert.equal(seatHides(seat(s, ['h2']), 'gob'), false);
  // One seat playing the whole party (the party-of-three case): the party's answer.
  assert.deepEqual(sorted(seatHiddenIds(seat(s, ['h1', 'h2', 'wolf']))), ['lurker']);
});

test('seatHiddenIds: the DM sees everything; no view = the shared flag alone; the seat\'s own side is never kept', () => {
  const s = board();
  s.combatants.gob.status.hidden = true;
  s.combatants.gob.conditions.push(hiddenVs('h1'), hiddenVs('wolf'));
  assert.deepEqual(sorted(seatHiddenIds(seat(s, [], true))), [], 'the DM of a table');
  assert.deepEqual(sorted(seatHiddenIds({ view: null, mine: new Set(['h1']), seesAll: false })), [], 'no view yet');
  // A hero hidden from an enemy is still drawn for every seat of the party.
  s.combatants.h2.status.hidden = true;
  s.combatants.h2.conditions.push(hiddenVs('gob'));
  assert.equal(seatHides(seat(s, ['h1', 'wolf']), 'h2'), false);
  // A seat with no living creature of its own (a spectator, a player whose hero and wolf are dead) keeps the party's
  // answer: only what the whole side does not see.
  assert.deepEqual(sorted(seatHiddenIds(seat(s, []))), ['lurker'], 'a spectator');
  s.combatants.h1.status.dead = true; s.combatants.wolf.status.dead = true;
  assert.deepEqual(sorted(seatHiddenIds(seat(s, ['h1', 'wolf']))), ['lurker'], 'dead creatures do not look');
});

test('fogViewerIds: a delve keeps the party\'s rule; a table seat sees from its own living creatures', () => {
  const s = board();
  assert.equal(fogViewerIds(seat(s, ['h1', 'wolf']), { perSeat: false }), null, 'a delve: every party token with vision');
  assert.deepEqual(sorted(fogViewerIds(seat(s, ['h1', 'wolf']), { perSeat: true }) ?? []), ['h1', 'wolf']);
  assert.deepEqual(sorted(fogViewerIds(seat(s, ['h2']), { perSeat: true }) ?? []), ['h2']);
  assert.deepEqual(sorted(fogViewerIds(seat(s, [], true), { perSeat: true }) ?? []), ['h1', 'h2', 'wolf'], 'the DM: the party');
  assert.deepEqual(sorted(fogViewerIds(seat(s, []), { perSeat: true }) ?? []), ['h1', 'h2', 'wolf'], 'a spectator: the party');
  s.combatants.h2.status.dead = true;
  assert.deepEqual(sorted(fogViewerIds(seat(s, ['h2']), { perSeat: true }) ?? []), ['h1', 'wolf'], 'a dead hero\'s seat: the living party');
  assert.equal(fogViewerIds({ view: null, mine: new Set(['h1']), seesAll: false }, { perSeat: true }), null);
});

test('fogModeFor / fogExploredFor: an engine table shades by sight, the DM\'s reveals read as explored, nothing written over', () => {
  assert.equal(fogModeFor(true, 'manual'), 'lineOfSight');
  assert.equal(fogModeFor(false, 'manual'), 'manual', 'engine off: the table\'s own fog');
  assert.equal(fogModeFor(false, 'lineOfSight'), 'lineOfSight');
  const explored = new Set(['1,1']);
  const revealed = new Set(['2,2', '3,3']);
  assert.equal(fogExploredFor(false, explored, revealed), explored, 'engine off: the explored trail as it is');
  assert.deepEqual(sorted(fogExploredFor(true, explored, revealed)), ['1,1', '2,2', '3,3']);
  assert.deepEqual(sorted(explored), ['1,1'], 'the store\'s set is not written');
});

test('engineFogSource: the view\'s battlefield, sight zones, committed squares and heights', () => {
  const s = board();
  const v = view(s, 'party');
  const src = engineFogSource(v, new Set(['h1']));
  assert.ok(src && src.kind === 'engine');
  if (src?.kind !== 'engine') return;
  assert.equal(src.battlefield, v.battlefield);
  assert.deepEqual(src.committed.get('h2'), { x: 13, y: 5, altitude: 0 });
  assert.equal(src.targets.length, v.combatants.length);
  assert.deepEqual(sorted(src.viewerIds ?? []), ['h1']);
  assert.equal(engineFogSource(null, null), null);
  assert.equal(engineFogSource({ combatants: [] }, null), null, 'no battlefield: no engine source');
});

/** The map's tokens for `board()`: the two heroes with NO vision radius (a table's tokens often have none) and Ayla's
 *  wolf. A seat's own creatures see by the engine's sight whatever the token's radius says. */
function tokensFor(s: EncounterState): MapToken[] {
  return ['h1', 'h2', 'wolf'].map(id => {
    const c = s.combatants[id];
    return { id, name: c.name, x: c.pos.x, y: c.pos.y, size: 'medium', color: 0xffffff, initials: 'X', statusEffects: [],
      isPlayerControlled: true, visionRange: 0 } as unknown as MapToken;
  });
}

async function shade(s: EncounterState, viewerIds: ReadonlySet<string> | null, mode: () => 'manual' | 'lineOfSight', tableMode: 'manual' | 'lineOfSight' = 'manual') {
  const store = useMapEditorStore();
  store.gridWidth = W; store.gridHeight = H; store.fogMode = tableMode;
  store.tokens = tokensFor(s);
  store.currentlyVisibleCells = new Set();
  clearEngineSight();
  const v = view(s, 'party');
  const fogSync = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => false,
    source: () => engineFogSource(v, viewerIds),
    mode,
  });
  fogSync.initLoS();
  fogSync.recomputeLoS();
  await fogSync.whenSightSettled();
  const out = new Set(store.currentlyVisibleCells);
  fogSync.stopSync();
  return { out, store, fogMode: store.fogMode };
}

test('useFogSync, engine source plugged in: each table seat sees its own half of the wall', async () => {
  const s = board();
  const lineOfSight = () => 'lineOfSight' as const;
  const west = await shade(s, new Set(['h1', 'wolf']), lineOfSight);
  assert.ok(west.out.has('3,5') && west.out.has('5,2'), 'u1 sees the west half');
  assert.equal(west.out.has('12,5'), false, 'u1 does not see past the wall');
  assert.equal(west.fogMode, 'manual', 'the DM\'s mode is not written over');
  const east = await shade(s, new Set(['h2']), lineOfSight);
  assert.ok(east.out.has('12,5'), 'u2 sees the east half');
  assert.equal(east.out.has('3,5'), false);
  // A delve (no list): every party token with vision — none here have a radius, so nobody sees: the old rule, untouched.
  const delve = await shade(s, null, lineOfSight);
  assert.equal(delve.out.size, 0);
});

test('useFogSync: the plugged mode, not the table\'s, decides whether sight is shaded — and a flip re-shades at once', async () => {
  const s = board();
  const off = await shade(s, new Set(['h1']), () => 'manual');
  assert.equal(off.out.size, 0, 'manual fog: no line of sight computed');
  // The DM fogs by hand; the engine run starts (mode flips): the watcher re-shades with no move.
  const store = useMapEditorStore();
  store.gridWidth = W; store.gridHeight = H; store.fogMode = 'manual';
  store.tokens = tokensFor(s);
  store.currentlyVisibleCells = new Set();
  clearEngineSight();
  const engineOn = ref(false);
  const v = view(s, 'party');
  const fogSync = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => false,
    source: () => engineFogSource(v, new Set(['h1'])),
    mode: () => fogModeFor(engineOn.value, store.fogMode),
  });
  fogSync.initLoS();
  fogSync.watchTokensForLoS();
  fogSync.recomputeLoS();
  assert.equal(store.currentlyVisibleCells.size, 0);
  engineOn.value = true;
  await nextTick();
  await fogSync.whenSightSettled();
  assert.ok(store.currentlyVisibleCells.has('3,5'), 'shaded by the engine\'s sight the moment the run starts');
  assert.equal(store.fogMode, 'manual');
  fogSync.stopSync();
});

// ── Two seats of a table run on the real host and clients ────────────────────────────────────────────────────────

const hosts: Array<{ stop: () => void }> = [];
after(() => { for (const h of hosts) h.stop(); });

test('two seats of a table run: a kobold hidden from Aria leaves u-player\'s map, stays on u-two\'s and the DM\'s', () => {
  const kobold = {
    id: 'mm-kobold', name: 'Kobold Skirmisher', level: 1, role: 'skirmisher', groupRole: 'standard', origin: 'natural',
    type: 'humanoid', size: 'small', keywords: [], abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13, speed: 6, speedModifiers: [], initiative: 5,
    actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [], perception: 0, senses: [],
    languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 100, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [{ id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
      range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' }],
    traits: [],
  };
  const res = tableEncounterSetup({
    map: { width: 10, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens: [
      { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true },
      { id: 'bren', name: 'Bren', x: 1, y: 3, characterId: 'char-bren', ownerId: 'u-two', isPlayerControlled: true },
      { id: 'kob', name: 'Kobold', x: 5, y: 1, size: 'small', monsterData: JSON.stringify(kobold), currentHp: 27, maxHp: 27 },
    ],
    heroes: [
      pc('aria', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40 } as never),
      pc('bren', { name: 'Bren', controller: 'player:u-two', pos: { x: 1, y: 3, elev: 0 }, characterId: 'char-bren', maxHp: 40 } as never),
    ],
    seed: 9, reactionWindowMs: 0,
  });
  const started = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
  // The kobold hides from Aria alone (a per-observer Stealth result, as the Hide command records it).
  started.combatants.kob.status.hidden = true;
  started.combatants.kob.conditions.push(hiddenVs('aria'));
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', hasLease: () => false,
    holdMs: (ms: number) => ms, beat: async () => {}, onApplied: () => {},
  });
  host.adopt(started, res.setup);
  hosts.push(host);
  const client = (uid: string, hostSeat: boolean) => useEncounterClient({ campaignId: 'c1', uid: () => uid, clientId: () => `tab-${uid}`, host, hasLease: () => true, hostSeat: () => hostSeat });
  const a = client('u-player', false);
  const b = client('u-two', false);
  const dm = client('u-dm', true);
  const ctx = (c: ReturnType<typeof client>, seesAll: boolean): SeatContext => ({ view: c.view.value, mine: c.myCombatantIds.value, seesAll });
  assert.deepEqual(sorted(a.myCombatantIds.value), ['aria']);
  assert.deepEqual(sorted(b.myCombatantIds.value), ['bren']);
  assert.ok(a.view.value?.combatants.some(c => c.id === 'kob'), 'the party view still places it (Bren sees it)');
  assert.deepEqual(sorted(seatHiddenIds(ctx(a, false))), ['kob'], 'u-player: off the map, out of taps and targets');
  assert.deepEqual(sorted(seatHiddenIds(ctx(b, false))), [], 'u-two keeps it');
  assert.deepEqual(sorted(seatHiddenIds(ctx(dm, true))), [], 'the DM sees everything');
  // The fog of each seat: its own hero.
  assert.deepEqual(sorted(fogViewerIds(ctx(a, false), { perSeat: true }) ?? []), ['aria']);
  assert.deepEqual(sorted(fogViewerIds(ctx(b, false), { perSeat: true }) ?? []), ['bren']);
});

// ── VttPage source pins ──────────────────────────────────────────────────────────────────────────────────────────

const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const storeSrc = readFileSync(new URL('../../packages/client/src/stores/mapEditor.ts', import.meta.url), 'utf8');
const trackerSrc = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');

test('VttPage: the seat\'s list rides renderHiddenIds — off the map, out of taps, targets and the template pool', () => {
  assert.match(page, /const provingSeatHiddenIds = computed\(\(\) => \(isProving\.value \? seatHiddenIds\(seatContext\(\)\)/);
  assert.match(page, /const provingFallenSig = computed\(\(\) => \[\.\.\.new Set\(\[\s*\.\.\.\(provingHideFallen\.value \? provingFallenIds\.value : \[\]\), \.\.\.provingSeatHiddenIds\.value,/);
  assert.match(page, /store\.renderHiddenIds = new Set\(sig \? sig\.split\('\|'\) : \[\]\);/);
  assert.match(page, /function tokensAtCell[\s\S]{0,200}const hidden = store\.renderHiddenIds;/, 'taps skip it');
  assert.match(storeSrc, /function tokensOnActiveFloor[\s\S]{0,600}!hidden\.has\(t\.id\)/, 'the token layer never draws it');
  assert.match(page, /selectedTokenIds\.value\.has\(t\.id\) && !store\.renderHiddenIds\.has\(t\.id\)/, 'never a selected target');
  assert.match(page, /hidden: store\.renderHiddenIds\.has\(t\.id\) \|\| \(isDm\.value \? false : t\.hidden\)/, 'not in the template pool');
  assert.match(page, /const adjEnemies = v\.combatants\.filter\([^\n]*!store\.renderHiddenIds\.has\(c\.id\)/, 'not named by Bull rush / Grab');
  assert.match(page, /:seat-masked-token-ids="provingSeatHiddenIdList"/, 'its tracker row reads ???');
  assert.match(page, /<TableEnginePanel [^>]*:seat-hidden-ids="provingSeatHiddenIdList"/, 'the table status pill does not name it');
  const panelSrc = readFileSync(new URL('../../packages/client/src/components/vtt/TableEnginePanel.vue', import.meta.url), 'utf8');
  assert.match(panelSrc, /if \(id && props\.seatHiddenIds\?\.includes\(id\)\) return 'an unseen creature';/);
  assert.match(panelSrc, /<template v-if="statusTurnName"> · \{\{ statusTurnName \}\}'s turn<\/template>/);
  assert.match(trackerSrc, /\(c\.isHidden \|\| \(!!c\.tokenId && seatMasked\.has\(c\.tokenId\)\)\) && c\.ownerId !== props\.currentUserId/);
  assert.match(page, /tokens: \(\) => store\.tokensOnActiveFloor\(\{ withRenderHidden: true \}\),/, 'the table run still reaches every token');
  assert.match(page, /seesAll: tokenViewAsDm\.value,/);
  assert.match(page, /mine: engineClient\.myCombatantIds\.value,/);
});

test('VttPage: the fog\'s source and mode are the module\'s; one paint path; the DM keeps DM sight at an engine table', () => {
  // 0.8.353 (V-SIGHT-SEAT2): a multi-player delve's seat sees from its own creatures too (`delveSeatFog`).
  // 0.8.353 (T-FOG2): through `delveFogSource` (engineFogSource underneath; a delve with no view waits for it).
  assert.match(page, /delveFogSource\(\{ proving: true, delve: isDelve\.value, view: v,\s+viewerIds: v \? fogViewerIds\(seatContext\(\), \{ perSeat: !isDelve\.value \|\| delveSeatFog\.value \}\) : null \}\)/);
  assert.match(page, /mode: \(\) => fogModeFor\(engineTableFog\.value, store\.fogMode\),/);
  // The browser probe's catch: the run block lands before the first view — the table keeps its own fog until then.
  assert.match(page, /const engineTableFog = computed\(\(\) => isEngineTable\.value && !!engineClient\.view\.value\?\.battlefield\);/);
  assert.match(page, /function paintFog\(\)[\s\S]{0,400}const engineTable = engineTableFog\.value;/);
  // …and the host's party-wide explored trail is pushed to the shared fog doc in a delve only.
  assert.match(page, /watch\(\(\) => store\.exploredCells\.size, \(size\) => \{[\s\S]{0,400}if \(!isDelve\.value\) return;/);
  assert.equal(page.split('engine.updateFog(').length - 1, 1, 'every fog paint goes through paintFog');
  // 0.8.353 (V-SIGHT-SEAT2): the DM's "see as <player>" paints that player's kept trail in place of the tab's own.
  // lane V (cHJ1f77j): under the map's own line-of-sight fog the DM's brush reveals read as explored too.
  assert.match(page, /function paintFog\(\)[\s\S]{0,1200}fogExploredFor\(engineTable \|\| store\.fogMode === 'lineOfSight', \(engineTable && tableSeeAsExplored\.value\) \|\| store\.exploredCells, store\.fogRevealed\)[\s\S]{0,200}fogModeFor\(engineTable, store\.fogMode\)/);
  assert.match(page, /const isEngineTable = computed\(\(\) => isProving\.value && !isDelve\.value\);/);
  assert.match(page, /isDm\.value && isDmView\.value && !isDelve\.value && !tableSeeAsUid\.value\);/);
  assert.doesNotMatch(page, /sightSource: \(\) =>/, 'the older per-option spelling is gone from the page');
});
