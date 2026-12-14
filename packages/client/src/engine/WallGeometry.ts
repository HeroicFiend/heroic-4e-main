import type { WallSegment, DoorSegment } from './types.js';

/** Snap a world coordinate to the nearest grid intersection */
export function snapToIntersection(worldCoord: number, cellSize: number): number {
  return Math.round(worldCoord / cellSize) * cellSize;
}

/** Get the length of a wall segment in world pixels */
export function wallLength(wall: WallSegment): number {
  const dx = wall.x2 - wall.x1;
  const dy = wall.y2 - wall.y1;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Get a point along a wall at parameter t (0 = start, 1 = end) */
export function wallPointAt(wall: WallSegment, t: number): { x: number; y: number } {
  return {
    x: wall.x1 + (wall.x2 - wall.x1) * t,
    y: wall.y1 + (wall.y2 - wall.y1) * t,
  };
}

/** Get the world position of a door on its wall */
export function doorWorldPosition(
  door: DoorSegment,
  walls: WallSegment[],
): { x: number; y: number } | null {
  const wall = walls.find(w => w.id === door.wallId);
  if (!wall) return null;
  return wallPointAt(wall, door.position);
}

/** Get the angle of a wall segment in radians */
export function wallAngle(wall: WallSegment): number {
  return Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
}

/**
 * Find the nearest wall to a world point, within maxDistance.
 * Returns the wall and the parameter t along it (0-1).
 */
export function findNearestWall(
  worldX: number,
  worldY: number,
  walls: WallSegment[],
  maxDistance: number,
): { wall: WallSegment; t: number; distance: number } | null {
  let best: { wall: WallSegment; t: number; distance: number } | null = null;

  for (const wall of walls) {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;

    let t = ((worldX - wall.x1) * dx + (worldY - wall.y1) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));

    const projX = wall.x1 + t * dx;
    const projY = wall.y1 + t * dy;
    const dist = Math.sqrt((worldX - projX) ** 2 + (worldY - projY) ** 2);

    if (dist <= maxDistance && (!best || dist < best.distance)) {
      best = { wall, t, distance: dist };
    }
  }

  return best;
}

/**
 * Find the nearest wall endpoint to a world point, within maxDistance.
 * Returns the wall, which endpoint ('start' or 'end'), and distance.
 */
export function findNearestEndpoint(
  worldX: number,
  worldY: number,
  walls: WallSegment[],
  maxDistance: number,
): { wall: WallSegment; endpoint: 'start' | 'end'; distance: number } | null {
  let best: { wall: WallSegment; endpoint: 'start' | 'end'; distance: number } | null = null;

  for (const wall of walls) {
    const d1 = Math.sqrt((worldX - wall.x1) ** 2 + (worldY - wall.y1) ** 2);
    const d2 = Math.sqrt((worldX - wall.x2) ** 2 + (worldY - wall.y2) ** 2);

    if (d1 <= maxDistance && (!best || d1 < best.distance)) {
      best = { wall, endpoint: 'start', distance: d1 };
    }
    if (d2 <= maxDistance && (!best || d2 < best.distance)) {
      best = { wall, endpoint: 'end', distance: d2 };
    }
  }

  return best;
}

/**
 * Split a wall at parameter t (0-1), creating two new wall segments.
 * Returns the two new segments (the original should be removed).
 */
export function splitWall(
  wall: WallSegment,
  t: number,
): [WallSegment, WallSegment] {
  const midPoint = wallPointAt(wall, t);
  return [
    {
      id: crypto.randomUUID(),
      x1: wall.x1,
      y1: wall.y1,
      x2: midPoint.x,
      y2: midPoint.y,
      type: wall.type,
    },
    {
      id: crypto.randomUUID(),
      x1: midPoint.x,
      y1: midPoint.y,
      x2: wall.x2,
      y2: wall.y2,
      type: wall.type,
    },
  ];
}
