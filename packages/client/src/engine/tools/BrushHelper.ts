import type { MapEditorEngine } from '../MapEditorEngine.js';

export class BrushHelper {
  /** Valid brush sizes the user can cycle through. */
  static readonly SIZES = [1, 2, 3, 5] as const;

  /**
   * Get all grid cells affected by a brush centered at `center`.
   * Results are clamped to grid boundaries.
   */
  static getCells(
    center: { x: number; y: number },
    brushSize: number,
    engine: MapEditorEngine,
  ): Array<{ x: number; y: number }> {
    const cells: Array<{ x: number; y: number }> = [];
    for (const [dx, dy] of BrushHelper.getOffsets(brushSize)) {
      const x = center.x + dx;
      const y = center.y + dy;
      if (x >= 0 && x < engine.gridWidth && y >= 0 && y < engine.gridHeight) {
        cells.push({ x, y });
      }
    }
    return cells;
  }

  /**
   * Get [dx, dy] offset tuples for a given brush size.
   *
   * | Size | Shape          | Count |
   * |------|----------------|-------|
   * |  1   | Single cell    |  1    |
   * |  2   | Diamond        |  5    |
   * |  3   | 3×3 square     |  9    |
   * |  5   | Large diamond  | 13    |
   */
  static getOffsets(brushSize: number): Array<[number, number]> {
    switch (brushSize) {
      case 1:
        return [[0, 0]];

      case 2:
        // Center + 4 cardinal neighbours
        return [
          [ 0,  0],
          [-1,  0], [1,  0],
          [ 0, -1], [0,  1],
        ];

      case 3:
        return [
          [-1, -1], [0, -1], [1, -1],
          [-1,  0], [0,  0], [1,  0],
          [-1,  1], [0,  1], [1,  1],
        ];

      case 5:
        // Manhattan distance ≤ 2
        return [
                              [0, -2],
                   [-1, -1], [0, -1], [1, -1],
          [-2, 0], [-1,  0], [0,  0], [1,  0], [2, 0],
                   [-1,  1], [0,  1], [1,  1],
                              [0,  2],
        ];

      default:
        return [[0, 0]];
    }
  }

  /**
   * Organic brush footprint (Map Diagonals ticket: "paint blobby cave
   * shapes"): a round core with a probabilistic edge ring, so strokes
   * lay down coastline instead of rectangles. `jitter: false` returns
   * the deterministic core+ring (hover preview must not flicker);
   * `jitter: true` randomizes the ring per call — every dab differs,
   * which is what makes overlapping strokes read as natural rock.
   * Pairs with Smooth Diagonals, which chamfers/roughens the result.
   */
  static getOrganicCells(
    center: { x: number; y: number },
    brushSize: number,
    engine: MapEditorEngine,
    jitter: boolean,
  ): Array<{ x: number; y: number }> {
    const radius = ({ 1: 1.2, 2: 1.9, 3: 2.7, 5: 3.8 } as Record<number, number>)[brushSize] ?? 1.2;
    const cells: Array<{ x: number; y: number }> = [];
    const r = Math.ceil(radius);
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        const x = center.x + dx, y = center.y + dy;
        if (x < 0 || x >= engine.gridWidth || y < 0 || y >= engine.gridHeight) continue;
        const d = Math.hypot(dx, dy);
        if (d <= radius - 0.9) { cells.push({ x, y }); continue; }   // solid core
        if (d <= radius + 0.15) {
          if (!jitter || Math.random() < 0.55) cells.push({ x, y }); // ragged ring
        }
      }
    }
    return cells;
  }

  /** Next larger size, clamped to max. */
  static nextSize(current: number): number {
    const idx = BrushHelper.SIZES.indexOf(current as 1 | 2 | 3 | 5);
    return BrushHelper.SIZES[Math.min(idx + 1, BrushHelper.SIZES.length - 1)];
  }

  /** Next smaller size, clamped to min. */
  static prevSize(current: number): number {
    const idx = BrushHelper.SIZES.indexOf(current as 1 | 2 | 3 | 5);
    return BrushHelper.SIZES[Math.max(idx - 1, 0)];
  }
}
