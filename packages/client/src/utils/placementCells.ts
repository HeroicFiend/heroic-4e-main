/**
 * Update 2 (W1-ADD): where new creatures go when the DM adds them — around the square the DM is looking at, not the
 * map's top-left corner (an encounter placed from the panel used to be laid out along row 0, off-screen on any map
 * bigger than the view, and inside the rock on a generated dungeon).
 *
 * Each creature takes the nearest spot to the anchor where its whole footprint is free, inside the grid and — when
 * the map says which squares are floor — on floor. Rings outward (Chebyshev, the grid's own distance), the nearer in
 * a straight line first; the same board gives the same squares. A creature that fits nowhere within `maxRing` goes
 * on the anchor itself, as a token always could.
 *
 * It replaces 0.8.354's utils/nearestFreeCell (one square, any square): the same search, for a whole footprint and
 * a floor test. Pure. Tested in tests/unit/u2-placement-cells.test.ts.
 */
export interface PlacedFootprint { x: number; y: number; size?: number }

export interface PlacementOptions {
  gridWidth: number;
  gridHeight: number;
  /** Squares already taken (tokens on this floor). */
  occupied?: ReadonlyArray<PlacedFootprint>;
  /** May a creature stand here? (A generated dungeon: only where there is floor.) Absent = anywhere in the grid. */
  allowed?: (x: number, y: number) => boolean;
  maxRing?: number;
}

/** One square per creature (its footprint's top-left), in the order asked. `sizes` = each creature's side in squares. */
export function placementCells(
  anchor: { x: number; y: number },
  sizes: ReadonlyArray<number>,
  opts: PlacementOptions,
): Array<{ x: number; y: number }> {
  const maxRing = opts.maxRing ?? 16;
  const taken = new Set<string>();
  const take = (x: number, y: number, n: number): void => {
    for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) taken.add(`${x + dx},${y + dy}`);
  };
  for (const t of opts.occupied ?? []) take(Math.round(t.x), Math.round(t.y), Math.max(1, Math.floor(t.size ?? 1)));
  const ax = Math.min(opts.gridWidth - 1, Math.max(0, Math.round(anchor.x)));
  const ay = Math.min(opts.gridHeight - 1, Math.max(0, Math.round(anchor.y)));

  const fits = (x: number, y: number, n: number): boolean => {
    for (let dx = 0; dx < n; dx++) {
      for (let dy = 0; dy < n; dy++) {
        const cx = x + dx; const cy = y + dy;
        if (cx < 0 || cy < 0 || cx >= opts.gridWidth || cy >= opts.gridHeight) return false;
        if (taken.has(`${cx},${cy}`)) return false;
        if (opts.allowed && !opts.allowed(cx, cy)) return false;
      }
    }
    return true;
  };

  const out: Array<{ x: number; y: number }> = [];
  for (const raw of sizes) {
    const n = Math.max(1, Math.floor(raw || 1));
    let spot: { x: number; y: number } | null = fits(ax, ay, n) ? { x: ax, y: ay } : null;
    for (let r = 1; !spot && r <= maxRing; r++) {
      const ring: Array<{ x: number; y: number; d: number }> = [];
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (fits(ax + dx, ay + dy, n)) ring.push({ x: ax + dx, y: ay + dy, d: dx * dx + dy * dy });
        }
      }
      if (ring.length) {
        ring.sort((a, b) => a.d - b.d || b.x - a.x || b.y - a.y);
        spot = { x: ring[0].x, y: ring[0].y };
      }
    }
    const at = spot ?? { x: ax, y: ay };
    take(at.x, at.y, n);
    out.push(at);
  }
  return out;
}
