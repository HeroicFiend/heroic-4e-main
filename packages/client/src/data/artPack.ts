/**
 * Is the licensed art pack on this copy, and what stands in when it is not.
 *
 * The DnDungeon art (public/assets/dndungeon/) and the lists that name it
 * (src/data/site-art/) are licensed to the original site only and are left out of
 * the public copy of the source. There the `@site-art/*` alias resolves to the
 * empty stubs in src/data/site-art-stub/, ART_PACK_INSTALLED is false, and the
 * map editor and table draw plain shapes and colours instead of art. Nothing
 * under the art root is requested then: a request for a file known to be
 * absent would only fail (and log a console error) in the browser.
 *
 * Everything here is pure so it can be tested without a browser.
 */
import { ART_PACK_INSTALLED, ASSET_BASE } from './assetManifest.js';

/** Whether this copy has the art pack (the real generated lists resolved). */
export const artPackInstalled: boolean = ART_PACK_INSTALLED;

/** Every art-pack URL starts here (web/ and the whimsical set alike). */
export const ART_PACK_ROOT = '/assets/dndungeon';

/** The empty state the map editor's art panels show on a copy without the pack. */
export const NO_ART_PACK_MESSAGE = 'No art pack is installed on this copy.';

/** True when `url` points into the art pack (a site path under ART_PACK_ROOT). */
export function isArtPackUrl(url: string): boolean {
  if (typeof url !== 'string' || url === '') return false;
  const cut = url.search(/[?#]/);
  const p = cut >= 0 ? url.slice(0, cut) : url;
  return p === ART_PACK_ROOT || p.startsWith(`${ART_PACK_ROOT}/`) || p.startsWith(`${ART_PACK_ROOT}_`);
}

/**
 * May the client request `url`? Anything outside the art pack, always; an
 * art-pack file only when the pack is installed.
 */
export function canRequestArt(url: string, installed: boolean = ART_PACK_INSTALLED): boolean {
  return installed || !isArtPackUrl(url);
}

/** A placed object's asset path (stored relative to ASSET_BASE, or absolute) as a URL. */
export function artAssetUrl(assetPath: string): string {
  return assetPath.startsWith('/') ? assetPath : `${ASSET_BASE}/${assetPath}`;
}

/**
 * The plain colour a placed object's stand-in shape is drawn in when its art
 * is missing — a hint of what it was (wall, door, light, plant, water).
 */
export function placeholderColorFor(assetPath: string): number {
  const p = (assetPath || '').toLowerCase();
  if (p.startsWith('walls/') || p.includes('structure-wall') || p.includes('objects/wall/')) return 0x55555c;
  if (p.includes('structure-door')) return 0x8a5a3a;
  if (p.includes('/lighting/')) return 0xd9a441;
  if (p.includes('foliage')) return 0x4a7a3e;
  if (p.includes('water')) return 0x3a6aa0;
  return 0x8a7f6a;
}

export type TileArtKind = 'terrain' | 'wall' | 'pattern';

/** The colour each tile kind falls back to with no texture (as before the pack-less fallback). */
export const TILE_KIND_DEFAULT_COLOR: Record<TileArtKind, string> = {
  terrain: '#888888',
  wall: '#3a3a3a',
  pattern: '#7a5040',
};

/** Material words in a texture's filename → the flat colour drawn without the art. First match wins. */
const MATERIAL_COLORS: Array<[RegExp, string]> = [
  [/lava|magma/, '#c84020'],
  [/blood/, '#7a1e1e'],
  [/swamp|bog|marsh/, '#4a5a38'],
  [/water|ocean|pool|river|lake/, '#3060a0'],
  [/ice|frost|glacier/, '#80b8d8'],
  [/snow/, '#dfe6ea'],
  [/sand|desert|dune/, '#c8a860'],
  [/grass|meadow|moss|leaf|leaves|forest|fern/, '#4a8040'],
  [/soil|dirt|mud|earth|clay/, '#7a5a38'],
  [/wood|plank|oak|mahogany|timber|parquet/, '#7a5040'],
  [/marble/, '#b8b4ac'],
  [/basalt|obsidian|volcanic|slate/, '#4a4a52'],
];

/**
 * The flat colour a terrain, pattern or wall-band tile is drawn in on a copy
 * without the art pack, guessed from its texture's filename so a saved map or
 * a themed room still reads (grass green, water blue). Wall bands stay the
 * wall colour.
 */
export function fallbackTileColor(filename: string, kind: TileArtKind): string {
  if (kind === 'wall') return TILE_KIND_DEFAULT_COLOR.wall;
  const name = (filename || '').toLowerCase();
  for (const [re, color] of MATERIAL_COLORS) if (re.test(name)) return color;
  return TILE_KIND_DEFAULT_COLOR[kind];
}
