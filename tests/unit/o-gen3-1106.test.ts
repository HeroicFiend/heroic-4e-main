/**
 * 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG — "This seemed like an unusually difficult first room. Are monsters
 * from the 2nd room wandering in?"; Nov 6 decision 17):
 *   · generator v15: a patrol whose beat lies in earshot of room 1's fight (the engine's sound rule: 20 squares of floor,
 *     each shut door −4) brings its whole room when it joins, so the XP in earshot is kept within 25% of room 1's planned
 *     XP at heroic tier (50% paragon/epic) — the beat moves out of earshot, else the patrol is thinned or stays home;
 *     v13 and v14 builds are byte for byte what main laid;
 *   · a room that joins a fight already going is said in the log, on the room card and on the run summary (XP planned
 *     against XP fought);
 *   · the Start log says how many patrols the dungeon has and that they can join a fight.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildDelve } from '../../packages/client/src/proving/delve.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { beatInEarshot, earshotOf, patrolJoinCap, PATROL_JOIN_SHARE, quietPrefix } from '../../packages/shared/src/proving/patrolEarshot1106.ts';
import { CREATURE_SIZE_CELLS } from '../../packages/client/src/engine/types.ts';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { Battlefield, EncounterEvent, EncounterSetup, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { heroParty } from '../../packages/shared/src/proving/heroFixtures.ts';
import { quickMonsterSetup } from '../../packages/shared/src/proving/monsterKits.ts';
import { delveOptions } from '../../packages/shared/src/proving/mapToEncounter.ts';
import {
  difficultyLines, foughtXp, joinedFightLine, joinKeyOf, joinLogLine, ledgerFromState, newFightLedger, noteFightEvent, patrolStartLine,
} from '../../packages/client/src/components/proving/fightJoins1106.ts';
import type { ProvingBlock, ProvingJoin } from '../../packages/shared/src/proving/runTypes.ts';
import { ART_PACK_INSTALLED } from '../../packages/client/src/data/assetManifest.ts';

// A built delve's bytes include its theme art (floor and band textures, props, chests) from the licensed pack; a
// public copy of the source builds from the plain stubs, so these pins only hold where the pack is installed.
const needsArt = { skip: ART_PACK_INSTALLED ? false : 'built-delve bytes include the art pack, absent on this copy' } as const;

const stub = { async randomMonster() { return null; }, async randomItem() { return null; } };
const build = (seed: number, genVersion: number, level = 1, partySize = 4) => buildDelve({
  seed, level, partySize, tier: 'veteran', hostUid: 'unit', name: `o-gen3-${seed}`, fetchers: stub, genVersion,
});
type D = Awaited<ReturnType<typeof build>>;
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v, (k, val) => (k === 'createdAt' || k === 'updatedAt') ? 0 : val)).digest('hex').slice(0, 16);
const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** The reporter's seed (a practice delve, generator v13): its layout, not their run. */
const SEED = 1506436948;

/** XP of the rooms whose patrols walk in earshot of room 1's fight (room 1's own patrol is room 1's encounter). */
function inEarshot(d: D): { room1Xp: number; xp: number; rooms: number[] } {
  const r1 = d.rooms[0];
  const cells = d.roomCells.find(r => r.id === r1.roomId)!.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; });
  const md = d.mapData;
  const { battlefield } = mapToBattlefield({
    width: md.grid.width, height: md.grid.height, cellSize: 64, tiles: md.tiles, walls: md.walls,
    doors: [...md.doors, ...(d.secret ? [d.secret.door as never] : [])], terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
    rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  } as never);
  const ear = earshotOf(battlefield, cells);
  let xp = 0;
  const rooms: number[] = [];
  for (const p of d.patrols ?? []) {
    if (p.roomId === r1.roomId) continue;
    const heard = (p.walkers ?? []).some(w => {
      const tok = md.tokens.find(t => t.id === w.tokenId)!;
      return beatInEarshot(w.route, (CREATURE_SIZE_CELLS[tok.size ?? 'medium'] ?? 1) - (w.squeeze ? 1 : 0), ear);
    });
    if (heard) { xp += d.rooms.find(r => r.roomId === p.roomId)?.xp ?? 0; rooms.push(p.roomId); }
  }
  return { room1Xp: r1.xp, xp, rooms };
}

// ── v13 / v14 untouched ─────────────────────────────────────────────────────────

/** Whole built delves (level 1, party 4, veteran, stub fetchers) on main 34614584, before this lane. */
const PINS: Record<string, string> = {"13/1506436948":"0a8fdb30b235bc91","13/3":"08c4f3ac46d65c09","13/21":"ccf76cc527c1606d","13/77":"060fc40ff85482e8","13/1234":"4ab9c98c5028db1e","13/4242":"f346ce20ac8f3304","14/1506436948":"b29d63b2b00f2606","14/3":"ac46cbec9e725d58","14/21":"f046f5529ece36d2","14/77":"7cfd275d5b89ab14","14/1234":"4c6bc67cf476e87d","14/4242":"a9763d6c1aa29162"};

test('v13 and v14 builds are byte for byte what main laid (the rule rides v15 only)', needsArt, async () => {
  for (const [k, pin] of Object.entries(PINS)) {
    const [v, seed] = k.split('/').map(Number);
    const d = await build(seed, v);
    assert.equal(sha(d), pin, k);
    assert.equal((d as { patrolBudget?: unknown }).patrolBudget, undefined, `${k}: no budget report before v15`);
  }
  assert.match(src('../../packages/client/src/proving/delve.ts'), /const chosen = genVersion >= 15 \? budgetPatrols\(picked\) : picked\.slice\(0, 2\);/);
});

// ── The reporter's layout ───────────────────────────────────────────────────────

test("the reporter's layout: v13/v14 send room 2's patrol down the four-square hall to room 1's door; v15 keeps it home", async () => {
  for (const v of [13, 14]) {
    const d = await build(SEED, v);
    const room2 = d.rooms[1].roomId;
    const p = (d.patrols ?? []).find(x => x.roomId === room2);
    assert.ok(p, `v${v}: room 2 patrols`);
    assert.deepEqual(p!.route.map(c => `${c.x},${c.y}`), ['17,24', '16,24', '15,24', '14,24'], `v${v}: the hall between the two doors`);
    const e = inEarshot(d);
    assert.ok(e.rooms.includes(room2), `v${v}: room 2's beat is in earshot of room 1`);
    assert.ok(e.xp > patrolJoinCap(1, e.room1Xp), `v${v}: ${e.xp} XP in earshot against a cap of ${patrolJoinCap(1, e.room1Xp)}`);
  }
  const d15 = await build(SEED, 15);
  const e15 = inEarshot(d15);
  assert.equal(e15.xp, 0, 'v15: nothing in earshot of room 1');
  assert.ok(!(d15.patrols ?? []).some(p => p.roomId === d15.rooms[1].roomId), 'v15: room 2 sends nobody out');
  const report = d15.patrolBudget!;
  assert.equal(report.share, 0.25);
  assert.equal(report.cap, Math.floor(d15.rooms[0].xp * 0.25));
  assert.deepEqual(report.rooms.find(r => r.roomId === d15.rooms[1].roomId)?.action, 'dropped');
  // Room 2's would-be walkers stand in room 2 as its garrison.
  const room2Cells = new Set(d15.roomCells.find(r => r.id === d15.rooms[1].roomId)!.cells);
  for (const id of d15.rooms[1].tokenIds) {
    const t = d15.mapData.tokens.find(x => x.id === id)!;
    assert.ok(room2Cells.has(`${t.x},${t.y}`), `${t.name} at home`);
    assert.equal(t.patrol ?? null, null);
  }
  // Deterministic per seed.
  assert.equal(sha(await build(SEED, 15)), sha(d15));
});

test('v15, 40 seeds at heroic, paragon and epic: no build keeps more than its share of room 1 in earshot; patrols are not wiped out', async () => {
  for (const [level, partySize] of [[1, 4], [15, 4], [25, 5]] as const) {
    let p14 = 0, p15 = 0, over14 = 0;
    const actions: Record<string, number> = {};
    for (let s = 1; s <= 40; s++) {
      const seed = s * 104729 + 17;
      const d14 = await build(seed, 14, level, partySize), d15 = await build(seed, 15, level, partySize);
      const e14 = inEarshot(d14), e15 = inEarshot(d15);
      const cap = patrolJoinCap(level, e15.room1Xp);
      assert.ok(e15.xp <= cap, `L${level} seed ${seed}: ${e15.xp} XP in earshot of room 1 (cap ${cap})`);
      if (e14.xp > cap) over14++;
      p14 += d14.patrols?.length ?? 0; p15 += d15.patrols?.length ?? 0;
      for (const r of d15.patrolBudget?.rooms ?? []) actions[r.action] = (actions[r.action] ?? 0) + 1;
      // Every v15 walker's beat is contiguous and at least three squares.
      for (const p of d15.patrols ?? []) for (const w of p.walkers ?? []) {
        assert.ok(w.route.length >= 3);
        w.route.forEach((c, i) => { if (i) assert.equal(Math.abs(c.x - w.route[i - 1].x) + Math.abs(c.y - w.route[i - 1].y), 1); });
      }
    }
    console.log(`  L${level} party ${partySize}: v14 builds over the cap ${over14}/40; patrols v14 ${p14} → v15 ${p15}; ${JSON.stringify(actions)}`);
    assert.ok(over14 > 0, 'v14 has builds the rule is for');
    assert.ok(p15 >= p14 * 0.9, `patrols kept (${p15} of ${p14})`);
  }
});

test('the share and the earshot helpers', () => {
  assert.deepEqual(PATROL_JOIN_SHARE, { heroic: 0.25, paragon: 0.5, epic: 0.5 });
  assert.equal(patrolJoinCap(1, 450), 112);
  assert.equal(patrolJoinCap(15, 4800), 2400);
  // A corridor 0..29 on row 0, a shut door across it at 10|11: the sound from x0 reaches x10 at 10, x11 at 15, x16 at 20.
  const W = 30;
  const blocked: string[] = [];
  for (let x = 0; x < W; x++) blocked.push(`${x},1`);
  const bf = { width: W, height: 2, blocked, walls: [], doors: [{ id: 'd', cells: [], edge: { a: { x: 10, y: 0 }, b: { x: 11, y: 0 } }, state: 'closed' }] } as unknown as Battlefield;
  const ear = earshotOf(bf, [{ x: 0, y: 0 }]);
  assert.equal(ear.get('10,0'), 10);
  assert.equal(ear.get('11,0'), 15);
  assert.equal(ear.get('15,0'), 19);
  assert.equal(ear.get('16,0'), 20, 'a fight carries 20 squares, the last one included');
  assert.equal(ear.has('17,0'), false);
  const route = [18, 17, 16, 15].map(x => ({ x, y: 0 }));
  assert.equal(beatInEarshot(route, 1, ear), true);
  assert.equal(beatInEarshot(route.slice(0, 2), 1, ear), false);
  assert.deepEqual(quietPrefix(route, 1, ear).map(c => c.x), [18, 17]);
});

// ── A room joins a fight already going ─────────────────────────────────────────

/** Room 1 (x0–5) holds g1; a hall y2 x6–9 where room 2's walker stands; room 2 (x10–13) holds g2 behind a shut door. */
function joinScenario(): { s: EncounterState; events: EncounterEvent[] } {
  const W = 14, H = 6;
  const floor = new Set<string>(), r1: string[] = [], r2: string[] = [];
  for (let x = 0; x <= 5; x++) for (let y = 0; y <= 5; y++) { floor.add(`${x},${y}`); r1.push(`${x},${y}`); }
  for (let x = 6; x <= 9; x++) floor.add(`${x},2`);
  for (let x = 10; x <= 13; x++) for (let y = 0; y <= 5; y++) { floor.add(`${x},${y}`); r2.push(`${x},${y}`); }
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);
  const bf = {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [],
    doors: [
      { id: 'door-1', cells: [], edge: { a: { x: 5, y: 2 }, b: { x: 6, y: 2 } }, state: 'closed', rooms: ['room-1', 'room-1'] },
      { id: 'door-2', cells: [], edge: { a: { x: 9, y: 2 }, b: { x: 10, y: 2 } }, state: 'closed', rooms: ['room-2', 'room-2'] },
    ],
    rooms: [
      { id: 'room-1', cells: r1, status: 'held', members: ['g1'] },
      { id: 'room-2', cells: r2, status: 'held', members: ['g2', 'walker'] },
    ],
  } as unknown as Battlefield;
  const party = heroParty(1, ['defender'], [{ x: 4, y: 2, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  const g1 = quickMonsterSetup(1, 'soldier', 'standard', { id: 'g1', pos: { x: 1, y: 4, elev: 0 }, roomId: 'room-1', alerted: false });
  const g2 = quickMonsterSetup(1, 'brute', 'standard', { id: 'g2', pos: { x: 12, y: 3, elev: 0 }, roomId: 'room-2', alerted: false });
  const walker = quickMonsterSetup(1, 'skirmisher', 'standard', { id: 'walker', pos: { x: 7, y: 2, elev: 0 }, roomId: 'room-2', alerted: false });
  walker.name = 'Bloodmonger Wolf';
  walker.patrol = { route: [{ x: 9, y: 2 }, { x: 8, y: 2 }, { x: 7, y: 2 }, { x: 6, y: 2 }], i: 2, dir: 1 };
  const setup: EncounterSetup = { seed: 3, battlefield: bf, combatants: [...party, g1, g2, walker], objects: [], options: delveOptions() };
  const events: EncounterEvent[] = [];
  let s = createEncounter(setup);
  const run = (cmd: unknown, rng = seededRng(4)): void => {
    const res = execute(s, cmd as never, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state; events.push(...res.events);
  };
  run({ type: 'StartEncounter', actorId: 'host' }, seededRng(2));
  run({ type: 'Explore', actorId: party[0].id, path: [{ x: 5, y: 2 }] }, seededRng(7));
  assert.equal(s.phase, 'combat', "room 1's fight");
  const rng = seededRng(4);
  for (let i = 0; i < 8 && s.battlefield.rooms[1].status !== 'alerted'; i++) {
    const turn = s.order[s.turnIndex];
    run(turn === party[0].id ? { type: 'OpenDoor', actorId: turn, doorId: 'door-1' } : { type: 'EndTurn', actorId: turn }, rng);
  }
  return { s, events };
}

const PB = {
  rooms: [
    { order: 1, label: 'Room 1', difficulty: 'standard', tokenIds: ['g1'], xp: 450, loot: [] },
    { order: 2, label: 'Room 2', difficulty: 'standard', tokenIds: ['g2', 'walker'], xp: 425, loot: [] },
    { order: 3, label: 'Room 3', difficulty: 'hard', tokenIds: [], xp: 600, loot: [] },
  ],
  engineRooms: ['room-1', 'room-2', 'room-3'], engineSide: null, side: null,
} as unknown as ProvingBlock;

test('the engine: a patrol seen mid-fight wakes its whole room into that fight; the host ledger announces the join', () => {
  const { s, events } = joinScenario();
  const alerted = events.filter(e => e.body.type === 'Alerted');
  assert.deepEqual(alerted.map(e => (e.body as { roomId: string }).roomId), ['room-1', 'room-2']);
  assert.ok(s.order.includes('g2') && s.order.includes('walker'), 'room 2 — the walker AND the garrison behind its shut door — is in the order');
  assert.equal(s.battlefield.doors[1].state, 'closed', "room 2's own door is still shut");
  const ledger = newFightLedger();
  const joins = events.map(e => noteFightEvent(ledger, e, s, PB)).filter(Boolean);
  assert.equal(joins.length, 1);
  const j = joins[0]!;
  assert.equal(j.ownRoomId, 'room-1');
  assert.equal(j.label, 'Room 2');
  assert.equal(j.xp, 425);
  assert.deepEqual(j.patrol, ['Bloodmonger Wolf']);
  assert.equal(j.others.length, 1);
  assert.equal(joinLogLine(PB, j), `A patrol from the hall has joined the fight — Bloodmonger Wolf, from Room 2, and the rest of Room 2 came with it (${j.others[0]}). Room 1's fight is now 875 XP of monsters against the 450 XP planned for it.`);
  // The fight ending closes the ledger: the next room woken opens a fight of its own.
  noteFightEvent(ledger, { round: 3, body: { type: 'PhaseChanged', from: 'combat', to: 'exploration', reason: 'cleared' } } as never, s, PB);
  assert.equal(ledger.own, null);
  // A host back mid-fight seeds the ledger from the state (no second announcement).
  const seeded = ledgerFromState(s, PB);
  assert.equal(seeded.own, 'room-1');
  assert.deepEqual([...seeded.joined], ['room-2']);
});

test('the room card, the run summary and the Start line', () => {
  const join: ProvingJoin = { label: 'Room 2', roomId: 'room-2', xp: 425, patrol: ['Bloodmonger Wolf'], others: ['Fell Taint Lasher', 'Animated Object', 'Camel'], round: 1 };
  const pb = { ...PB, joins: { r1: [join] } } as ProvingBlock;
  assert.equal(joinKeyOf(pb, 'room-1'), 'r1');
  assert.deepEqual(foughtXp(pb, 'room-1'), { planned: 450, fought: 875, joins: [join] });
  const status: Record<string, string> = { 'room-1': 'alerted', 'room-2': 'alerted' };
  assert.equal(joinedFightLine(pb, id => status[id]),
    'A patrol from the hall has joined the fight (Bloodmonger Wolf), and Room 2 came with it — 875 XP of monsters against Room 1\'s 450 planned.');
  assert.equal(joinedFightLine(pb, () => 'cleared'), null, 'nothing once that fight is over');
  assert.deepEqual(difficultyLines(pb, id => status[id]), [
    "Room 1: 450 XP planned, 875 XP fought (Room 2's patrol, Bloodmonger Wolf, joined and the rest of Room 2 came with it).",
    "Room 2: fought inside Room 1's fight (its 425 XP is counted there).",
  ]);
  // No join: planned = fought, a room never reached left out.
  assert.deepEqual(difficultyLines(PB, id => (id === 'room-1' ? 'cleared' : 'held')), ['Room 1: 450 XP planned, 450 XP fought.']);
  const rooms = [{ roomId: 1, label: 'Room 1' }, { roomId: 7, label: 'Room 2' }, { roomId: 0, label: 'Room 3' }];
  assert.equal(patrolStartLine([{ roomId: 7, tokenIds: ['a'] }, { roomId: 0, tokenIds: ['b', 'c'] }], rooms, null),
    'This dungeon has 2 patrols (3 guards walking the halls, from Room 2 and Room 3). A patrol that sees you, or that you see, wakes its whole room, and that room joins any fight already going.');
  assert.match(patrolStartLine([{ roomId: 0, tokenIds: ['b'] }], rooms, 0.25)!, /one patrol \(1 guard .*from Room 3\).*more than 25% of the first room's monsters never walks where the first room's fight can be heard\.$/);
  assert.equal(patrolStartLine([], rooms, 0.25), "No patrols walk this dungeon's halls — every garrison keeps to its room.");
  assert.equal(patrolStartLine([], rooms, null), null);
});

test('source pins: the host follows joins, writes them, logs them; the card and the summary show them; Start names the patrols', () => {
  const run = src('../../packages/client/src/composables/useDelveRun.ts');
  assert.match(run, /const join = noteFightEvent\(fightLedger, e, state, deps\.proving\.value\);\s*\n\s*if \(join\) await onRoomJoined\(join\);/);
  assert.match(run, /await patchProvingRun\(deps\.campaignId, \{ \[`joins\.\$\{key\}`\]: list \}\);/);
  assert.match(run, /deps\.log\(joinLogLine\(pb, join\)\);/);
  assert.match(run, /joinedLine: joinedFightLine\(provingWithJoins\(\)/);
  assert.match(run, /difficulty: difficultyLines\(provingWithJoins\(\)/);
  assert.match(run, /patrolStartLine\(delve\.patrols \?\? \(delve\.patrol \? \[delve\.patrol\] : \[\]\), delve\.rooms, delve\.patrolBudget\?\.share \?\? null\)/);
  assert.match(run, /fightLedger = newFightLedger\(\);\s*\n\s*fightLedgerSeeded = true;/);
  const hud = src('../../packages/client/src/components/proving/ProvingRunHud.vue');
  assert.match(hud, /v-if="model\.joinedLine && inCombat"[^>]*data-testid="delve-joined"/);
  assert.match(hud, /v-if="model\.difficulty && model\.difficulty\.length"[^>]*data-testid="delve-difficulty"/);
});
