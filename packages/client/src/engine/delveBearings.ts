/**
 * The entrance bearings of a delve — the ground a hero has its bearings on the
 * moment the run starts.
 *
 * 1K4AM2oxMO67L0ylrLUN: "I see the room names and terrain features
 * but not monsters … I saw room outlines but not contents/monsters. This was
 * during exploration." The fog itself was never translucent — unexplored ground
 * in a delve is painted solid black — but the start stamped a flood fill of
 * EXPLORED cells around the spawn that walked straight through walls and closed
 * doors: eight steps in every direction over any painted floor tile. Explored
 * ground is drawn as remembered map (dimmed, creatures hidden), so rooms the
 * party had never opened showed their outline, their terrain markings and, for a
 * host, their name — which is exactly what a user reported.
 *
 * The bearings are the same idea, told honestly: the squares a creature standing
 * at the entrance could actually walk to, bounded by the dungeon's own walls and
 * by every door that is still shut. It reuses `reachableFrom` — the flood the
 * bounded drag already trusts (0.8.306) — so "what I can see at the start" and
 * "where the drag will let me put my hero" answer to one rule.
 */
import { reachableFrom } from './dragReach.js';
import type { MeasureOpts } from './measurePath.js';

export interface BearingsCell { x: number; y: number }

export interface BearingsInput {
  /** The hero's starting square. */
  spawn: BearingsCell;
  width: number;
  height: number;
  /** The painted dungeon floor, keyed `x,y` — a square with no tile is off the map. */
  tiles: Record<string, string>;
  walls: MeasureOpts['walls'];
  doors: MeasureOpts['doors'];
  cellSize: number;
  /** Squares the party has not met yet (monsters, wards): never part of the bearings. */
  occupied?: Iterable<string>;
  /** How far the bearings reach, in squares. */
  radius?: number;
}

const key = (x: number, y: number): string => `${x},${y}`;

/**
 * The squares that start explored. Always includes the spawn; never includes a
 * square on the far side of a wall or a closed door, a square with no floor
 * under it, or a square something is standing in.
 */
export function bearingsFrom(input: BearingsInput): Set<string> {
  const { spawn, width, height, tiles, cellSize } = input;
  const radius = input.radius ?? 8;
  const spawnKey = key(spawn.x, spawn.y);
  if (!tiles[spawnKey]) return new Set();

  const occupied = new Set(input.occupied ?? []);
  const blocked = new Set<string>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = key(x, y);
      const tile = tiles[k];
      if (!tile || tile.startsWith('wall:') || occupied.has(k)) blocked.add(k);
    }
  }
  blocked.delete(spawnKey);

  const field = reachableFrom(spawn, {
    width, height,
    blocked,
    difficult: new Set<string>(),
    diag15: false,
    walls: input.walls,
    doors: input.doors,
    cellSize,
  }, radius);

  const out = new Set<string>();
  for (const k of field.cells) {
    if (!tiles[k] || occupied.has(k)) continue;
    out.add(k);
  }
  out.add(spawnKey);
  return out;
}
