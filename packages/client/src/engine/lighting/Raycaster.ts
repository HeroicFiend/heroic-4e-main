import type { WallSegment } from '../types.js';

export interface VisibilityPolygon {
  /** Ordered vertices forming the visible area from the origin. */
  vertices: { x: number; y: number }[];
}

// ── Private helpers ───────────────────────────────────────────────────────────

function distPointToSegment(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Ray vs segment intersection.
 * Returns t (parametric distance from origin along direction), or null.
 */
function raySegmentIntersect(
  px: number, py: number,   // ray origin
  dx: number, dy: number,   // ray direction (need not be unit length — just non-zero)
  ax: number, ay: number,   // segment start
  bx: number, by: number,   // segment end
): number | null {
  const ex = bx - ax;
  const ey = by - ay;
  const denom = dx * ey - dy * ex;
  if (Math.abs(denom) < 1e-10) return null; // parallel

  const t = ((ax - px) * ey - (ay - py) * ex) / denom;
  const u = ((ax - px) * dy - (ay - py) * dx) / denom;

  if (t < 0) return null;        // intersection behind the ray
  if (u < -1e-10 || u > 1 + 1e-10) return null; // outside segment

  return t;
}

// ── Raycaster ─────────────────────────────────────────────────────────────────

export class Raycaster {
  /**
   * Compute the 2D visibility polygon from a point (ox, oy), blocked by walls.
   *
   * @param ox        Origin X in world pixels
   * @param oy        Origin Y in world pixels
   * @param radius    Max visibility distance in pixels
   * @param walls     All wall segments to test (pre-filtered by caller or spatial hash)
   * @param skipIds   Set of wall IDs to skip (e.g., open doors)
   * @returns         Ordered vertices of the visibility polygon
   */
  static cast(
    ox: number,
    oy: number,
    radius: number,
    walls: WallSegment[],
    skipIds?: ReadonlySet<string>,
  ): VisibilityPolygon {
    // ── 1. Filter walls that are in range ────────────────────────────────────
    const margin = 64; // one cell extra margin
    const relevant = walls.filter(w => {
      if (skipIds?.has(w.id)) return false;
      if (w.type === 'ethereal' || w.type === 'terrain') return false;
      const d1 = Math.hypot(w.x1 - ox, w.y1 - oy);
      const d2 = Math.hypot(w.x2 - ox, w.y2 - oy);
      if (d1 <= radius + margin || d2 <= radius + margin) return true;
      return distPointToSegment(ox, oy, w.x1, w.y1, w.x2, w.y2) <= radius + margin;
    });

    // ── 2. Collect unique wall endpoints ─────────────────────────────────────
    const seen = new Set<string>();
    const points: { x: number; y: number }[] = [];

    for (const w of relevant) {
      const k1 = `${w.x1},${w.y1}`;
      const k2 = `${w.x2},${w.y2}`;
      if (!seen.has(k1)) { seen.add(k1); points.push({ x: w.x1, y: w.y1 }); }
      if (!seen.has(k2)) { seen.add(k2); points.push({ x: w.x2, y: w.y2 }); }
    }

    // ── 3. Add boundary circle points ────────────────────────────────────────
    //    Scale count by radius: small lights need fewer points
    const boundaryCount = Math.max(16, Math.min(72, Math.round(radius / 64) * 6));
    const angleStep = (Math.PI * 2) / boundaryCount;
    for (let i = 0; i < boundaryCount; i++) {
      const a = i * angleStep;
      points.push({
        x: ox + Math.cos(a) * radius,
        y: oy + Math.sin(a) * radius,
      });
    }

    // ── 4. Cast 3 rays per point (± epsilon offset catches wall corners) ──────
    const EPSILON = 0.0001;
    interface Ray { angle: number; x: number; y: number }
    const rays: Ray[] = [];

    for (const p of points) {
      const angle = Math.atan2(p.y - oy, p.x - ox);
      rays.push(
        { angle: angle - EPSILON, x: 0, y: 0 },
        { angle,                  x: 0, y: 0 },
        { angle: angle + EPSILON, x: 0, y: 0 },
      );
    }

    // ── 5. Find closest intersection for each ray ─────────────────────────────
    for (const ray of rays) {
      const dx = Math.cos(ray.angle);
      const dy = Math.sin(ray.angle);
      let minT = radius;

      for (const wall of relevant) {
        const t = raySegmentIntersect(ox, oy, dx, dy, wall.x1, wall.y1, wall.x2, wall.y2);
        if (t !== null && t < minT) minT = t;
      }

      ray.x = ox + dx * minT;
      ray.y = oy + dy * minT;
    }

    // ── 6. Sort by angle, deduplicate, return polygon ─────────────────────────
    rays.sort((a, b) => a.angle - b.angle);

    const vertices: { x: number; y: number }[] = [];
    for (const ray of rays) {
      const last = vertices[vertices.length - 1];
      if (last && Math.hypot(ray.x - last.x, ray.y - last.y) < 0.5) continue;
      vertices.push({ x: ray.x, y: ray.y });
    }

    return { vertices };
  }
}
