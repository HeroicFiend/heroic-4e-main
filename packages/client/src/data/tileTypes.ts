import { ART_PACK_INSTALLED, ASSET_BASE } from './assetManifest.js';
import { PRESET_TILE_TEXTURES } from '@site-art/tileTextures.js';
import { fallbackTileColor, TILE_KIND_DEFAULT_COLOR, type TileArtKind } from './artPack.js';

export interface TileType {
  label: string;
  color: string;      // fallback hex color when texture not loaded
  texture?: string;   // path to 512x512 tileable WEBP
}

/** Key prefix → the art folder (under ASSET_BASE) and tile kind it names. */
const PREFIXED_KINDS: Array<{ prefix: string; dir: string; kind: TileArtKind }> = [
  { prefix: 'custom:', dir: 'terrain', kind: 'terrain' },
  { prefix: 'wall:', dir: 'walls', kind: 'wall' },
  { prefix: 'pattern:', dir: 'patterns/normal', kind: 'pattern' },
];

/**
 * Resolve a tile type key to a TileType. Handles preset keys (e.g. "stone"),
 * custom terrain keys ("custom:example_cobblestone.webp"), and wall-band keys
 * ("wall:wall_example_brick.webp" — tileable wall fills from the walls/ dir,
 * used by theme auto-dressing to draw thick textured walls around rooms).
 *
 * Without the art pack (`installed` false) a prefixed key still resolves — a
 * saved map or a themed room opens — but with no texture, in a flat colour
 * guessed from the filename (artPack.fallbackTileColor), so nothing is requested.
 */
export function resolveTileType(typeKey: string, installed: boolean = ART_PACK_INSTALLED): TileType | undefined {
  if (typeKey in TILE_TYPES) return TILE_TYPES[typeKey];
  const toLabel = (filename: string) =>
    filename.replace('.webp', '').split('_').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
  for (const { prefix, dir, kind } of PREFIXED_KINDS) {
    if (!typeKey.startsWith(prefix)) continue;
    const filename = typeKey.slice(prefix.length);
    if (!installed) return { label: toLabel(filename), color: fallbackTileColor(filename, kind) };
    return {
      label: toLabel(filename),
      color: TILE_KIND_DEFAULT_COLOR[kind],
      texture: `${ASSET_BASE}/${dir}/${filename}`,
    };
  }
  return undefined;
}

/** A preset: its colour always, its texture only when the art pack names one for it. */
function preset(key: string, label: string, color: string): TileType {
  const file = ART_PACK_INSTALLED ? PRESET_TILE_TEXTURES[key] : undefined;
  return file ? { label, color, texture: `${ASSET_BASE}/terrain/${file}` } : { label, color };
}

export const TILE_TYPES: Record<string, TileType> = {
  void:  { label: 'Void',  color: '#141418' },
  stone: preset('stone', 'Stone', '#606068'),
  floor: preset('floor', 'Floor', '#9a9080'),
  grass: preset('grass', 'Grass', '#4a8040'),
  water: preset('water', 'Water', '#3060a0'),
  dirt:  preset('dirt',  'Dirt',  '#7a5a38'),
  wood:  preset('wood',  'Wood',  '#7a5040'),
  lava:  preset('lava',  'Lava',  '#c84020'),
  ice:   preset('ice',   'Ice',   '#80b8d8'),
  sand:  preset('sand',  'Sand',  '#c8a860'),
};
