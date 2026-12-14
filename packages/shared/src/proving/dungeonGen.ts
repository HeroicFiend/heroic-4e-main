/**
 * Dungeon Forge — layout generation (pure, seeded, headless).
 *
 * S10 (D8, Session H): lives in SHARED so the server can regenerate a delve's layout from its seed at submit
 * (population provenance); the client's engine/dungeonGen.ts re-exports it. S10 (D3): doors sit where a
 * corridor ENDS at a room, across the corridor, never in the side wall of a corridor running past a room.
 *
 * Produces an abstract dungeon PLAN: rooms, corridors, door spots, and
 * room designations. It knows nothing about tiles, themes, monsters, or
 * the editor store — the composer maps a plan onto those existing
 * systems. Pure + seeded so unit tests pin real layouts and "reroll"
 * is just a new seed.
 *
 * Two styles:
 *  - 'built': rectangular rooms, L-shaped corridors, doors at the
 *    thresholds — crypts, keeps, sewers.
 *  - 'cavern': rooms dilated into blobs by seeded random walk, wandering
 *    corridors, sparse doors — pairs with the map editor's Smooth
 *    Diagonals + rough natural edges for the hewn-rock look.
 */

export type DungeonStyle = 'built' | 'cavern';
export type DungeonSize = 'small' | 'medium' | 'large';
/** Delve generator v11 (0.8.317): what KIND of place the delve is — see `generateSettingDungeon`. */
export type DungeonSetting = 'cave' | 'building' | 'manor';

export type RoomKind =
  | 'entrance' | 'lair' | 'treasury' | 'shrine' | 'barracks'
  | 'crypt' | 'den' | 'hall' | 'store' | 'well';

export interface PlanRoom {
  id: number;
  /** Bounding rect in cells (blob rooms still carry their bounds). */
  x: number; y: number; w: number; h: number;
  /** Exact floor cells ("x,y") — rect fill for 'built', blob for 'cavern'. */
  cells: string[];
  kind: RoomKind;
  /** Graph distance from the entrance (0 = entrance). */
  depth: number;
}

export interface DoorSpot {
  x: number; y: number;
  /** Wall orientation the door sits in: 'h' = horizontal wall segment
   *  above/below (door crossed vertically), 'v' = vertical wall. */
  orient: 'h' | 'v';
  roomId: number;
  /** v11: 2 = a DOUBLE door — this edge and the next one along the same wall, (x+1, y) for an 'h' wall and
   *  (x, y+1) for a 'v' one; (x, y) is always the lower of the two corridor cells. Absent = a single door. */
  span?: 2;
  /** v11: which side of (x, y) the room is on — (x, y + side) for an 'h' wall, (x + side, y) for a 'v' one. A cave
   *  passage square can sit in a notch with the same chamber on both sides; the door names the one it opens on. */
  side?: -1 | 1;
}

export interface DungeonPlan {
  seed: number;
  style: DungeonStyle;
  width: number;
  height: number;
  rooms: PlanRoom[];
  /** Corridor floor cells ("x,y"), disjoint from room cells. */
  corridorCells: string[];
  doors: DoorSpot[];
  /** v11 only (absent on every older plan): the setting the layout was generated for. The composer walls every
   *  corridor↔room edge of a v11 plan that carries no door, so every door is the one way through its mouth. */
  setting?: DungeonSetting;
  /** v11 only: each carved passage's width, step by step along its centreline (read by the tests). */
  passages?: Array<{ from: number; to: number; widths: number[] }>;
  /** v12+ only (absent on every older plan): the setting generator's revision (`generateDungeon`'s `layoutRev`). */
  layoutRev?: 12 | 13 | 14;
  /** v12 only: doors whose passage could not be made to run straight out from them (the tests hold it at 0). */
  doorsOffAxis?: number;
}

// ── Seeded RNG (mulberry32) ─────────────────────────────────────────────────

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZES: Record<DungeonSize, { w: number; h: number; rooms: [number, number] }> = {
  small:  { w: 26, h: 20, rooms: [5, 7] },
  medium: { w: 38, h: 28, rooms: [8, 11] },
  large:  { w: 50, h: 36, rooms: [12, 16] },
};

/**
 * 0.8.314 (delve generator v10): "rooms are cramped for a ranged character." The rooms a
 * delve laid were 3–8 by 3–6 — around 22 squares — so a controller with a 10-square attack was inside its own
 * burst from anywhere in the room. A v10 room is 5–10 by 4–8, about 41 squares, and the grid grows with it so
 * the same 8–11 rooms still fit with the same 2-cell wall band (measured over 400 seeds: 9.42 rooms placed
 * against v9's 9.47, no seed below 8). ROOM FLOOR moves, so this is gated on the run's generator version —
 * `delvePlan(seed, genVersion)` — and every v7–v9 record still verifies against the layout its seed laid.
 */
const WIDE_SIZES: Record<DungeonSize, { w: number; h: number; rooms: [number, number] }> = {
  small:  { w: 32, h: 24, rooms: [5, 7] },
  medium: { w: 46, h: 34, rooms: [8, 11] },
  large:  { w: 60, h: 44, rooms: [12, 16] },
};

/** Room width/height ranges per scale: [low, span] for `low + floor(rng() * span)`. */
const ROOM_DIMS: Record<'classic' | 'wide', { w: [number, number]; h: [number, number] }> = {
  classic: { w: [3, 6], h: [3, 4] },   // 3..8 by 3..6
  wide:    { w: [5, 6], h: [4, 5] },   // 5..10 by 4..8
};

interface Rect { x: number; y: number; w: number; h: number }

function overlaps(a: Rect, b: Rect, gap: number): boolean {
  return a.x - gap < b.x + b.w && a.x + a.w + gap > b.x
    && a.y - gap < b.y + b.h && a.y + a.h + gap > b.y;
}

function center(r: Rect): { x: number; y: number } {
  return { x: Math.floor(r.x + r.w / 2), y: Math.floor(r.y + r.h / 2) };
}

// ── Generation ──────────────────────────────────────────────────────────────

export function generateDungeon(opts: {
  seed?: number;
  size?: DungeonSize;
  style?: DungeonStyle;
  /** S10 (D1): a door at EVERY crossing, caverns included — a DM-less delve's doors are its reveal beats and
   *  its wards (a finale with an open cave mouth cannot be warded). The Map Editor's caverns keep their arches. */
  allDoors?: boolean;
  /** 0.8.314 (delve generator v10): 'wide' lays bigger rooms on a bigger grid — see WIDE_SIZES. The Map
   *  Editor's forge and every generator before v10 stay on 'classic', which is the default. */
  roomScale?: 'classic' | 'wide';
  /** 0.8.317 (delve generator v11): lay the layout for a SETTING — cave, small building or manor — instead of
   *  the classic style. `style` and `roomScale` are then the setting's own, and every door is placed by it
   *  (`allDoors` is implied). Absent: the classic generator, byte for byte what v7–v10 laid. */
  setting?: DungeonSetting;
  /** 0.8.348 (delve generator v12): the setting generator's revision. 11 (the default) is byte for byte what v11
   *  laid; 12 puts every door across its passage's end (the passage runs straight out from each leaf for two
   *  squares, never along the room's wall), sizes each door to the passage that reaches it (one wide → a single
   *  door, two or more → a double), and keeps a small building's hallways one wide except on a share of the
   *  connections between two large rooms. Ignored without `setting`.
   *  0.8.351 (delve generator v13, lane O-GEN): 13 is 12 plus two rules for a small building's single doors that
   *  shared their mouth with another run of passage (148 of 3,410 over 400 v12 delve seeds): of the two L-shaped
   *  routes a hallway can take, the one that runs fewer squares along a room's wall (`hugs`); and a single door whose
   *  neighbouring leaf of the same mouth faces straight down a passage of its own becomes a double door across both.
   *  0.8.353 (delve generator v14, lane O-GEN2): 14 is 13 with a small building's hallways CARVED to keep a square of
   *  rock between a hall and every room it passes: a hallway is the cheapest walk between the two rooms' centres over
   *  the grid (`clearHall`), where a passage square that touches a room side-on (other than the room it is stepping
   *  straight into or out of) and an entry that has not run straight for two squares outside the wall both cost
   *  heavily, cutting through a third room costs a little, and running alongside an earlier hallway costs a little.
   *  The 69 single doors of 3,404 (400 v13 seeds) whose mouth a hall along the room's wall shared are what it removes.
   */
  layoutRev?: 11 | 12 | 13 | 14;
}): DungeonPlan {
  const seed = (opts.seed ?? Math.floor(Math.random() * 2 ** 31)) >>> 0;
  if (opts.setting) return generateSettingDungeon(seed, opts.size ?? 'medium', opts.setting, opts.layoutRev ?? 11);
  const size = opts.size ?? 'medium';
  const style = opts.style ?? 'built';
  const allDoors = opts.allDoors === true;
  const scale = opts.roomScale ?? 'classic';
  const rng = mulberry32(seed);
  const { w: W, h: H, rooms: [minRooms, maxRooms] } = (scale === 'wide' ? WIDE_SIZES : SIZES)[size];
  const dims = ROOM_DIMS[scale];
  const targetRooms = minRooms + Math.floor(rng() * (maxRooms - minRooms + 1));

  // 1. Scatter rooms with rejection (1-cell gap keeps wall bands clean).
  const rects: Rect[] = [];
  let attempts = 0;
  while (rects.length < targetRooms && attempts < 400) {
    attempts++;
    const rw = dims.w[0] + Math.floor(rng() * dims.w[1]);   // classic 3..8, wide 5..10
    const rh = dims.h[0] + Math.floor(rng() * dims.h[1]);   // classic 3..6, wide 4..8
    const rx = 1 + Math.floor(rng() * (W - rw - 2));
    const ry = 1 + Math.floor(rng() * (H - rh - 2));
    const cand = { x: rx, y: ry, w: rw, h: rh };
    if (rects.some(r => overlaps(r, cand, 2))) continue;
    rects.push(cand);
  }

  // 2. Connect: nearest-neighbor spanning tree + ~20% extra loop edges.
  const n = rects.length;
  const inTree = new Set<number>([0]);
  const edges: Array<[number, number]> = [];
  while (inTree.size < n) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const a of inTree) {
      for (let b = 0; b < n; b++) {
        if (inTree.has(b)) continue;
        const ca = center(rects[a]), cb = center(rects[b]);
        const d = Math.abs(ca.x - cb.x) + Math.abs(ca.y - cb.y);
        if (d < bestD) { bestD = d; best = [a, b]; }
      }
    }
    if (!best) break;
    edges.push(best);
    inTree.add(best[1]);
  }
  for (let i = 0; i < Math.floor(n * 0.2); i++) {
    const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
    if (a !== b && !edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) {
      const ca = center(rects[a]), cb = center(rects[b]);
      if (Math.abs(ca.x - cb.x) + Math.abs(ca.y - cb.y) < (W + H) / 4) edges.push([a, b]);
    }
  }

  // 3. Room cells: rect fill, or blob-dilated for caverns.
  const roomCellSets: Array<Set<string>> = rects.map((r) => {
    const set = new Set<string>();
    for (let x = r.x; x < r.x + r.w; x++) {
      for (let y = r.y; y < r.y + r.h; y++) set.add(`${x},${y}`);
    }
    if (style === 'cavern') {
      // Erode corners + dilate randomly: rects become blobs. The map
      // editor's rough-edge render finishes the look.
      const blob = new Set(set);
      for (const key of set) {
        const [x, y] = key.split(',').map(Number);
        const isCorner = (x === r.x || x === r.x + r.w - 1) && (y === r.y || y === r.y + r.h - 1);
        if (isCorner && rng() < 0.6) blob.delete(key);
      }
      const dilations = Math.floor((r.w + r.h) * 0.9);
      for (let i = 0; i < dilations; i++) {
        const edge = [...blob][Math.floor(rng() * blob.size)];
        const [x, y] = edge.split(',').map(Number);
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rng() * 4)];
        const nx = x + dirs[0], ny = y + dirs[1];
        if (nx > 0 && nx < W - 1 && ny > 0 && ny < H - 1) blob.add(`${nx},${ny}`);
      }
      return blob;
    }
    return set;
  });

  // 4. Corridors: L-shaped elbows between room centers ('built'), with a
  //    seeded wander for caverns. Cells already claimed by rooms are
  //    skipped (corridor ends at the room edge).
  const allRoomCells = new Set<string>();
  for (const s of roomCellSets) for (const c of s) allRoomCells.add(c);
  const corridor = new Set<string>();
  const doorSpots: DoorSpot[] = [];
  /** Where a path steps between a corridor cell and a room cell: the corridor cell, the wall's orientation
   *  ('h' when the step is vertical, 'v' when horizontal) and the room. */
  const crossings: DoorSpot[] = [];
  const roomOf = (key: string): number => roomCellSets.findIndex(set => set.has(key));

  const carve = (x: number, y: number): void => {
    const key = `${x},${y}`;
    if (!allRoomCells.has(key)) corridor.add(key);
  };
  const noteCrossing = (from: { x: number; y: number }, to: { x: number; y: number }): void => {
    const fk = `${from.x},${from.y}`, tk = `${to.x},${to.y}`;
    const fr = allRoomCells.has(fk), tr = allRoomCells.has(tk);
    if (fr === tr) return;
    const orient: 'h' | 'v' = to.y !== from.y ? 'h' : 'v';
    const corridorCell = fr ? to : from;
    const roomId = roomOf(fr ? fk : tk);
    if (roomId < 0) return;
    crossings.push({ x: corridorCell.x, y: corridorCell.y, orient, roomId });
  };

  for (const [a, b] of edges) {
    const ca = center(rects[a]), cb = center(rects[b]);
    // Elbow direction chosen by seed; caverns jitter the path.
    const horizFirst = rng() < 0.5;
    const path: Array<{ x: number; y: number }> = [];
    let cx = ca.x, cy = ca.y;
    const stepToward = (tx: number, ty: number): void => {
      while (cx !== tx) { cx += Math.sign(tx - cx); path.push({ x: cx, y: cy }); }
      while (cy !== ty) { cy += Math.sign(ty - cy); path.push({ x: cx, y: cy }); }
    };
    if (horizFirst) { stepToward(cb.x, ca.y); stepToward(cb.x, cb.y); }
    else { stepToward(ca.x, cb.y); stepToward(cb.x, cb.y); }
    let prev = { x: ca.x, y: ca.y };
    for (const p of path) {
      noteCrossing(prev, p);
      prev = p;
      carve(p.x, p.y);
      // Cavern wander is ADDITIVE (a bulge beside the path) — displacing
      // the path cell itself broke corridor contiguity and stranded rooms.
      if (style === 'cavern' && rng() < 0.3) {
        const j = rng() < 0.5 ? -1 : 1;
        if (rng() < 0.5) carve(Math.min(W - 2, Math.max(1, p.x + j)), p.y);
        else carve(p.x, Math.min(H - 2, Math.max(1, p.y + j)));
      }
    }
  }

  // 6. Designations (computed before the door spots since S10: the lair's doors are always kept):
  //    entrance nearest the map edge; lair farthest by room-graph BFS; treasury adjacent to lair when possible.
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  let entrance = 0;
  let bestEdgeD = Infinity;
  rects.forEach((r, i) => {
    const c = center(r);
    const d = Math.min(c.x, c.y, W - c.x, H - c.y);
    if (d < bestEdgeD) { bestEdgeD = d; entrance = i; }
  });
  const depth = new Array(n).fill(-1);
  depth[entrance] = 0;
  const queue = [entrance];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nb of adj.get(cur) ?? []) {
      if (depth[nb] === -1) { depth[nb] = depth[cur] + 1; queue.push(nb); }
    }
  }
  let lair = entrance;
  for (let i = 0; i < n; i++) if (depth[i] > depth[lair]) lair = i;
  let treasury = -1;
  for (const nb of adj.get(lair) ?? []) {
    if (nb !== entrance && depth[nb] >= 0) { treasury = nb; break; }
  }

  // 5. Door spots (S10, D3 — users' "door beside the corridor"): a door goes where a
  //    corridor path CROSSES into or out of a room — on the corridor cell, in the wall it crosses — so the
  //    door is across the corridor's end, never in the side wall of a corridor that runs along a room.
  //    (Before, every corridor cell touching a room got a door: a corridor skirting a room grew a row of
  //    doors into its side while the way in might be sealed.) Through-rooms get an entry and an exit.
  //    'built' doors every crossing; caverns keep ~30% (open arches elsewhere). One door per crossing.
  const seenCrossings = new Set<string>();
  for (const cross of crossings) {
    const k = `${cross.x},${cross.y}:${cross.orient}:${cross.roomId}`;
    if (seenCrossings.has(k)) continue;
    seenCrossings.add(k);
    // A cavern keeps ~30% of its doors (open arches elsewhere) — except the LAIR's: the delve's finale
    // must be sealable (S10, D1), and a room with an open mouth cannot be warded.
    if (style === 'cavern' && !allDoors && cross.roomId !== lair && rng() >= 0.3) continue;
    doorSpots.push({ x: cross.x, y: cross.y, orient: cross.orient, roomId: cross.roomId });
  }

  const FLAVORS: RoomKind[] = ['shrine', 'barracks', 'crypt', 'den', 'hall', 'store', 'well'];
  const rooms: PlanRoom[] = rects.map((r, i) => ({
    id: i,
    x: r.x, y: r.y, w: r.w, h: r.h,
    cells: [...roomCellSets[i]],
    kind: i === entrance ? 'entrance'
      : i === lair ? 'lair'
      : i === treasury ? 'treasury'
      : FLAVORS[Math.floor(rng() * FLAVORS.length)],
    depth: Math.max(0, depth[i]),
  }));

  return {
    seed, style,
    width: W, height: H,
    rooms,
    corridorCells: [...corridor],
    doors: doorSpots,
  };
}

// ── Generator v11: settings (0.8.317) ───────────────────────────────────────
//
// The maintainer: "For double doors and pathways I think the generation depends on some factors. A cave i would expect
// non uniform pathways that may be 1 to 4 width in size and non uniform and maybe the rooms are nonsquare and it
// might have a double door or might have single door entrances. While a building thats smaller might have single
// to 2 wide hallways with single doors but a bigger mansion type setting might have only double door entrances and
// 2 to 4 wide hallways and much bigger rooms with more furniture."
//
// Three settings, one grammar:
//   · CAVE     — blob chambers (the cavern rooms, kept apart by a rock band), passages that MEANDER and whose
//                width wanders between 1 and 4 squares along their length; each entrance a single door or a
//                double door (60/40; a double falls back to a single where two squares of wall do not fit one).
//                No open mouths: a DM-less delve's doors are its reveal beats and its wards (S10 D1).
//   · BUILDING — rectangular rooms of the v10 size, hallways 1 or 2 squares wide, single doors.
//   · MANOR    — much bigger rooms on a bigger grid, hallways 2 to 4 wide, a DOUBLE door at every entrance where
//                two squares of wall fit one (a single door only where they do not — the tests count those).
//
// A MOUTH is one contiguous opening between a room and the passages beside it (the composer's Stage A grouping:
// edges whose outside squares touch, diagonals included). Every mouth gets exactly one treatment — one door
// (single or double) or plain wall — so no room grows a second door leaf beside its first, and a door is a cut by
// construction: the composer walls every corridor↔room edge the plan does not name a door. A mouth the passage's
// CENTRELINE crossed is an entrance; a mouth a passage only brushes is walled.

interface SettingSpec {
  /** Grid for a medium delve. */
  w: number; h: number;
  /** Room width / height as [low, span] for `low + floor(rng() * span)`. */
  roomW: [number, number];
  roomH: [number, number];
  /** Rock squares kept between two rooms' rectangles. */
  gap: number;
  /** Hallway / passage width, inclusive. */
  width: [number, number];
  /** Extra loop corridors, as a fraction of the room count. */
  loops: number;
}

export const SETTING_SPECS: Record<DungeonSetting, SettingSpec> = {
  // v10's room size (users' ranged-character floor) and grid; hallways one or two wide.
  building: { w: 46, h: 34, roomW: [5, 6], roomH: [4, 5], gap: 2, width: [1, 2], loops: 0.2 },
  // 8–14 by 7–11 rooms (about 92 squares against the building's 40) on a 70×52 grid, which still places 8–11 of
  // them (300 seeds: 9.1 on average, never fewer than 7); hallways two to four wide.
  manor: { w: 70, h: 52, roomW: [8, 7], roomH: [7, 5], gap: 4, width: [2, 4], loops: 0.25 },
  // v10 chambers dilated into blobs, a wider rock band, passages one to four wide.
  cave: { w: 50, h: 38, roomW: [5, 6], roomH: [4, 5], gap: 3, width: [1, 4], loops: 0.2 },
};

interface Mouth {
  roomId: number;
  edges: Array<{ inn: { x: number; y: number }; out: { x: number; y: number }; orient: 'h' | 'v'; key: string }>;
  keys: Set<string>;
  /** The crossings of passage centrelines through this mouth, in carve order. */
  crossings: string[];
  kind: 'door' | 'double' | 'wall';
}

/** v12: a building room this big (in squares) or bigger is LARGE — two large rooms may be joined by a two-wide
 *  hallway (`V12_WIDE_HALL_SHARE` of the time); every other building hallway is one wide. */
export const V12_LARGE_ROOM = 42;
export const V12_WIDE_HALL_SHARE = 0.6;

function generateSettingDungeon(seed: number, size: DungeonSize, setting: DungeonSetting, rev: 11 | 12 | 13 | 14 = 11): DungeonPlan {
  const v12 = rev >= 12;
  /** 0.8.351 (v13, lane O-GEN): a small building's doors that shared their mouth with another run of passage. */
  const v13 = rev >= 13 && setting === 'building';
  /** 0.8.353 (v14, lane O-GEN2): a small building's hallways keep a square of rock between them and the rooms they pass. */
  const v14 = rev >= 14 && setting === 'building';
  const spec = SETTING_SPECS[setting];
  const rng = mulberry32(seed);
  const scale = size === 'small' ? 0.75 : size === 'large' ? 1.3 : 1;
  const W = Math.round(spec.w * scale), H = Math.round(spec.h * scale);
  const [minRooms, maxRooms] = SIZES[size].rooms;
  const targetRooms = minRooms + Math.floor(rng() * (maxRooms - minRooms + 1));
  const style: DungeonStyle = setting === 'cave' ? 'cavern' : 'built';
  const [minW, maxW] = spec.width;

  // 1. Scatter rooms, kept two squares in from the grid edge (a wide passage still fits outside a room).
  const rects: Rect[] = [];
  for (let attempts = 0; rects.length < targetRooms && attempts < 600; attempts++) {
    const rw = spec.roomW[0] + Math.floor(rng() * spec.roomW[1]);
    const rh = spec.roomH[0] + Math.floor(rng() * spec.roomH[1]);
    const rx = 2 + Math.floor(rng() * (W - rw - 4));
    const ry = 2 + Math.floor(rng() * (H - rh - 4));
    const cand = { x: rx, y: ry, w: rw, h: rh };
    if (rects.some(r => overlaps(r, cand, spec.gap))) continue;
    rects.push(cand);
  }
  const n = rects.length;

  // 2. Connect: nearest-neighbour spanning tree + the setting's share of loop edges (the classic rule).
  const inTree = new Set<number>([0]);
  const edges: Array<[number, number]> = [];
  while (inTree.size < n) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const a of inTree) {
      for (let b = 0; b < n; b++) {
        if (inTree.has(b)) continue;
        const ca = center(rects[a]), cb = center(rects[b]);
        const d = Math.abs(ca.x - cb.x) + Math.abs(ca.y - cb.y);
        if (d < bestD) { bestD = d; best = [a, b]; }
      }
    }
    if (!best) break;
    edges.push(best);
    inTree.add(best[1]);
  }
  for (let i = 0; i < Math.floor(n * spec.loops); i++) {
    const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
    if (a !== b && !edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) {
      const ca = center(rects[a]), cb = center(rects[b]);
      if (Math.abs(ca.x - cb.x) + Math.abs(ca.y - cb.y) < (W + H) / 4) edges.push([a, b]);
    }
  }

  // 3. Room cells. A cave chamber is its rectangle with corners eroded and the edge dilated at random — but a
  //    chamber never grows to within two squares of another, so two blobs never meet without a passage.
  const owner = new Int16Array(W * H).fill(-1);
  const at = (x: number, y: number): number => y * W + x;
  const cellsOf: Array<Set<string>> = rects.map((r, i) => {
    const set = new Set<string>();
    for (let x = r.x; x < r.x + r.w; x++) for (let y = r.y; y < r.y + r.h; y++) { set.add(`${x},${y}`); owner[at(x, y)] = i; }
    return set;
  });
  if (setting === 'cave') {
    const clearOfOthers = (x: number, y: number, self: number): boolean => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const o = owner[at(nx, ny)];
        if (o >= 0 && o !== self) return false;
      }
      return true;
    };
    rects.forEach((r, i) => {
      const blob = cellsOf[i];
      // A ragged edge: corners bite deep, the rest of the rim at random, then the edge grows back out in bumps.
      for (const k of [...blob]) {
        const [x, y] = k.split(',').map(Number);
        const rimX = x === r.x || x === r.x + r.w - 1, rimY = y === r.y || y === r.y + r.h - 1;
        if ((rimX && rimY && rng() < 0.6) || ((rimX || rimY) && rng() < 0.3)) { blob.delete(k); owner[at(x, y)] = -1; }
      }
      const dilations = Math.floor((r.w + r.h) * 1.1);
      for (let d = 0; d < dilations; d++) {
        const list = [...blob];
        const [x, y] = list[Math.floor(rng() * list.length)].split(',').map(Number);
        const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rng() * 4)];
        const nx = x + dir[0], ny = y + dir[1];
        if (nx < 2 || ny < 2 || nx > W - 3 || ny > H - 3) continue;
        if (owner[at(nx, ny)] >= 0 || !clearOfOthers(nx, ny, i)) continue;
        blob.add(`${nx},${ny}`);
        owner[at(nx, ny)] = i;
      }
      // One chamber, one piece: whatever the bites cut off from the chamber's centre goes back to rock.
      const c = center(r);
      const keep = new Set<string>([`${c.x},${c.y}`]);
      const queue = [`${c.x},${c.y}`];
      while (queue.length) {
        const [x, y] = queue.shift()!.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = `${x + dx},${y + dy}`;
          if (blob.has(k) && !keep.has(k)) { keep.add(k); queue.push(k); }
        }
      }
      for (const k of [...blob]) {
        if (keep.has(k)) continue;
        blob.delete(k);
        const [x, y] = k.split(',').map(Number);
        owner[at(x, y)] = -1;
      }
    });
  }
  const isRoom = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && owner[at(x, y)] >= 0;

  // 4. Passages. A building's and a manor's hallways are L-shaped between room centres, one width all along;
  //    a cave's passages meander toward their target and their width wanders one square at a time.
  const corridor = new Set<string>();
  /** Would this square complete a block of passage wider than the setting allows? Two passages that run side
   *  by side merge into one wide hall; the side of a band that would do that is left as rock (the centreline is
   *  always carved, so a passage never breaks). */
  const side = maxW + 1;
  const widens = (x: number, y: number): boolean => {
    for (let wy = y - side + 1; wy <= y; wy++) {
      for (let wx = x - side + 1; wx <= x; wx++) {
        let full = true;
        for (let yy = wy; yy < wy + side && full; yy++) {
          for (let xx = wx; xx < wx + side; xx++) {
            if ((xx !== x || yy !== y) && !corridor.has(`${xx},${yy}`)) { full = false; break; }
          }
        }
        if (full) return true;
      }
    }
    return false;
  };
  const carve = (x: number, y: number, centreline = false): void => {
    if (x < 1 || y < 1 || x > W - 2 || y > H - 2 || isRoom(x, y)) return;
    if (!centreline && !corridor.has(`${x},${y}`) && widens(x, y)) return;
    corridor.add(`${x},${y}`);
  };
  /** Squares across the passage for width w, as offsets from the centreline (always including 0). */
  const across = (w: number, lo: number): number[] => Array.from({ length: w }, (_, i) => lo + i);
  const loFor = (w: number, bias: number): number => -Math.floor(w / 2) + (w % 2 === 0 ? bias : 0);
  /** `width`: the passage's width at the step that made the crossing (v12 sizes the door to it). */
  const crossings: Array<{ key: string; roomId: number; width: number }> = [];
  const passages: Array<{ from: number; to: number; widths: number[] }> = [];

  /**
   * v14 (lane O-GEN2): the hallway from room `a`'s centre to room `b`'s, as the cheapest walk over the grid (a bucket
   * queue; every tie broken by a fixed direction order, `horizFirst` first — no rng). A step costs one square, plus:
   *   HUG  — a passage square (or, on a two-wide hall, the square beside it) with a room square side-on that is not the
   *          room the walk is stepping straight out of or straight into: the hall would run along that room's wall;
   *   BENT — entering a room before the passage has run straight for two squares outside its wall, or turning within two
   *          squares of leaving one (v12's door rule, now a cost the walk avoids rather than a choice between two Ls);
   *   THRU — each square inside a room that is neither end (a hall may still cut through a room when that is far
   *          shorter, as the L did);
   *   SIDE — a new passage square with an earlier hallway's square side-on (two halls side by side read as one wide one).
   * The walk stays a square in from the grid's edge, as `carve` does. Null when no walk exists (never on a building's
   * grid in practice; the caller then lays v13's L).
   */
  const HUG = 30, BENT = 30, THRU = 4, SIDE = 3;
  const clearHall = (a: number, b: number, horizFirst: boolean, w: number, bias: number): Array<{ x: number; y: number }> | null => {
    const ca = center(rects[a]), cb = center(rects[b]);
    const D: ReadonlyArray<readonly [number, number]> = horizFirst ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 1], [0, -1], [1, 0], [-1, 0]];
    const lo = loFor(w, bias);
    const offsets = across(w, lo);
    const roomAt = (x: number, y: number): number => (x >= 0 && y >= 0 && x < W && y < H ? owner[at(x, y)] : -1);
    const passable = (x: number, y: number): boolean => roomAt(x, y) >= 0 || (x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2);
    // State: square, the direction it was entered by (0..3, or 4 at the start), and the straight run outside a wall —
    // 0 inside a room, 1..2 (capped) since the last turn, +3 when that run began at a room's wall (an exit).
    const S = (x: number, y: number, d: number, r: number): number => ((y * W + x) * 5 + d) * 6 + r;
    const cost = new Map<number, number>();
    const prev = new Map<number, number>();
    const buckets: number[][] = [];
    const start = S(ca.x, ca.y, 4, 0);
    cost.set(start, 0);
    buckets[0] = [start];
    let goal = -1;
    for (let c = 0; c < buckets.length && goal < 0; c++) {
      const list = buckets[c];
      if (!list) continue;
      for (let li = 0; li < list.length && goal < 0; li++) {
        const st = list[li];
        if (cost.get(st) !== c) continue;
        const r = st % 6, dIn = Math.floor(st / 6) % 5, cell = Math.floor(st / 30);
        const x = cell % W, y = Math.floor(cell / W);
        if (x === cb.x && y === cb.y) { goal = st; break; }
        const inRoom = roomAt(x, y) >= 0;
        const run = r % 3, exitRun = r >= 3;
        for (let di = 0; di < 4; di++) {
          const [dx, dy] = D[di];
          if (dIn < 4 && D[dIn][0] === -dx && D[dIn][1] === -dy) continue;   // no doubling back
          const nx = x + dx, ny = y + dy;
          if (!passable(nx, ny)) continue;
          const toRoom = roomAt(nx, ny) >= 0;
          let step = 1;
          if (!inRoom) {
            const cameFromRoom = dIn < 4 && roomAt(x - D[dIn][0], y - D[dIn][1]) >= 0;
            // The hall's squares across its width at this square, for the way it leaves.
            const band = offsets.map(o => (dx !== 0 ? { x, y: y + o } : { x: x + o, y })).filter(p => roomAt(p.x, p.y) < 0);
            for (const p of band) {
              for (const [ex, ey] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
                if (roomAt(p.x + ex, p.y + ey) < 0) continue;
                const intoNext = toRoom && ex === dx && ey === dy;
                const outOfLast = cameFromRoom && dIn < 4 && ex === -D[dIn][0] && ey === -D[dIn][1];
                if (!intoNext && !outOfLast) step += HUG;
              }
            }
            const straight = dIn < 4 && D[dIn][0] === dx && D[dIn][1] === dy;
            if (toRoom && !(straight && run >= 2)) step += BENT;
            if (!toRoom && !straight && exitRun && run < 2) step += BENT;
          }
          if (toRoom) {
            const o = roomAt(nx, ny);
            if (o !== a && o !== b) step += THRU;
          } else if (!corridor.has(`${nx},${ny}`)) {
            for (const [ex, ey] of (dx !== 0 ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]]) as Array<[number, number]>) {
              if (corridor.has(`${nx + ex},${ny + ey}`)) step += SIDE;
            }
          }
          let nr: number;
          if (toRoom) nr = 0;
          else if (inRoom) nr = 3 + 1;
          else if (dIn < 4 && D[dIn][0] === dx && D[dIn][1] === dy) nr = (exitRun ? 3 : 0) + Math.min(2, run + 1);
          else nr = 1;
          const ns = S(nx, ny, di, nr);
          const nc = c + step;
          const old = cost.get(ns);
          if (old != null && old <= nc) continue;
          cost.set(ns, nc);
          prev.set(ns, st);
          (buckets[nc] ??= []).push(ns);
        }
      }
    }
    if (goal < 0) return null;
    const out: Array<{ x: number; y: number }> = [];
    for (let st: number | undefined = goal; st != null && st !== start; st = prev.get(st)) {
      const cell = Math.floor(st / 30);
      out.push({ x: cell % W, y: Math.floor(cell / W) });
    }
    return out.reverse();
  };

  for (const [a, b] of edges) {
    const ca = center(rects[a]), cb = center(rects[b]);
    const path: Array<{ x: number; y: number }> = [{ x: ca.x, y: ca.y }];
    /** v14: the width and the bias, drawn before the walk in the order v13 draws them after it (the rng stream is the same). */
    let pre: { w: number; bias: number } | null = null;
    let cx = ca.x, cy = ca.y;
    if (setting === 'cave') {
      const limit = 3 * (Math.abs(cb.x - ca.x) + Math.abs(cb.y - ca.y)) + 20;
      for (let guard = 0; (cx !== cb.x || cy !== cb.y) && guard < limit * 2; guard++) {
        const dx = cb.x - cx, dy = cb.y - cy;
        let sx = 0, sy = 0;
        if (rng() < 0.72 || guard >= limit) {
          if (dx !== 0 && (dy === 0 || rng() < Math.abs(dx) / (Math.abs(dx) + Math.abs(dy)))) sx = Math.sign(dx);
          else sy = Math.sign(dy);
        } else if (Math.abs(dx) >= Math.abs(dy)) sy = rng() < 0.5 ? -1 : 1;
        else sx = rng() < 0.5 ? -1 : 1;
        const nx = Math.min(W - 3, Math.max(2, cx + sx)), ny = Math.min(H - 3, Math.max(2, cy + sy));
        if (nx === cx && ny === cy) continue;
        cx = nx; cy = ny;
        path.push({ x: cx, y: cy });
      }
    } else {
      let horizFirst = rng() < 0.5;
      const lPath = (hf: boolean): Array<{ x: number; y: number }> => {
        const out: Array<{ x: number; y: number }> = [];
        let px = ca.x, py = ca.y;
        const go = (tx: number, ty: number): void => {
          while (px !== tx) { px += Math.sign(tx - px); out.push({ x: px, y: py }); }
          while (py !== ty) { py += Math.sign(ty - py); out.push({ x: px, y: py }); }
        };
        if (hf) { go(cb.x, ca.y); go(cb.x, cb.y); } else { go(ca.x, cb.y); go(cb.x, cb.y); }
        return out;
      };
      let laid = false;
      if (v14) {
        let pw = minW + Math.floor(rng() * (maxW - minW + 1));
        const large = (r: Rect): boolean => r.w * r.h >= V12_LARGE_ROOM;
        pw = large(rects[a]) && large(rects[b]) && rng() < V12_WIDE_HALL_SHARE ? 2 : 1;
        const pbias = rng() < 0.5 ? 0 : 1;
        pre = { w: pw, bias: pbias };
        const walk = clearHall(a, b, horizFirst, pw, pbias);
        if (walk) { for (const p of walk) { path.push(p); cx = p.x; cy = p.y; } laid = true; }
      }
      if (v12 && !laid) {
        // v12 (the maintainer, .239: "a corridor door placed beside the corridor instead of across it"): an L whose elbow
        // sits right outside a room's wall runs its leg ALONG that wall and turns into the room in the last square —
        // the door then stands in the side of a passage running past. Take the elbow that enters and leaves every
        // room straight (the rng's pick only breaks a tie).
        const bent = (pts: Array<{ x: number; y: number }>): number => {
          const all = [{ x: ca.x, y: ca.y }, ...pts];
          let n = 0;
          for (let i = 1; i < all.length; i++) {
            const fr = isRoom(all[i - 1].x, all[i - 1].y), tr = isRoom(all[i].x, all[i].y);
            if (fr === tr) continue;
            const dx = all[i].x - all[i - 1].x, dy = all[i].y - all[i - 1].y;
            // The passage must run straight for two squares outside the wall: the steps before an entry, the
            // steps after an exit, in the crossing's own direction.
            for (let j = 1; j <= 2; j++) {
              const from = fr ? all[i + j - 1] : all[i - 1 - j];
              const to = fr ? all[i + j] : all[i - j];
              if (!from || !to) break;
              const outside = fr ? to : from;
              if (isRoom(outside.x, outside.y)) break;
              if (to.x - from.x !== dx || to.y - from.y !== dy) { n++; break; }
            }
          }
          return n;
        };
        /** v13: the route's passage squares that are not in a room and touch a room square side-on. */
        const hugs = (pts: Array<{ x: number; y: number }>): number => pts.filter(p => !isRoom(p.x, p.y)
          && [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => isRoom(p.x + dx, p.y + dy))).length;
        const sa = bent(lPath(horizFirst)), sb = bent(lPath(!horizFirst));
        if (sb < sa) horizFirst = !horizFirst;
        else if (v13 && sb === sa) {
          // v13: between two equally straight routes, the one that runs fewer squares along a room's wall — a hallway
          // hugging a room's side meets that room's door beside its own run (the door's mouth is then two squares wide
          // with one leaf of door). No rng: a tie stays the rng's pick.
          const ha = hugs(lPath(horizFirst)), hb = hugs(lPath(!horizFirst));
          if (hb < ha) horizFirst = !horizFirst;
        }
      }
      if (!laid) for (const p of lPath(horizFirst)) { path.push(p); cx = p.x; cy = p.y; }
    }
    // Width: a building's hallway is one or two wide; a manor's two to four; a cave passage starts anywhere in
    // one to four and drifts a square at a time.
    let w = pre ? pre.w : minW + Math.floor(rng() * (maxW - minW + 1));
    if (pre) { /* v14: drawn before the walk */ }
    else if (v12 && setting === 'building') {
      // v12: one wide by default (heroic maps stay tight); two wide on a share of the halls between two large rooms.
      const large = (r: Rect): boolean => r.w * r.h >= V12_LARGE_ROOM;
      w = large(rects[a]) && large(rects[b]) && rng() < V12_WIDE_HALL_SHARE ? 2 : 1;
    }
    const bias = pre ? pre.bias : rng() < 0.5 ? 0 : 1;
    const widths: number[] = [];
    for (let i = 1; i < path.length; i++) {
      if (setting === 'cave') {
        const r = rng();
        if (r < 0.14) w = Math.max(minW, w - 1);
        else if (r > 0.86) w = Math.min(maxW, w + 1);
      }
      widths.push(w);
      const p = path[i], prev = path[i - 1], next = path[i + 1];
      const lo = loFor(w, bias);
      const horizIn = p.y === prev.y;
      carve(p.x, p.y, true);
      for (const o of across(w, lo)) { if (horizIn) carve(p.x, p.y + o); else carve(p.x + o, p.y); }
      if (next) {
        const horizOut = next.y === p.y;
        if (horizOut !== horizIn) {
          if (setting === 'cave') {
            // A bend in a cave passage: the outgoing band too (a chamfered corner, never a block wider than w).
            for (const o of across(w, lo)) { if (horizOut) carve(p.x, p.y + o); else carve(p.x + o, p.y); }
          } else {
            // A hallway's corner is square: the w × w block at the elbow.
            for (const ox of across(w, lo)) for (const oy of across(w, lo)) carve(p.x + ox, p.y + oy);
          }
        }
      }
      // A centreline step between a room square and a passage square is an ENTRANCE crossing.
      const fr = isRoom(prev.x, prev.y), tr = isRoom(p.x, p.y);
      if (fr !== tr) {
        const cor = fr ? p : prev, room = fr ? prev : p;
        crossings.push({ key: `${cor.x},${cor.y}|${room.x},${room.y}`, roomId: owner[at(room.x, room.y)], width: w });
      }
    }
    passages.push({ from: a, to: b, widths });
  }

  // 4b. Two centrelines that run side by side (they are always carved) can still merge into a hall wider than
  //     the setting's: knock out squares of such a block that no crossing stands on, one at a time, keeping every
  //     room and every passage square joined to the rest.
  {
    const crossingCells = new Set(crossings.map(c => c.key.split('|')[0]));
    const joined = (): boolean => {
      const start = cellsOf[0]?.values().next().value;
      if (!start) return true;
      const seen = new Set<string>([start]);
      const queue = [start];
      while (queue.length) {
        const [x, y] = queue.shift()!.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = `${x + dx},${y + dy}`;
          if (seen.has(k) || !(corridor.has(k) || isRoom(x + dx, y + dy))) continue;
          seen.add(k);
          queue.push(k);
        }
      }
      return [...corridor].every(k => seen.has(k)) && cellsOf.every(set => set.size === 0 || seen.has(set.values().next().value as string));
    };
    const blockAt = (): Array<{ x: number; y: number }> | null => {
      for (const k of corridor) {
        const [x, y] = k.split(',').map(Number);
        let full = true;
        for (let yy = y; yy < y + side && full; yy++) for (let xx = x; xx < x + side; xx++) if (!corridor.has(`${xx},${yy}`)) { full = false; break; }
        if (!full) continue;
        const cells: Array<{ x: number; y: number }> = [];
        for (let yy = y; yy < y + side; yy++) for (let xx = x; xx < x + side; xx++) cells.push({ x: xx, y: yy });
        return cells;
      }
      return null;
    };
    for (let guard = 0; guard < 64; guard++) {
      const block = blockAt();
      if (!block) break;
      let removed = false;
      for (const c of block) {
        const k = `${c.x},${c.y}`;
        if (crossingCells.has(k)) continue;
        corridor.delete(k);
        if (joined()) { removed = true; break; }
        corridor.add(k);
      }
      if (!removed) break;
    }
  }

  // 5. Designations (the classic rule): entrance nearest the map edge, lair farthest by room-graph distance,
  //    treasury beside the lair.
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  let entrance = 0;
  let bestEdgeD = Infinity;
  rects.forEach((r, i) => {
    const c = center(r);
    const d = Math.min(c.x, c.y, W - c.x, H - c.y);
    if (d < bestEdgeD) { bestEdgeD = d; entrance = i; }
  });
  const depth = new Array(n).fill(-1);
  depth[entrance] = 0;
  const queue = [entrance];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nb of adj.get(cur) ?? []) {
      if (depth[nb] === -1) { depth[nb] = depth[cur] + 1; queue.push(nb); }
    }
  }
  let lair = entrance;
  for (let i = 0; i < n; i++) if (depth[i] > depth[lair]) lair = i;
  let treasury = -1;
  for (const nb of adj.get(lair) ?? []) {
    if (nb !== entrance && depth[nb] >= 0) { treasury = nb; break; }
  }

  // 5b. v12: a passage square with no passage beside it — a cave centreline that runs through a bite in a chamber's
  //     edge leaves one — is part of that chamber, not a doorway: a door there would face the chamber on every side.
  if (v12) {
    for (const k of [...corridor]) {
      const [x, y] = k.split(',').map(Number);
      const nbs = [[0, -1], [0, 1], [-1, 0], [1, 0]].map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
      if (nbs.some(p => corridor.has(`${p.x},${p.y}`))) continue;
      const rooms = new Set(nbs.filter(p => isRoom(p.x, p.y)).map(p => owner[at(p.x, p.y)]));
      if (rooms.size !== 1) continue;
      const id = [...rooms][0];
      corridor.delete(k);
      cellsOf[id].add(k);
      owner[at(x, y)] = id;
    }
  }

  // 6. Mouths: each room's corridor edges, grouped into contiguous openings.
  const crossingRoom = new Map(crossings.map(c => [c.key, c.roomId] as const));
  const crossingOrder = new Map(crossings.map((c, i) => [c.key, i] as const));
  const mouths: Mouth[] = [];
  for (let id = 0; id < n; id++) {
    const list: Mouth['edges'] = [];
    for (const k of cellsOf[id]) {
      const [x, y] = k.split(',').map(Number);
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
        const ox = x + dx, oy = y + dy;
        if (!corridor.has(`${ox},${oy}`)) continue;
        list.push({ inn: { x, y }, out: { x: ox, y: oy }, orient: dy !== 0 ? 'h' : 'v', key: `${ox},${oy}|${x},${y}` });
      }
    }
    list.sort((p, q) => p.out.y - q.out.y || p.out.x - q.out.x || p.inn.y - q.inn.y || p.inn.x - q.inn.x);
    const parent = list.map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (Math.max(Math.abs(list[i].out.x - list[j].out.x), Math.abs(list[i].out.y - list[j].out.y)) <= 1) parent[find(i)] = find(j);
      }
    }
    const groups = new Map<number, number[]>();
    list.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
    for (const members of [...groups.values()].sort((p, q) => p[0] - q[0])) {
      const es = members.map(i => list[i]);
      const cr = es.filter(e => crossingRoom.get(e.key) === id).map(e => e.key)
        .sort((p, q) => (crossingOrder.get(p) ?? 0) - (crossingOrder.get(q) ?? 0));
      mouths.push({ roomId: id, edges: es, keys: new Set(es.map(e => e.key)), crossings: cr, kind: 'wall' });
    }
  }

  // 7. What each mouth becomes: an entrance is a door (a cave's single or double, 60/40), a brush is wall.
  const crossingWidth = new Map(crossings.map(c => [c.key, c.width] as const));
  for (const m of mouths) {
    if (!m.crossings.length) { m.kind = 'wall'; continue; }
    // v12: the door is as wide as the passage that reaches it — a single door on a one-wide passage, a double on a
    // wider one (a manor's halls are never one wide, so its entrances stay double).
    if (v12) m.kind = (crossingWidth.get(m.crossings[0]) ?? 1) >= 2 ? 'double' : 'door';
    else if (setting === 'building') m.kind = 'door';
    else if (setting === 'manor') m.kind = 'double';
    else m.kind = rng() < 0.6 ? 'door' : 'double';
  }

  // 8. Door spots: one door per door mouth, on the first centreline crossing (a door ACROSS the passage's end,
  //    S10 D3); a double door takes that edge and its neighbour along the same wall inside the same mouth.
  const doorSpots: DoorSpot[] = [];
  let offAxis = 0;
  if (v12) {
    placeDoorsV12();
  } else for (const m of mouths) {
    if (m.kind === 'wall') continue;
    const anchor = m.edges.find(e => e.key === m.crossings[0])!;
    let span: 2 | undefined;
    let first = anchor;
    if (m.kind === 'double') {
      const along = anchor.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const leaf = (s: number) => m.edges.find(e => e.orient === anchor.orient
        && e.out.x === anchor.out.x + along.x * s && e.out.y === anchor.out.y + along.y * s
        && e.inn.x === anchor.inn.x + along.x * s && e.inn.y === anchor.inn.y + along.y * s);
      let lower = leaf(-1), upper = leaf(1);
      if (!lower && !upper && setting === 'manor') {
        // A hallway that meets the room at its corner leaves one square of wall where the door goes. A manor's
        // entrances are double: widen the mouth by the one square the second leaf needs, beside the same room's
        // wall, never against another room and never into a hall wider than the setting's.
        for (const s of [1, -1]) {
          const out = { x: anchor.out.x + along.x * s, y: anchor.out.y + along.y * s };
          const inn = { x: anchor.inn.x + along.x * s, y: anchor.inn.y + along.y * s };
          if (!isRoom(inn.x, inn.y) || owner[at(inn.x, inn.y)] !== m.roomId) continue;
          if (out.x < 1 || out.y < 1 || out.x > W - 2 || out.y > H - 2 || isRoom(out.x, out.y)) continue;
          const otherRoom = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => {
            const o = owner[at(out.x + dx, out.y + dy)];
            return o >= 0 && o !== m.roomId;
          });
          if (otherRoom || widens(out.x, out.y)) continue;
          corridor.add(`${out.x},${out.y}`);
          const e = { inn, out, orient: anchor.orient, key: `${out.x},${out.y}|${inn.x},${inn.y}` };
          m.edges.push(e);
          m.keys.add(e.key);
          if (s < 0) lower = e; else upper = e;
          break;
        }
      }
      // Both sides fit: the side the mouth runs on further, so the pair sits in the middle of the opening.
      const reach = (s: number): number => { let k = 1; while (leaf(s * (k + 1))) k++; return k; };
      const pick = lower && upper ? (reach(-1) > reach(1) ? lower : reach(1) > reach(-1) ? upper : (rng() < 0.5 ? lower : upper)) : (lower ?? upper);
      if (pick) {
        span = 2;
        first = pick === lower ? lower : anchor;
      }
    }
    const side: -1 | 1 = (first.orient === 'h' ? first.inn.y - first.out.y : first.inn.x - first.out.x) < 0 ? -1 : 1;
    doorSpots.push({ x: first.out.x, y: first.out.y, orient: first.orient, roomId: m.roomId, ...(span ? { span } : {}), side });
  }

  /**
   * v12 door placement (0.8.348, the maintainer's .239 note — "a corridor door placed beside the corridor instead of across
   * it"). A door leaf is ACROSS its passage when the passage runs straight out from it: the square outside the leaf
   * and the next one out, away from the room, are both passage. Each door mouth gets its door on such a leaf — the
   * first centreline crossing when it qualifies, else the qualifying leaf of the same wall nearest to it — and a
   * double door's second leaf must qualify too. Where no leaf of the mouth does (a cave passage that brushes a
   * chamber and turns in at the last square), the passage is carried one square further out from the crossing so
   * the door faces down it; `doorsOffAxis` counts the doors that still could not be squared (the tests hold it at 0).
   */
  function placeDoorsV12(): void {
    type Edge = Mouth['edges'][number];
    const outward = (e: Edge): { x: number; y: number } => ({ x: 2 * e.out.x - e.inn.x, y: 2 * e.out.y - e.inn.y });
    const straight = (e: Edge): boolean => { const o = outward(e); return corridor.has(`${o.x},${o.y}`); };
    const nextToOtherRoom = (x: number, y: number, self: number): boolean => [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
      const o = owner[at(nx, ny)];
      return o >= 0 && o !== self;
    });
    /** Square a leaf by carrying its passage one square further out; false when that square cannot be passage. */
    const square = (e: Edge, roomId: number, evenIfWider = false): boolean => {
      if (straight(e)) return true;
      const o = outward(e);
      if (o.x < 1 || o.y < 1 || o.x > W - 2 || o.y > H - 2 || isRoom(o.x, o.y) || (!evenIfWider && widens(o.x, o.y))) return false;
      // The square may touch another room where the passage squeezes between two: the composer walls every
      // passage↔room edge that carries no door, so it opens nothing.
      corridor.add(`${o.x},${o.y}`);
      return true;
    };
    for (const m of mouths) {
      if (m.kind === 'wall') continue;
      const crossing = m.edges.find(e => e.key === m.crossings[0])!;
      const dist = (e: Edge): number => Math.max(Math.abs(e.out.x - crossing.out.x), Math.abs(e.out.y - crossing.out.y));
      const order = (e: Edge): number => { const i = m.crossings.indexOf(e.key); return i < 0 ? m.crossings.length : i; };
      // Either wall orientation: a cave passage square in a chamber's notch has the chamber on two or three sides, and
      // the side the passage runs straight out from may not be the one its centreline happened to step through.
      const candidates = m.edges.filter(e => straight(e))
        .sort((p, q) => order(p) - order(q) || (p.orient === crossing.orient ? 0 : 1) - (q.orient === crossing.orient ? 0 : 1)
          || dist(p) - dist(q) || p.out.y - q.out.y || p.out.x - q.out.x);
      let anchor = candidates[0];
      if (m.kind === 'double' && anchor) {
        // A double door wants two neighbouring leaves that both face down the passage: the first candidate that has
        // such a neighbour (a pillar left in a wide hall can stand in front of the nearest one).
        const pairs = (c: Edge): boolean => [-1, 1].some(sg => candidates.some(e => e.orient === c.orient
          && e.out.x === c.out.x + (c.orient === 'h' ? sg : 0) && e.out.y === c.out.y + (c.orient === 'h' ? 0 : sg)
          && e.inn.x === c.inn.x + (c.orient === 'h' ? sg : 0) && e.inn.y === c.inn.y + (c.orient === 'h' ? 0 : sg)));
        anchor = candidates.find(pairs) ?? anchor;
      }
      if (!anchor) { anchor = crossing; if (!square(anchor, m.roomId)) offAxis++; }
      let first = anchor;
      let span: 2 | undefined;
      if (v13 && m.kind === 'door') {
        // v13 (lane O-GEN): a single door whose neighbouring leaf of the same mouth faces straight down a passage of its
        // own stands at the end of what is a two-wide run (two hallways meeting just outside the room): the door is as
        // wide as that run — a double door across both leaves. The lower leaf when both sides qualify (no rng).
        const along = anchor.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const leafAt = (s: number): Edge | undefined => m.edges.find(e => e.orient === anchor.orient
          && e.out.x === anchor.out.x + along.x * s && e.out.y === anchor.out.y + along.y * s
          && e.inn.x === anchor.inn.x + along.x * s && e.inn.y === anchor.inn.y + along.y * s);
        const twin = [leafAt(-1), leafAt(1)].find((e): e is Edge => !!e && straight(e));
        if (twin) {
          span = 2;
          first = twin.out.x + twin.out.y < anchor.out.x + anchor.out.y ? twin : anchor;
        }
      }
      if (m.kind === 'double') {
        const along = anchor.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const leaf = (s: number): Edge | undefined => m.edges.find(e => e.orient === anchor.orient
          && e.out.x === anchor.out.x + along.x * s && e.out.y === anchor.out.y + along.y * s
          && e.inn.x === anchor.inn.x + along.x * s && e.inn.y === anchor.inn.y + along.y * s);
        let lower = leaf(-1), upper = leaf(1);
        if (!lower && !upper) {
          // The passage meets the room at a corner of the opening: widen the mouth by the one square the second leaf
          // needs, beside the same room's wall, never against another room and never into a hall wider than allowed.
          for (const s of [1, -1]) {
            const out = { x: anchor.out.x + along.x * s, y: anchor.out.y + along.y * s };
            const inn = { x: anchor.inn.x + along.x * s, y: anchor.inn.y + along.y * s };
            if (!isRoom(inn.x, inn.y) || owner[at(inn.x, inn.y)] !== m.roomId) continue;
            if (out.x < 1 || out.y < 1 || out.x > W - 2 || out.y > H - 2 || isRoom(out.x, out.y)) continue;
            if (nextToOtherRoom(out.x, out.y, m.roomId) || widens(out.x, out.y)) continue;
            corridor.add(`${out.x},${out.y}`);
            const e = { inn, out, orient: anchor.orient, key: `${out.x},${out.y}|${inn.x},${inn.y}` };
            m.edges.push(e);
            m.keys.add(e.key);
            if (s < 0) lower = e; else upper = e;
            break;
          }
        }
        // The second leaf must face down the passage as well; prefer one that already does.
        const ok = (e: Edge | undefined): e is Edge => !!e && straight(e);
        let pick = ok(lower) && ok(upper)
          ? (rng() < 0.5 ? lower : upper)
          : ok(lower) ? lower : ok(upper) ? upper : undefined;
        if (!pick) pick = [lower, upper].find((e): e is Edge => !!e && square(e, m.roomId));
        // A manor's entrances are all double: where the only square in front of the second leaf is a pillar step 4b
        // left in a wide hall, fill it (the hall is one square wider right at the door) rather than fall back to one leaf.
        if (!pick && setting === 'manor') pick = [lower, upper].find((e): e is Edge => !!e && square(e, m.roomId, true));
        if (pick) {
          span = 2;
          first = pick === lower ? pick : anchor;
        }
      }
      const side: -1 | 1 = (first.orient === 'h' ? first.inn.y - first.out.y : first.inn.x - first.out.x) < 0 ? -1 : 1;
      doorSpots.push({ x: first.out.x, y: first.out.y, orient: first.orient, roomId: m.roomId, ...(span ? { span } : {}), side });
    }
  }

  const FLAVORS: RoomKind[] = ['shrine', 'barracks', 'crypt', 'den', 'hall', 'store', 'well'];
  const rooms: PlanRoom[] = rects.map((r, i) => ({
    id: i,
    x: r.x, y: r.y, w: r.w, h: r.h,
    cells: [...cellsOf[i]],
    kind: i === entrance ? 'entrance'
      : i === lair ? 'lair'
      : i === treasury ? 'treasury'
      : FLAVORS[Math.floor(rng() * FLAVORS.length)],
    depth: Math.max(0, depth[i]),
  }));

  return {
    seed, style,
    width: W, height: H,
    rooms,
    corridorCells: [...corridor],
    doors: doorSpots,
    setting,
    passages,
    ...(v12 ? { layoutRev: rev >= 14 ? 14 as const : rev >= 13 ? 13 as const : 12 as const, doorsOffAxis: offAxis } : {}),
  };
}
