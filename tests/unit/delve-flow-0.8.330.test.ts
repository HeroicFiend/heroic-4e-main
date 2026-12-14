/**
 * 0.8.330 (lane tk-delve-flow) — three of a user's reports, the view logic and the wiring.
 *
 *  1. GgBlDr76eyOysT8CuW8B (Legend L1): "did i miss a chance to take a short rest after the
 *     second room? didn't see one pop up". The run log: Room 1 cleared 00:15:40, "The party catches its breath" 00:15:56
 *     — the Legend delve's ONE short rest (budget.ts: Legend `shortRests: 1`) — then Room 2 cleared 00:25:56 with
 *     `restsRemaining: 0`. No rest was skipped; but the room card went on saying "Rest here or press on" with no rest
 *     left and no button, and nothing in the log said why.
 *  2. WsWmnyiuDTrt46rdx9X6 #8c: Glint 1 fell prone dying in room 2, the room cleared, and
 *     Glint walked prone to room 3 — the hero card offered Stand up only on a turn in a fight (the engine side is
 *     packages/shared/tests/combat/fix-0.8.330-exploration-actions.test.ts).
 *  3. WsWmnyiuDTrt46rdx9X6 #5: "might be nice to clear the dead from the battlefield? … (i close doors by mistake
 *     sometimes)" — Hide the fallen; a door answers a TAP (the release), never the press of a pan; a floor tap beside an
 *     open door no longer closes it.
 *  4. rVbW4vGDYo5ojsYDCW32 #2: "would be nice if cloud of darkness (or other zones/auras) was
 *     visually apparent on the map somehow. please add hover-over source and duration info" — zones and auras drawn
 *     from the engine's view, with a card on hover (a tap on a phone) and a list under the Legend.
 *
 * Run: node --import tsx --test tests/unit/delve-flow-0.8.330.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  areasAtCell, breakHint, breakLogLine, exploringStandUp, fallenFoeIds, floorTapMayToggle, isTap, mapAreas,
  FOE_AURA_COLOR, PARTY_AURA_COLOR, ZONE_COLOR, TAP_MAX_MS,
} from '../../packages/client/src/components/proving/delveFlowUi.ts';
import { encounter, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { tierConfig } from '../../packages/shared/src/proving/budget.ts';

const src = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ── 1. The break after a room ────────────────────────────────────────────

test("the reporter's break: Legend's one rest already taken — the room card no longer says 'Rest here'", () => {
  assert.equal(tierConfig('legend').shortRests, 1, 'Legend allows one short rest per delve');
  const hint = breakHint({ phase: 'cleared', breaksLeft: 2, restsRemaining: 0, restsUsable: 0, isHost: true });
  assert.equal(hint, 'No short rest left in this delve — press on; the next room waits.');
  assert.doesNotMatch(hint!, /Rest here/);
});

test('a break with a rest to take says where the button is — and only the host has it', () => {
  assert.equal(breakHint({ phase: 'cleared', breaksLeft: 2, restsRemaining: 1, restsUsable: 1, isHost: true }),
    'Rest here (Short rest, below) or press on — the next room waits.');
  assert.equal(breakHint({ phase: 'cleared', breaksLeft: 1, restsRemaining: 1, restsUsable: 1, isHost: false }),
    'The host can take a short rest here, or press on — this is the last break; the delve ends when the final room falls.');
  assert.equal(breakHint({ phase: 'cleared', breaksLeft: 2, restsRemaining: 1, restsUsable: 1, isHost: true, restedThisBreak: true }),
    'Rested — press on; the next room waits.');
  assert.equal(breakHint({ phase: 'exploration', breaksLeft: 2, restsRemaining: 1, restsUsable: 1, isHost: true }), null, 'only in the break itself');
});

test('the log says the break at every clear: what is left, or that nothing is', () => {
  // The reporter's room 2: Legend, its one rest taken after room 1.
  assert.equal(breakLogLine({ restsRemaining: 0, restsAllowed: 1, tierLabel: 'Legend', delveOver: false }),
    'No short rest left — this Legend delve allows 1 and it has been taken. Press on.');
  assert.equal(breakLogLine({ restsRemaining: 1, restsAllowed: 1, tierLabel: 'Legend', delveOver: false }),
    "A break: 1 short rest left this delve — the host's Short rest button on the room card spends one here, or press on.");
  assert.equal(breakLogLine({ restsRemaining: 2, restsAllowed: 3, tierLabel: 'Adventurer', delveOver: false })!.startsWith('A break: 2 short rests left'), true);
  assert.equal(breakLogLine({ restsRemaining: 0, restsAllowed: 0, tierLabel: 'Legend', delveOver: false }), 'No short rest in this delve (Legend) — press on.');
  assert.equal(breakLogLine({ restsRemaining: 1, restsAllowed: 1, tierLabel: 'Legend', delveOver: true }), null, 'no break follows the last room');
});

test('wiring: the HUD hint and the clear both go through the break helpers', () => {
  const run = src('packages/client/src/composables/useDelveRun.ts');
  assert.match(run, /phase === 'cleared' \? breakHint\(/);
  assert.doesNotMatch(run, /'Rest here or press on/, 'the old unconditional line is gone');
  // Nov 3 (partial clears): the delve is over when it is WON (the finale falls), so the break line asks delveWon.
  assert.match(run, /logBreak\(pb, delveWon\(state, pol\)\)/, 'a main-room clear logs its break');
  assert.equal((run.match(/logBreak\(pb, delveWon\(state, pol\)\)/g) ?? []).length, 2, 'and so does the side chamber');
});

// ── 2. Standing up between fights ────────────────────────────────────────

test('the hero card offers Stand up while exploring, prone — and not in a fight (the turn verbs carry it there)', () => {
  assert.deepEqual(exploringStandUp('exploration', [{ kind: 'prone' }]), { label: 'Stand up', hint: 'Free while exploring — there is no action economy between fights.' });
  assert.equal(exploringStandUp('combat', [{ kind: 'prone' }]), null);
  assert.equal(exploringStandUp('exploration', [{ kind: 'slowed' }]), null);
  const page = src('packages/client/src/pages/VttPage.vue');
  assert.match(page, /const up = exploringStandUp\(v\.phase, me\.conditions\); if \(up\) add\('standUp'/);
});

// ── 3. The fallen, and taps that are taps ────────────────────────────────

test('Hide the fallen takes dead foes only — a hero down on the floor is someone to reach', () => {
  const ids = fallenFoeIds([
    { id: 'orc', side: 'enemy', kind: 'monster', wound: 'dead' },
    { id: 'rat', side: 'enemy', kind: 'monster', wound: 'bloodied' },
    { id: 'glint', side: 'party', kind: 'pc', wound: 'dead' },
    { id: 'sara', side: 'party', kind: 'pc', wound: 'down' },
    { id: 'ward', side: 'enemy', kind: 'object', wound: 'dead' },
  ]);
  assert.deepEqual([...ids], ['orc']);
});

test('a tap is a short press that stays put; a pan or a long-press is not', () => {
  const down = { x: 100, y: 100, at: 1000 };
  assert.equal(isTap(down, { x: 104, y: 103, at: 1150 }), true);
  assert.equal(isTap(down, { x: 140, y: 100, at: 1150 }), false, 'a pan that started beside a door');
  // 0.8.330 (client review): the time limit is a finger's — a long-press opens the context menu on a phone; a mouse
  // click held past half a second is still a click on a door pill.
  assert.equal(isTap({ ...down, touch: true }, { x: 100, y: 100, at: 1000 + TAP_MAX_MS + 100 }), false, 'a long-press (the context menu)');
  assert.equal(isTap(down, { x: 100, y: 100, at: 1000 + TAP_MAX_MS + 100 }), true, 'a slow mouse click is a click');
});

test('a floor tap in a delve opens a closed door and never closes an open one', () => {
  assert.equal(floorTapMayToggle('closed', true), true);
  assert.equal(floorTapMayToggle('open', true), false);
  assert.equal(floorTapMayToggle('open', false), true, 'a campaign table keeps its toggle');
});

test('wiring: the hit-test skips hidden tokens, the press defers door taps, the release settles them', () => {
  const page = src('packages/client/src/pages/VttPage.vue');
  assert.match(page, /if \(\(t\.floor \?\? 0\) !== store\.currentFloor \|\| hidden\.has\(t\.id\)\) return false;/);
  assert.match(page, /if \(isProving\.value\) \{ provingPressAt\(e, world, badgeDoorId\); return; \}/, 'the pill waits for the release');
  // Update 2 (A4): the floor's press waits for its release at EVERY table now (a drag on the floor moves the view).
  assert.match(page, /\n    provingPressAt\(e, world, null\);\n  \}\n\}/, 'so does the floor');
  assert.match(page, /isTap\(pending\.at, \{ x: e\.clientX, y: e\.clientY, at: Date\.now\(\) \}\)\) void provingSettleTap\(pending\)/);
  assert.match(page, /canvas\.addEventListener\('pointerup', provingTapRelease\);/, 'the release is its own listener');
  assert.match(page, /tryToggleDoor\(tap\.world\.x, tap\.world\.y, undefined, \{ floorTap: true \}\)/);
  const storeSrc = src('packages/client/src/stores/mapEditor.ts');
  assert.match(storeSrc, /tokens\.value\.filter\(t => \(t\.floor \?\? 0\) === currentFloor\.value && !hidden\.has\(t\.id\)\)/, 'hidden tokens are not drawn');
});

// ── 4. Zones and auras on the map ────────────────────────────────────────

const cloud = () => power({
  id: 'pw-cloud', name: 'Cloud of Darkness', kind: 'utility', action: 'minor', usage: { kind: 'encounter' },
  keywords: ['zone'], area: { kind: 'closeBurst', size: 1 }, targets: { count: 0 as never, filter: 'creature' },
  effect: [{ kind: 'zone', label: 'cloud of darkness', shape: { kind: 'closeBurst', size: 1 }, duration: 'eont',
    effects: { totalConcealment: true, blocksSight: true, exceptOwner: true, filter: 'creature' } }],
});

test("the reporter's Cloud of Darkness: drawn over its squares with its power, maker and clock — from the engine's own view", () => {
  const r = runner(encounter({ combatants: [
    pc('drow', { name: 'Sorin', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 10, powers: [cloud()],
      auras: [{ id: 'dread', label: 'dread', radius: 1, effects: { attackPenalty: 2, filter: 'enemy' } }] }),
    monster('magen', { name: 'Demos Magen', pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'drow', powerId: 'pw-cloud' });
  const areas = mapAreas(view(r.state, 'party'));
  const zone = areas.find(a => a.kind === 'zone')!;
  assert.equal(zone.title, 'Cloud of Darkness');
  assert.equal(zone.cells.length, 9, 'a close burst 1 around the drow');
  assert.equal(zone.color, ZONE_COLOR);
  assert.equal(zone.detail, "Zone from Sorin's Cloud of Darkness · until the end of Sorin's next turn · totally obscured, blocks line of sight, its maker is exempt");
  const aura = areas.find(a => a.kind === 'aura')!;
  assert.equal(aura.color, PARTY_AURA_COLOR);
  assert.equal(aura.cells.length, 9, 'aura 1 around a Medium creature: its square and the eight around it');
  assert.equal(aura.detail, "Aura 1 around Sorin · its own aura (no clock) · -2 to attack rolls, for its maker's enemies");
  // A square inside both reads the zone first.
  assert.deepEqual(areasAtCell(areas, { x: 4, y: 4 }).map(a => a.kind), ['zone', 'aura']);
  assert.deepEqual(areasAtCell(areas, { x: 12, y: 12 }), []);
});

test("an aura is drawn only for a creature the side can see, and not for the fallen; a foe's has the foe colour", () => {
  const base = { zones: [], combatants: [] } as unknown as Parameters<typeof mapAreas>[0];
  const row = (id: string, side: string, wound: string) => ({
    id, name: id, side, kind: 'monster', wound, pos: { x: 5, y: 5, elev: 0 }, sizeCells: 2,
    auras: [{ id: 'a', label: 'stench', radius: 1, duration: 'its own aura (no clock)', does: [] }],
  });
  const v = { ...base, combatants: [row('ogre', 'enemy', 'healthy'), row('corpse', 'enemy', 'dead')] } as unknown as Parameters<typeof mapAreas>[0];
  const areas = mapAreas(v);
  assert.equal(areas.length, 1, 'the dead ogre-sized corpse draws no aura');
  assert.equal(areas[0].color, FOE_AURA_COLOR);
  assert.equal(areas[0].cells.length, 16, 'aura 1 around a Large creature: 4 × 4 squares');
});

test('a view published before 0.8.330 (no card fields) still draws, with what it has', () => {
  const v = { zones: [{ id: 'z1', label: 'stinking cloud', cells: ['3,3', '3,4'], ownerId: 'x' }], combatants: [] } as unknown as Parameters<typeof mapAreas>[0];
  const [z] = mapAreas(v);
  assert.equal(z.detail, 'Zone');
  assert.equal(z.cells.length, 2);
});

test('wiring: the page draws the areas, shows the card on hover and on a touch tap, and lists them under the Legend', () => {
  const page = src('packages/client/src/pages/VttPage.vue');
  assert.match(page, /engine\.renderOverlay\(`delve-area-\$\{a\.id\}`/);
  assert.match(page, /watch\(\(\) => areasSignature\(provingAreas\.value\), provingRedrawAreas\)/);
  assert.match(page, /else provingAreaTipAt\(e\.offsetX, e\.offsetY, false\);/, 'hover');
  assert.match(page, /if \(tap\.touch\) provingAreaTipAt\(tap\.offsetX, tap\.offsetY, true\);/, 'tap');
  assert.match(page, /:areas="provingAreas"/);
  assert.match(page, /engine\?\.renderAuras\(auraRingsOff\(\) \? \[\] :/, 'the stat-block rings stay off in a delve (they drew unseen monsters\' auras)');
  const hud = src('packages/client/src/components/proving/ProvingRunHud.vue');
  assert.match(hud, /On the map now/);
  assert.match(hud, /emit\('toggle-fallen'\)/);
});
