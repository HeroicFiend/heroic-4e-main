/**
 * Bounded token drags (v9MKQkbepepSFuFnJDVu, "I can drag my PC over walls and explore rooms I
 * haven't reached").
 *
 * The drop has always been measured — a blocked path snapped the token back — but the SPRITE followed the
 * pointer anywhere while the button was down, so the wall looked crossed even though nothing moved. These
 * helpers let the drag hold the sprite to squares the mover can actually reach.
 *
 * `reachableFrom` floods the grid with exactly the step rules `measurePath` searches under (blocking terrain,
 * squeeze cells the creature does not fit, walls, closed doors — an open door's aperture is passable), so a
 * square this field holds is a square `measurePath` can route to, and one it does not hold is one the drop
 * would refuse. Cost is deliberately ignored: the field answers "can this mover get there at all", the budget
 * is still the engine's word at the drop.
 *
 * The field is computed once per drag stroke — the origin does not move while the button is down — and the
 * per-pointer-move work is then a handful of set lookups.
 */
import { stepCrossesWall, type MeasureOpts } from './measurePath.js';

export interface Cell { x: number; y: number }

export interface ReachField {
  from: Cell;
  /** Chebyshev radius the flood was allowed to cover. */
  radius: number;
  cells: Set<string>;
  /** The flood hit the radius or the expansion cap — squares outside it are simply unknown. */
  truncated: boolean;
}

const key = (x: number, y: number): string => `${x},${y}`;

/** Hard ceiling on one flood, so a pathological map cannot stall a pointer stroke. */
const EXPANSION_CAP = 8000;

/** Every square reachable from `from` under the drag's step rules, out to `radius` squares. */
export function reachableFrom(from: Cell, opts: MeasureOpts, radius: number): ReachField {
  const cells = new Set<string>([key(from.x, from.y)]);
  const queue: Cell[] = [{ x: from.x, y: from.y }];
  let head = 0;
  let truncated = false;
  while (head < queue.length) {
    if (cells.size >= EXPANSION_CAP) { truncated = true; break; }
    const cur = queue[head++];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= opts.width || ny >= opts.height) continue;
      if (Math.max(Math.abs(nx - from.x), Math.abs(ny - from.y)) > radius) { truncated = true; continue; }
      const k = key(nx, ny);
      if (cells.has(k)) continue;
      if (opts.blocked.has(k)) continue;
      if (opts.narrow?.has(k) === true && !opts.fitsNarrow) continue;
      if (stepCrossesWall({ x: cur.x, y: cur.y }, { x: nx, y: ny }, opts)) continue;
      cells.add(k);
      queue.push({ x: nx, y: ny });
    }
  }
  return { from: { x: from.x, y: from.y }, radius, cells, truncated };
}

/** The squares the straight line from `from` to `to` passes through, nearest first, `from` excluded. */
export function lineCells(from: Cell, to: Cell): Cell[] {
  const n = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  const out: Cell[] = [];
  for (let i = 1; i <= n; i++) {
    const x = from.x + Math.round(((to.x - from.x) * i) / n);
    const y = from.y + Math.round(((to.y - from.y) * i) / n);
    const last = out[out.length - 1];
    if (last && last.x === x && last.y === y) continue;
    out.push({ x, y });
  }
  return out;
}

/**
 * Where the dragged sprite is allowed to sit while the pointer is over `to`.
 *
 * The pointer's own square when the mover can reach it (a corridor bending round a corner is reachable, so
 * the sprite follows it); otherwise the last square along the straight line to the pointer that is still
 * reachable — the sprite stops at the wall instead of sliding over it. `from` when the pointer never reached
 * a legal square. `allow` is an extra destination test the drop applies (a delve's painted floor); it filters
 * where the sprite may SETTLE, never what it may cross, which is the drop's own rule.
 *
 * `prev` is where the sprite sits NOW. Pushing into a wall used to make it step back and forward: the pointer
 * wobbling across the wall line flipped between a reachable square (the sprite went there) and the one past
 * the wall (the sprite went to the last square on the straight line from the ORIGIN, which is often a square
 * further back). With `prev`, a pointer on a square the mover cannot reach keeps the sprite where it is unless
 * the line's square is strictly nearer the pointer — so the sprite holds at the wall, and still slides along
 * it when the pointer does.
 */
export function lastReachableSquare(
  from: Cell, to: Cell, field: ReachField, allow?: (c: Cell) => boolean, prev?: Cell | null,
): Cell {
  const home = { x: from.x, y: from.y };
  if (to.x === from.x && to.y === from.y) return home;
  const ok = (c: Cell): boolean => field.cells.has(key(c.x, c.y)) && (allow ? allow(c) : true);
  if (ok(to)) return { x: to.x, y: to.y };
  // Walk out along the line and stop at the first square the mover cannot reach: a square PAST that one may
  // well be reachable the long way round, but putting the sprite there is the very jump this is here to end.
  let landed = home;
  for (const c of lineCells(from, to)) {
    if (!ok(c)) break;
    landed = c;
  }
  if (prev && (prev.x !== landed.x || prev.y !== landed.y) && ok(prev)) {
    const d2 = (c: Cell): number => (c.x - to.x) ** 2 + (c.y - to.y) ** 2;
    if (d2(prev) <= d2(landed)) return { x: prev.x, y: prev.y };
  }
  return landed;
}
