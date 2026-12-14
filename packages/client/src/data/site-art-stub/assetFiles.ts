/**
 * Stand-in for the art-pack object file lists on a copy that has no art pack.
 * See site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks
 * between this stub and the real generated list (src/data/site-art/assetFiles.ts).
 */

export interface CategoryFiles {
  files: string[];
  colorableFiles: string[];
}

export const OBJECT_CATEGORY_FILES: Record<string, CategoryFiles> = {};
