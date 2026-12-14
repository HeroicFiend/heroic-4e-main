/**
 * Power range-line parser — the single authority for turning a power's
 * attack-type string into targetable geometry (VTT templates, legality
 * checks, token highlighting).
 *
 * 4e range grammar (attackTypeDetail / 'Attack Type' field):
 *   "Melee 1" / "Melee touch" / "Melee weapon" / "Melee spirit 1"
 *   "Ranged 10" / "Ranged sight" / "Ranged weapon"
 *   "Close burst 2" / "Close blast 5" / "Close burst spirit 2"
 *   "Area burst 1 within 10" / "Area wall 8 within 10"
 *   "Personal"
 * All 4e areas are SQUARES: burst N covers (2N+1)² centered on the origin
 * square; blast N is an N×N square adjacent to the attacker; wall N is N
 * contiguous squares.
 *
 * Fail-open: unrecognized strings return null and callers keep today's
 * behavior (no template, manual targeting).
 */

export interface ParsedRangeLine {
  form: 'melee' | 'ranged' | 'closeBurst' | 'closeBlast' | 'areaBurst' | 'wall' | 'personal';
  /** Burst/blast size, or wall length in squares. */
  size?: number;
  /** Reach for melee N / range for ranged N / "within R" for area forms.
   *  Undefined for weapon/touch/sight variants (caller treats melee as
   *  reach 1, ranged/area as unlimited-with-LoS). */
  range?: number;
  /** 'weapon' | 'sight' | 'touch' | 'spirit' qualifier when present —
   *  spirit powers originate from the spirit companion token. */
  qualifier?: string;
}

const QUALIFIER = /\b(weapon|sight|touch|spirit|special)\b/i;

export function parseRangeLine(raw: string | null | undefined): ParsedRangeLine | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const qualifier = QUALIFIER.exec(s)?.[1]?.toLowerCase();
  const firstNum = (re: RegExp): number | undefined => {
    const m = re.exec(s);
    return m ? parseInt(m[1], 10) : undefined;
  };

  if (s.startsWith('personal')) return { form: 'personal' };

  if (s.startsWith('melee')) {
    // "Melee or Ranged weapon" (Deft Strike, many rogue at-wills) is BOTH
    // modes — parsed as bare melee it locked crossbow rogues to adjacent
    // targets (2026-08-31). Without gear introspection, treat it as
    // ranged 20: legality only gates the click, the roll still resolves
    // against real defenses, and adjacent use stays legal inside range.
    if (/melee\b[^,;]*\bor\s+ranged/.test(s)) {
      return { form: 'ranged', range: firstNum(/ranged\s+(?:\w+\s+)?(\d+)/) ?? 20, ...(qualifier ? { qualifier } : {}) };
    }
    return { form: 'melee', range: firstNum(/melee\s+(?:\w+\s+)?(\d+)/), ...(qualifier ? { qualifier } : {}) };
  }
  if (s.startsWith('ranged')) {
    // "Ranged 5/10" (thrown) — near range is the template's reach.
    return { form: 'ranged', range: firstNum(/ranged\s+(?:\w+\s+)?(\d+)/), ...(qualifier ? { qualifier } : {}) };
  }
  if (s.startsWith('close')) {
    const size = firstNum(/close\s+(?:burst|blast)\s+(?:\w+\s+)?(\d+)/);
    if (/blast/.test(s)) return { form: 'closeBlast', size: size ?? 1, ...(qualifier ? { qualifier } : {}) };
    return { form: 'closeBurst', size: size ?? 1, ...(qualifier ? { qualifier } : {}) };
  }
  if (s.startsWith('area')) {
    const within = firstNum(/within\s+(\d+)/);
    if (/wall/.test(s)) {
      return { form: 'wall', size: firstNum(/wall\s+(\d+)/) ?? 4, ...(within !== undefined ? { range: within } : {}) };
    }
    // 0.8.330 (Cloud of Daggers): "Area 1 square within 10 squares" is ONE square — a burst 0 — where the missing
    // "burst N" had defaulted to a burst 1, so the wizard's at-will hit and zoned nine squares.
    const oneSquare = /^area\s+(?:1|one)\s+square\b/.test(s);
    return {
      form: 'areaBurst',
      size: oneSquare ? 0 : firstNum(/burst\s+(\d+)/) ?? 1,
      ...(within !== undefined ? { range: within } : {}),
      ...(qualifier ? { qualifier } : {}),
    };
  }
  return null;
}

/** Grid squares covered by a template, in cell coordinates.
 *  burst: square of radius `size` around (x,y) — includes the origin.
 *  blast: size×size square whose nearest edge is adjacent to the attacker;
 *         caller passes the blast's anchor corner (top-left) directly.
 *  This helper stays geometry-only; legality (LoS, adjacency) is checked
 *  by callers with map knowledge. */
export function burstCells(cx: number, cy: number, size: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let y = cy - size; y <= cy + size; y++) {
    for (let x = cx - size; x <= cx + size; x++) out.push({ x, y });
  }
  return out;
}

export function blastCells(anchorX: number, anchorY: number, size: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let y = anchorY; y < anchorY + size; y++) {
    for (let x = anchorX; x < anchorX + size; x++) out.push({ x, y });
  }
  return out;
}

/** Chebyshev distance in squares — 4e range/reach metric (diagonals = 1). */
export function squareDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

// ── Close-blast placement (PHB p.272 / RC p.216) ──────────────────────
//
// "Close blast N" fills an N×N square that must be ADJACENT to the
// caster's space and must not overlap it. 4e adjacency includes
// diagonals, so a square touching the caster at a single CORNER is a
// legal placement — that is exactly what AreaTemplates.ts's eight
// compass placements produce for the diagonal directions, and what
// packages/shared/src/combat/geometry.ts's closeBlastCells already
// accepts for the Proving Grounds engine ("at least one of its cells is
// adjacent to the attacker's footprint and none overlaps it").
//
// The predicate below is the same rule stated once, so the VTT's
// mouse-driven aiming and the engine's legality check cannot drift: a
// placement is legal when no cell sits ON the footprint (Chebyshev 0)
// and at least one cell sits exactly one square off it (Chebyshev 1).

export interface GridBounds {
  width: number;
  height: number;
}

/** Chebyshev distance from a cell to the nearest cell of an fp×fp
 *  footprint anchored at (ax,ay) — 0 when the cell is inside it. 4e
 *  measures reach/adjacency from a creature's edge, not its corner. */
function footprintChebyshev(ax: number, ay: number, fp: number, cx: number, cy: number): number {
  const dx = Math.max(ax - cx, cx - (ax + fp - 1), 0);
  const dy = Math.max(ay - cy, cy - (ay + fp - 1), 0);
  return Math.max(dx, dy);
}

/** Is the size×size square whose top-left is (anchorX,anchorY) a legal
 *  close-blast placement for an fp×fp caster at (ax,ay)? Adjacent by
 *  edge OR corner, and not overlapping the caster's own space. */
export function closeBlastPlacementLegal(
  ax: number, ay: number, fp: number,
  anchorX: number, anchorY: number, size: number,
): boolean {
  if (size < 1 || fp < 1) return false;
  let touching = false;
  for (let y = anchorY; y < anchorY + size; y++) {
    for (let x = anchorX; x < anchorX + size; x++) {
      const d = footprintChebyshev(ax, ay, fp, x, y);
      if (d === 0) return false;   // overlaps the caster — never legal
      if (d === 1) touching = true; // edge- or corner-adjacent
    }
  }
  return touching;
}

/** Every legal close-blast placement, as top-left anchors, in a stable
 *  row-major order (ascending y, then x).
 *
 *  Map edges: when `bounds` is given, placements that would hang off the
 *  map are dropped — EXCEPT when that would leave nothing to aim at (a
 *  caster wedged in a corner with a blast bigger than the room), in
 *  which case the unclipped set is returned so aiming still works and
 *  the renderer/engine clips the off-map cells the way
 *  geometry.ts closeBlastCells does. With no `bounds`, nothing is
 *  dropped. */
export function closeBlastPlacements(
  ax: number, ay: number, fp: number, size: number, bounds?: GridBounds,
): Array<{ x: number; y: number }> {
  const all: Array<{ x: number; y: number }> = [];
  // Outside this window no cell of the square can reach the footprint's
  // one-square ring, so there is nothing legal to find.
  for (let y = ay - size; y <= ay + fp; y++) {
    for (let x = ax - size; x <= ax + fp; x++) {
      if (closeBlastPlacementLegal(ax, ay, fp, x, y, size)) all.push({ x, y });
    }
  }
  if (!bounds) return all;
  const onMap = all.filter(a =>
    a.x >= 0 && a.y >= 0 && a.x + size <= bounds.width && a.y + size <= bounds.height);
  return onMap.length > 0 ? onMap : all;
}

/** The legal placement a player aiming at (cx,cy) means: the one whose
 *  centre is nearest the cursor cell. Ties break deterministically —
 *  first a square that actually contains the cursor, then the earlier
 *  placement in `closeBlastPlacements` order — so the same cursor cell
 *  always yields the same square. Returns null only when no placement
 *  exists at all (size < 1). */
export function nearestCloseBlastPlacement(
  ax: number, ay: number, fp: number, size: number,
  cx: number, cy: number, bounds?: GridBounds,
): { x: number; y: number } | null {
  const list = closeBlastPlacements(ax, ay, fp, size, bounds);
  if (list.length === 0) return null;
  const half = (size - 1) / 2;
  let best = list[0];
  let bestDist = Infinity;
  let bestContains = 1;
  for (const a of list) {
    const ddx = cx - (a.x + half);
    const ddy = cy - (a.y + half);
    const dist = ddx * ddx + ddy * ddy;           // squared — monotone, exact
    const contains = (cx >= a.x && cx < a.x + size && cy >= a.y && cy < a.y + size) ? 0 : 1;
    if (dist < bestDist || (dist === bestDist && contains < bestContains)) {
      best = a; bestDist = dist; bestContains = contains;
    }
  }
  return best;
}
