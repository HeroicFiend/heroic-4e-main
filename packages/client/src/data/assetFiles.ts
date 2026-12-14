/**
 * The art-pack object file lists, through the `@site-art/*` alias: the real
 * generated list (src/data/site-art/assetFiles.ts) when this copy has the
 * licensed DnDungeon art, otherwise the empty stub (src/data/site-art-stub/).
 * Import from here, not from either file directly.
 */
export * from '@site-art/assetFiles.js';
