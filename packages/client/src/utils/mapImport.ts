/**
 * VTT direct map import — the pure half.
 *
 * The Map Editor has always been the import door (images, Universal VTT,
 * native exports); DMs standing in the VTT with a map file in hand found
 * no door at all (2026-08-08). This module holds everything the
 * VTT import flow needs that doesn't touch the DOM, Pixi, or Firestore:
 * file classification, name/grid suggestion, and building the
 * store-shaped literal that `serializeMapState` turns into a saveable
 * `EditorMapData`. The page layer owns file reading, compression,
 * Firestore writes, and session share/load.
 *
 * Kept pure so `npm run test:unit` can exercise it without a browser.
 */
import type { WallSegment, DoorSegment, LightSource, MapToken } from '../engine/types.js';
import { UVTT_EXTENSIONS, isUvttPayload } from '../engine/importers/UvttImporter.js';

/** A Heroic4e map export: the save-format JSON (version + meta + grid).
 *  Shared sniff — the Map Editor's drop handler uses the same test. */
export function isNativeMapPayload(json: unknown): json is Record<string, unknown> {
  return !!json && typeof json === 'object'
    && 'meta' in json && 'grid' in json && 'tiles' in json;
}

/** What kind of map payload is this parsed JSON? */
export function classifyMapJson(json: unknown): 'native' | 'uvtt' | 'unknown' {
  if (isNativeMapPayload(json)) return 'native';
  if (isUvttPayload(json)) return 'uvtt';
  return 'unknown';
}

/** Does this file name look like a JSON-family map file (vs an image)? */
export function isMapJsonFileName(name: string): boolean {
  return UVTT_EXTENSIONS.test(name) || /\.json$/i.test(name);
}

/** Everything the import file input / drop zone should accept. */
export const MAP_IMPORT_ACCEPT = 'image/*,.uvtt,.dd2vtt,.df2vtt,.json,.zip';

/** What the confirm dialog shows before anything is saved. */
export interface MapImportPreview {
  kind: 'image' | 'uvtt' | 'native' | 'roll20';
  name: string;
  backgroundDataUrl: string | null;
  gridWidth: number;
  gridHeight: number;
  /** Content the file brought along (UVTT / native exports). */
  stats: { walls: number; doors: number; lights: number; tokens: number } | null;
  warnings: string[];
}

/** Editor grid bounds (W input 4–60, H input 4–40 — mirrors the editor UI). */
export const GRID_MAX_W = 60;
export const GRID_MAX_H = 40;
const GRID_MIN = 4;

/** "goblin_warrens-final.jpg" → "Goblin Warrens Final". */
export function mapNameFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.[a-z0-9]+$/i, '');
  const words = stem.replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return 'Imported Map';
  // Only title-case fully-lowercase slugs — "Keep of the Shadowfell" is
  // already a name; don't mangle its articles into "Keep Of The Shadowfell".
  const cased = words === words.toLowerCase()
    ? words.split(' ').map(w => (w.length > 1 ? w[0].toUpperCase() + w.slice(1) : w)).join(' ')
    : words;
  return cased.slice(0, 60);
}

/**
 * Suggest grid dimensions for a bare image. Published battle maps are
 * overwhelmingly drawn at ~70px per square (the Roll20/Dungeondraft
 * default; 140px for "HD" exports, which the ÷2 fallback catches), so
 * dividing by 70 usually lands on the author's intended grid. The dialog
 * shows a live grid overlay so the DM can correct us in two clicks.
 */
export function suggestGridFromImage(imgWidth: number, imgHeight: number): { width: number; height: number } {
  const clampW = (n: number) => Math.min(GRID_MAX_W, Math.max(GRID_MIN, Math.round(n)));
  const clampH = (n: number) => Math.min(GRID_MAX_H, Math.max(GRID_MIN, Math.round(n)));
  if (!(imgWidth > 0) || !(imgHeight > 0)) return { width: 30, height: 20 };
  let w = imgWidth / 70;
  let h = imgHeight / 70;
  // A 140px-per-square "HD" export reads as double size — halve back into range.
  if (w > GRID_MAX_W || h > GRID_MAX_H) { w /= 2; h /= 2; }
  return { width: clampW(w), height: clampH(h) };
}

const DEFAULT_LAYERS = [
  { id: 'terrain', visible: true, locked: false, opacity: 1 },
  { id: 'paths', visible: true, locked: false, opacity: 1 },
  { id: 'walls', visible: true, locked: false, opacity: 1 },
  { id: 'objects', visible: true, locked: false, opacity: 1 },
  { id: 'effects', visible: true, locked: false, opacity: 1 },
  { id: 'lighting', visible: true, locked: false, opacity: 1 },
  { id: 'labels', visible: true, locked: false, opacity: 1 },
  { id: 'fog', visible: true, locked: false, opacity: 1 },
  { id: 'grid', visible: true, locked: true, opacity: 1 },
  { id: 'tokens', visible: true, locked: false, opacity: 1 },
];

function allCells(w: number, h: number): Set<string> {
  const s = new Set<string>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s.add(`${x},${y}`);
  return s;
}

export interface ImportedMapContent {
  name: string;
  createdBy: string;
  gridWidth: number;
  gridHeight: number;
  backgroundImageUrl: string | null;
  walls?: WallSegment[];
  /** environment.ambient_light luminance from UVTT (0–1); null/absent → derive. */
  ambient?: number | null;
  doors?: DoorSegment[];
  lights?: LightSource[];
  /** Pre-placed tokens (Roll20 page import). */
  tokens?: MapToken[];
  /** lane V: where the picture sits on the grid, in squares (lined up from one marked square); absent = stretched
   *  over the whole grid. */
  backgroundTransform?: { x: number; y: number; w: number; h: number } | null;
}

/**
 * Build the store-shaped literal `serializeMapState` accepts (it documents
 * support for probe-built literals — they simply stay single-floor).
 * Mirrors a fresh editor store: fog fully revealed (empty set means a
 * BLANKET of fog in the VTT), default layer stack, editor-default ambient
 * light, cellSize 64 / 5ft squares.
 */
export function buildImportedMapStore(content: ImportedMapContent) {
  const gridWidth = Math.min(GRID_MAX_W, Math.max(GRID_MIN, Math.round(content.gridWidth) || 30));
  const gridHeight = Math.min(GRID_MAX_H, Math.max(GRID_MIN, Math.round(content.gridHeight) || 20));
  return {
    mapName: content.name || 'Imported Map',
    mapId: null,
    createdBy: content.createdBy,
    createdAt: Date.now(),
    gridWidth,
    gridHeight,
    cellSize: 64,
    feetPerSquare: 5,
    showGrid: true,
    tiles: {} as Record<string, string>,
    walls: content.walls ?? [],
    doors: content.doors ?? [],
    objects: [],
    lights: content.lights ?? [],
    effects: [],
    labels: [],
    terrainMarkers: [],
    traps: [],
    tokens: content.tokens ?? [],
    fogMode: 'manual' as const,
    fogRevealed: allCells(gridWidth, gridHeight),
    exploredCells: new Set<string>(),
    layers: DEFAULT_LAYERS.map(l => (
      l.id === 'walls' && (content.walls?.length ?? 0) > 0
        ? { ...l, visible: false }
        : { ...l }
    )),
    ambientColor: 0x000000,
    // Lighting: an import with no light sources arrives in DAYLIGHT — the
    // editor's dim default made every imported battle map "dark with no
    // explanation". UVTT files that carry lights keep the dim
    // ambient so those lights actually matter; darkness is a choice the
    // DM makes in the Lighting panel, not a surprise.
    ambientIntensity: typeof content.ambient === 'number'
      ? Math.min(1, Math.max(0.05, content.ambient))
      : (content.lights?.length ?? 0) > 0
        // Token-CARRIED lights count too: Roll20 imports put a lantern on
        // the token (so it follows the mini), leaving zero static lights —
        // ambient stayed at daylight and the carried glow was invisible.
        || (content.tokens ?? []).some(t => (t.lightRadius ?? 0) > 0) ? 0.15 : 1,
    backgroundImageUrl: content.backgroundImageUrl,
    backgroundOpacity: 1,
    backgroundTransform: content.backgroundTransform ? { ...content.backgroundTransform } : null,
  };
}
