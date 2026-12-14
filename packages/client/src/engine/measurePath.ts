/**
 * 4e movement measurement with terrain: A* over the cell grid.
 *
 * - Difficult terrain: entering the square costs +1 (PHB p.284).
 * - Blocking terrain: not enterable — the path routes around it; if the
 *   destination itself is blocking (or fully walled off), the measure
 *   reports blocked.
 * - Diagonals: RAW cost 1; with the 1-2-1 house rule (diagonalsCost15)
 *   every second diagonal on the path costs 2 — tracked as parity in the
 *   search state so the optimal path accounts for it.
 *
 * Walls block steps whose center-to-center line crosses them; an OPEN
 * door makes its spot on the wall passable (half-cell aperture; a double
 * door's aperture is its two squares, 0.8.317).
 */

export interface MeasureStep { x: number; y: number; cost: number; difficult: boolean }
export interface MeasureResult { path: MeasureStep[]; total: number; blocked: boolean }

interface MeasureWall { id: string; x1: number; y1: number; x2: number; y2: number; type?: string }
interface MeasureDoor { wallId: string; position: number; state: string; span?: number }

export interface MeasureOpts {
  width: number;
  height: number;
  blocked: Set<string>;
  difficult: Set<string>;
  /** Squeeze cells (Map Diagonals ticket: "spaces tighter than 5 ft"):
   *  cracks and crawlways only Tiny/Small creatures fit through. Treated
   *  as blocking unless fitsNarrow — and always difficult for those who
   *  do fit (squeezing is slow, PHB p.292 spirit). */
  narrow?: Set<string>;
  fitsNarrow?: boolean;
  diag15: boolean;
  /** World-pixel wall segments — steps whose center-to-center line crosses
   *  one are illegal, except through an OPEN door's aperture. */
  walls?: MeasureWall[];
  doors?: MeasureDoor[];
  cellSize?: number;
}

/** Intersection param along CD for segment AB × CD, or null. */
function segParam(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): number | null {
  const r1x = bx - ax, r1y = by - ay;
  const r2x = dx - cx, r2y = dy - cy;
  const denom = r1x * r2y - r1y * r2x;
  if (Math.abs(denom) < 1e-9) return null; // parallel
  const t = ((cx - ax) * r2y - (cy - ay) * r2x) / denom; // along AB
  const u = ((cx - ax) * r1y - (cy - ay) * r1x) / denom; // along CD
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : null;
}

/** Can a step from cell a to cell b cross the walls? */
export function stepCrossesWall(
  a: { x: number; y: number }, b: { x: number; y: number }, opts: MeasureOpts,
): boolean {
  const walls = opts.walls ?? [];
  if (walls.length === 0) return false;
  const cs = opts.cellSize ?? 64;
  const ax = (a.x + 0.5) * cs, ay = (a.y + 0.5) * cs;
  const bx = (b.x + 0.5) * cs, by = (b.y + 0.5) * cs;
  for (const w of walls) {
    // 'ethereal' walls block VISION only — the wall panel promises it,
    // but the path check ignored wall types entirely (import audit #14).
    if (w.type === 'ethereal') continue;
    const u = segParam(ax, ay, bx, by, w.x1, w.y1, w.x2, w.y2);
    if (u === null) continue;
    // Open door aperture: passable within half a cell of the door's spot —
    // `span` cells wide for a double door (v11), centred on the same spot.
    const wallLen = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
    const openDoor = (opts.doors ?? []).find(d =>
      d.wallId === w.id && d.state === 'open'
      && Math.abs(u - d.position) <= ((cs / 2) * Math.max(1, d.span ?? 1)) / wallLen);
    if (!openDoor) return true;
  }
  return false;
}

const key = (x: number, y: number) => `${x},${y}`;

export function measurePath(
  start: { x: number; y: number },
  end: { x: number; y: number },
  opts: MeasureOpts,
): MeasureResult {
  if (start.x === end.x && start.y === end.y) return { path: [], total: 0, blocked: false };
  if (opts.blocked.has(key(end.x, end.y))) return { path: [], total: 0, blocked: true };
  if (!opts.fitsNarrow && opts.narrow?.has(key(end.x, end.y))) return { path: [], total: 0, blocked: true };

  // State: cell + diagonal parity (parity only matters under the 1-2-1 rule).
  const stateKey = (x: number, y: number, parity: number) =>
    opts.diag15 ? `${x},${y},${parity}` : `${x},${y}`;

  const chebyshev = (x: number, y: number) =>
    Math.max(Math.abs(end.x - x), Math.abs(end.y - y));

  // 0.8.303 (ahxDcAe8U6DfvqrRtyws): `turns` counts the direction changes along the path so far. On a
  // grid where a diagonal costs the same as a straight step, every route with the same Chebyshev length ties on
  // cost, and the pop below used to take the first-pushed node — a diagonal, since the neighbour loop starts at
  // (-1,-1) — so a walk straight along a corridor came out as a dog-leg. Ties now go to the path with the fewest
  // bends, which is the straight line when one exists; the cost is untouched.
  //
  // 0.8.314 (ZLQOtpmB4se7ja5rc4aS): `turns` alone cannot separate two same-cost routes that each
  // bend once — a token in the top-left of a small room dragged to a door on the right wall walked down past the
  // door's row and back up (↘↘↘↗) instead of down-then-across (↘↘→→). `detour` counts the steps that move AWAY
  // from the goal on either axis (an overshoot that has to be walked back). Ties go to the monotone route first,
  // then to the one with the fewest bends; cost is still untouched.
  interface Node { x: number; y: number; parity: number; g: number; f: number; detour: number; turns: number; diags: number; dir: number; prev: Node | null }
  const open: Node[] = [{ x: start.x, y: start.y, parity: 0, g: 0, f: chebyshev(start.x, start.y), detour: 0, turns: 0, diags: 0, dir: -1, prev: null }];
  const best = new Map<string, number>([[stateKey(start.x, start.y, 0), 0]]);
  let expanded = 0;

  /** Same cost: monotone first, then fewest bends, then the diagonals taken early (the
   *  "cut the corner, then run straight" shape people draw by hand). */
  const betterTie = (a: Node, b: Node) =>
    a.detour !== b.detour ? a.detour < b.detour
      : a.turns !== b.turns ? a.turns < b.turns
        : a.diags > b.diags;

  while (open.length > 0 && expanded < 30000) {
    // Binary-heap-free pop-min: grids are small enough that O(n) extraction
    // stays well under a millisecond per pointer-move.
    let mi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[mi].f || (open[i].f === open[mi].f && betterTie(open[i], open[mi]))) mi = i;
    const cur = open.splice(mi, 1)[0];
    expanded++;

    if (cur.x === end.x && cur.y === end.y) {
      const path: MeasureStep[] = [];
      let n: Node | null = cur;
      while (n && n.prev) {
        path.unshift({ x: n.x, y: n.y, cost: n.g, difficult: opts.difficult.has(key(n.x, n.y)) });
        n = n.prev;
      }
      return { path, total: cur.g, blocked: false };
    }

    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= opts.width || ny >= opts.height) continue;
      const k = key(nx, ny);
      if (opts.blocked.has(k)) continue;
      const isNarrow = opts.narrow?.has(k) === true;
      if (isNarrow && !opts.fitsNarrow) continue;
      if (stepCrossesWall({ x: cur.x, y: cur.y }, { x: nx, y: ny }, opts)) continue;
      const isDiag = dx !== 0 && dy !== 0;
      let step = 1;
      let parity = cur.parity;
      if (opts.diag15 && isDiag) {
        parity = 1 - parity;
        step = parity === 0 ? 2 : 1; // second diagonal (parity flips back) costs 2
      }
      if (opts.difficult.has(k) || isNarrow) step += 1;
      const g = cur.g + step;
      const sk = stateKey(nx, ny, parity);
      const dir = (dx + 1) * 3 + (dy + 1);
      const turns = cur.turns + (cur.dir >= 0 && cur.dir !== dir ? 1 : 0);
      // A step that grows the remaining gap on either axis is an overshoot to be walked back.
      const away = (Math.abs(end.x - nx) > Math.abs(end.x - cur.x) ? 1 : 0)
        + (Math.abs(end.y - ny) > Math.abs(end.y - cur.y) ? 1 : 0);
      const detour = cur.detour + away;
      const cand: Node = {
        x: nx, y: ny, parity, g, f: g + chebyshev(nx, ny),
        detour, turns, diags: cur.diags + (isDiag ? 1 : 0), dir, prev: cur,
      };
      const prevBest = best.get(sk);
      // Same cost, straighter route: still worth pushing (the pop prefers it); strictly worse cost is not.
      if (prevBest !== undefined && prevBest < g) continue;
      if (prevBest === g) {
        const standing = open.find(n => n.x === nx && n.y === ny && n.parity === parity && n.g === g);
        if (!standing || !betterTie(cand, standing)) continue;
        open.splice(open.indexOf(standing), 1);
      }
      best.set(sk, g);
      open.push(cand);
    }
  }
  return { path: [], total: 0, blocked: true };
}

/** Terrain-marker inputs for measurePath, from the store's marker list. */
export function terrainSets(markers: Array<{ cell: string; type: string }>): {
  blocked: Set<string>; difficult: Set<string>; narrow: Set<string>;
} {
  const blocked = new Set<string>();
  const difficult = new Set<string>();
  const narrow = new Set<string>();
  for (const m of markers) {
    if (m.type === 'blocking') blocked.add(m.cell);
    else if (m.type === 'difficult') difficult.add(m.cell);
    else if (m.type === 'squeeze') narrow.add(m.cell);
  }
  return { blocked, difficult, narrow };
}

/** Cells covered by solid props (PlacedObject.blocksMovement) — merge
 *  into MeasureOpts.blocked. Object x/y is the CENTER; footprint is the
 *  axis-aligned rect (rotation ignored — good enough for cell blocking). */
export function objectBlockedCells(
  objects: Array<{ x: number; y: number; width: number; height: number; blocksMovement?: boolean; visible?: boolean }>,
  cellSize: number,
): Set<string> {
  const out = new Set<string>();
  for (const o of objects) {
    if (!o.blocksMovement || o.visible === false) continue;
    const x0 = Math.floor((o.x - o.width / 2) / cellSize);
    const x1 = Math.ceil((o.x + o.width / 2) / cellSize) - 1;
    const y0 = Math.floor((o.y - o.height / 2) / cellSize);
    const y1 = Math.ceil((o.y + o.height / 2) / cellSize) - 1;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.add(`${x},${y}`);
  }
  return out;
}
