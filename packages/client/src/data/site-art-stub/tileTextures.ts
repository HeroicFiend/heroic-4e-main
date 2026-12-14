/**
 * Stand-in for the preset terrain textures on a copy that has no art pack:
 * every preset tile type draws as its plain colour (data/tileTypes.ts).
 * See site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks
 * between this stub and the real list (src/data/site-art/tileTextures.ts).
 */

/** Preset tile type key → terrain filename under ASSET_BASE/terrain/. */
export const PRESET_TILE_TEXTURES: Record<string, string> = {};
