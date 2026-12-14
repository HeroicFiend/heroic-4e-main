/**
 * Universal VTT (.dd2vtt / .uvtt) map export.
 *
 * The de-facto interchange format for battle maps (DungeonDraft lineage).
 * Importers exist for Foundry (Universal Battlemap Importer), Arkenforge,
 * and others — walls, doors, and lights come across as real VTT entities,
 * not just pixels.
 *
 * Coordinates are in GRID units (cells, floats). The map image is embedded
 * as base64 PNG.
 */
import type { WallSegment, DoorSegment, LightSource } from '../engine/types.js';

export interface UvttInput {
  gridWidth: number;
  gridHeight: number;
  cellSize: number;
  walls: WallSegment[];
  doors: DoorSegment[];
  lights: LightSource[];
  /** Raw base64 image (no data: prefix). */
  imageBase64: string;
  /** Pixels per grid square of the EMBEDDED IMAGE. Must match how the image
   *  was rendered; wall/door/light coordinates are grid-unit and unaffected.
   *  Defaults to cellSize (legacy behavior). */
  pixelsPerGrid?: number;
}

interface UvttPoint { x: number; y: number }

export interface UvttDocument {
  format: number;
  resolution: {
    map_origin: UvttPoint;
    map_size: UvttPoint;
    pixels_per_grid: number;
  };
  line_of_sight: UvttPoint[][];
  portals: Array<{
    position: UvttPoint;
    bounds: UvttPoint[];
    rotation: number;
    closed: boolean;
    freestanding: boolean;
  }>;
  lights: Array<{
    position: UvttPoint;
    range: number;
    intensity: number;
    color: string;
    shadows: boolean;
  }>;
  environment: { baked_lighting: boolean; ambient_light: string };
  image: string;
}

/** Wall types that block line of sight (ethereal is see-through, terrain is decor). */
const LOS_WALL_TYPES = new Set(['normal', 'invisible']);

export function buildUvtt(input: UvttInput): UvttDocument {
  const cs = input.cellSize;
  const toGrid = (v: number): number => Math.round((v / cs) * 1000) / 1000;

  const line_of_sight: UvttPoint[][] = input.walls
    .filter((w) => LOS_WALL_TYPES.has(w.type))
    .map((w) => [
      { x: toGrid(w.x1), y: toGrid(w.y1) },
      { x: toGrid(w.x2), y: toGrid(w.y2) },
    ]);

  const portals: UvttDocument['portals'] = [];
  for (const door of input.doors) {
    const wall = input.walls.find((w) => w.id === door.wallId);
    if (!wall) continue;
    const t = door.position;
    const px = wall.x1 + (wall.x2 - wall.x1) * t;
    const py = wall.y1 + (wall.y2 - wall.y1) * t;
    const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
    const nx = (wall.x2 - wall.x1) / len;
    const ny = (wall.y2 - wall.y1) / len;
    // Matches the renderer's door gap width (a double door, 0.8.317, is two squares wide).
    const half = cs * (0.5 * Math.max(1, door.span ?? 1) - 0.1);
    portals.push({
      position: { x: toGrid(px), y: toGrid(py) },
      bounds: [
        { x: toGrid(px - nx * half), y: toGrid(py - ny * half) },
        { x: toGrid(px + nx * half), y: toGrid(py + ny * half) },
      ],
      rotation: Math.atan2(ny, nx),
      closed: door.state === 'closed',
      freestanding: false,
    });
  }

  const lights: UvttDocument['lights'] = input.lights.map((l) => ({
    position: { x: toGrid(l.x), y: toGrid(l.y) },
    range: l.radius, // already in grid cells
    intensity: l.intensity,
    color: `ff${l.color.toString(16).padStart(6, '0')}`,
    shadows: true,
  }));

  return {
    format: 0.3,
    resolution: {
      map_origin: { x: 0, y: 0 },
      map_size: { x: input.gridWidth, y: input.gridHeight },
      pixels_per_grid: input.pixelsPerGrid ?? cs,
    },
    line_of_sight,
    portals,
    lights,
    environment: { baked_lighting: false, ambient_light: 'ffffffff' },
    image: input.imageBase64,
  };
}
