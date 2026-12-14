/**
 * Stand-in for the art-pack manifest on a copy that has no art pack.
 *
 * The real list (src/data/site-art/assetManifest.ts, written by
 * scripts/generate-asset-manifest.js) names the licensed DnDungeon art, which
 * is not redistributed with the source. Importers reach this module through
 * the `@site-art/assetManifest` alias (vite.config.ts, tsconfig.app.json, the
 * root tsconfig.json): the real file when it exists on disk, this stub when it
 * does not. Keep the exported names and types in step with the generator —
 * tests/unit/art-pack.test.ts compares the two when both are present.
 */

/** No art pack on this copy: nothing under ASSET_BASE is requested. */
export const ART_PACK_INSTALLED: boolean = false;

export const ASSET_BASE = '/assets/dndungeon/web';

export interface AssetCategory {
  id: string;
  label: string;
  path: string;
}

/** Build full URL for an asset. */
export function assetUrl(category: string, filename: string): string {
  return `${ASSET_BASE}/${category}/${filename}`;
}

export const TERRAIN_ASSETS: string[] = [];
export const PATTERN_NORMAL_ASSETS: string[] = [];
export const PATTERN_COLORABLE_ASSETS: string[] = [];
export const WALL_ASSETS: string[] = [];
export const PATH_ASSETS: string[] = [];
export const LIGHT_ASSETS: string[] = [];
export const OBJECT_CATEGORIES: AssetCategory[] = [];
