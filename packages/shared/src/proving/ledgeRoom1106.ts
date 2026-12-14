/**
 * 0.8.353 (lane O-FLOW-UX2; OWED-0.8.351-after "O-ROUTE-UX": "No generator room makes a ledge or a banded cloud, so a real
 * delve never shows that view") — delve generator v15: one combat room with a LEDGE and a FOG BANK.
 *
 *  - The ledge: the two rows of the room's floor along one of its walls, raised `LEDGE_HEIGHT` squares
 *    (`Battlefield.elevation`). Climbing onto it costs a square more per step up (geometry.ts `entryCost`); from its top
 *    a creature stands two squares up.
 *  - The fog bank: two rows across the middle of the room that block line of sight only at the ground level
 *    (`Battlefield.fogBanks`, band 0–0). Two creatures on the floor on either side of it cannot see each other; a
 *    creature on the ledge looks over it, and a creature on the floor sees the ledge's top over it.
 *
 * Pure and seeded (its own stream, `seedFrom(seed, 'ledge')`), laid after everything else the build rolls, so nothing
 * else a v15 build lays moves with it; v14 and older builds never call it. Door mouths stay flat: no ledge square within a
 * two squares of a door's flank (a flat mouth two deep and five wide), and a room's side that would leave fewer than four ledge squares is not used.
 */
import { mulberry32, seedFrom } from './rng.js';

export const LEDGE_HEIGHT = 2;
/** The band the fog bank reaches: the ground level only (a Medium creature's whole column on the floor). */
export const FOG_BAND = { low: 0, high: 0 } as const;

export interface LedgeRoomIn {
  seed: number;
  /** The candidate rooms (the delve's combat rooms, in delve order). */
  rooms: ReadonlyArray<{ id: number; cells: readonly string[] }>;
  /** "x,y" squares on either side of every door (a door's flanks): no ledge within two squares of them. */
  doorFlanks: ReadonlySet<string>;
}

export interface LedgeRoom {
  roomId: number;
  side: 'north' | 'south' | 'west' | 'east';
  /** "x,y" → height, for `Battlefield.elevation` / the map's `elevations`. */
  elevations: Record<string, number>;
  fogBank: { cells: string[]; band: { low: number; high: number } };
}

type Side = LedgeRoom['side'];
const SIDES: Side[] = ['north', 'south', 'west', 'east'];

/** The ledge and fog bank one side of a room would get, or null when the room is too small that way or the ledge would be
 *  too short once the door mouths are kept flat. */
export function ledgeFor(room: { id: number; cells: readonly string[] }, side: Side, doorFlanks: ReadonlySet<string>): LedgeRoom | null {
  const pts = room.cells.map(k => k.split(',').map(Number) as [number, number]);
  if (!pts.length) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const vertical = side === 'north' || side === 'south';
  // `depth` runs away from the ledge's wall; `across` along it.
  const depthOf = (x: number, y: number): number => (side === 'north' ? y - minY : side === 'south' ? maxY - y : side === 'west' ? x - minX : maxX - x);
  const span = vertical ? maxY - minY + 1 : maxX - minX + 1;
  const width = vertical ? maxX - minX + 1 : maxY - minY + 1;
  // Ledge 2, a row of floor below it, the fog 2, and at least 2 rows of floor beyond: 7; and room to walk round.
  if (span < 8 || width < 5) return null;
  const nearDoor = (x: number, y: number): boolean => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (doorFlanks.has(`${x + dx},${y + dy}`)) return true;
    return false;
  };
  const fogAt = Math.floor(span / 2);
  const elevations: Record<string, number> = {};
  const fog: string[] = [];
  for (const [x, y] of pts) {
    const d = depthOf(x, y);
    if (d <= 1 && !nearDoor(x, y)) elevations[`${x},${y}`] = LEDGE_HEIGHT;
    else if (d === fogAt || d === fogAt + 1) fog.push(`${x},${y}`);
  }
  // A ledge broken into short stubs by door mouths, or a fog bank a door cuts to nothing, is not worth laying.
  if (Object.keys(elevations).length < 4 || fog.length < 4) return null;
  return { roomId: room.id, side, elevations, fogBank: { cells: fog.sort(), band: { ...FOG_BAND } } };
}

/** v15: the one ledge room of a delve (null when no combat room fits one). */
export function layLedgeRoom(i: LedgeRoomIn): LedgeRoom | null {
  const rng = mulberry32(seedFrom(i.seed, 'ledge'));
  const options: LedgeRoom[] = [];
  for (const room of i.rooms) for (const side of SIDES) {
    const l = ledgeFor(room, side, i.doorFlanks);
    if (l) options.push(l);
  }
  if (!options.length) return null;
  return options[Math.floor(rng() * options.length)];
}
