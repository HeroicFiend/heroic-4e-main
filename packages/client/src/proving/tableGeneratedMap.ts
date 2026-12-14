/**
 * Update 2 (W1-MAP): a generated dungeon for a campaign table — the "I have no map" answer that is not a blank grid.
 *
 * It is the Proving Grounds' own generator (shared `generateDungeon` → the editor's `composeDungeon`, the code every
 * delve is laid by): rooms, corridors, walls and doors from a seed, drawn with the map editor's own tiles. No
 * monsters, no traps, no treasure — the DM adds their own. Nothing here is drawn by a model or fetched from one; the
 * map's name and tag say "generated" so nobody mistakes it for a hand-made map.
 *
 * Laid the way a delve's map is: the bright wall-mass band is dropped (lit floors, wall outlines, black rock — the
 * classic crawl look that reads under fog), squeeze cracks go (they are a delve-less table's DM call, and block a
 * Medium party by default), and the fog is line of sight, because a dungeon with doors is for opening them.
 *
 * Pure but for `Date.now()` in the map's meta. Tested in tests/unit/u2-table-generated-map.test.ts.
 */
import { generateDungeon, type DungeonSetting, type DungeonSize } from '@heroic4e/shared/proving/dungeonGen.js';
import { composeDungeon, type ComposedDungeon } from '../engine/dungeonComposer.js';
import type { EditorMapData } from '../api/editorMaps.js';

export type GeneratedPlace = 'crypt' | 'keep' | 'sewer' | 'cave';

/** The places a table can ask for: the delve's four themes, each with the layout that suits it. */
export const GENERATED_PLACES: ReadonlyArray<{ id: GeneratedPlace; label: string; themeId: string; setting: DungeonSetting; blurb: string }> = [
  { id: 'crypt', label: 'Crypt', themeId: 'crypt', setting: 'building', blurb: 'Stone rooms and single doors' },
  { id: 'keep', label: 'Keep', themeId: 'keep', setting: 'manor', blurb: 'Halls, wide passages, double doors' },
  { id: 'sewer', label: 'Sewer', themeId: 'sewer', setting: 'building', blurb: 'Brick tunnels and chambers' },
  { id: 'cave', label: 'Cave', themeId: 'cave', setting: 'cave', blurb: 'Rough chambers and winding passages' },
];

export const GENERATED_SIZES: ReadonlyArray<{ id: DungeonSize; label: string }> = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' },
];

export interface GeneratedTableMap {
  data: EditorMapData;
  /** A floor square of the entrance room — where the table's view goes, and where the party is placed from. */
  entrance: { x: number; y: number } | null;
  rooms: number;
  doors: number;
}

export function generatedMapName(place: GeneratedPlace): string {
  const label = GENERATED_PLACES.find(p => p.id === place)?.label ?? 'Dungeon';
  return `${label} (generated)`;
}

export function generatedTableMap(opts: {
  seed: number;
  place: GeneratedPlace;
  size: DungeonSize;
  uid: string;
  name?: string;
}): GeneratedTableMap {
  const place = GENERATED_PLACES.find(p => p.id === opts.place) ?? GENERATED_PLACES[0];
  const plan = generateDungeon({ seed: opts.seed >>> 0, size: opts.size, setting: place.setting, layoutRev: 14 });
  const composed: ComposedDungeon = composeDungeon(plan, {
    themeId: place.themeId,
    furnish: 'sparse',
    partyLevel: 1,
    partySize: 4,
    difficulty: 'standard',
    cellSize: 64,
    allRoomsDoored: true,
  });
  const tiles: Record<string, string> = {};
  for (const [key, tile] of Object.entries(composed.tiles)) if (!tile.startsWith('wall:')) tiles[key] = tile;

  const entranceRoom = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0] ?? null;
  const first = entranceRoom?.cells[Math.floor(entranceRoom.cells.length / 2)] ?? entranceRoom?.cells[0] ?? null;
  const entrance = first ? { x: Number(first.split(',')[0]), y: Number(first.split(',')[1]) } : null;

  const now = Date.now();
  const data: EditorMapData = {
    version: 2,
    meta: {
      name: opts.name?.trim() || generatedMapName(place.id),
      createdBy: opts.uid,
      createdAt: now,
      updatedAt: now,
      visibility: 'shared',
      sharedWith: [],
      tags: ['Generated'],
    },
    grid: { width: composed.gridWidth, height: composed.gridHeight, cellSize: 64, feetPerSquare: 5, showGrid: true },
    tiles,
    walls: JSON.parse(JSON.stringify(composed.walls)),
    // A trapped door is the DM's to add: the generator's own are left out, as they are in a delve.
    doors: (JSON.parse(JSON.stringify(composed.doors)) as ComposedDungeon['doors'])
      .map(({ isTrapped: _t, trapName: _n, trapNote: _o, ...door }) => door),
    objects: [],
    lights: [],
    effects: [],
    labels: JSON.parse(JSON.stringify(composed.labels)),
    terrainMarkers: JSON.parse(JSON.stringify(composed.terrainMarkers.filter(m => m.type !== 'squeeze'))),
    traps: [],
    elevations: {},
    tokens: [],
    fog: { mode: 'lineOfSight', revealedCells: [], exploredCells: [] },
    layers: [],
    lighting: { ambientColor: 0xffffff, ambientIntensity: 1 },
    smoothDiagonals: composed.smoothDiagonals,
  };
  return { data, entrance, rooms: plan.rooms.length, doors: data.doors.length };
}
