// download-textures.js --from-manifest reads the tracked texture manifest and
// downloads exactly what it names. The reader must see every entry the client
// sees, in the same order, so every copy fetches the same set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifestEntries } from '../../packages/client/scripts/download-textures.js';
import { TEXTURE_MANIFEST } from '../../packages/client/src/data/textureManifest.ts';

const MANIFEST = join(process.cwd(), 'packages', 'client', 'src', 'data', 'textureManifest.ts');

test('the downloader reads every manifest entry, in order', () => {
  const entries = readManifestEntries(readFileSync(MANIFEST, 'utf8'));
  assert.equal(entries.length, TEXTURE_MANIFEST.length);
  assert.deepEqual(
    entries,
    TEXTURE_MANIFEST.map(({ id, category, path }) => ({ id, category, path })),
  );
});

test('manifest paths stay inside the textures folder (<Category>/<id>.jpg)', () => {
  for (const e of readManifestEntries(readFileSync(MANIFEST, 'utf8'))) {
    assert.match(e.path, /^[A-Za-z]+\/[A-Za-z0-9]+\.jpg$/, e.path);
    assert.equal(e.path, `${e.category}/${e.id}.jpg`);
  }
});

test('the reader ignores anything that is not an entry line', () => {
  const text = [
    '// header',
    "export const TEXTURE_MANIFEST: TextureEntry[] = [",
    "  { id: 'Rock023', name: 'Rock 023', category: 'Rock', path: 'Rock/Rock023.jpg' },",
    "  // { id: 'Old001' } a note",
    "  { id: 'Ice002', name: 'Ice\\'s 002', category: 'Ice', path: 'Ice/Ice002.jpg' },",
    '];',
  ].join('\n');
  assert.deepEqual(readManifestEntries(text), [
    { id: 'Rock023', category: 'Rock', path: 'Rock/Rock023.jpg' },
    { id: 'Ice002', category: 'Ice', path: 'Ice/Ice002.jpg' },
  ]);
});
