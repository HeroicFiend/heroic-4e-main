/**
 * Chamfered diagonal tiles (public ticket "Map Diagonals").
 *
 * Staircase boundaries read as blocky pixel art; real 4e maps draw 45°
 * corridors and slant-edged rooms. This module DETECTS which cell
 * corners sit on a diagonal edge and cuts them at the side midpoints —
 * the ticket's stated preference ("cut across the middle of the sides of
 * the square, rather than bisecting the corner"), which also keeps every
 * cell legally enterable (more than half the square remains).
 *
 * The cuts are COMPUTED from the tile map at render time, never stored:
 * a map-level "smooth diagonals" toggle turns the pass on, old maps are
 * untouched (no migration), and true 90° corners stay square — which is
 * exactly the visual cue the ticket asked for (slanted wall you can move
 * past vs. a real corner that gives cover).
 *
 * Detection rule per corner (e.g. NW): both orthogonal neighbors across
 * that corner are outside the group (N and W empty) AND both diagonal
 * continuations are inside (NE and SW filled) — i.e. a 45° edge passes
 * through. Room corners fail the rule (their diagonal continuations are
 * empty), so they keep their square cover-granting shape.
 *
 * Floor tiles and wall-band tiles ('wall:' prefixed) chamfer as separate
 * groups, so a diagonal wall band smooths along with the floor it hugs.
 */

export const CUT_NW = 1;
export const CUT_NE = 2;
export const CUT_SE = 4;
export const CUT_SW = 8;

/** Group key for chamfer purposes: wall bands merge with wall bands,
 *  everything else merges as "floor" (different floor textures still
 *  form one continuous surface — same convention as the AO shading). */
function groupOf(type: string | undefined): 'wall' | 'floor' | null {
  if (!type) return null;
  return type.startsWith('wall:') ? 'wall' : 'floor';
}

/**
 * Compute the cut bitmask for every cell that needs one.
 * Keys are "x,y"; absent key = plain square cell.
 */
export function computeChamfers(tiles: Record<string, string>): Map<string, number> {
  const cuts = new Map<string, number>();
  for (const [key, type] of Object.entries(tiles)) {
    const g = groupOf(type);
    if (!g) continue;
    const [x, y] = key.split(',').map(Number);
    const same = (dx: number, dy: number): boolean =>
      groupOf(tiles[`${x + dx},${y + dy}`]) === g;
    const n = same(0, -1), s = same(0, 1), w = same(-1, 0), e = same(1, 0);
    const nw = same(-1, -1), ne = same(1, -1), se = same(1, 1), sw = same(-1, 1);
    let mask = 0;
    if (!n && !w && ne && sw) mask |= CUT_NW;
    if (!n && !e && nw && se) mask |= CUT_NE;
    if (!s && !e && ne && sw) mask |= CUT_SE;
    if (!s && !w && nw && se) mask |= CUT_SW;
    if (mask) cuts.set(key, mask);
  }
  return cuts;
}

/**
 * Cell outline as a flat [x0,y0, x1,y1, …] polygon (clockwise), with cut
 * corners replaced by a midpoint-to-midpoint diagonal. Ready for
 * Graphics.poly().
 */
export function cellPolygon(cellX: number, cellY: number, cellSize: number, cutMask: number): number[] {
  const px = cellX * cellSize, py = cellY * cellSize;
  const h = cellSize / 2, c = cellSize;
  const pts: number[] = [];
  if (cutMask & CUT_NW) pts.push(px, py + h, px + h, py);
  else pts.push(px, py);
  if (cutMask & CUT_NE) pts.push(px + c - h, py, px + c, py + h);
  else pts.push(px + c, py);
  if (cutMask & CUT_SE) pts.push(px + c, py + c - h, px + c - h, py + c);
  else pts.push(px + c, py + c);
  if (cutMask & CUT_SW) pts.push(px + h, py + c, px, py + c - h);
  else pts.push(px, py + c);
  return pts;
}

// ── Rough cavern edges ──────────────────────────────────────────────────────

/** Natural terrain gets jagged void-facing edges instead of ruler-straight
 *  ones ("a natural cavern or roughly-hewn tunnel should look the part",
 *  same ticket). Matched by tile-type key, so drawer customs ('custom:
 *  soil_cracked.webp') qualify too. Architecture (stone/floor/wood) keeps
 *  clean chamfered lines. */
const NATURAL_RE = /grass|dirt|soil|sand|cave|rock|rubble|mud|swamp|moss|snow|gravel|forest|water|lava|ice|earth|clay|ash/i;

export function isNaturalTerrain(typeKey: string): boolean {
  if (typeKey.startsWith('wall:')) return false;
  return NATURAL_RE.test(typeKey);
}

/** Which sides of a cell face outside its group (void or another group). */
export function cellExposure(
  tiles: Record<string, string>, cellX: number, cellY: number,
): { n: boolean; e: boolean; s: boolean; w: boolean } {
  const g = groupOf(tiles[`${cellX},${cellY}`]);
  const other = (dx: number, dy: number): boolean =>
    groupOf(tiles[`${cellX + dx},${cellY + dy}`]) !== g;
  return { n: other(0, -1), e: other(1, 0), s: other(0, 1), w: other(-1, 0) };
}

/** Deterministic per-vertex noise — stable across rebuilds so the cave
 *  edge never "boils" when the map repaints. Returns [0, 1). */
function noise(a: number, b: number, c: number, d: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177 + d * 974634599) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Rough variant of cellPolygon: exposed edges (and cut diagonals, which
 * face void by construction) subdivide with inward jitter. Interior
 * edges stay exact so adjacent cave cells never seam.
 */
export function roughCellPolygon(
  cellX: number, cellY: number, cellSize: number, cutMask: number,
  exposed: { n: boolean; e: boolean; s: boolean; w: boolean },
): number[] {
  const base = cellPolygon(cellX, cellY, cellSize, cutMask);
  const px = cellX * cellSize, py = cellY * cellSize;
  const out: number[] = [];
  const count = base.length / 2;
  const STEPS = 3;
  const AMP = cellSize * 0.16;
  for (let i = 0; i < count; i++) {
    const ax = base[i * 2], ay = base[i * 2 + 1];
    const bx = base[((i + 1) % count) * 2], by = base[((i + 1) % count) * 2 + 1];
    out.push(ax, ay);
    let isExposed: boolean;
    if (ay === py && by === py) isExposed = exposed.n;
    else if (ax === px + cellSize && bx === px + cellSize) isExposed = exposed.e;
    else if (ay === py + cellSize && by === py + cellSize) isExposed = exposed.s;
    else if (ax === px && bx === px) isExposed = exposed.w;
    else isExposed = true; // diagonal cut — always faces void
    if (!isExposed) continue;
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    // Inward normal for clockwise winding in screen coords (y down).
    const nx = -dy / len, ny = dx / len;
    for (let s = 1; s < STEPS; s++) {
      const t = s / STEPS;
      const depth = noise(cellX, cellY, i, s) * AMP;
      out.push(ax + dx * t + nx * depth, ay + dy * t + ny * depth);
    }
  }
  return out;
}
