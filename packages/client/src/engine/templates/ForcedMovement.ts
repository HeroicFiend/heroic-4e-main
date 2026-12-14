/**
 * 4e Forced Movement Math
 *
 * Rules (PHB p.284-286):
 *   Push X  — target moves X squares directly AWAY from the source.
 *             Each step must increase Chebyshev distance from source.
 *   Pull X  — target moves X squares directly TOWARD the source.
 *             Each step must decrease Chebyshev distance from source.
 *   Slide X — target moves X squares in any direction (no restriction).
 *
 *   All forced movement:
 *   - Cannot enter blocking terrain or pass through solid walls.
 *   - Cannot end movement in an occupied square.
 *   - Can pass through occupied squares (not end there).
 */

import { chebyshevDistance } from './AreaTemplates.js';
import type { GridCell } from './AreaTemplates.js';

export type ForcedMovementType = 'push' | 'pull' | 'slide';

export interface ForcedMovementParams {
  type: ForcedMovementType;
  /** Top-left cell of the token being moved */
  targetX: number;
  targetY: number;
  /** Size of the token being moved (1 = Medium, 2 = Large, etc.) */
  targetSize: number;
  /** Any cell of the source creature (attacker position) */
  sourceX: number;
  sourceY: number;
  /** Number of squares of forced movement */
  distance: number;
  /** Cells the token cannot enter (walls, blocking terrain) */
  blockedCells: ReadonlySet<string>;
  /** Cells occupied by OTHER tokens (cannot end here, but can pass through) */
  occupiedCells: ReadonlySet<string>;
}

// ── Push / Pull (directional) ─────────────────────────────────────────────────

/**
 * Compute all valid destination cells for push or pull.
 *
 * Uses depth-first search: each step must change Chebyshev distance
 * from the source by the required direction (+1 for push, -1 for pull).
 * Returns the unique set of cells the token could legally end on.
 */
function computeDirectionalDestinations(
  startX: number,
  startY: number,
  sourceX: number,
  sourceY: number,
  distance: number,
  isPush: boolean,
  blockedCells: ReadonlySet<string>,
  occupiedCells: ReadonlySet<string>,
): GridCell[] {
  const results = new Map<string, GridCell>();

  function walk(x: number, y: number, remaining: number, visited: Set<string>): void {
    if (remaining === 0) {
      const key = `${x},${y}`;
      if (!occupiedCells.has(key) && !results.has(key)) {
        results.set(key, { x, y });
      }
      return;
    }

    const currentDist = chebyshevDistance(x, y, sourceX, sourceY);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;

        if (blockedCells.has(key)) continue;
        if (visited.has(key)) continue;

        const newDist = chebyshevDistance(nx, ny, sourceX, sourceY);
        if (isPush  && newDist <= currentDist) continue; // must move away
        if (!isPush && newDist >= currentDist) continue; // must move toward

        visited.add(key);
        walk(nx, ny, remaining - 1, visited);
        visited.delete(key);
      }
    }
  }

  const startKey = `${startX},${startY}`;
  walk(startX, startY, distance, new Set([startKey]));

  return Array.from(results.values());
}

// ── Slide (BFS flood-fill) ────────────────────────────────────────────────────

function computeSlideDestinations(
  startX: number,
  startY: number,
  distance: number,
  blockedCells: ReadonlySet<string>,
  occupiedCells: ReadonlySet<string>,
): GridCell[] {
  const destinations: GridCell[] = [];
  const visited = new Set<string>();
  const startKey = `${startX},${startY}`;
  visited.add(startKey);

  type Entry = { x: number; y: number; steps: number };
  const queue: Entry[] = [{ x: startX, y: startY, steps: 0 }];

  while (queue.length > 0) {
    const { x, y, steps } = queue.shift()!;

    if (steps > 0 && !occupiedCells.has(`${x},${y}`)) {
      destinations.push({ x, y });
    }

    if (steps >= distance) continue;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;
        if (blockedCells.has(key) || visited.has(key)) continue;
        visited.add(key);
        queue.push({ x: nx, y: ny, steps: steps + 1 });
      }
    }
  }

  return destinations;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Compute all cells the target token could legally end on after
 * the specified forced movement.
 */
export function computeForcedMovementDestinations(
  params: ForcedMovementParams,
): GridCell[] {
  const {
    type, targetX, targetY, sourceX, sourceY,
    distance, blockedCells, occupiedCells,
  } = params;

  if (type === 'slide') {
    return computeSlideDestinations(
      targetX, targetY, distance, blockedCells, occupiedCells,
    );
  }

  return computeDirectionalDestinations(
    targetX, targetY,
    sourceX, sourceY,
    distance,
    type === 'push',
    blockedCells,
    occupiedCells,
  );
}
