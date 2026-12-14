/**
 * The art-pack manifest, through the `@site-art/*` alias: the real generated
 * list (src/data/site-art/assetManifest.ts) when this copy has the licensed
 * DnDungeon art, otherwise the empty stub (src/data/site-art-stub/). Import
 * from here, not from either file directly. Presence checks live in
 * data/artPack.ts.
 */
export * from '@site-art/assetManifest.js';
