/**
 * 4e Area-of-Effect Template Math
 *
 * All geometry follows D&D 4th Edition PHB rules exactly:
 * - Bursts and blasts are SQUARES, not circles.
 * - Distance is Chebyshev (max of |dx|, |dy|) -- diagonals cost 1.
 * - Close Burst N: (2N+1)×(2N+1) square centered on the caster.
 * - Close Blast N: N×N square adjacent to caster in chosen direction.
 * - Area Burst N: (2N+1)×(2N+1) square centered on a target cell.
 * - Wall N: N contiguous cells, each adjacent (including diagonal) to at least one other.
 */

export interface GridCell {
  x: number;
  y: number;
}

/** 8-direction compass rose for blast placement. */
export type BlastDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

// ── Core distance ─────────────────────────────────────────────────────────────

/**
 * Chebyshev distance between two cells.
 * PHB p.273: "Diagonal squares count as 1."
 * `distance = max(|dx|, |dy|)` — NOT Euclidean, NOT Manhattan.
 */
export function chebyshevDistance(
  ax: number, ay: number,
  bx: number, by: number,
): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

// ── Close Burst ───────────────────────────────────────────────────────────────

/**
 * Close Burst: all cells within N squares of the caster's space.
 *
 * PHB p.272: "Close burst N" affects every cell within N Chebyshev squares
 * of the creature's space. For a Medium (1×1) creature, that's a
 * (2N+1)×(2N+1) square. For Large+ creatures the burst extends N squares
 * from every occupied cell (effectively expanding the origin footprint).
 *
 * @param originX        Top-left X of the caster's space
 * @param originY        Top-left Y of the caster's space
 * @param size           Burst size N
 * @param creatureSize   1=Medium, 2=Large, 3=Huge, 4=Gargantuan
 * @param excludeOrigin  If true, omit the caster's own cells (default: true)
 */
export function computeCloseBurst(
  originX: number,
  originY: number,
  size: number,
  creatureSize = 1,
  excludeOrigin = true,
): GridCell[] {
  // Build set of cells the creature occupies
  const occupiedKeys = new Set<string>();
  for (let dy = 0; dy < creatureSize; dy++) {
    for (let dx = 0; dx < creatureSize; dx++) {
      occupiedKeys.add(`${originX + dx},${originY + dy}`);
    }
  }

  const minX = originX - size;
  const minY = originY - size;
  const maxX = originX + creatureSize - 1 + size;
  const maxY = originY + creatureSize - 1 + size;

  const cells: GridCell[] = [];

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (excludeOrigin && occupiedKeys.has(`${x},${y}`)) continue;

      // Burst extends from the nearest occupied cell
      let minDist = Infinity;
      for (let dy = 0; dy < creatureSize; dy++) {
        for (let dx = 0; dx < creatureSize; dx++) {
          const d = chebyshevDistance(x, y, originX + dx, originY + dy);
          if (d < minDist) minDist = d;
        }
      }

      if (minDist <= size) cells.push({ x, y });
    }
  }

  return cells;
}

// ── Close Blast ───────────────────────────────────────────────────────────────

/** Top-left offset of the blast square for each compass direction. */
function blastOffset(
  dir: BlastDirection,
  blastSize: number,
  creatureSize: number,
): { x: number; y: number } {
  // For cardinal directions: blast is centered on the adjacent edge.
  // For diagonals: blast is placed at the adjacent corner.
  const c = creatureSize;
  const s = blastSize;
  switch (dir) {
    case 'N':  return { x: Math.floor((c - s) / 2), y: -s };
    case 'S':  return { x: Math.floor((c - s) / 2), y: c };
    case 'W':  return { x: -s, y: Math.floor((c - s) / 2) };
    case 'E':  return { x: c, y: Math.floor((c - s) / 2) };
    case 'NW': return { x: -s, y: -s };
    case 'NE': return { x: c, y: -s };
    case 'SW': return { x: -s, y: c };
    case 'SE': return { x: c, y: c };
  }
}

/**
 * Close Blast: N×N square adjacent to the caster in the given direction.
 *
 * PHB p.272: Cardinal directions: blast centered on that edge.
 * Diagonal directions: blast placed at the adjacent corner.
 *
 * @param originX        Top-left X of the caster's space
 * @param originY        Top-left Y of the caster's space
 * @param direction      One of 8 compass directions
 * @param size           Blast size N (side length of the square)
 * @param creatureSize   1=Medium, 2=Large, etc.
 */
export function computeCloseBlast(
  originX: number,
  originY: number,
  direction: BlastDirection,
  size: number,
  creatureSize = 1,
): GridCell[] {
  const off = blastOffset(direction, size, creatureSize);
  const topX = originX + off.x;
  const topY = originY + off.y;

  const cells: GridCell[] = [];
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      cells.push({ x: topX + dx, y: topY + dy });
    }
  }
  return cells;
}

// ── Area Burst ────────────────────────────────────────────────────────────────

/**
 * Area Burst: (2N+1)×(2N+1) square centered on a target cell.
 *
 * PHB p.272: Identical geometry to Close Burst but the center is a
 * chosen target cell, not the caster. The caster is NOT excluded.
 *
 * @param targetX  Center cell X
 * @param targetY  Center cell Y
 * @param size     Burst size N (1 = 3×3, 2 = 5×5, etc.)
 */
export function computeAreaBurst(
  targetX: number,
  targetY: number,
  size: number,
): GridCell[] {
  const cells: GridCell[] = [];
  for (let dy = -size; dy <= size; dy++) {
    for (let dx = -size; dx <= size; dx++) {
      cells.push({ x: targetX + dx, y: targetY + dy });
    }
  }
  return cells;
}

// ── Range check ───────────────────────────────────────────────────────────────

/**
 * True if the nearest occupied cell of the origin creature is within
 * `range` Chebyshev squares of the target cell.
 */
export function isWithinRange(
  originX: number,
  originY: number,
  creatureSize: number,
  targetX: number,
  targetY: number,
  range: number,
): boolean {
  for (let dy = 0; dy < creatureSize; dy++) {
    for (let dx = 0; dx < creatureSize; dx++) {
      if (chebyshevDistance(originX + dx, originY + dy, targetX, targetY) <= range) {
        return true;
      }
    }
  }
  return false;
}

// ── Wall ──────────────────────────────────────────────────────────────────────

/**
 * Validate that a set of cells forms a legal 4e Wall.
 * Each cell after the first must be Chebyshev-adjacent (≤1) to some previous cell.
 * Returns null if invalid, or the validated array if valid.
 */
export function validateWall(cells: GridCell[]): GridCell[] | null {
  if (cells.length === 0) return null;
  if (cells.length === 1) return cells;

  const seen = new Set<string>();
  seen.add(`${cells[0].x},${cells[0].y}`);

  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i];
    const key = `${cell.x},${cell.y}`;
    if (seen.has(key)) return null; // duplicate

    let foundAdj = false;
    for (let j = 0; j < i; j++) {
      if (chebyshevDistance(cell.x, cell.y, cells[j].x, cells[j].y) <= 1) {
        foundAdj = true;
        break;
      }
    }
    if (!foundAdj) return null;
    seen.add(key);
  }

  return cells;
}

/**
 * Generate a straight (or diagonal) wall from start to end.
 * Follows the dominant direction, stepping one cell at a time.
 * Stops when `maxLength` is reached or the end cell is hit.
 */
export function generateStraightWall(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  maxLength: number,
): GridCell[] {
  const cells: GridCell[] = [];
  const sx = Math.sign(endX - startX);
  const sy = Math.sign(endY - startY);
  let x = startX;
  let y = startY;

  for (let i = 0; i < maxLength; i++) {
    cells.push({ x, y });
    if (x === endX && y === endY) break;
    x += sx;
    y += sy;
  }

  return cells;
}

// ── Blast direction from angle ────────────────────────────────────────────────

/**
 * Determine which of 8 compass directions is closest to the angle from
 * `origin` to `cursor`. Used to aim a Close Blast.
 */
export function blastDirectionFromCells(
  origin: GridCell,
  cursor: GridCell,
): BlastDirection {
  const dx = cursor.x - origin.x;
  const dy = cursor.y - origin.y;
  const angle = Math.atan2(dy, dx) * (180 / Math.PI); // -180 to 180

  if (angle >= -22.5 && angle < 22.5)    return 'E';
  if (angle >= 22.5  && angle < 67.5)    return 'SE';
  if (angle >= 67.5  && angle < 112.5)   return 'S';
  if (angle >= 112.5 && angle < 157.5)   return 'SW';
  if (angle >= 157.5 || angle < -157.5)  return 'W';
  if (angle >= -157.5 && angle < -112.5) return 'NW';
  if (angle >= -112.5 && angle < -67.5)  return 'N';
  return 'NE'; // -67.5 to -22.5
}
