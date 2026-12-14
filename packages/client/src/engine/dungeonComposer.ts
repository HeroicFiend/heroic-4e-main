/**
 * Dungeon Forge — composer. Turns a DungeonPlan (layout) into real map
 * content by driving the systems that already exist: theme floors +
 * wall-band tiles, traced WallSegments with doors at thresholds, the
 * auto-dresser's prop plans per room, DM-only room labels, MapTrap
 * regions, treasure-chest plans, and encounter slots budgeted with the
 * real 4e XP math.
 *
 * Two phases:
 *  - composeDungeon(): PURE + seeded — everything that needs no I/O.
 *    Props come back as PLANS (the editor engine materializes them via
 *    buildDressingObjects, which needs live textures). Monsters/loot
 *    come back as SLOTS.
 *  - populateDungeon(): async — fills slots via injected fetchers
 *    (compendium random-monster + random-item), falling back to
 *    generateQuickMonster so a forge NEVER comes out empty.
 */
import type {
  WallSegment, DoorSegment, MapLabel, MapTrap, MapToken, CreatureSize, TerrainMarker,
} from './types.js';
import { CREATURE_SIZE_CELLS } from './types.js';
import { stepCrossesWall } from './measurePath.js';
import type { DungeonPlan, PlanRoom } from './dungeonGen.js';
import { mulberry32 } from './dungeonGen.js';
import { CHEST_ASSET_PATHS } from '@site-art/propArt.js';
import { dressRoom, type PropPlacement } from './autoDress.js';
import { getTheme, type MapTheme, type FurnishLevel } from '../data/themes.js';
import { calculateEncounterBudget } from '../data/encounterBudgets.js';
import { calculateXP, DAMAGE_BY_LEVEL } from './monsterMath.js';
import { generateQuickMonster } from './monsterHelpers.js';
import { dcsForLevel } from '../data/skillChallengeDCs.js';
import type { Monster } from '@heroic4e/shared';
import type { Battlefield, Cell } from '@heroic4e/shared/combat/types.js';
import { doorFlanks, mapToBattlefield, reachableFrom } from '@heroic4e/shared/proving/mapToEncounter.js';
import { doorEdges } from '@heroic4e/shared/combat/geometry.js';

export interface ForgeOptions {
  themeId: string;
  furnish: FurnishLevel;
  partyLevel: number;
  partySize: number;
  difficulty: 'easy' | 'standard' | 'hard';
  cellSize?: number;
  /** Delve maps (generateDungeon `allDoors`): every opening in a room's
   *  boundary must carry a door, including the ones blob dilation grew after
   *  the plan recorded its crossings. A DM-less delve's doors are its reveal
   *  beats and its wards; the Map Editor's caverns keep their open arches. */
  allRoomsDoored?: boolean;
  /** 0.8.348 (lane G-GEN, j0yHpEN0): every room but the entrance gets content of its own — a light garrison, a trap
   *  or a small cache — where the budget, the chest and the traps passed it over. The Map Editor's forge sets it;
   *  a delve does not (its rooms are the seed's three fights, side chamber and secret, and its layout is pinned). */
  fillEveryRoom?: boolean;
}

export interface EncounterSlot {
  roomId: number;
  groupRole: 'standard' | 'minion' | 'elite' | 'solo';
  levelMin: number;
  levelMax: number;
  count: number;
}

export interface ChestPlan {
  roomId: number;
  cx: number; cy: number;
  assetPath: string;
  /** Item levels to roll + flat gold for this chest. */
  itemLevels: number[];
  gold: number;
}

export interface ComposedDungeon {
  gridWidth: number;
  gridHeight: number;
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  labels: MapLabel[];
  traps: MapTrap[];
  /** Cavern style: a couple of squeeze cells (sub-5ft cracks only
   *  Tiny/Small fit through — Map Diagonals ticket) on tight corridors. */
  terrainMarkers: TerrainMarker[];
  propPlans: PropPlacement[];
  chests: ChestPlan[];
  encounterSlots: EncounterSlot[];
  /** Cavern layouts want the Smooth Diagonals render pass on. */
  smoothDiagonals: boolean;
  /** Cells props/chests occupy — populate() keeps tokens off them. */
  occupied: Set<string>;
  /** Generation notes the map cannot carry: one line per door the seal pass
   *  had to drop because no honest repair made it a cut (hotfix 2026-09-12). */
  sealNotes: string[];
  plan: DungeonPlan;
  /** 0.8.351 (lane O-GEN): `fillEveryRoom` only — the composer's XP ledger around the fill: the budget it
   *  was given (the DMG table, plus the large map's extra fight rooms), what the main rooms left of it, and what the
   *  fill's light garrisons spent (each never more than what was left). Read by scripts/audit-delve-gen.mjs. */
  fillBudget?: { budget: number; leftBeforeFill: number; fillXp: number };
}

const KIND_LABELS: Record<PlanRoom['kind'], string> = {
  entrance: 'Entrance', lair: 'Lair', treasury: 'Treasury', shrine: 'Shrine',
  barracks: 'Barracks', crypt: 'Crypt', den: 'Den', hall: 'Hall',
  store: 'Storeroom', well: 'Well Room',
};

/** DMG-style magic item price ladder (mirrors the Loot Roller). 0.8.351: exported for the delve objective's treasure. */
export function itemPrice(lvl: number): number {
  const base = [360, 520, 680, 840, 1000][(lvl - 1) % 5];
  return base * Math.pow(5, Math.floor((lvl - 1) / 5));
}

const TRAP_NAMES = ['Pit Trap', 'Poison Dart Wall', 'Scything Blades', 'Glyph of Warding', 'Crushing Block'];

/**
 * Floor cells reachable from `from` on foot: 4-neighbour steps between
 * walkable cells, blocked by wall segments unless a door sits on the
 * segment (doors count as passable — the walker can open them). `blocked`
 * cells are treated as rock (a held-out secret room, for instance). Used
 * by the composer's connectivity repair and the delve builder's
 * secret-room guard; the sim battery cross-checks it against the engine.
 */
export function floorReachable(args: {
  walkable: Iterable<string>;
  walls: Array<Pick<WallSegment, 'id' | 'x1' | 'y1' | 'x2' | 'y2'>>;
  doors: Array<Pick<DoorSegment, 'wallId'>>;
  cellSize: number;
  from: string;
  blocked?: Iterable<string>;
}): Set<string> {
  const cs = args.cellSize;
  const unit = (px: number): number => Math.round(px / cs);
  const pairKey = (ax: number, ay: number, bx: number, by: number): string => `${ax},${ay}|${bx},${by}`;
  const doorWalls = new Set(args.doors.map(d => d.wallId));
  const blockedPairs = new Set<string>();
  for (const w of args.walls) {
    if (doorWalls.has(w.id)) continue;
    const x1 = unit(w.x1), y1 = unit(w.y1), x2 = unit(w.x2), y2 = unit(w.y2);
    if (y1 === y2) {
      for (let x = Math.min(x1, x2); x < Math.max(x1, x2); x++) { blockedPairs.add(pairKey(x, y1 - 1, x, y1)); blockedPairs.add(pairKey(x, y1, x, y1 - 1)); }
    } else if (x1 === x2) {
      for (let y = Math.min(y1, y2); y < Math.max(y1, y2); y++) { blockedPairs.add(pairKey(x1 - 1, y, x1, y)); blockedPairs.add(pairKey(x1, y, x1 - 1, y)); }
    }
  }
  const walkable = new Set(args.walkable);
  for (const b of args.blocked ?? []) walkable.delete(b);
  const seen = new Set<string>();
  if (!walkable.has(args.from)) return seen;
  seen.add(args.from);
  const queue = [args.from];
  while (queue.length) {
    const k = queue.shift()!;
    const [x, y] = k.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nk = `${x + dx},${y + dy}`;
      if (seen.has(nk) || !walkable.has(nk)) continue;
      if (blockedPairs.has(pairKey(x, y, x + dx, y + dy))) continue;
      seen.add(nk);
      queue.push(nk);
    }
  }
  return seen;
}

/** SB1 (dFEh0txCiJIa5Z3mkVel): ids on a composed dungeon are DETERMINISTIC in the seed. Every client that
 *  composes the same delve names the same wall, door, label, trap and token the same way — the host, whose
 *  copy the engine is built from, and each seat, which rebuilds the delve to draw its own map. Random ids gave
 *  the second player a map whose doors the host's engine had never heard of ("no such door"), and a mirror
 *  that never opened the seat's copy of a door the host had walked through. */
function seededIds(seed: number, salt: string): () => string {
  let n = 0;
  const tag = (seed >>> 0).toString(36);
  return () => `${salt}-${tag}-${(n++).toString(36)}`;
}

// ── Door seal (hotfix 2026-09-12 — live defect on one run,
// seed 3137880437): a closed door must be a CUT. Two generator shapes broke
// that:
//   A. a CAVERN room keeps NO wall on its undoored mouths (the `continue` in
//      the threshold loop below leaves them open cave mouths), so a blob cell
//      one square from the door is a second doorway beside it — the party
//      walks around the closed door without ever touching it;
//   B. a corridor two cells wide crosses into a room TWICE, so one mouth
//      carries two door leaves and sealing — or LOCKING, or WARDING — one
//      leaf leaves the other standing open.
// One grammar for both: seal the door, open every other door, and ask the
// ENGINE's own reachability (`reachableFrom`, 8-way, no corner cutting)
// whether the door's two flank cells still meet inside its neighbourhood.
// While they do, close the leak at the cheapest honest point, in order —
//   1. wall the leaking room mouth (no floor lost),
//   2. merge a second leaf of the same mouth into plain wall,
//   3. plug a corridor notch with rock,
//   4. move the door to a real chokepoint,
// — each kept only if every room the entrance could reach with doors open is
// still reachable. When none of them holds, the door is DROPPED and its arch
// left open, with a generation note: an open corridor is honest, a fake door
// is not.
//
// Walling comes BEFORE eating floor, and that is not a style preference:
// ROOM floor can never be touched at all, because the server re-derives every
// combat room's cells from `delvePlan(seed)` when a record is submitted
// (provenance.ts, "…'s floor is not the seed's") — a composer that ate a room
// cell would fail the provenance of every new record. Corridor cells are not
// checked there, so a rock plug is legal on those, and it is exactly what the
// cavern squeeze pass already does further down. Measured over 300 maps: the
// ladder above walls 584 new segments, plugs 32 corridor cells (all cavern;
// built maps keep every floor cell they had) and removes 99 doors — 92 second
// leaves merged into wall, and 7 it could not make honest, dropped.

/** How far from a door a bypass still counts as walking around THAT door,
 *  rather than the dungeon's own loop. Measured on the reported seed: radius
 *  1, 2, 3 and 4 all name the same doors, so the radius is not doing the
 *  work — it only keeps a genuine long way round from reading as a defect. */
export const DOOR_SEAL_RADIUS = 3;

interface SealContext {
  plan: DungeonPlan;
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  walkable: Set<string>;
  cs: number;
  W: number;
  H: number;
  wallType: WallSegment['type'];
  /** Tile a plugged corridor cell becomes (null → the cell loses its tile). */
  rockTile: string | null;
  /** Delve maps only: every opening in a room's boundary must carry a door,
   *  even one the plan never put a crossing on. The Map Editor's caverns keep
   *  their open arches. */
  allRoomsDoored: boolean;
  nextId: () => string;
}

/** Makes every door on a composed map a real cut. Mutates `walls`, `doors`,
 *  `tiles` and `walkable` in place; returns one note per door it had to drop.
 *  Pure in the plan (it draws no rng), so a seed still composes one map. */
function sealDoorApertures(ctx: SealContext): string[] {
  const { plan, walls, doors, tiles, walkable, cs, W, H } = ctx;
  const notes: string[] = [];
  const entrance = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
  const startKey = entrance?.cells[0];
  if (!startKey) return notes;
  const [sx, sy] = startKey.split(',').map(Number);
  const spawn: Cell = { x: sx, y: sy };

  const roomOf = new Map<string, number>();
  for (const r of plan.rooms) for (const c of r.cells) if (!roomOf.has(c)) roomOf.set(c, r.id);
  const planDoorCells = new Set(plan.doors.flatMap(d => [`${d.x},${d.y}`,
    ...(d.span === 2 ? [d.orient === 'h' ? `${d.x + 1},${d.y}` : `${d.x},${d.y + 1}`] : [])]));
  const key = (x: number, y: number): string => `${x},${y}`;
  const inGrid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;

  const buildBf = (): Battlefield => mapToBattlefield({
    width: W, height: H, cellSize: cs, tiles, walls, doors,
    terrainMarkers: [], traps: [], tokens: [],
    rooms: plan.rooms.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  }).battlefield;
  const roomsReachable = (b: Battlefield): Set<string> => {
    const seen = reachableFrom(b, spawn);
    return new Set(b.rooms.filter(r => r.cells.some(k => seen.has(k))).map(r => r.id));
  };

  let bf = buildBf();
  /** Rooms the entrance could already walk to with every door open: no repair
   *  may take one of them away (the softlock fence, `unreachableRooms`). */
  const baseline = roomsReachable(bf);
  const keepsEveryRoom = (b: Battlefield): boolean => {
    const rooms = roomsReachable(b);
    return [...baseline].every(id => rooms.has(id));
  };

  /** With `doorId` sealed and every other door open, the cells its a-flank can
   *  still reach inside its neighbourhood. `null` when the door IS a cut (or
   *  has no aperture left to cut). */
  const leak = (doorId: string, b: Battlefield): Set<string> | null => {
    const door = b.doors.find(x => x.id === doorId);
    // v11: a double door is sealed on both of its leaves, and a way round either one is a leak.
    const leaves = door ? doorEdges(door) : [];
    if (!leaves.length) return null;
    const local = new Set<string>();
    for (const c of leaves.flatMap(e => [e.a, e.b])) {
      for (let dy = -DOOR_SEAL_RADIUS; dy <= DOOR_SEAL_RADIUS; dy++) {
        for (let dx = -DOOR_SEAL_RADIUS; dx <= DOOR_SEAL_RADIUS; dx++) {
          const x = c.x + dx, y = c.y + dy;
          if (inGrid(x, y)) local.add(key(x, y));
        }
      }
    }
    const blocked = new Set(b.blocked);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!local.has(key(x, y))) blocked.add(key(x, y));
    const aKeys = leaves.map(e => key(e.a.x, e.a.y)), bKeys = leaves.map(e => key(e.b.x, e.b.y));
    if ([...aKeys, ...bKeys].some(k => blocked.has(k))) return null;   // a flank is rock: nothing to walk around
    const scan: Battlefield = {
      ...b,
      blocked: [...blocked],
      doors: b.doors.map(x => ({ ...x, state: x.id === doorId ? 'locked' as const : 'open' as const })),
    };
    const seen = reachableFrom(scan, leaves[0].a, { doorsOpen: false });
    return bKeys.some(k => seen.has(k)) ? seen : null;
  };

  /** Apply a repair; keep it only when no room is lost and the leak shrank. */
  const tryRepair = (doorId: string, before: number, apply: () => void, undo: () => void): boolean => {
    apply();
    const next = buildBf();
    if (!keepsEveryRoom(next)) { undo(); return false; }
    const after = leak(doorId, next);
    if (after !== null && after.size >= before) { undo(); return false; }
    bf = next;
    return true;
  };

  /** The engine walls as edge keys. The engine stores each wall one way round (top/left cell first); a v11 map
   *  is read both ways round, so a wall on a room's right or bottom side counts as the wall it is (v7–v10 keep
   *  the one-way read they were composed with — their doors must not move). */
  const bothWays = !!plan.setting;
  const wallKeys = (b: Battlefield): Set<string> => new Set((b.walls ?? []).flatMap(w => bothWays
    ? [`${w.a.x},${w.a.y}|${w.b.x},${w.b.y}`, `${w.b.x},${w.b.y}|${w.a.x},${w.a.y}`]
    : [`${w.a.x},${w.a.y}|${w.b.x},${w.b.y}`]));

  /** The unit wall segment between two orthogonally adjacent cells. */
  const wallOn = (a: Cell, b: Cell): WallSegment | null => {
    if (a.x === b.x && Math.abs(a.y - b.y) === 1) {
      const y = Math.max(a.y, b.y);
      return { id: ctx.nextId(), x1: a.x * cs, y1: y * cs, x2: (a.x + 1) * cs, y2: y * cs, type: ctx.wallType };
    }
    if (a.y === b.y && Math.abs(a.x - b.x) === 1) {
      const x = Math.max(a.x, b.x);
      return { id: ctx.nextId(), x1: x * cs, y1: a.y * cs, x2: x * cs, y2: (a.y + 1) * cs, type: ctx.wallType };
    }
    return null;
  };

  /** How close a cell sits to the door's aperture (its nearer flank). */
  const near = (c: Cell, e: { a: Cell; b: Cell }): number => Math.min(
    Math.max(Math.abs(c.x - e.a.x), Math.abs(c.y - e.a.y)),
    Math.max(Math.abs(c.x - e.b.x), Math.abs(c.y - e.b.y)),
  );
  /** The same, to the nearest leaf of a door that may have two (v11). */
  const nearAny = (c: Cell, leaves: Array<{ a: Cell; b: Cell }>): number => Math.min(...leaves.map(e => near(c, e)));
  /** Is (c, n) one of these leaves, either way round? */
  const isLeaf = (c: Cell, n: Cell, leaves: Array<{ a: Cell; b: Cell }>): boolean => leaves.some(e =>
    (c.x === e.a.x && c.y === e.a.y && n.x === e.b.x && n.y === e.b.y)
    || (c.x === e.b.x && c.y === e.b.y && n.x === e.a.x && n.y === e.a.y));

  /** Is this door ACROSS a corridor end (S10 D3, a user's "door beside the
   *  corridor")? The corridor continues straight away from the room, turns at
   *  the door, or dead-ends into it. When a mouth carries two leaves only one
   *  survives the merge, and it must be this one: a room whose last door sits
   *  mid-corridor reads as a door in a side wall even when it IS the way in
   *  (net-delve-gen row 8). */
  const endOn = (e: { a: Cell; b: Cell }): boolean => {
    const aRoom = roomOf.has(key(e.a.x, e.a.y)), bRoom = roomOf.has(key(e.b.x, e.b.y));
    if (aRoom === bRoom) return true;                  // room↔room / corridor↔corridor: not this shape
    const corr = aRoom ? e.b : e.a, room = aRoom ? e.a : e.b;
    const corridorAt = (x: number, y: number): boolean => walkable.has(key(x, y)) && !roomOf.has(key(x, y));
    const dir = { x: corr.x - room.x, y: corr.y - room.y };
    if (corridorAt(corr.x + dir.x, corr.y + dir.y)) return true;
    const along = dir.x === 0
      ? [{ x: corr.x - 1, y: corr.y }, { x: corr.x + 1, y: corr.y }]
      : [{ x: corr.x, y: corr.y - 1 }, { x: corr.x, y: corr.y + 1 }];
    return along.filter(c => corridorAt(c.x, c.y)).length <= 1;
  };

  /** Rung 1 — wall the leaking mouth. A mouth wider than the door needs MORE
   *  THAN ONE wall before the leak narrows (the engine's diagonals go round a
   *  single new wall by the other leg), so the rung lays every local
   *  room-boundary edge at once, backs off any wall that strands a room, and
   *  then prunes back to the fewest that still hold. */
  const wallMouth = (doorId: string, before: number, leaves: Array<{ a: Cell; b: Cell }>, reach: Set<string>): boolean => {
    const walled = wallKeys(bf);
    const cands: Array<{ a: Cell; b: Cell; d: number }> = [];
    for (const k of reach) {
      const [cx, cy] = k.split(',').map(Number);
      const c = { x: cx, y: cy };
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
        const n = { x: c.x + dx, y: c.y + dy };
        if (!inGrid(n.x, n.y) || !reach.has(key(n.x, n.y))) continue;
        const ka = key(c.x, c.y), kb = key(n.x, n.y);
        if (!walkable.has(ka) || !walkable.has(kb)) continue;
        if (isLeaf(c, n, leaves)) continue;
        if (walled.has(`${c.x},${c.y}|${n.x},${n.y}`)) continue;        // already a wall
        // A leaf of the mouth: walling its edge is a no-op (the door takes
        // its own edge out of the barrier). That one is rung 2's business.
        if (bf.doors.some(x => isLeaf(c, n, doorEdges(x)))) continue;
        const ra = roomOf.get(ka), rb = roomOf.get(kb);
        if (ra === rb) continue;                        // one room's inside, or corridor↔corridor
        if (cands.some(p => p.a.x === n.x && p.a.y === n.y && p.b.x === c.x && p.b.y === c.y)) continue;
        cands.push({ a: c, b: n, d: nearAny(c, leaves) + nearAny(n, leaves) });
      }
    }
    cands.sort((p, q) => p.d - q.d || p.a.x - q.a.x || p.a.y - q.a.y || p.b.x - q.b.x || p.b.y - q.b.y);
    const added: WallSegment[] = [];
    for (const cand of cands) {
      const seg = wallOn(cand.a, cand.b);
      if (seg) { walls.push(seg); added.push(seg); }
    }
    if (!added.length) return false;
    const drop = (seg: WallSegment): void => { const i = walls.indexOf(seg); if (i >= 0) walls.splice(i, 1); };
    // Back off (newest first) until nothing is stranded.
    let now = buildBf();
    while (added.length && !keepsEveryRoom(now)) { drop(added.pop() as WallSegment); now = buildBf(); }
    const held = (b: Battlefield): boolean => {
      const after = leak(doorId, b);
      return after === null || after.size < before;
    };
    if (!added.length || !keepsEveryRoom(now) || !held(now)) {
      for (const seg of added) drop(seg);
      return false;
    }
    // Prune to the fewest walls that still hold.
    for (let i = added.length - 1; i >= 0; i--) {
      const seg = added[i];
      drop(seg);
      const trial = buildBf();
      if (keepsEveryRoom(trial) && held(trial)) { added.splice(i, 1); now = trial; }
      else walls.push(seg);
    }
    bf = buildBf();
    return true;
  };

  // ── Stage A: an opening with no door at all (hotfix 2, 2026-09-12) ──────
  // The ladder below walks the doors that EXIST, so a room whose whole
  // boundary is open cave mouth was never visited by it: at 300 gen-net seeds
  // (27,000 delves) that left 27 rooms reachable from the spawn with every
  // door shut, 3 combat rooms with no way in the row-8 rule could name, and 3
  // finales `wardRoomDoors` refused for want of a door ("no door of room-N to
  // ward"). Seed 1143449599 L3 party 3: combat room-5 had three open, unwalled,
  // undoored edges. Seed 8004926 L1 party 4: the finale room-7 had none at all.
  //
  // So before the ladder runs, every CONTIGUOUS opening in a room's boundary
  // that carries no door gets one — a plain closed door on the opening's best
  // edge, the same shape the connectivity repair above emits (no lock, no
  // trap: the delve's door policy adds its one lock later, and mapToBattlefield
  // gives an unlocked door the usual DC 20 to force). A room with two openings
  // on opposite sides gets two doors, which is what "shut them all and the room
  // is sealed" needs; the ladder then narrows each opening to its one door.
  // Adding a door changes nothing about reachability with doors OPEN — the
  // door takes its own edge back out of the barrier — so no room can be
  // stranded here.
  if (ctx.allRoomsDoored) {
    for (const room of plan.rooms) {
      const inside = new Set(room.cells);
      const walled = wallKeys(bf);
      const doorEdge = new Set(bf.doors.flatMap(d => doorEdges(d).flatMap(e =>
        [`${e.a.x},${e.a.y}|${e.b.x},${e.b.y}`, `${e.b.x},${e.b.y}|${e.a.x},${e.a.y}`])));
      // Every open edge of this room's boundary, with the cell outside it.
      const edges: Array<{ inn: Cell; out: Cell; doored: boolean }> = [];
      for (const k of room.cells) {
        const [x, y] = k.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
          const n = { x: x + dx, y: y + dy };
          const nk = key(n.x, n.y);
          if (!inGrid(n.x, n.y) || inside.has(nk) || !walkable.has(nk)) continue;
          const doored = doorEdge.has(`${k}|${nk}`);
          if (!doored && walled.has(`${k}|${nk}`)) continue;      // a plain wall: already shut
          edges.push({ inn: { x, y }, out: n, doored });
        }
      }
      if (!edges.length) continue;
      // One MOUTH per contiguous opening: two edges belong together when the
      // cells outside them touch (8-way — that is how a walker rounds a
      // corner), so a two-square-wide gap is one mouth, and two gaps on
      // opposite walls are two.
      const mouth: number[] = edges.map((_, i) => i);
      const find = (i: number): number => { while (mouth[i] !== i) { mouth[i] = mouth[mouth[i]]; i = mouth[i]; } return i; };
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const a = edges[i].out, b = edges[j].out;
          if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1) mouth[find(i)] = find(j);
        }
      }
      const groups = new Map<number, number[]>();
      edges.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
      for (const members of [...groups.values()].sort((p, q) => p[0] - q[0])) {
        if (members.some(i => edges[i].doored)) continue;          // this mouth already has its door
        // The best edge of the mouth: one across a corridor end first, then
        // the lowest coordinates, so a seed always picks the same square.
        const best = [...members].sort((p, q) => {
          const ep = edges[p], eq = edges[q];
          return Number(endOn({ a: eq.inn, b: eq.out })) - Number(endOn({ a: ep.inn, b: ep.out }))
            || ep.out.x - eq.out.x || ep.out.y - eq.out.y || ep.inn.x - eq.inn.x || ep.inn.y - eq.inn.y;
        })[0];
        const seg = wallOn(edges[best].inn, edges[best].out);
        if (!seg) continue;
        walls.push(seg);
        doors.push({ id: ctx.nextId(), wallId: seg.id, position: 0.5, type: 'regular', state: 'closed' });
        bf = buildBf();
      }
    }
  }

  // Doors ACROSS a corridor end go first: when a mouth carries two leaves the
  // one processed first is the one kept, and a room's last door should be the
  // one that reads as its way in, not the one in the corridor's side wall.
  const order = doors
    .map((d, i) => {
      const e = bf.doors.find(x => x.id === d.id)?.edge;
      return { id: d.id, i, keep: e ? endOn(e) : false };
    })
    .sort((p, q) => Number(q.keep) - Number(p.keep) || p.i - q.i)
    .map(d => d.id);

  for (const doorId of order) {
    let steps = 0;
    let current = leak(doorId, bf);

    while (current !== null && steps++ < 12) {
      const bfDoor = bf.doors.find(x => x.id === doorId);
      const leaves = bfDoor ? doorEdges(bfDoor) : [];
      const edge = leaves[0];
      if (!edge) { current = null; break; }
      const size = current.size;
      const reach = current;
      const cells = [...reach].map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; });

      // 1. Wall the leaking mouth (no floor lost).
      let moved = wallMouth(doorId, size, leaves, reach);

      // 2. Merge a second leaf of the same mouth into plain wall — the mouth
      //    is one door wide again.
      if (!moved) {
        const cands = doors
          .filter(x => x.id !== doorId)
          .map(x => { const d = bf.doors.find(y => y.id === x.id); return { door: x, e: d?.edge, all: d ? doorEdges(d) : [] }; })
          .filter((x): x is { door: DoorSegment; e: { a: Cell; b: Cell }; all: Array<{ a: Cell; b: Cell }> } => !!x.e
            && x.all.some(e => reach.has(key(e.a.x, e.a.y)) || reach.has(key(e.b.x, e.b.y))))
          // Retire a side-wall leaf before an end-on one.
          .sort((p, q) => Number(endOn(p.e)) - Number(endOn(q.e))
            || (near(p.e.a, edge) + near(p.e.b, edge)) - (near(q.e.a, edge) + near(q.e.b, edge))
            || (p.door.id < q.door.id ? -1 : 1));
        for (const cand of cands) {
          const at = doors.indexOf(cand.door);
          if (at < 0) continue;
          if (tryRepair(doorId, size, () => { doors.splice(at, 1); }, () => { doors.splice(at, 0, cand.door); })) { moved = true; break; }
        }
      }

      // 3. Plug a corridor notch with rock — never a ROOM cell (the server
      //    re-derives room floors from the seed's plan at submit), never a
      //    cell the plan put a door, and so a trap spot, on.
      if (!moved) {
        const cands = cells
          .filter(c => {
            const k = key(c.x, c.y);
            if (!walkable.has(k) || roomOf.has(k) || planDoorCells.has(k)) return false;
            if (leaves.some(e => (c.x === e.a.x && c.y === e.a.y) || (c.x === e.b.x && c.y === e.b.y))) return false;
            return !bf.doors.some(x => doorEdges(x).some(e => (e.a.x === c.x && e.a.y === c.y) || (e.b.x === c.x && e.b.y === c.y)));
          })
          .sort((p, q) => near(p, edge) - near(q, edge) || p.x - q.x || p.y - q.y);
        for (const c of cands) {
          const k = key(c.x, c.y);
          const had = tiles[k];
          if (tryRepair(doorId, size,
            () => { walkable.delete(k); if (ctx.rockTile) tiles[k] = ctx.rockTile; else delete tiles[k]; },
            () => { walkable.add(k); if (had === undefined) delete tiles[k]; else tiles[k] = had; })) { moved = true; break; }
        }
      }

      // 4. Move the door to a chokepoint: another doorless wall of this
      //    neighbourhood that IS the only way through where it stands. (A
      //    double door is placed on purpose, on its own two-square wall; it
      //    is never moved onto a one-square one.)
      if (!moved) {
        const door = doors.find(x => x.id === doorId);
        if (!door || (door.span ?? 1) > 1) break;
        const taken = new Set(doors.map(x => x.wallId));
        const was = door.wallId;
        for (const w of walls) {
          if (taken.has(w.id)) continue;
          if (Math.abs(w.x2 - w.x1) + Math.abs(w.y2 - w.y1) !== cs) continue;
          const f = doorFlanks(w, 0.5, cs);
          if (near(f.a, edge) > DOOR_SEAL_RADIUS || near(f.b, edge) > DOOR_SEAL_RADIUS) continue;
          if (!walkable.has(key(f.a.x, f.a.y)) || !walkable.has(key(f.b.x, f.b.y))) continue;
          if (tryRepair(doorId, size, () => { door.wallId = w.id; }, () => { door.wallId = was; })) { moved = true; break; }
        }
      }

      if (!moved) break;
      current = leak(doorId, bf);
    }

    if (current === null) continue;
    // Nothing honest closed it: drop the door and leave the arch open.
    const at = doors.findIndex(x => x.id === doorId);
    if (at < 0) continue;
    const door = doors[at];
    const e = bf.doors.find(x => x.id === doorId)?.edge;
    const wallAt = walls.findIndex(w => w.id === door.wallId);
    const wall = wallAt >= 0 ? walls[wallAt] : null;
    doors.splice(at, 1);
    if (wall) walls.splice(wallAt, 1);
    const after = buildBf();
    if (!keepsEveryRoom(after)) {
      doors.splice(at, 0, door);
      if (wall) walls.splice(wallAt, 0, wall);
    } else {
      bf = after;
      notes.push(`door ${door.id}${e ? ` at (${e.a.x},${e.a.y})-(${e.b.x},${e.b.y})` : ''} sealed nothing and could not be made to — dropped, the arch left open`);
    }
  }
  return notes;
}

export function composeDungeon(plan: DungeonPlan, opts: ForgeOptions): ComposedDungeon {
  const theme = getTheme(opts.themeId) as MapTheme | undefined;
  if (!theme) throw new Error(`Unknown theme: ${opts.themeId}`);
  const rng = mulberry32((plan.seed ^ 0x9e3779b9) >>> 0);
  const nextId = seededIds(plan.seed, 'd');
  const cs = opts.cellSize ?? 64;
  const W = plan.width, H = plan.height;
  const level = Math.max(1, Math.min(30, Math.round(opts.partyLevel)));

  // ── Tiles: floors first (rooms + corridors), band second (only-if-empty
  // by construction, so no wall: tile ever lands on a floor cell). ──────
  const tiles: Record<string, string> = {};
  const walkable = new Set<string>();
  const floorFor = (): string => {
    if (theme.floorVariants?.length && rng() < 0.12) {
      return theme.floorVariants[Math.floor(rng() * theme.floorVariants.length)];
    }
    return theme.floor;
  };
  for (const room of plan.rooms) {
    for (const key of room.cells) { tiles[key] = floorFor(); walkable.add(key); }
  }
  for (const key of plan.corridorCells) {
    if (!walkable.has(key)) { tiles[key] = floorFor(); walkable.add(key); }
  }
  if (theme.wallTexture && !theme.openAir) {
    const band = `wall:${theme.wallTexture}`;
    for (const key of walkable) {
      const [x, y] = key.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const nKey = `${nx},${ny}`;
          if (!tiles[nKey]) tiles[nKey] = band;
        }
      }
    }
  }

  // ── Walls: trace merged runs along every walkable/non-walkable
  // boundary (world-pixel coords). Threshold edges (corridor↔room) are
  // walkable-walkable, handled separately below. ────────────────────────
  const walls: WallSegment[] = [];
  const doors: DoorSegment[] = [];
  if (!theme.openAir) {
    const is = (x: number, y: number): boolean => walkable.has(`${x},${y}`);
    // Horizontal runs: for each grid line y, cells whose top/bottom edge
    // borders rock. Vertical runs mirror it.
    for (let y = 0; y <= H; y++) {
      let runStart = -1;
      for (let x = 0; x <= W; x++) {
        const edge = x < W && (is(x, y) !== is(x, y - 1));
        if (edge && runStart === -1) runStart = x;
        if (!edge && runStart !== -1) {
          walls.push({
            id: nextId(),
            x1: runStart * cs, y1: y * cs, x2: x * cs, y2: y * cs,
            type: theme.wallType,
          });
          runStart = -1;
        }
      }
    }
    for (let x = 0; x <= W; x++) {
      let runStart = -1;
      for (let y = 0; y <= H; y++) {
        const edge = y < H && (is(x, y) !== is(x - 1, y));
        if (edge && runStart === -1) runStart = y;
        if (!edge && runStart !== -1) {
          walls.push({
            id: nextId(),
            x1: x * cs, y1: runStart * cs, x2: x * cs, y2: y * cs,
            type: theme.wallType,
          });
          runStart = -1;
        }
      }
    }
  }

  // ── Thresholds: every corridor↔room shared edge. 'built' seals the
  // run except its door (locked/secret/trapped variety, seeded).
  // 'cavern' walls only where a DoorSpot exists; the rest stay open
  // cave mouths. ────────────────────────────────────────────────────────
  const roomCellOwner = new Map<string, number>();
  plan.rooms.forEach(r => r.cells.forEach(c => roomCellOwner.set(c, r.id)));
  const corridorSet = new Set(plan.corridorCells);
  const doorAt = new Set(plan.doors.map(d => `${d.x},${d.y}:${d.orient}`));
  const doorCells = new Set<string>();

  const addThresholdWall = (
    x1: number, y1: number, x2: number, y2: number, withDoor: boolean, dLevel: number, span?: 2,
  ): void => {
    if (theme.openAir) return;
    const wall: WallSegment = {
      id: nextId(),
      x1: x1 * cs, y1: y1 * cs, x2: x2 * cs, y2: y2 * cs,
      type: theme.wallType,
    };
    walls.push(wall);
    if (!withDoor) return;
    const roll = rng();
    const dcs = dcsForLevel(dLevel);
    doors.push({
      id: nextId(),
      wallId: wall.id,
      position: 0.5,
      // v11: a double door sits on a two-square wall of its own, centred, and spans both squares.
      ...(span ? { span } : {}),
      type: roll < 0.08 ? 'secret' : 'regular',
      state: 'closed',
      ...(roll >= 0.08 && roll < 0.2 ? { isLocked: true, lockDC: dcs.moderate } : {}),
      ...(roll >= 0.2 && roll < 0.28 ? {
        isTrapped: true,
        trapName: TRAP_NAMES[Math.floor(rng() * TRAP_NAMES.length)],
        trapNote: `+${dLevel + 5} vs. Reflex; ${DAMAGE_BY_LEVEL[Math.min(30, dLevel)]?.medium ?? '2d8+4'} damage.`,
      } : {}),
    });
  };

  // v11 (0.8.317): the plan names every door edge exactly — single or double. Every other corridor↔room edge is
  // wall, caves included, so each door is the one way through its mouth by construction; a double door is ONE door
  // on a two-square wall of its own.
  const v11 = !!plan.setting;
  const doorByEdge = new Map<string, DungeonPlan['doors'][number]>();
  const secondLeaf = new Set<string>();
  if (v11) {
    for (const d of plan.doors) {
      const toRoom = (cx: number, cy: number): string | null => {
        // The plan names the side (a passage square in a chamber's notch has the chamber on both sides).
        const dirs = d.side != null ? (d.orient === 'h' ? [[0, d.side]] : [[d.side, 0]])
          : d.orient === 'h' ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]];
        for (const [dx, dy] of dirs) if (roomCellOwner.get(`${cx + dx},${cy + dy}`) === d.roomId) return `${cx},${cy}|${cx + dx},${cy + dy}`;
        return null;
      };
      const first = toRoom(d.x, d.y);
      if (!first) continue;
      doorByEdge.set(first, d);
      if (d.span === 2) {
        const second = d.orient === 'h' ? toRoom(d.x + 1, d.y) : toRoom(d.x, d.y + 1);
        if (second) secondLeaf.add(second);
      }
    }
  }
  for (const key of plan.corridorCells) {
    const [x, y] = key.split(',').map(Number);
    const sides: Array<{ nx: number; ny: number; orient: 'h' | 'v'; wall: [number, number, number, number] }> = [
      { nx: x, ny: y - 1, orient: 'h', wall: [x, y, x + 1, y] },
      { nx: x, ny: y + 1, orient: 'h', wall: [x, y + 1, x + 1, y + 1] },
      { nx: x - 1, ny: y, orient: 'v', wall: [x, y, x, y + 1] },
      { nx: x + 1, ny: y, orient: 'v', wall: [x + 1, y, x + 1, y + 1] },
    ];
    for (const s of sides) {
      if (!roomCellOwner.has(`${s.nx},${s.ny}`)) continue;
      if (v11) {
        const edge = `${key}|${s.nx},${s.ny}`;
        if (secondLeaf.has(edge)) continue;   // the second square of a double door: its wall is laid with the first
        const spot = doorByEdge.get(edge);
        if (spot?.span === 2) {
          const [x1, y1, x2, y2] = s.wall;
          addThresholdWall(x1, y1, s.orient === 'h' ? x2 + 1 : x2, s.orient === 'h' ? y2 : y2 + 1, true, level, 2);
          doorCells.add(key);
          doorCells.add(s.orient === 'h' ? `${x + 1},${y}` : `${x},${y + 1}`);
          continue;
        }
        addThresholdWall(...s.wall, !!spot, level);
        if (spot) doorCells.add(key);
        continue;
      }
      const hasDoor = doorAt.has(`${x},${y}:${s.orient}`);
      if (plan.style === 'cavern' && !hasDoor) continue;   // open cave mouth
      addThresholdWall(...s.wall, hasDoor, level);
      if (hasDoor) doorCells.add(key);
    }
  }

  // ── Connectivity repair (Session B, 2026-09-02): a threshold only got a
  // door where the plan put a DoorSpot; every other corridor↔room edge was
  // sealed solid, and a converter parity audit found 72% of fight rooms
  // unreachable from the entrance in generated delves. Walk the floor
  // graph from the entrance with every door open; while a room stays cut
  // off, turn one of its solid thresholds (touching a reachable corridor
  // cell) into a plain closed door. Deterministic: thresholds in creation
  // order, rooms by depth. Cavern mouths and open-air themes never seal.
  if (!theme.openAir) {
    const unit = (px: number): number => Math.round(px / cs);
    const entrance = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
    // Threshold walls are single-unit segments between one corridor cell and one room cell.
    const thresholdCells = (w: WallSegment): [string, string] | null => {
      const x1 = unit(w.x1), y1 = unit(w.y1), x2 = unit(w.x2), y2 = unit(w.y2);
      if (y1 === y2 && Math.abs(x2 - x1) === 1) { const x = Math.min(x1, x2); return [`${x},${y1 - 1}`, `${x},${y1}`]; }
      if (x1 === x2 && Math.abs(y2 - y1) === 1) { const y = Math.min(y1, y2); return [`${x1 - 1},${y}`, `${x1},${y}`]; }
      return null;
    };
    const thresholds = walls.filter(w => !doors.some(d => d.wallId === w.id) && thresholdCells(w));
    let guard = 0;
    while (entrance && guard++ < plan.rooms.length * 2) {
      const seen = floorReachable({ walkable, walls, doors, cellSize: cs, from: entrance.cells[0] });
      const cut = plan.rooms.filter(r => r.kind !== 'entrance' && !r.cells.some(c => seen.has(c))).sort((a, b) => a.depth - b.depth || a.id - b.id);
      if (cut.length === 0) break;
      let opened = false;
      for (const room of cut) {
        // Everything the cut room can reach on its own side (its corridor,
        // rooms chained behind it); open a threshold on the frontier
        // between that pocket and the entrance's region.
        const pocket = floorReachable({ walkable, walls, doors, cellSize: cs, from: room.cells[0] });
        const wall = thresholds.find(w => {
          const pair = thresholdCells(w);
          if (!pair) return false;
          const [a, b] = pair;
          return (pocket.has(a) && seen.has(b)) || (pocket.has(b) && seen.has(a));
        });
        if (!wall) continue;
        doors.push({ id: nextId(), wallId: wall.id, position: 0.5, type: 'regular', state: 'closed' });
        thresholds.splice(thresholds.indexOf(wall), 1);
        opened = true;
        break; // re-walk: opening one room may reach several
      }
      if (!opened) break;
    }
  }

  // ── Door seal: every door is a cut, or it is not a door (hotfix
  // 2026-09-12). Runs after the connectivity repair so it sees the final
  // door set, and before dressing/traps/squeezes so nothing is placed on a
  // cell it plugs. ─────────────────────────────────────────────────────
  const sealNotes = theme.openAir ? [] : sealDoorApertures({
    plan, tiles, walls, doors, walkable, cs, W, H,
    wallType: theme.wallType,
    rockTile: theme.wallTexture ? `wall:${theme.wallTexture}` : null,
    allRoomsDoored: opts.allRoomsDoored === true,
    nextId,
  });

  // ── Room dressing: prop plans via the auto-dresser, doorways kept
  // clear (keepClear — the interactive room tool doesn't even do this),
  // and blob-eroded cells excluded for caverns. ─────────────────────────
  const propPlans: PropPlacement[] = [];
  const occupied = new Set<string>();
  const furnishFor = (r: PlanRoom): FurnishLevel => {
    if (opts.furnish === 'empty') return 'empty';
    if (r.kind === 'entrance' || r.kind === 'treasury') return 'sparse';
    if (r.kind === 'lair') return 'sparse';   // fight room — leave space
    return opts.furnish;
  };
  for (const room of plan.rooms) {
    const rect = { minX: room.x, minY: room.y, maxX: room.x + room.w - 1, maxY: room.y + room.h - 1 };
    const cellSet = new Set(room.cells);
    const keepClear = new Set<string>();
    // Rect cells the blob eroded away (cavern) — no props on rock.
    for (let x = rect.minX; x <= rect.maxX; x++) {
      for (let y = rect.minY; y <= rect.maxY; y++) {
        if (!cellSet.has(`${x},${y}`)) keepClear.add(`${x},${y}`);
      }
    }
    // Doorway aprons: the door cell + its room-side neighbors.
    for (const d of plan.doors) {
      if (d.roomId !== room.id) continue;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) keepClear.add(`${d.x + dx},${d.y + dy}`);
      }
    }
    const dressed = dressRoom(theme, rect, {
      furnish: furnishFor(room),
      seed: (plan.seed ^ (room.id * 2654435761)) >>> 0,
      keepClear,
      gridW: W, gridH: H,
    });
    for (const p of dressed.props) {
      propPlans.push(p);
      for (let dx = 0; dx < p.sizeCells; dx++) {
        for (let dy = 0; dy < p.sizeCells; dy++) occupied.add(`${p.cx + dx},${p.cy + dy}`);
      }
    }
  }

  // ── DM-only room labels at room centers. ─────────────────────────────
  const labels: MapLabel[] = plan.rooms.map(r => ({
    id: nextId(),
    x: (r.x + r.w / 2) * cs,
    y: (r.y + r.h / 2) * cs,
    text: KIND_LABELS[r.kind],
    fontSize: 12,
    color: 0xd8b866,
    dmOnly: true,
  }));

  // ── Traps: 1 + level/8 (max 3) on deep door cells / corridor cells. ──
  const traps: MapTrap[] = [];
  const deepDoorCells = plan.doors
    .filter(d => (plan.rooms[d.roomId]?.depth ?? 0) >= 2)
    .map(d => ({ x: d.x, y: d.y }));
  const trapSpots = deepDoorCells.length ? deepDoorCells
    : plan.corridorCells.slice(0, 40).map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; });
  const trapCount = Math.min(3, 1 + Math.floor(level / 8), trapSpots.length);
  const usedSpots = new Set<number>();
  for (let i = 0; i < trapCount; i++) {
    let idx = Math.floor(rng() * trapSpots.length);
    let guard = 0;
    while (usedSpots.has(idx) && guard++ < 20) idx = Math.floor(rng() * trapSpots.length);
    if (usedSpots.has(idx)) break;
    usedSpots.add(idx);
    const spot = trapSpots[idx];
    const dcs = dcsForLevel(level);
    const name = TRAP_NAMES[Math.floor(rng() * TRAP_NAMES.length)];
    traps.push({
      id: nextId(),
      x: spot.x, y: spot.y, w: 1, h: 1,
      name: `${name} (Level ${level})`,
      note: `Attack: +${level + 5} vs. Reflex; ${DAMAGE_BY_LEVEL[Math.min(30, level)]?.medium ?? '2d8+4'} damage. `
        + `Perception DC ${dcs.hard} to spot; Thievery DC ${dcs.moderate} to disable.`,
      kind: 'trap',
    });
  }

  // ── Treasure chests in the treasury (fallback: lair). ────────────────
  const chests: ChestPlan[] = [];
  const chestRoom = plan.rooms.find(r => r.kind === 'treasury') ?? plan.rooms.find(r => r.kind === 'lair');
  if (chestRoom) {
    const free = chestRoom.cells.filter(c => !occupied.has(c) && !doorCells.has(c));
    const spot = free[Math.floor(rng() * free.length)] ?? chestRoom.cells[0];
    const [cx, cy] = spot.split(',').map(Number);
    chests.push({
      roomId: chestRoom.id,
      cx, cy,
      // The chests' art paths live in site-art/propArt.ts (they name DnDungeon files).
      assetPath: rng() < 0.5 ? CHEST_ASSET_PATHS[0] : CHEST_ASSET_PATHS[1],
      itemLevels: [level + 1, level + 2 + Math.floor(rng() * 2)],
      gold: Math.round(itemPrice(level) * 2 / 10) * 10,
    });
    occupied.add(spot);
  }

  // ── Encounter slots: real 4e XP budget, spent deep-first. ───────────
  const budget = calculateEncounterBudget(opts.partySize, level)[opts.difficulty];
  const slots: EncounterSlot[] = [];
  let remaining = budget;
  const lair = plan.rooms.find(r => r.kind === 'lair');
  if (lair) {
    const lairBudget = Math.round(budget * 0.45);
    const soloXp = calculateXP(level + 1, 'solo');
    const eliteXp = calculateXP(level, 'elite');
    if (soloXp <= lairBudget * 1.3 && rng() < 0.35) {
      slots.push({ roomId: lair.id, groupRole: 'solo', levelMin: level, levelMax: level + 2, count: 1 });
      remaining -= soloXp;
    } else if (eliteXp <= lairBudget) {
      slots.push({ roomId: lair.id, groupRole: 'elite', levelMin: level, levelMax: level + 2, count: 1 });
      remaining -= eliteXp;
      const stdXp = calculateXP(level, 'standard');
      let guards = 0;
      while (remaining > budget * 0.55 && guards < 2 && stdXp <= remaining) {
        slots.push({ roomId: lair.id, groupRole: 'standard', levelMin: level - 1, levelMax: level + 1, count: 1 });
        remaining -= stdXp;
        guards++;
      }
    }
  }
  // Large maps (12+ rooms) fight in FIVE rooms, each extra room bringing
  // ~0.6 budgets of its own XP — the flat three-room cap on one shared
  // budget left most of a large forge map empty (
  // j0yHpEN0). Small/medium (the delve sizes) keep the tuned behavior.
  const largeMap = plan.rooms.length >= 12;
  const fightRooms = plan.rooms
    .filter(r => r.kind !== 'entrance' && r.kind !== 'treasury' && r.kind !== 'lair' && r.depth >= 1)
    .sort((a, b) => b.depth - a.depth)
    .slice(0, largeMap ? 5 : 3);
  if (largeMap && fightRooms.length > 3) {
    remaining += Math.round(budget * 0.6) * (fightRooms.length - 3);
  }
  for (const room of fightRooms) {
    if (remaining <= 0) break;
    const stdXp = calculateXP(level, 'standard');
    const minionXp = calculateXP(level, 'minion');
    if (rng() < 0.35 && minionXp * 4 <= remaining) {
      slots.push({ roomId: room.id, groupRole: 'minion', levelMin: level - 1, levelMax: level + 1, count: 4 + Math.floor(rng() * 3) });
      remaining -= minionXp * 5;
      if (stdXp <= remaining) {
        slots.push({ roomId: room.id, groupRole: 'standard', levelMin: level - 1, levelMax: level + 1, count: 1 });
        remaining -= stdXp;
      }
    } else {
      const count = Math.max(1, Math.min(3, Math.floor(remaining / Math.max(1, stdXp) / (fightRooms.length))));
      slots.push({ roomId: room.id, groupRole: 'standard', levelMin: level - 1, levelMax: level + 1, count });
      remaining -= stdXp * count;
    }
  }

  // Cavern squeezes: sub-5ft cracks for the halfling's shortcut — NEVER
  // the party's only road. A cell qualifies only if removing it keeps
  // every room reachable (Medium creatures treat squeezes as walls, so
  // a squeeze on the sole path would wall off half the dungeon).
  const terrainMarkers: TerrainMarker[] = [];
  if (plan.style === 'cavern') {
    const fullyConnectedWithout = (removed: string): boolean => {
      const start = plan.rooms[0]?.cells[0];
      if (!start || start === removed) return false;
      const seen = new Set<string>([start]);
      const queue = [start];
      while (queue.length) {
        const [x, y] = queue.shift()!.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = `${x + dx},${y + dy}`;
          if (k === removed || seen.has(k) || !walkable.has(k)) continue;
          seen.add(k);
          queue.push(k);
        }
      }
      return plan.rooms.every(r => r.cells.some(c => seen.has(c)));
    };
    // A cell the seal pass plugged is already rock: no squeeze marker on it.
    const candidates = plan.corridorCells.filter(k => !doorCells.has(k) && walkable.has(k));
    for (const k of candidates) {
      if (terrainMarkers.length >= 2) break;
      if (rng() < 0.08 && fullyConnectedWithout(k)) {
        terrainMarkers.push({ cell: k, type: 'squeeze' });
      }
    }
  }

  // ── 0.8.348 (lane G-GEN, j0yHpEN0 — "large forge maps have lots of empty rooms"): with
  // `fillEveryRoom`, a room the budget, the chest and the traps all passed over gets something of its own. A sweep of
  // 500 seeds × both styles at size large found 5,998 of 12,984 non-entrance rooms (46%) with no monster, no chest
  // and no trap. Its own rng stream, run last, so every roll above is the same with the option on or off.
  let fillBudget: ComposedDungeon['fillBudget'];
  if (opts.fillEveryRoom) {
    const fill = mulberry32((plan.seed ^ 0x2f6b7a31) >>> 0);
    // 0.8.351 (lane O-GEN, "the forge's fill adds XP beyond its budget"): the fill's garrisons are paid
    // out of what the main rooms left of the budget (`remaining`), charged at the top of their level band. A garrison
    // the ledger cannot pay for becomes a trap instead (a crypt or shrine) or a small cache — the room still gets
    // something, and the map's monsters stay inside the difficulty the author picked. The rolls are the same as before;
    // only what a fight roll turns into when the ledger is empty changed.
    let left = Math.max(0, remaining);
    const leftBeforeFill = left;
    let fillXp = 0;
    const dcs = dcsForLevel(level);
    const trapRooms = new Set(traps.map(t => plan.rooms.find(r => r.cells.includes(`${t.x},${t.y}`))?.id).filter((id): id is number => id != null));
    const slotRooms = new Set(slots.map(s => s.roomId));
    const chestRooms = new Set(chests.map(c => c.roomId));
    const squeeze = new Set(terrainMarkers.map(m => m.cell));
    for (const room of plan.rooms) {
      if (room.kind === 'entrance' || slotRooms.has(room.id) || chestRooms.has(room.id) || trapRooms.has(room.id)) continue;
      // Floor that is in the grid, on the room, off the doorways, off props and squeezes.
      const floor = (apron: boolean) => room.cells.filter(k => {
        const [x, y] = k.split(',').map(Number);
        return x >= 0 && y >= 0 && x < W && y < H && walkable.has(k) && !occupied.has(k) && !doorCells.has(k) && !squeeze.has(k)
          && (!apron || !plan.doors.some(d => Math.abs(d.x - x) <= 1 && Math.abs(d.y - y) <= 1));
      });
      // A small room furnished wall to wall may leave only its doorway aprons free: use them rather than nothing.
      let free = floor(true);
      if (!free.length) free = floor(false);
      if (!free.length) continue;
      const roll = fill();
      let flavour = room.kind === 'store' || room.kind === 'well' ? 'cache'
        : room.kind === 'crypt' || room.kind === 'shrine' ? (roll < 0.6 ? 'trap' : 'fight')
        : roll < 0.7 ? 'fight' : roll < 0.85 ? 'trap' : 'cache';
      if (flavour === 'fight') {
        // A light garrison of its own: a few minions or one standard, a little below the party's level.
        const garrison: EncounterSlot = fill() < 0.5
          ? { roomId: room.id, groupRole: 'minion', levelMin: Math.max(1, level - 1), levelMax: level, count: 2 + Math.floor(fill() * 3) }
          : { roomId: room.id, groupRole: 'standard', levelMin: Math.max(1, level - 1), levelMax: level, count: 1 };
        const cost = calculateXP(garrison.levelMax, garrison.groupRole) * garrison.count;
        if (cost <= left) { slots.push(garrison); left -= cost; fillXp += cost; }
        else flavour = room.kind === 'crypt' || room.kind === 'shrine' ? 'trap' : 'cache';
      }
      if (flavour === 'trap') {
        const spot = free[Math.floor(fill() * free.length)];
        const [x, y] = spot.split(',').map(Number);
        const name = TRAP_NAMES[Math.floor(fill() * TRAP_NAMES.length)];
        traps.push({
          id: nextId(),
          x, y, w: 1, h: 1,
          name: `${name} (Level ${level})`,
          note: `Attack: +${level + 5} vs. Reflex; ${DAMAGE_BY_LEVEL[Math.min(30, level)]?.medium ?? '2d8+4'} damage. `
            + `Perception DC ${dcs.hard} to spot; Thievery DC ${dcs.moderate} to disable.`,
          kind: 'trap',
        });
      } else if (flavour === 'cache') {
        const spot = free[Math.floor(fill() * free.length)];
        const [cx, cy] = spot.split(',').map(Number);
        chests.push({
          roomId: room.id, cx, cy,
          assetPath: CHEST_ASSET_PATHS[0],
          itemLevels: fill() < 0.5 ? [level] : [],
          gold: Math.max(10, Math.round(itemPrice(level) / 10 / 10) * 10),
        });
        occupied.add(spot);
      }
    }
    fillBudget = { budget: budget + (largeMap && fightRooms.length > 3 ? Math.round(budget * 0.6) * (fightRooms.length - 3) : 0), leftBeforeFill, fillXp };
  }

  return {
    gridWidth: W, gridHeight: H,
    tiles, walls, doors, labels, traps, terrainMarkers,
    propPlans, chests, encounterSlots: slots,
    smoothDiagonals: plan.style === 'cavern',
    occupied,
    sealNotes,
    plan,
    ...(fillBudget ? { fillBudget } : {}),
  };
}

// ── Population (async — injected fetchers keep this testable) ──────────────

export interface ForgeFetchers {
  randomMonster: (levelMin: number, levelMax: number, groupRole: string) => Promise<Monster | null>;
  /** 0.8.353 (lane O-GEN2): the compendium ids and slot ride along when the fetcher has them (the delve's objective
   *  treasure stamps them, so the run's loot list needs no name lookup). */
  randomItem: (level: number) => Promise<{ name: string; level: number; entryId?: string | null; internalId?: string | null; magicItemType?: string | null; itemSlot?: string | null } | null>;
}

export interface PopulatedDungeon {
  tokens: MapToken[];
  /** roomId → chest containerItems (attach after prop materialization). */
  chestItems: Map<number, Array<{ name: string; note?: string }>>;
  totalXp: number;
}

export async function populateDungeon(
  composed: ComposedDungeon,
  opts: ForgeOptions,
  fetchers: ForgeFetchers,
): Promise<PopulatedDungeon> {
  const rng = mulberry32((composed.plan.seed ^ 0x51ed2701) >>> 0);
  const nextId = seededIds(composed.plan.seed, 'm');
  // pass69 (epic delve, GAP-3): the quick-monster fallback used to stamp a
  // fresh uuid on every statblock, power and trait, so one seed produced a
  // different `monsterData` on every build and a delve could not be rebuilt
  // from its seed. Its ids come from the seed now, like the tokens'.
  const nextQuickId = seededIds(composed.plan.seed, 'q');
  const tokens: MapToken[] = [];
  const tokenCells = new Set<string>();
  const nameCounts = new Map<string, number>();
  let totalXp = 0;
  const walkableAll = new Set<string>([...composed.plan.rooms.flatMap(r => r.cells), ...(composed.plan.corridorCells ?? [])]);

  for (const slot of composed.encounterSlots) {
    const room = composed.plan.rooms.find(r => r.id === slot.roomId);
    if (!room) continue;
    let monster = await fetchers.randomMonster(slot.levelMin, slot.levelMax, slot.groupRole).catch(() => null);
    if (!monster) {
      // Offline/empty-result fallback: a quick-math monster of the right
      // level and weight — a forged dungeon must never come out empty.
      const roles = ['brute', 'skirmisher', 'soldier', 'artillery'] as const;
      monster = generateQuickMonster(slot.levelMin, roles[Math.floor(rng() * roles.length)], slot.groupRole, '',
        // `now: 0` on purpose: a generated placeholder has no authoring date,
        // and a wall-clock one would put the delve's own seed out of reach.
        { makeId: nextQuickId, now: 0 });
    }
    // 0.8.303 (e7pl58Smbs43C0b610X4): a Large ogre spawned with its 2×2 footprint over a wall and a
    // closed door — the anchor square was free, the other three were never looked at. Every square of the
    // footprint must be walkable floor, unoccupied and under no other token, with the anchor on the room's own
    // floor and no wall or door running between two of the body's squares (that is what "halfway through a closed
    // door" was; a Large brute in a small chamber may still lean into the corridor mouth). A spot that no longer
    // fits after a neighbour is placed drops out of the pool.
    const wallOpts = { walls: composed.walls, doors: composed.doors, cellSize: opts.cellSize ?? 64, width: composed.gridWidth, height: composed.gridHeight, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false };
    const roomSet = new Set(room.cells);
    const sizeOf = (m: { size?: string }): CreatureSize => {
      const k = String(m.size ?? 'medium').toLowerCase() as CreatureSize;
      return CREATURE_SIZE_CELLS[k] ? k : 'medium';
    };
    const footprintOf = (c: string, cellsWide: number): string[] => {
      const [x, y] = c.split(',').map(Number);
      const out: string[] = [];
      for (let dx = 0; dx < cellsWide; dx++) for (let dy = 0; dy < cellsWide; dy++) out.push(`${x + dx},${y + dy}`);
      return out;
    };
    const fitsAt = (cellsWide: number) => (c: string): boolean => {
      if (!roomSet.has(c)) return false;
      if (!footprintOf(c, cellsWide).every(k => walkableAll.has(k) && !composed.occupied.has(k) && !tokenCells.has(k))) return false;
      if (cellsWide === 1) return true;
      const [x, y] = c.split(',').map(Number);
      for (let dx = 0; dx < cellsWide; dx++) for (let dy = 0; dy < cellsWide; dy++) {
        const a = { x: x + dx, y: y + dy };
        if (dx + 1 < cellsWide && stepCrossesWall(a, { x: a.x + 1, y: a.y }, wallOpts)) return false;
        if (dy + 1 < cellsWide && stepCrossesWall(a, { x: a.x, y: a.y + 1 }, wallOpts)) return false;
      }
      return true;
    };
    let size = sizeOf(monster as { size?: string });
    let fits = fitsAt(CREATURE_SIZE_CELLS[size]);
    let free = room.cells.filter(fits);
    let downsized = false;
    for (let i = 0; i < slot.count; i++) {
      if (free.length === 0 && size !== 'medium' && !downsized) {
        // The room has no more floor for a body this size. The slot's remaining bodies are a Medium creature of
        // the same weight and level instead — a room fields the bodies its budget says, never a Large body
        // straddling a wall (the old behaviour) and never a silent shortfall.
        downsized = true;
        const roles = ['skirmisher', 'soldier', 'artillery'] as const;
        monster = generateQuickMonster(slot.levelMin, roles[Math.floor(rng() * roles.length)], slot.groupRole, '', { makeId: nextQuickId, now: 0 });
        size = 'medium';
        fits = fitsAt(1);
        free = room.cells.filter(fits);
      }
      const spot = free.splice(Math.floor(rng() * Math.max(1, free.length)), 1)[0];
      if (!spot) break;
      for (const k of footprintOf(spot, CREATURE_SIZE_CELLS[size])) tokenCells.add(k);
      free = free.filter(fits);
      const [x, y] = spot.split(',').map(Number);
      const n = (nameCounts.get(monster.name) ?? 0) + 1;
      nameCounts.set(monster.name, n);
      totalXp += calculateXP(monster.level, slot.groupRole);
      tokens.push({
        id: nextId(),
        name: slot.count > 1 || n > 1 ? `${monster.name} ${n}` : monster.name,
        x, y,
        size,
        color: 0xcc4444,
        initials: monster.name.slice(0, 2).toUpperCase(),
        currentHp: monster.hp, maxHp: monster.hp,
        statusEffects: [],
        elevation: 0,
        hidden: true,           // DM reveals — same convention as Add Token
        ownerId: '',
        visionRange: 0,
        isPlayerControlled: false,
        alignment: 'enemy',
        monsterData: JSON.stringify(monster),
      });
    }
  }

  const chestItems = new Map<number, Array<{ name: string; note?: string }>>();
  for (const chest of composed.chests) {
    const items: Array<{ name: string; note?: string }> = [];
    for (const lvl of chest.itemLevels) {
      const item = await fetchers.randomItem(Math.min(30, lvl)).catch(() => null);
      items.push(item
        ? { name: item.name, note: `Level ${item.level} magic item` }
        : { name: `Unidentified magic item (level ${Math.min(30, lvl)})` });
    }
    items.push({ name: `${chest.gold} gp in mixed coin` });
    chestItems.set(chest.roomId, items);
  }

  return { tokens, chestItems, totalXp };
}
