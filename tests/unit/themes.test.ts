import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  THEMES,
  getTheme,
  makeRng,
  entryFiles,
  pickProp,
} from '../../packages/client/src/data/themes.ts';
import { OBJECT_CATEGORIES, ART_PACK_INSTALLED } from '../../packages/client/src/data/assetManifest.ts';

// Tests run from the repo root (npm run test:unit).
const WEB_ROOT = join(
  process.cwd(),
  'packages', 'client', 'public', 'assets', 'dndungeon', 'web',
);
const CATEGORY_IDS = new Set(OBJECT_CATEGORIES.map((c) => c.id));
// The curation checks need the licensed art pack (lists + files); a public copy of the source has neither.
const needsArt = { skip: ART_PACK_INSTALLED ? false : 'no art pack on this copy' } as const;

test('every role entry resolves to at least one real file (guards curation typos)', needsArt, () => {
  for (const theme of THEMES) {
    for (const [role, entries] of Object.entries(theme.roles)) {
      for (const entry of entries) {
        assert.ok(
          CATEGORY_IDS.has(entry.category),
          `theme "${theme.id}" ${role} references unknown category "${entry.category}"`,
        );
        const files = entryFiles(entry);
        assert.ok(
          files.length > 0,
          `theme "${theme.id}" ${role} ${entry.category} ${entry.match} matches no files`,
        );
      }
    }
  }
});

test('every theme wall texture exists on disk (open-air themes exempt)', needsArt, () => {
  for (const theme of THEMES) {
    if (theme.openAir) {
      assert.equal(theme.wallTexture, undefined, `open-air "${theme.id}" should have no wall texture`);
      continue;
    }
    assert.ok(theme.wallTexture, `theme "${theme.id}" missing wall texture`);
    const p = join(WEB_ROOT, 'walls', theme.wallTexture!);
    assert.ok(existsSync(p), `theme "${theme.id}" wall texture missing: ${p}`);
  }
});

test('every theme floor texture exists on disk', needsArt, () => {
  for (const theme of THEMES) {
    for (const key of [theme.floor, ...theme.floorVariants]) {
      assert.match(key, /^(custom|pattern):.+\.webp$/, `theme "${theme.id}" floor key`);
      const p = key.startsWith('pattern:')
        ? join(WEB_ROOT, 'patterns', 'normal', key.replace('pattern:', ''))
        : join(WEB_ROOT, 'terrain', key.replace('custom:', ''));
      assert.ok(existsSync(p), `theme "${theme.id}" floor texture missing: ${p}`);
    }
  }
});

test('getTheme finds by id and returns undefined for unknown', () => {
  assert.equal(getTheme('crypt')?.label, 'Crypt');
  assert.equal(getTheme('nope'), undefined);
});

test('makeRng is deterministic for a given seed', () => {
  const a = makeRng(42);
  const b = makeRng(42);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
});

test('pickProp returns paths under the objects/ tree with valid sizes', needsArt, () => {
  const crypt = getTheme('crypt')!;
  const rng = makeRng(7);
  for (let i = 0; i < 25; i++) {
    const p = pickProp(crypt.roles.clutter, rng);
    assert.ok(p, 'pickProp returned null for a non-empty pool');
    assert.match(p.assetPath, /^objects\/.+\.webp$/);
    assert.ok(p.sizeCells >= 1 && Number.isInteger(p.sizeCells));
  }
});

test('pickProp returns null when every pool is empty', () => {
  const rng = makeRng(1);
  assert.equal(
    pickProp([{ category: 'not-real', weight: 1, sizeCells: [1, 1] }], rng),
    null,
  );
});

test('picked prop files actually exist on disk (sampled)', needsArt, () => {
  const rng = makeRng(3);
  for (const theme of THEMES) {
    for (const entries of Object.values(theme.roles)) {
      if (entries.length === 0) continue; // roles may be intentionally empty (open-air corners)
      const p = pickProp(entries, rng);
      assert.ok(p);
      assert.ok(
        existsSync(join(WEB_ROOT, p.assetPath)),
        `theme "${theme.id}" sampled asset missing on disk: ${p.assetPath}`,
      );
    }
  }
});
