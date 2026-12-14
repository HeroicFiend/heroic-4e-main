// The art-pack switch (packages/client/src/data/artPack.ts): is the licensed
// DnDungeon art on this copy, what may be requested, and what stands in when
// it is absent. Runs in both states — the owner's checkout (real lists in
// src/data/site-art/) and a public copy (only the stubs in site-art-stub/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ART_PACK_ROOT,
  NO_ART_PACK_MESSAGE,
  artAssetUrl,
  artPackInstalled,
  canRequestArt,
  fallbackTileColor,
  isArtPackUrl,
  placeholderColorFor,
} from '../../packages/client/src/data/artPack.ts';
import { ART_PACK_INSTALLED, ASSET_BASE, TERRAIN_ASSETS } from '../../packages/client/src/data/assetManifest.ts';
import { OBJECT_CATEGORY_FILES } from '../../packages/client/src/data/assetFiles.ts';
import { TILE_TYPES, resolveTileType } from '../../packages/client/src/data/tileTypes.ts';

const DATA = join(process.cwd(), 'packages', 'client', 'src', 'data');
const REAL_DIR = join(DATA, 'site-art');
const STUB_DIR = join(DATA, 'site-art-stub');
const LIST_NAMES = ['assetManifest', 'assetFiles', 'tileTextures', 'themeArt', 'weatherArt', 'propArt', 'credits'] as const;

test('the switch follows which list resolved: real lists on disk ⇔ installed', () => {
  assert.equal(artPackInstalled, ART_PACK_INSTALLED);
  assert.equal(ART_PACK_INSTALLED, existsSync(join(REAL_DIR, 'assetManifest.ts')));
  if (ART_PACK_INSTALLED) {
    assert.ok(TERRAIN_ASSETS.length > 0, 'installed pack lists terrain');
    assert.ok(Object.keys(OBJECT_CATEGORY_FILES).length > 0, 'installed pack lists objects');
  } else {
    assert.equal(TERRAIN_ASSETS.length, 0);
    assert.deepEqual(OBJECT_CATEGORY_FILES, {});
  }
});

test('isArtPackUrl: paths under the art root only', () => {
  assert.equal(isArtPackUrl(`${ASSET_BASE}/terrain/x.webp`), true);
  assert.equal(isArtPackUrl('/assets/dndungeon/web/objects/a/b.webp?v=2'), true);
  assert.equal(isArtPackUrl('/assets/dndungeon_whimsical/300ppi/a.png'), true);
  assert.equal(isArtPackUrl(ART_PACK_ROOT), true);
  assert.equal(isArtPackUrl('/assets/index-abc123.js'), false);
  assert.equal(isArtPackUrl('/assets/dndungeonish/a.webp'), false);
  assert.equal(isArtPackUrl('/textures/Ground/Ground001.jpg'), false);
  assert.equal(isArtPackUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isArtPackUrl('https://firebasestorage.googleapis.com/v0/b/x/o/map.png'), false);
  assert.equal(isArtPackUrl(''), false);
});

test('canRequestArt: art only when installed, everything else always', () => {
  const art = `${ASSET_BASE}/walls/w.webp`;
  assert.equal(canRequestArt(art, true), true);
  assert.equal(canRequestArt(art, false), false);
  assert.equal(canRequestArt('/images/logo.png', false), true);
  assert.equal(canRequestArt('data:image/png;base64,AAAA', false), true);
  assert.equal(canRequestArt(art), ART_PACK_INSTALLED);
});

test('artAssetUrl: relative asset paths sit under ASSET_BASE, absolute ones are kept', () => {
  assert.equal(artAssetUrl('objects/furniture/x.webp'), `${ASSET_BASE}/objects/furniture/x.webp`);
  assert.equal(artAssetUrl('/images/own.png'), '/images/own.png');
});

test('placeholderColorFor: a stand-in hints at what the prop was', () => {
  assert.equal(placeholderColorFor('walls/wall_made_up.webp'), 0x55555c);
  assert.equal(placeholderColorFor('objects/structure/structure-door/door_a.webp'), 0x8a5a3a);
  assert.equal(placeholderColorFor('objects/lighting/torch_01.webp'), 0xd9a441);
  assert.equal(placeholderColorFor('objects/foliage/foliage-tree/oak.webp'), 0x4a7a3e);
  assert.equal(placeholderColorFor('objects/water/puddle.webp'), 0x3a6aa0);
  assert.equal(placeholderColorFor('objects/furniture/furniture-table/t.webp'), 0x8a7f6a);
  assert.equal(placeholderColorFor(''), 0x8a7f6a);
});

test('fallbackTileColor: material words pick a colour; walls stay wall-grey; defaults per kind', () => {
  assert.equal(fallbackTileColor('grass_made_up.webp', 'terrain'), '#4a8040');
  assert.equal(fallbackTileColor('water_made_up_deep.webp', 'terrain'), '#3060a0');
  assert.equal(fallbackTileColor('lava_made_up.webp', 'terrain'), '#c84020');
  assert.equal(fallbackTileColor('wood_made_up_planks.webp', 'pattern'), '#7a5040');
  assert.equal(fallbackTileColor('basalt_made_up_tiles.webp', 'terrain'), '#4a4a52');
  assert.equal(fallbackTileColor('limestone_made_up.webp', 'terrain'), '#888888');
  assert.equal(fallbackTileColor('wall_grass_hedge.webp', 'wall'), '#3a3a3a');
  assert.equal(fallbackTileColor('', 'pattern'), '#7a5040');
});

test('resolveTileType with the pack: textures under ASSET_BASE, the old colours', () => {
  assert.deepEqual(resolveTileType('custom:soil_made_up.webp', true), {
    label: 'Soil Made Up', color: '#888888', texture: `${ASSET_BASE}/terrain/soil_made_up.webp`,
  });
  assert.deepEqual(resolveTileType('wall:wall_made_up_brick.webp', true), {
    label: 'Wall Made Up Brick', color: '#3a3a3a', texture: `${ASSET_BASE}/walls/wall_made_up_brick.webp`,
  });
  assert.deepEqual(resolveTileType('pattern:wood_made_up_planks.webp', true), {
    label: 'Wood Made Up Planks', color: '#7a5040', texture: `${ASSET_BASE}/patterns/normal/wood_made_up_planks.webp`,
  });
});

test('resolveTileType without the pack: a saved map still resolves, plain colour, no texture', () => {
  for (const key of ['custom:grass_made_up.webp', 'wall:wall_made_up_brick.webp', 'pattern:wood_made_up_planks.webp']) {
    const t = resolveTileType(key, false);
    assert.ok(t, key);
    assert.equal(t.texture, undefined, key);
    assert.match(t.color, /^#[0-9a-f]{6}$/);
  }
  assert.equal(resolveTileType('custom:grass_made_up.webp', false)?.color, '#4a8040');
  assert.equal(resolveTileType('not-a-tile', false), undefined);
  // Presets keep their own colour whatever the state.
  assert.equal(resolveTileType('stone', false)?.color, '#606068');
});

test('preset tile types: textures exactly when the pack is installed', () => {
  assert.deepEqual(Object.keys(TILE_TYPES), ['void', 'stone', 'floor', 'grass', 'water', 'dirt', 'wood', 'lava', 'ice', 'sand']);
  assert.equal(TILE_TYPES.void.texture, undefined);
  for (const [key, t] of Object.entries(TILE_TYPES)) {
    if (key === 'void') continue;
    if (ART_PACK_INSTALLED) {
      assert.ok(t.texture?.startsWith(`${ASSET_BASE}/terrain/`), `${key} has its pack texture`);
      assert.ok(TERRAIN_ASSETS.includes(t.texture!.split('/').pop()!), `${key} texture is listed in the manifest`);
    } else {
      assert.equal(t.texture, undefined, `${key} draws plain without the pack`);
    }
  }
});

test('every stub exports the same names, with the same kinds of value, as its real list', async () => {
  for (const name of LIST_NAMES) {
    const stubPath = join(STUB_DIR, `${name}.ts`);
    assert.ok(existsSync(stubPath), `tracked stub ${name}.ts exists`);
    const realPath = join(REAL_DIR, `${name}.ts`);
    if (!existsSync(realPath)) continue; // public copy: nothing to compare against
    const stub = await import(pathToFileURL(stubPath).href);
    const real = await import(pathToFileURL(realPath).href);
    assert.deepEqual(Object.keys(stub).sort(), Object.keys(real).sort(), `${name}: export names`);
    for (const k of Object.keys(real)) {
      const kind = (v: unknown) => (Array.isArray(v) ? 'array' : typeof v);
      assert.equal(kind(stub[k]), kind(real[k]), `${name}.${k}: kind of value`);
    }
    if (name === 'themeArt') {
      assert.deepEqual(Object.keys(stub.THEME_ART).sort(), Object.keys(real.THEME_ART).sort(), 'themeArt: the same themes');
    }
    if (name === 'propArt') assert.equal(stub.CHEST_ASSET_PATHS.length, real.CHEST_ASSET_PATHS.length);
    if (name === 'credits') {
      // No art, nothing to credit: the stub's footer credit is null; the real one names its link and both logos.
      assert.equal(stub.ART_CREDIT, null);
      for (const k of ['name', 'line', 'href', 'logoOnLight', 'logoOnDark']) assert.ok(real.ART_CREDIT[k], `credits.${k}`);
    }
    if (name === 'assetManifest') {
      assert.equal(stub.ART_PACK_INSTALLED, false);
      assert.equal(real.ART_PACK_INSTALLED, true);
      assert.equal(stub.ASSET_BASE, real.ASSET_BASE);
    }
  }
});

test('the empty-state wording', () => {
  assert.equal(NO_ART_PACK_MESSAGE, 'No art pack is installed on this copy.');
});
