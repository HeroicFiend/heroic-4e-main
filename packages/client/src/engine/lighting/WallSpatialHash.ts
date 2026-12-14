import type { WallSegment } from '../types.js';

/**
 * Spatial hash for fast wall queries around a point.
 * Divides the world into buckets of `bucketSize` pixels.
 * Walls are inserted into every bucket they overlap.
 */
export class WallSpatialHash {
  private readonly bucketSize: number;
  private cells = new Map<string, Set<WallSegment>>();

  constructor(bucketSize = 256) {
    this.bucketSize = bucketSize;
  }

  clear(): void {
    this.cells.clear();
  }

  rebuild(walls: WallSegment[]): void {
    this.cells.clear();
    for (const wall of walls) {
      this.insert(wall);
    }
  }

  private insert(wall: WallSegment): void {
    const bs = this.bucketSize;
    const minX = Math.floor(Math.min(wall.x1, wall.x2) / bs);
    const maxX = Math.floor(Math.max(wall.x1, wall.x2) / bs);
    const minY = Math.floor(Math.min(wall.y1, wall.y2) / bs);
    const maxY = Math.floor(Math.max(wall.y1, wall.y2) / bs);

    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        const key = `${bx},${by}`;
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = new Set();
          this.cells.set(key, bucket);
        }
        bucket.add(wall);
      }
    }
  }

  /**
   * Return all walls that might be within `radius` pixels of (cx, cy).
   * May include walls slightly outside the radius (bucket boundary overshoot).
   */
  query(cx: number, cy: number, radius: number): WallSegment[] {
    const bs = this.bucketSize;
    const minX = Math.floor((cx - radius) / bs);
    const maxX = Math.floor((cx + radius) / bs);
    const minY = Math.floor((cy - radius) / bs);
    const maxY = Math.floor((cy + radius) / bs);

    const result = new Set<WallSegment>();
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        const bucket = this.cells.get(`${bx},${by}`);
        if (bucket) bucket.forEach(w => result.add(w));
      }
    }
    return Array.from(result);
  }
}
