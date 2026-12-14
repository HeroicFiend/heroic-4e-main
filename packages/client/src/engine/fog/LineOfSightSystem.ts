import { Raycaster } from '../lighting/Raycaster.js';
import type { WallSegment, DoorSegment } from '../types.js';

// Minimal token shape needed for LoS computation.
// Full Token type lives in Phase 8 (VTT); this stub covers what we need.
export interface TokenVision {
  id: string;
  /** World-pixel X of token center */
  x: number;
  /** World-pixel Y of token center */
  y: number;
  /** Whether this token is player-controlled (contributes to shared vision) */
  isPlayerControlled: boolean;
  /** Vision radius in grid cells (0 = blind) */
  visionRange: number;
}

/**
 * Blocking terrain markers become opaque cell-edge segments for the
 * raycaster — a pillar of blocking terrain cuts line of sight exactly like
 * a wall (deferred item closed 2026-08-04). Synthetic ids are namespaced so
 * nothing mistakes them for authored walls.
 */
export function blockingTerrainWalls(
  markers: ReadonlyArray<{ cell: string; type: string }>,
  cellSize: number,
): WallSegment[] {
  const out: WallSegment[] = [];
  for (const m of markers) {
    if (m.type !== 'blocking') continue;
    const [cx, cy] = m.cell.split(',').map(Number);
    if (Number.isNaN(cx) || Number.isNaN(cy)) continue;
    const x = cx * cellSize, y = cy * cellSize, id = `terrain-block:${m.cell}`;
    out.push(
      { id: `${id}:n`, x1: x, y1: y, x2: x + cellSize, y2: y, type: 'terrain' },
      { id: `${id}:s`, x1: x, y1: y + cellSize, x2: x + cellSize, y2: y + cellSize, type: 'terrain' },
      { id: `${id}:w`, x1: x, y1: y, x2: x, y2: y + cellSize, type: 'terrain' },
      { id: `${id}:e`, x1: x + cellSize, y1: y, x2: x + cellSize, y2: y + cellSize, type: 'terrain' },
    );
  }
  return out;
}

// ── Private helpers ───────────────────────────────────────────────────────────

function pointInPolygon(
  px: number,
  py: number,
  polygon: { x: number; y: number }[],
): boolean {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonToCells(
  polygon: { x: number; y: number }[],
  cellSize: number,
  gridWidth: number,
  gridHeight: number,
): Set<string> {
  const cells = new Set<string>();
  if (polygon.length === 0) return cells;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const cellMinX = Math.max(0, Math.floor(minX / cellSize));
  const cellMinY = Math.max(0, Math.floor(minY / cellSize));
  const cellMaxX = Math.min(gridWidth - 1, Math.floor(maxX / cellSize));
  const cellMaxY = Math.min(gridHeight - 1, Math.floor(maxY / cellSize));

  // A cell counts as visible if its center OR any inset corner sample is
  // inside the polygon. Center-only produced checkerboard edges at the
  // vision boundary ("weird map line of sight showing and not showing") —
  // cells half-covered by sight read as random holes. The 30% inset keeps
  // samples well away from cell edges, so a polygon hugging a wall face
  // still excludes the cell BEHIND the wall (its samples sit past the
  // wall line, outside the polygon).
  const inset = cellSize * 0.30;
  for (let cy = cellMinY; cy <= cellMaxY; cy++) {
    for (let cx = cellMinX; cx <= cellMaxX; cx++) {
      const x0 = cx * cellSize, y0 = cy * cellSize;
      const midX = x0 + cellSize / 2, midY = y0 + cellSize / 2;
      if (
        pointInPolygon(midX, midY, polygon)
        || pointInPolygon(x0 + inset, y0 + inset, polygon)
        || pointInPolygon(x0 + cellSize - inset, y0 + inset, polygon)
        || pointInPolygon(x0 + inset, y0 + cellSize - inset, polygon)
        || pointInPolygon(x0 + cellSize - inset, y0 + cellSize - inset, polygon)
      ) {
        cells.add(`${cx},${cy}`);
      }
    }
  }

  return cells;
}

// ── LineOfSightSystem ─────────────────────────────────────────────────────────

export class LineOfSightSystem {
  private cellSize: number;
  private gridWidth: number;
  private gridHeight: number;

  constructor(
    cellSize: number,
    gridWidth: number,
    gridHeight: number,
  ) {
    this.cellSize = cellSize;
    this.gridWidth = gridWidth;
    this.gridHeight = gridHeight;
  }

  /**
   * Compute the union of all player-controlled tokens' visibility polygons.
   * Returns the set of currently visible cell keys ("x,y").
   */
  computeVisibility(
    tokens: TokenVision[],
    walls: WallSegment[],
    doors: DoorSegment[],
  ): Set<string> {
    const visible = new Set<string>();

    // Build set of open-door wall IDs so Raycaster skips them
    const openDoorWallIds = new Set<string>(
      doors.filter(d => d.state === 'open').map(d => d.wallId),
    );

    for (const token of tokens) {
      if (!token.isPlayerControlled) continue;
      if (token.visionRange <= 0) continue;

      const radiusPx = token.visionRange * this.cellSize;
      const result = Raycaster.cast(token.x, token.y, radiusPx, walls, openDoorWallIds);
      const tokenCells = polygonToCells(result.vertices, this.cellSize, this.gridWidth, this.gridHeight);

      for (const cell of tokenCells) {
        visible.add(cell);
      }
    }

    return visible;
  }

  /**
   * Merge currently visible cells into the explored set (permanent fog memory).
   * Call after computeVisibility() each time tokens move.
   */
  updateExplored(exploredCells: Set<string>, currentlyVisible: Set<string>): void {
    for (const cell of currentlyVisible) {
      exploredCells.add(cell);
    }
  }

  /** Update grid dimensions if the map is resized. */
  setGridSize(width: number, height: number): void {
    this.gridWidth = width;
    this.gridHeight = height;
  }
}
