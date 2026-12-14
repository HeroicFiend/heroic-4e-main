/**
 * Auto-dressing composition.
 *
 * Pure geometry: given a theme, a room rectangle, and a furnish level,
 * compose the room like a set decorator instead of scattering confetti:
 *
 *   1. Floor  — theme material with subtle same-family variants.
 *   2. Walls  — a ring of textured wall-band tiles OUTSIDE the room rect
 *               (the DnDungeon look: rooms bounded by thick walls, not lines).
 *   3. Props  — composition roles: one centerpiece at the focal point,
 *               perimeter furniture hugging walls, corner fixtures, then
 *               small clutter with rotation/scale jitter for organic feel.
 *
 * Texture-dependent sizing (aspect ratio → world width/height) stays in the
 * engine step, so this module is deterministic and testable without PixiJS.
 */
import {
  type MapTheme,
  type FurnishLevel,
  makeRng,
  pickProp,
} from '../data/themes.js';

/** Inclusive grid-cell rectangle of a drawn room. */
export interface RoomRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface FloorTile {
  x: number;
  y: number;
  /** Store tile key (theme floor, a variant, or a wall: band). */
  type: string;
}

export interface PropPlacement {
  /** Asset path relative to ASSET_BASE. */
  assetPath: string;
  /** Top-left grid cell of the prop's footprint. */
  cx: number;
  cy: number;
  /** Square footprint in grid cells. */
  sizeCells: number;
  category: string;
  /** Composition role that placed this prop. */
  role: 'centerpiece' | 'perimeter' | 'corner' | 'clutter';
  /** Sprite rotation in radians (clutter gets jitter; furniture stays aligned). */
  rotation: number;
  /** Visual scale within the footprint (clutter is sub-cell). */
  renderScale: number;
}

export interface DressResult {
  floor: FloorTile[];
  /** Textured wall-band cells one ring outside the room rect. */
  wallRing: FloorTile[];
  props: PropPlacement[];
}

export interface DressOptions {
  furnish?: FurnishLevel;
  /** Cells that must stay clear (doorways and their inner approach). */
  keepClear?: Iterable<string>;
  /** Seed for reproducible dressing. */
  seed?: number;
  /** Fraction of floor cells that get a variant material. */
  variantChance?: number;
  /** Grid bounds for clamping the wall ring (defaults: unbounded). */
  gridW?: number;
  gridH?: number;
}

function key(x: number, y: number): string {
  return `${x},${y}`;
}

// ── Corridors ────────────────────────────────────────────────────────────────

export interface CorridorResult {
  /** Corridor floor cells (paint over anything, including wall bands). */
  floor: FloorTile[];
  /** Wall-band cells around the corridor (apply to void cells only). */
  band: FloorTile[];
  /** New wall segments along the corridor sides, in world pixels. */
  walls: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  /** Existing walls the corridor passes through — place open doors here. */
  crossings: Array<{ wallId: string; position: number }>;
}

/** L-shaped cell path from start to end: horizontal leg, then vertical. */
export function corridorPath(
  start: { x: number; y: number },
  end: { x: number; y: number },
): Array<{ x: number; y: number }> {
  const path: Array<{ x: number; y: number }> = [];
  const stepX = start.x <= end.x ? 1 : -1;
  for (let x = start.x; x !== end.x + stepX; x += stepX) {
    path.push({ x, y: start.y });
  }
  const stepY = start.y <= end.y ? 1 : -1;
  for (let y = start.y + stepY; stepY > 0 ? y <= end.y : y >= end.y; y += stepY) {
    path.push({ x: end.x, y });
  }
  return path;
}

/**
 * Plan a corridor: floor along the path, wall band around it, wall segments
 * along its open sides, and door positions where it crosses existing walls.
 *
 * `isWalkable(x,y)` reports cells that are already floor (so junctions into
 * rooms stay open and un-walled). `existingWalls` lets the corridor skip
 * duplicate side walls and detect crossings. Pure — caller applies results.
 */
export function planCorridor(
  path: Array<{ x: number; y: number }>,
  floorType: string,
  bandType: string | null,
  isWalkable: (x: number, y: number) => boolean,
  existingWalls: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }>,
  cellSize: number,
): CorridorResult {
  const cs = cellSize;
  const inPath = new Set(path.map((c) => key(c.x, c.y)));
  const walkable = (x: number, y: number) => inPath.has(key(x, y)) || isWalkable(x, y);

  const floor: FloorTile[] = path.map((c) => ({ x: c.x, y: c.y, type: floorType }));

  // Band: 8-neighborhood of path cells, excluding anything walkable.
  const band: FloorTile[] = [];
  if (bandType) {
    const seen = new Set<string>();
    for (const c of path) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = c.x + dx;
          const ny = c.y + dy;
          const k = key(nx, ny);
          if (seen.has(k) || walkable(nx, ny)) continue;
          seen.add(k);
          band.push({ x: nx, y: ny, type: bandType });
        }
      }
    }
  }

  // Side walls: cell edges between a path cell and a non-walkable neighbor.
  // Collected as unit edges, merged into runs, deduped against existing walls.
  const hEdges = new Map<number, Set<number>>(); // boundary row -> set of x cells
  const vEdges = new Map<number, Set<number>>(); // boundary col -> set of y cells
  for (const c of path) {
    if (!walkable(c.x, c.y - 1)) (hEdges.get(c.y) ?? hEdges.set(c.y, new Set()).get(c.y)!).add(c.x);
    if (!walkable(c.x, c.y + 1)) (hEdges.get(c.y + 1) ?? hEdges.set(c.y + 1, new Set()).get(c.y + 1)!).add(c.x);
    if (!walkable(c.x - 1, c.y)) (vEdges.get(c.x) ?? vEdges.set(c.x, new Set()).get(c.x)!).add(c.y);
    if (!walkable(c.x + 1, c.y)) (vEdges.get(c.x + 1) ?? vEdges.set(c.x + 1, new Set()).get(c.x + 1)!).add(c.y);
  }

  const overlapsExisting = (x1: number, y1: number, x2: number, y2: number): boolean =>
    existingWalls.some((w) => {
      const wHoriz = Math.abs(w.y1 - w.y2) < 0.5;
      const eHoriz = Math.abs(y1 - y2) < 0.5;
      if (wHoriz !== eHoriz) return false;
      if (eHoriz) {
        if (Math.abs(w.y1 - y1) > 0.5) return false;
        const lo = Math.max(Math.min(w.x1, w.x2), Math.min(x1, x2));
        const hi = Math.min(Math.max(w.x1, w.x2), Math.max(x1, x2));
        return hi - lo >= (Math.abs(x2 - x1)) * 0.5;
      }
      if (Math.abs(w.x1 - x1) > 0.5) return false;
      const lo = Math.max(Math.min(w.y1, w.y2), Math.min(y1, y2));
      const hi = Math.min(Math.max(w.y1, w.y2), Math.max(y1, y2));
      return hi - lo >= (Math.abs(y2 - y1)) * 0.5;
    });

  const walls: CorridorResult['walls'] = [];
  const mergeRuns = (cells: number[]): Array<[number, number]> => {
    const sorted = [...cells].sort((a, b) => a - b);
    const runs: Array<[number, number]> = [];
    for (const c of sorted) {
      const last = runs[runs.length - 1];
      if (last && c === last[1]) last[1] = c + 1;
      else runs.push([c, c + 1]);
    }
    return runs;
  };
  for (const [row, xs] of hEdges) {
    for (const [a, b] of mergeRuns([...xs])) {
      const seg = { x1: a * cs, y1: row * cs, x2: b * cs, y2: row * cs };
      if (!overlapsExisting(seg.x1, seg.y1, seg.x2, seg.y2)) walls.push(seg);
    }
  }
  for (const [col, ys] of vEdges) {
    for (const [a, b] of mergeRuns([...ys])) {
      const seg = { x1: col * cs, y1: a * cs, x2: col * cs, y2: b * cs };
      if (!overlapsExisting(seg.x1, seg.y1, seg.x2, seg.y2)) walls.push(seg);
    }
  }

  // Crossings: consecutive path cells whose shared boundary lies on an
  // existing wall segment → the corridor passes through that wall.
  const crossings: CorridorResult['crossings'] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    let mx: number;
    let my: number;
    let horizBoundary: boolean;
    if (a.x !== b.x) { // moving horizontally → vertical boundary
      const col = Math.max(a.x, b.x);
      mx = col * cs;
      my = (a.y + 0.5) * cs;
      horizBoundary = false;
    } else {
      const row = Math.max(a.y, b.y);
      mx = (a.x + 0.5) * cs;
      my = row * cs;
      horizBoundary = true;
    }
    for (const w of existingWalls) {
      const wHoriz = Math.abs(w.y1 - w.y2) < 0.5;
      if (wHoriz !== horizBoundary) continue;
      if (wHoriz) {
        if (Math.abs(w.y1 - my) > 0.5) continue;
        const lo = Math.min(w.x1, w.x2);
        const hi = Math.max(w.x1, w.x2);
        if (mx <= lo || mx >= hi) continue;
        crossings.push({ wallId: w.id, position: (mx - w.x1) / (w.x2 - w.x1) });
      } else {
        if (Math.abs(w.x1 - mx) > 0.5) continue;
        const lo = Math.min(w.y1, w.y2);
        const hi = Math.max(w.y1, w.y2);
        if (my <= lo || my >= hi) continue;
        crossings.push({ wallId: w.id, position: (my - w.y1) / (w.y2 - w.y1) });
      }
      break; // one wall per boundary
    }
  }

  return { floor, band, walls, crossings };
}

/**
 * Punch a doorway through a textured wall band.
 *
 * A door sits on a wall line lying on a cell boundary; one side is room
 * floor, the other may be a `wall:` band tile. Returns the tile update that
 * carries the floor through the band (so the doorway isn't bricked over),
 * or null when there's nothing to punch. Pure — caller applies the update.
 */
export function punchWallBand(
  tiles: Record<string, string>,
  wall: { x1: number; y1: number; x2: number; y2: number },
  doorX: number,
  doorY: number,
  cellSize: number,
): { x: number; y: number; type: string } | null {
  const horizontal = Math.abs(wall.y1 - wall.y2) < 0.5;
  let a: { x: number; y: number };
  let b: { x: number; y: number };
  if (horizontal) {
    const cx = Math.floor(doorX / cellSize);
    const row = Math.round(doorY / cellSize); // wall line lies on boundary y = row*cs
    a = { x: cx, y: row - 1 };
    b = { x: cx, y: row };
  } else {
    const cy = Math.floor(doorY / cellSize);
    const col = Math.round(doorX / cellSize);
    a = { x: col - 1, y: cy };
    b = { x: col, y: cy };
  }
  const tA = tiles[key(a.x, a.y)];
  const tB = tiles[key(b.x, b.y)];
  const isBand = (t?: string): t is string => !!t && t.startsWith('wall:');
  const isFloor = (t?: string): t is string => !!t && !t.startsWith('wall:');
  if (isBand(tA) && isFloor(tB)) return { ...a, type: tB };
  if (isBand(tB) && isFloor(tA)) return { ...b, type: tA };
  return null;
}

/** Deterministic in-place Fisher–Yates shuffle using the given rng. */
function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Plan a full composition pass for one room. */
export function dressRoom(
  theme: MapTheme,
  room: RoomRect,
  opts: DressOptions = {},
): DressResult {
  const seed = opts.seed ?? 1;
  const furnish = opts.furnish ?? 'full';
  const variantChance = opts.variantChance ?? 0.18;
  const keepClear = new Set(opts.keepClear ?? []);

  const minX = Math.min(room.minX, room.maxX);
  const maxX = Math.max(room.minX, room.maxX);
  const minY = Math.min(room.minY, room.maxY);
  const maxY = Math.max(room.minY, room.maxY);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const area = w * h;

  // ── Floor ────────────────────────────────────────────────────────────────
  const floorRng = makeRng(seed ^ 0x9e3779b9);
  const floor: FloorTile[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let type = theme.floor;
      if (theme.floorVariants.length > 0 && floorRng() < variantChance) {
        type = theme.floorVariants[Math.floor(floorRng() * theme.floorVariants.length)];
      }
      floor.push({ x, y, type });
    }
  }

  // ── Wall ring (one cell outside the rect, clamped to the grid) ──────────
  const wallRing: FloorTile[] = [];
  if (theme.wallTexture && !theme.openAir) {
    const wallType = `wall:${theme.wallTexture}`;
    const gridW = opts.gridW ?? Number.POSITIVE_INFINITY;
    const gridH = opts.gridH ?? Number.POSITIVE_INFINITY;
    for (let y = minY - 1; y <= maxY + 1; y++) {
      for (let x = minX - 1; x <= maxX + 1; x++) {
        const inside = x >= minX && x <= maxX && y >= minY && y <= maxY;
        if (inside) continue;
        if (x < 0 || y < 0 || x >= gridW || y >= gridH) continue;
        wallRing.push({ x, y, type: wallType });
      }
    }
  }

  // ── Props ────────────────────────────────────────────────────────────────
  const props: PropPlacement[] = [];
  if (furnish === 'empty') return { floor, wallRing, props };

  const rng = makeRng(seed);
  const occupied = new Set<string>();

  const fits = (cx: number, cy: number, size: number): boolean => {
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const gx = cx + dx;
        const gy = cy + dy;
        if (gx < minX || gx > maxX || gy < minY || gy > maxY) return false;
        const k = key(gx, gy);
        if (occupied.has(k) || keepClear.has(k)) return false;
      }
    }
    return true;
  };

  const place = (
    cx: number, cy: number, size: number,
    role: PropPlacement['role'],
    rotation: number, renderScale: number,
  ): boolean => {
    const picked = pickProp(theme.roles[role], rng);
    if (!picked) return false;
    const s = Math.min(picked.sizeCells, size);
    if (!fits(cx, cy, s)) return false;
    for (let dy = 0; dy < s; dy++) {
      for (let dx = 0; dx < s; dx++) occupied.add(key(cx + dx, cy + dy));
    }
    props.push({
      assetPath: picked.assetPath, cx, cy, sizeCells: s,
      category: picked.category, role, rotation, renderScale,
    });
    return true;
  };

  // 1. Centerpiece — the focal feature, centered. Full: always (if room is
  //    big enough); sparse: half the time. An optional underlay (rug) goes
  //    beneath it — inserted first so it renders under the centerpiece.
  const wantCenter = w >= 4 && h >= 4 && (furnish === 'full' || rng() < 0.5);
  if (wantCenter) {
    const cx = minX + Math.floor((w - 2) / 2);
    const cy = minY + Math.floor((h - 2) / 2);
    if (place(cx, cy, 2, 'centerpiece', 0, 1) && theme.centerpieceUnderlay?.length) {
      const under = pickProp(theme.centerpieceUnderlay, rng);
      if (under) {
        props.unshift({
          assetPath: under.assetPath, cx, cy, sizeCells: 2,
          category: under.category, role: 'centerpiece',
          rotation: 0, renderScale: 1.45, // spills past the table edges
        });
      }
    }
  }

  // 2. Corners — fixtures at the four inside corners.
  const cornerChance = furnish === 'full' ? 0.65 : 0.3;
  const corners: Array<[number, number]> = [
    [minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY],
  ];
  for (const [cx, cy] of corners) {
    if (rng() < cornerChance) {
      place(cx, cy, 1, 'corner', 0, 0.6 + rng() * 0.15);
    }
  }

  // 3. Perimeter — furniture hugging the walls, spaced out (skip the exact
  //    corners; keep gaps so the room stays walkable).
  const ring: Array<[number, number]> = [];
  for (let x = minX + 1; x < maxX; x++) { ring.push([x, minY], [x, maxY]); }
  for (let y = minY + 1; y < maxY; y++) { ring.push([minX, y], [maxX, y]); }
  shuffle(ring, rng);
  const perimTarget = furnish === 'full'
    ? Math.floor(ring.length / 4)
    : Math.floor(ring.length / 9);
  let placedPerim = 0;
  for (const [cx, cy] of ring) {
    if (placedPerim >= perimTarget) break;
    // Keep at least one empty ring cell between perimeter props.
    const crowded = props.some((p) =>
      p.role !== 'clutter' &&
      Math.abs(p.cx - cx) <= 1 && Math.abs(p.cy - cy) <= 1);
    if (crowded) continue;
    if (place(cx, cy, 1, 'perimeter', 0, 0.8 + rng() * 0.15)) placedPerim++;
  }

  // 4. Clutter — small, rotated, scaled-down organic scatter anywhere free.
  const clutterTarget = furnish === 'full'
    ? Math.round(area / 16)
    : Math.round(area / 40);
  const interior: Array<[number, number]> = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) interior.push([x, y]);
  }
  shuffle(interior, rng);
  let placedClutter = 0;
  for (const [cx, cy] of interior) {
    if (placedClutter >= clutterTarget) break;
    const rotation = rng() * Math.PI * 2;
    const renderScale = 0.4 + rng() * 0.3;
    if (place(cx, cy, 1, 'clutter', rotation, renderScale)) placedClutter++;
  }

  return { floor, wallRing, props };
}
