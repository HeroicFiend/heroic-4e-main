/**
 * Map themes for smart auto-dressing.
 *
 * A theme bundles a floor material, a textured wall band, a display palette,
 * and curated prop pools organized by COMPOSITION ROLE — following battle-map
 * design practice (cluster detail big→medium→small, biggest at the focal
 * point; randomized rotation/scale for organic clutter):
 *
 *   centerpiece — the room's focal feature (sarcophagus, great table, pool)
 *   perimeter   — furniture hugging the walls (tombstones, barrels, shelves)
 *   corner      — corner fixtures (braziers, candles)
 *   clutter     — small organic scatter (bones, rubble, ferns) with rotation
 *                 and scale jitter
 *
 * The floors, wall bands and prop pools name DnDungeon files, so they live in
 * src/data/site-art/themeArt.ts (left out of the public copy; the stub gives
 * plain floors and no props). Every category / match pair there is verified
 * against assetFiles.ts by unit tests, and wall textures are verified on disk.
 * Keep in sync when the asset library is regenerated.
 */
import type { WallType } from '../engine/types.js';
import { OBJECT_CATEGORY_FILES } from './assetFiles.js';
import { OBJECT_CATEGORIES } from './assetManifest.js';
import { THEME_ART } from '@site-art/themeArt.js';

/** Category id → on-disk path (e.g. "furniture-grave" → "objects/furniture/furniture-grave"). */
const CATEGORY_PATH: Record<string, string> = Object.fromEntries(
  OBJECT_CATEGORIES.map((c) => [c.id, c.path]),
);

/** How much furniture a DM wants — 4e combat needs open movement lanes. */
export type FurnishLevel = 'empty' | 'sparse' | 'full';

export type PropRole = 'centerpiece' | 'perimeter' | 'corner' | 'clutter';

/** One curated prop pool entry. */
export interface ThemePropEntry {
  /** Key in OBJECT_CATEGORY_FILES. */
  category: string;
  /** Optional filename filter within the category (curates the pool). */
  match?: RegExp;
  /** Relative selection weight. */
  weight: number;
  /** Square footprint in grid cells [min, max], inclusive. */
  sizeCells: [number, number];
}

/** Display palette for a theme-deck card (hex ints, PixiJS-friendly). */
export interface ThemePalette {
  floor: number;
  wall: number;
  accent: number;
}

export interface MapTheme {
  id: string;
  label: string;
  description: string;
  /** Primary floor tile key (uses the `custom:` convention). */
  floor: string;
  /** Same-family floor variants blended in for subtle break-up. */
  floorVariants: string[];
  /**
   * Tileable wall-band texture (filename in assets .../walls/).
   * Omit for open-air themes — no band is painted.
   */
  wallTexture?: string;
  /** Open-air theme: no wall band AND no wall segments (outdoor clearings). */
  openAir?: boolean;
  /** WallSegment type for the room perimeter. */
  wallType: WallType;
  palette: ThemePalette;
  roles: Record<PropRole, ThemePropEntry[]>;
  /** Optional underlay drawn beneath the centerpiece (rugs under tables). */
  centerpieceUnderlay?: ThemePropEntry[];
}

/**
 * The art half of a theme, from `@site-art/themeArt` (the real file names DnDungeon files and is left out of the
 * public copy; the stub gives plain floors, a plain band, and no props).
 */
export type ThemeArt = Pick<MapTheme, 'floor' | 'floorVariants' | 'wallTexture' | 'roles' | 'centerpieceUnderlay'>;

/** The public half of a theme; its art half comes from THEME_ART. */
type ThemeBase = Pick<MapTheme, 'id' | 'label' | 'description' | 'openAir' | 'wallType' | 'palette'>;

const THEME_BASES: ThemeBase[] = [
  {
    id: 'crypt',
    label: 'Crypt',
    description: 'Cold stone, graves, and the debris of the long-forgotten dead.',
    wallType: 'normal',
    palette: { floor: 0x565049, wall: 0x2b2822, accent: 0xc97b2e },
  },
  {
    id: 'cave',
    label: 'Cave',
    description: 'Raw rock, roots, and still pools deep underground.',
    wallType: 'normal',
    palette: { floor: 0x4c453c, wall: 0x33302a, accent: 0x6fa8b8 },
  },
  {
    id: 'tavern',
    label: 'Tavern',
    description: 'Warm planks, crowded tables, and the clutter of a busy hall.',
    wallType: 'normal',
    palette: { floor: 0x6b4f33, wall: 0x3d2d1e, accent: 0xe0b45c },
  },
  {
    id: 'keep',
    label: 'Keep',
    description: 'Dressed stone halls, armor displays, and the lord’s war table.',
    wallType: 'normal',
    palette: { floor: 0x5d5c58, wall: 0x343330, accent: 0x8f2f2b },
  },
  {
    id: 'forest-camp',
    label: 'Forest Camp',
    description: 'A clearing in the wilds — tents, a campfire, and travel gear.',
    openAir: true,
    wallType: 'normal',
    palette: { floor: 0x4a5a38, wall: 0x26301e, accent: 0xd98f4b },
  },
  {
    id: 'sewer',
    label: 'Sewer',
    description: 'Wet brick, grates, and whatever the city flushed away.',
    wallType: 'normal',
    palette: { floor: 0x49523f, wall: 0x272d23, accent: 0x7d9950 },
  },
];

/** One theme from its public half and its art half, fields in the order the themes were always written in. */
function withArt(base: ThemeBase, art: ThemeArt): MapTheme {
  return {
    id: base.id,
    label: base.label,
    description: base.description,
    floor: art.floor,
    floorVariants: art.floorVariants,
    ...(art.wallTexture !== undefined ? { wallTexture: art.wallTexture } : {}),
    ...(base.openAir ? { openAir: true } : {}),
    wallType: base.wallType,
    palette: base.palette,
    ...(art.centerpieceUnderlay ? { centerpieceUnderlay: art.centerpieceUnderlay } : {}),
    roles: art.roles,
  };
}

export const THEMES: MapTheme[] = THEME_BASES.map((b) => withArt(b, THEME_ART[b.id]));

export function getTheme(id: string): MapTheme | undefined {
  return THEMES.find((t) => t.id === id);
}

/** Small deterministic PRNG (mulberry32) so dressing is reproducible per seed. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Non-colorable filenames for an entry's pool (category filtered by match).
 * Colorable variants live in a separate `colorable/` subdirectory and need
 * per-asset recoloring, so auto-dressing skips them.
 */
export function entryFiles(entry: ThemePropEntry): string[] {
  const cat = OBJECT_CATEGORY_FILES[entry.category];
  if (!cat || !CATEGORY_PATH[entry.category]) return [];
  return entry.match ? cat.files.filter((f) => entry.match!.test(f)) : cat.files;
}

/**
 * Pick one asset from a role's pools: weighted entry choice, then a uniform
 * file choice within the entry. Returns null if every pool is empty.
 */
export function pickProp(
  entries: ThemePropEntry[],
  rng: () => number,
): { assetPath: string; sizeCells: number; category: string } | null {
  const pools = entries
    .map((e) => ({ entry: e, files: entryFiles(e) }))
    .filter((p) => p.files.length > 0);
  if (pools.length === 0) return null;

  const totalWeight = pools.reduce((sum, p) => sum + p.entry.weight, 0);
  let roll = rng() * totalWeight;
  let picked = pools[pools.length - 1];
  for (const p of pools) {
    roll -= p.entry.weight;
    if (roll <= 0) { picked = p; break; }
  }

  const file = picked.files[Math.floor(rng() * picked.files.length)];
  const [minS, maxS] = picked.entry.sizeCells;
  const sizeCells = minS + Math.floor(rng() * (maxS - minS + 1));
  return {
    assetPath: `${CATEGORY_PATH[picked.entry.category]}/${file}`,
    sizeCells,
    category: picked.entry.category,
  };
}
