/**
 * 0.8.353 V-SIGHT-SEAT2 (OWED-0.8.351-after "V-SIGHT-SEAT": by-hand / not-reached) — what one seat sees of an engine
 * fight, part two.
 *
 *  - `delveFogIsPerSeat`: a delve whose party has heroes on more than one seat shades each seat by its own creatures;
 *    one seat running the whole party (and a spectator) keeps the party-wide fog exactly as before.
 *  - the real `useFogSync` with the delve's plugged source: two delve seats split by a wall see their own halves; a
 *    party run from one seat lights both halves (the party-wide rule, unchanged).
 *  - names: `seatSightedIds` (sticky, from the seat's own lit squares), `sightedByAttack`, `seatUnnamedIds`,
 *    `seatMaskNames` (a name a seen creature also bears is not masked) and the existing text/log masks over them.
 *  - the DM's brush as a delta: `appendBrushOp` / `applyBrushOps` (reveal adds, hide removes, ops at or below the
 *    applied seq are skipped, a new run starts the list again, the cap).
 *  - the DM's "see as <player>": `seeAsSeats` / `seeAsContext` judge the fight as that player's seat.
 *  - VttPage / useFogSync / useSeatExplored source pins for the wiring (the feed arms stay free of new references).
 *
 * Run: node --import tsx --test tests/unit/v-sight-seat2-1106.test.ts
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { view } from '../../packages/shared/src/combat/view.ts';
import type { ConditionInstance, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { arena, encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import { engineFogSource, fogViewerIds, maskSeatCombatEntry, maskSeatText, seatHiddenIds, SEAT_UNSEEN_NAME, type SeatContext } from '../../packages/client/src/utils/seatVisibility.ts';
import {
  appendBrushOp, applyBrushOps, BRUSH_OPS_KEPT, brushCells, delveFogIsPerSeat, readBrushCells, seatMaskNames, seatSightedIds,
  seatUnnamedIds, seeAsContext, seeAsSeats, sightedByAttack,
} from '../../packages/client/src/utils/seatSight.ts';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { clearEngineSight } from '../../packages/client/src/engine/fog/engineSight.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const W = 16, H = 10;
/** A wall down column 8 (rows 1–8): the west half and the east half cannot see each other. */
const WALL = Array.from({ length: H - 2 }, (_, i) => `8,${i + 1}`);
const sorted = (ids: Iterable<string>): string[] => [...ids].sort();

/** A delve: the host's Ayla (+ her wolf) west of the wall, a second player's Bren east of it; a goblin west, an ogre east
 *  (both seen by the party), a lurker the party never saw. `oneSeat`: the host plays Bren too (a user's way). */
function delve(opts: { oneSeat?: boolean } = {}): EncounterState {
  const s = encounter({ battlefield: arena(W, H, { blocked: WALL }), combatants: [
    pc('h1', { name: 'Ayla', controller: 'host', pos: { x: 2, y: 5, elev: 0 } }),
    pc('h2', { name: 'Bren', controller: opts.oneSeat ? 'host' : 'player:u2', pos: { x: 13, y: 5, elev: 0 } }),
    monster('wolf', { name: 'Wolf', side: 'party', controller: 'host', pos: { x: 2, y: 6, elev: 0 } }),
    monster('gob', { name: 'Goblin', pos: { x: 5, y: 2, elev: 0 } }),
    monster('ogre', { name: 'Ogre', pos: { x: 12, y: 2, elev: 0 } }),
    monster('lurker', { name: 'Lurker', pos: { x: 5, y: 7, elev: 0 } }),
  ] });
  for (const id of ['gob', 'ogre']) s.combatants[id].status.seenBy = ['enemy', 'party'];
  s.combatants.lurker.status.seenBy = ['enemy'];
  return s;
}
const ctxOf = (s: EncounterState, mine: string[], seesAll = false): SeatContext => ({ view: view(s, 'party'), mine: new Set(mine), seesAll });

test('delveFogIsPerSeat: two seats → each its own fog; one seat running the party, a spectator, no view → party-wide', () => {
  const two = view(delve(), 'party');
  assert.equal(delveFogIsPerSeat(two, new Set(['h1', 'wolf'])), true, 'the host seat (Ayla + wolf): Bren is another seat\'s');
  assert.equal(delveFogIsPerSeat(two, new Set(['h2'])), true, 'the second seat');
  const one = view(delve({ oneSeat: true }), 'party');
  assert.equal(delveFogIsPerSeat(one, new Set(['h1', 'h2', 'wolf'])), false, 'one seat plays the whole party: unchanged');
  assert.equal(delveFogIsPerSeat(two, new Set()), false, 'a spectator keeps the party fog');
  assert.equal(delveFogIsPerSeat(null, new Set(['h1'])), false, 'no view yet');
  // A brain-run party creature (no seat) does not make the delve multi-seat.
  const s = delve({ oneSeat: true });
  s.combatants.wolf.controller = 'brain';
  assert.equal(delveFogIsPerSeat(view(s, 'party'), new Set(['h1', 'h2'])), false, 'the brain is not a seat');
  // A fallen hero's seat is still a seat: the fog does not flip back to party-wide mid-run.
  const d = delve();
  d.combatants.h2.status.dead = true;
  assert.equal(delveFogIsPerSeat(view(d, 'party'), new Set(['h1', 'wolf'])), true);
});

/** The map tokens for the delve: the heroes see (vision), the wolf too. */
function tokensFor(s: EncounterState): MapToken[] {
  return ['h1', 'h2', 'wolf'].map(id => {
    const c = s.combatants[id];
    return { id, name: c.name, x: c.pos.x, y: c.pos.y, size: 'medium', color: 0xffffff, initials: 'X', statusEffects: [],
      isPlayerControlled: true, visionRange: 12 } as unknown as MapToken;
  });
}
async function shade(s: EncounterState, mine: string[]): Promise<Set<string>> {
  const store = useMapEditorStore();
  store.gridWidth = W; store.gridHeight = H; store.fogMode = 'lineOfSight';
  store.tokens = tokensFor(s);
  store.currentlyVisibleCells = new Set();
  clearEngineSight();
  const v = view(s, 'party');
  const ctx: SeatContext = { view: v, mine: new Set(mine), seesAll: false };
  // VttPage's delve source: `fogViewerIds(seatContext(), { perSeat: !isDelve || delveSeatFog })`.
  const viewerIds = fogViewerIds(ctx, { perSeat: delveFogIsPerSeat(v, ctx.mine) });
  const fogSync = useFogSync('c1', { value: false } as never, { suspendLoS: () => false, source: () => engineFogSource(v, viewerIds) });
  fogSync.initLoS();
  fogSync.recomputeLoS();
  await fogSync.whenSightSettled();
  const out = new Set(store.currentlyVisibleCells);
  fogSync.stopSync();
  return out;
}

test('useFogSync, a multi-player delve: each seat sees its own half; a party run from one seat sees both (unchanged)', async () => {
  const host = await shade(delve(), ['h1', 'wolf']);
  assert.ok(host.has('3,3') && !host.has('12,3'), 'the host seat lights the west half only');
  const second = await shade(delve(), ['h2']);
  assert.ok(second.has('12,3') && !second.has('3,3'), 'the second seat lights the east half only');
  const one = await shade(delve({ oneSeat: true }), ['h1', 'h2', 'wolf']);
  assert.ok(one.has('3,3') && one.has('12,3'), 'one seat with the whole party: the party-wide fog, both halves');
});

test('seatSightedIds: an enemy on a square the seat\'s own fog lights is named for good; kept ones are not', () => {
  const s = delve();
  const v = view(s, 'party');
  const mine = new Set(['h2']);
  const none = new Set<string>();
  const seen0 = new Set<string>();
  assert.equal(seatSightedIds(v, new Set(), none, mine, seen0), seen0, 'nothing lit: the same set back');
  const seen1 = seatSightedIds(v, new Set(['12,2', '13,5']), none, mine, seen0);
  assert.deepEqual(sorted(seen1), ['ogre'], 'the ogre stands in Bren\'s light; Bren himself (own side) is not counted');
  assert.equal(seatSightedIds(v, new Set(['12,2']), none, mine, seen1), seen1, 'already sighted: same set');
  const seen2 = seatSightedIds(v, new Set(['3,3']), none, mine, seen1);
  assert.deepEqual(sorted(seen2), ['ogre'], 'sticky: the ogre keeps its name when the light moves; the goblin is not on 3,3');
  assert.deepEqual(sorted(seatSightedIds(v, new Set(['5,2']), new Set(['gob']), mine, seen1)), ['ogre'], 'a Stealth-kept goblin is not sighted');
  // A large creature counts on any of its squares.
  s.combatants.ogre.sizeCells = 2;
  assert.deepEqual(sorted(seatSightedIds(view(s, 'party'), new Set(['13,3']), none, mine, seen0)), ['ogre']);
});

test('sightedByAttack: an attack on one of the seat\'s creatures names its attacker unless the engine keeps it hidden', () => {
  const mine = new Set(['h2']);
  assert.deepEqual(sightedByAttack('gob', ['h2'], mine, new Set()), ['gob']);
  assert.deepEqual(sightedByAttack('gob', ['h1'], mine, new Set()), [], 'it attacked another seat\'s hero');
  assert.deepEqual(sightedByAttack('gob', ['h2'], mine, new Set(['gob'])), [], 'Stealth-hidden: still unseen');
  assert.deepEqual(sightedByAttack('h2', ['gob'], mine, new Set()), [], 'my own attack');
  assert.deepEqual(sightedByAttack(null, ['h2'], mine, new Set()), []);
});

test('seatUnnamedIds: kept ∪ never sighted while the seat has its own fog; the DM names all; party-wide fog = kept only', () => {
  const s = delve();
  const v = view(s, 'party');
  const base = { view: v, mine: new Set(['h2']), seesAll: false };
  assert.deepEqual(sorted(seatUnnamedIds({ ...base, kept: new Set(), seen: new Set(['ogre']), ownFog: true })), ['gob'],
    'Bren\'s seat: the goblin west of the wall was seen only by Ayla');
  assert.deepEqual(sorted(seatUnnamedIds({ ...base, kept: new Set(['lurker']), seen: new Set(['ogre', 'gob']), ownFog: true })), ['lurker'],
    'the kept (unseenIds / Stealth) list rides along');
  assert.deepEqual(sorted(seatUnnamedIds({ ...base, kept: new Set(['lurker']), seen: new Set(), ownFog: false })), ['lurker'],
    'party-wide fog (a party run from one seat): only the engine\'s kept list, as in 0.8.351');
  assert.equal(seatUnnamedIds({ ...base, kept: new Set(['lurker']), seen: new Set(), ownFog: true, seesAll: true }).size, 0, 'the DM');
  assert.ok(!seatUnnamedIds({ ...base, kept: new Set(), seen: new Set(), ownFog: true }).has('h1'), 'another seat\'s hero is always named');
});

test('names: the feed/banner/log masks read the unnamed list; a name a seen creature also bears is left alone', () => {
  const s = delve();
  s.combatants.ogre.name = 'Goblin'; // two "Goblin"s, one seen by Bren
  const v = view(s, 'party');
  const unnamed = new Set(['gob', 'lurker']);
  assert.deepEqual(seatMaskNames(v, unnamed, (id) => (id === 'lurker' ? 'Lurker' : null)), ['Lurker'],
    'the goblin\'s name is borne by the ogre-goblin Bren sees: not masked; the lurker named from its token');
  s.combatants.ogre.name = 'Ogre';
  const v2 = view(s, 'party');
  const names = seatMaskNames(v2, unnamed, (id) => (id === 'lurker' ? 'Lurker' : null));
  assert.deepEqual(names, ['Goblin', 'Lurker'].sort((a, b) => b.length - a.length));
  assert.equal(maskSeatText('Goblin → Bren', names), `${SEAT_UNSEEN_NAME} → Bren`, 'the host\'s declare beat');
  assert.equal(maskSeatText('Goblin is acting', names), `${SEAT_UNSEEN_NAME} is acting`, 'the HUD line');
  const entry = { actor: { name: 'Goblin', tokenId: 'gob' }, targets: [{ name: 'Bren', tokenId: 'h2' }], note: 'Goblin slides Bren' };
  const m = maskSeatCombatEntry(entry, unnamed, names);
  assert.equal(m.actor.name, SEAT_UNSEEN_NAME);
  assert.equal(m.note, `${SEAT_UNSEEN_NAME} slides Bren`);
  assert.equal(maskSeatCombatEntry(entry, new Set(), []), entry, 'the DM / a seat that saw it: untouched');
});

test('brush delta: reveal adds, hide removes, in order; ops at or below the applied seq are skipped', () => {
  assert.equal(brushCells(['1,1', '2,2']), '1,1;2,2');
  assert.deepEqual(readBrushCells('1,1;bad;2,2;;'), ['1,1', '2,2']);
  let doc = appendBrushOp(null, 'run-1', { reveal: '5,5;6,6' }, 1000);
  doc = appendBrushOp(doc, 'run-1', { hide: '1,1;5,5' }, 1000); // same clock tick: the seq still grows
  assert.deepEqual(doc.ops.map(o => o.seq), [1000, 1001]);
  const trail = new Set(['1,1', '2,2']);
  const r = applyBrushOps(trail, doc.ops, 0);
  assert.equal(r.seq, 1001);
  assert.deepEqual(sorted(trail), ['2,2', '6,6'], 'revealed 5,5 and 6,6, then hid 1,1 and 5,5');
  assert.deepEqual(sorted(r.removed), ['1,1'], '5,5 was added then removed in the same replay');
  // A reload that already applied up to 1001 (brushSeq on the seat's doc) applies nothing again.
  const again = new Set(['2,2', '6,6', '1,1']); // 1,1 explored again by the seat's own sight after the hide
  const r2 = applyBrushOps(again, doc.ops, 1001);
  assert.equal(r2.changed, false);
  assert.ok(again.has('1,1'), 'squares the seat explored after the hide are kept');
  // A seat that was away catches up from where it stopped.
  doc = appendBrushOp(doc, 'run-1', { hide: '2,2' }, 900); // a clock behind the last seq: seq is last + 1
  const r3 = applyBrushOps(again, doc.ops, 1001);
  assert.equal(r3.seq, 1002);
  assert.ok(!again.has('2,2'));
  // A new run starts the list again; the cap keeps the last few.
  assert.equal(appendBrushOp(doc, 'run-2', { reveal: '0,0' }, 5).ops.length, 1);
  let big = appendBrushOp(null, 'r', { reveal: '0,0' }, 1);
  for (let i = 0; i < BRUSH_OPS_KEPT + 5; i++) big = appendBrushOp(big, 'r', { hide: `${i},0` }, 2 + i);
  assert.equal(big.ops.length, BRUSH_OPS_KEPT);
});

test('see as <player>: the DM is judged as that player\'s seat', () => {
  const s = encounter({ battlefield: arena(W, H, { blocked: WALL }), combatants: [
    pc('h1', { name: 'Ayla', controller: 'player:u1', pos: { x: 2, y: 5, elev: 0 } }),
    pc('h2', { name: 'Bren', controller: 'player:u2', pos: { x: 13, y: 5, elev: 0 } }),
    monster('wolf', { name: 'Wolf', side: 'party', controller: 'player:u1', pos: { x: 2, y: 6, elev: 0 } }),
    monster('gob', { name: 'Goblin', controller: 'host', pos: { x: 5, y: 2, elev: 0 } }),
  ] });
  s.combatants.gob.status.seenBy = ['enemy', 'party'];
  const v = view(s, 'party');
  const seats = seeAsSeats(v);
  assert.deepEqual(seats.map(x => [x.uid, sorted(x.ids), x.names]), [['u1', ['h1', 'wolf'], ['Ayla']], ['u2', ['h2'], ['Bren']]]);
  const asU1 = seeAsContext(v, 'u1');
  assert.deepEqual(sorted(asU1.mine), ['h1', 'wolf']);
  assert.equal(asU1.seesAll, false);
  assert.deepEqual(sorted(fogViewerIds(asU1, { perSeat: true }) ?? []), ['h1', 'wolf'], 'the fog sees from Ayla and her wolf');
  // Stealth-hidden from Ayla and the wolf: kept from the u1 preview, not from u2's.
  s.combatants.gob.status.hidden = true;
  s.combatants.gob.conditions.push(
    { id: 'hid-h1', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: 'h1' } } as unknown as ConditionInstance,
    { id: 'hid-wolf', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: 'wolf' } } as unknown as ConditionInstance,
  );
  const v2 = view(s, 'party');
  assert.deepEqual(sorted(seatHiddenIds(seeAsContext(v2, 'u1'))), ['gob']);
  assert.deepEqual(sorted(seatHiddenIds(seeAsContext(v2, 'u2'))), []);
  assert.deepEqual(sorted(seatHiddenIds(ctxOf(s, [], true))), [], 'the DM\'s own sight');
});

const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const fogSrc = readFileSync(new URL('../../packages/client/src/composables/useFogSync.ts', import.meta.url), 'utf8');
const seatSrc = readFileSync(new URL('../../packages/client/src/composables/useSeatExplored.ts', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');

test('VttPage wiring: delve per-seat fog, the push stands down, the seat\'s own trail, names, beats, HUD, see-as', () => {
  assert.match(page, /const delveSeatFog = computed\(\(\) => isDelve\.value && delveFogIsPerSeat\(engineClient\.view\.value, engineClient\.myCombatantIds\.value\)\);/);
  assert.match(page, /perSeat: !isDelve\.value \|\| delveSeatFog\.value \}/);
  assert.match(page, /if \(!isDelve\.value\) return;[\s\S]{0,300}if \(delveSeatFog\.value\) return;\s+if \(provingBlock\.value\?\.state !== 'active'\) return;\s+if \(provingFogPushTimer\) return;/, 'the host\'s shared-trail push stands down');
  assert.match(page, /const delveSeatExplored = useSeatExplored\(\{[\s\S]{0,300}runId: \(\) => \(isDelve\.value \? campaignId : null\),\s+active: \(\) => delveSeatFog\.value/);
  assert.match(page, /function seatNoteSighting\(b:[^)]*\): void \{[\s\S]{0,120}try \{/, 'guarded against the setup TDZ');
  assert.match(page, /provingNoteAttackPause\(b\);\n\s+seatNoteSighting\(b\);\n/, 'called ahead of the feed arms');
  assert.match(page, /beat: \(beat\) => provingShowBeat\(seatMaskBeat\(beat\)\),/);
  assert.match(page, /hudForPickedHero\(seatMaskActing\(delveRun\.hud\.value\)/);
  assert.match(page, /const provingSeatHiddenIdList = computed\(\(\) => \[\.\.\.provingSeatUnnamedIds\.value\]\.sort\(\)\);/, 'the tracker masks never-seen rows too');
  assert.match(page, /seatMaskNames\(isProving\.value \? engineClient\.view\.value : null, provingSeatUnnamedIds\.value/);
  assert.match(page, /const hidden = provingSeatUnnamedIds\.value;/, 'the log\'s structured entries');
  assert.match(page, /seatKeepsFromMe\(x\) \? 'an unseen creature'/, 'the Targets pane\'s lines');
  assert.match(page, /&& !seatKeepsFromMe\(o\.id\); \/\/ 0\.8\.353/, 'the Same square line');
  // The feed arms themselves gain no new references (tests/unit/delve-feed-* evaluate them as source).
  const arms = page.slice(page.indexOf("engineClient.onEvents((events, v) => {"), page.indexOf('const settled = settleFeedResults('));
  const switchBody = arms.slice(arms.indexOf('switch (b.type) {'));
  assert.doesNotMatch(switchBody, /seatNoteSighting|provingSeatUnnamedIds|seatMaskBeat/);
  // see-as
  assert.match(page, /const tableSeeAsUid = ref<string \| null>\(null\);/);
  assert.match(page, /if \(tableSeeAsUid\.value && isEngineTable\.value && isDm\.value\) return seeAsContext\(view, tableSeeAsUid\.value\);/);
  // 0.8.366 (lane A): the picker is the toolbar Fog menu's last part (it was a box pinned over the map).
  assert.match(page, /:see-as-options="tableSeeAsOptions"/);
  assert.match(page, /watchSeatFogDoc\(campaignId, uid, runId,/);
  // the brush
  assert.match(page, /brushRunId: \(\) => \(isEngineTable\.value \? tableEngine\.runId\.value : null\),/);
  assert.match(page, /onSeatBrush: \(brush\) => \{ if \(!isDm\.value && brush\.runId === tableEngine\.runId\.value\) seatExplored\.applyBrush\(brush\.ops\); \},/);
});

test('useFogSync / useSeatExplored / rules: the delta rides the fog doc, the seat keeps brushSeq + seenIds', () => {
  assert.match(fogSrc, /await pushFogState\(\{ hide: cells\.map/);
  assert.match(fogSrc, /await pushFogState\(\{ reveal: cells\.map/);
  assert.match(fogSrc, /\.\.\.\(seatBrush \? \{ seatBrush \} : \{\}\)/);
  assert.match(fogSrc, /noteSeatBrush\(\(snap\.data\(\) as \{ seatBrush\?: SeatBrush \}\)\.seatBrush\);/);
  assert.match(seatSrc, /\.\.\.\(brushSeq \? \{ brushSeq \} : \{\}\)/);
  assert.match(seatSrc, /seenIds: seen\.join\(';'\)\.slice\(0, 20000\)/);
  assert.match(seatSrc, /for \(const k of r\.removed\) set\.delete\(k\);/, 'a hide leaves the store\'s explored set too');
  assert.match(rules, /hasOnly\(\['runId', 'cells', 'updatedAt', 'brushSeq', 'seenIds'\]\)/);
  assert.match(rules, /request\.resource\.data\.brushSeq is number/);
});
