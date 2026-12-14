#!/usr/bin/env node
/**
 * Trim tests/data/name-map.json to the pairs the tests can ask for.
 *
 * `tests/run-golden.mjs --record` writes the whole compendium's id -> name map
 * (about 38,000 pairs, 2 MB), but the tests look up only a few thousand ids.
 * This keeps a pair when
 *   1. its id appears in any other recorded file (tests/data/** except the map
 *      itself, and the golden fixtures in tests/fixtures), or
 *   2. its id is listed in tests/data/name-map-extra-ids.json (ids a test asks
 *      for that no recorded file names), or
 *   3. product code can reach it by searching names, not by asking for an id:
 *        - every ID_FMP_CLASS_<n> row (the hybrid half-name -> class search in
 *          proving/heroSetup.ts), and
 *        - every ID_*_POWER_* row that shares a name with a kept id (the
 *          same-named-power search in utils/wrapperPreview.ts), so the count of
 *          same-named powers it sees for a kept id does not change.
 *
 * `--record` calls this at the end of a run; it can also be run by hand:
 *   node tests/prune-name-map.mjs [--check]
 * (--check exits 1 when the file on disk is not already pruned.)
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, 'data');
const FIXTURE_DIR = join(HERE, 'fixtures');
const MAP_FILE = join(DATA_DIR, 'name-map.json');
const EXTRA_FILE = join(DATA_DIR, 'name-map-extra-ids.json');

// An id as it appears inside JSON text: up to the next double quote, space, comma, colon,
// brace, bracket, pipe or hash (ids hold letters, digits, "_", "(", ")", "-", ".", "'").
const ID_TOKEN = /ID_[^\s"`,;:|#\\{}[\]<>=&?]+/g;

async function* walk(dir) {
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (ent.name.endsWith('.json')) yield p;
  }
}

async function referencedIds() {
  const seen = new Set();
  const roots = [DATA_DIR, FIXTURE_DIR].filter(existsSync);
  for (const root of roots) {
    for await (const file of walk(root)) {
      if (resolve(file) === resolve(MAP_FILE) || resolve(file) === resolve(EXTRA_FILE)) continue;
      const text = await readFile(file, 'utf8');
      for (const m of text.matchAll(ID_TOKEN)) {
        seen.add(m[0]);
        // "(Hybrid X)"-style trailing marks never belong to an id, but a quoted
        // apostrophe-free token may still end in "." from prose: keep both forms.
        if (m[0].endsWith('.')) seen.add(m[0].slice(0, -1));
      }
    }
  }
  return seen;
}

/** The pruned copy of `map`, key order kept. */
export async function pruneNameMap(map) {
  const keep = await referencedIds();
  if (existsSync(EXTRA_FILE)) for (const id of JSON.parse(await readFile(EXTRA_FILE, 'utf8'))) keep.add(id);
  const keptNames = new Set();
  for (const [id, name] of Object.entries(map)) if (keep.has(id)) keptNames.add(name);
  const out = {};
  for (const [id, name] of Object.entries(map)) {
    if (keep.has(id)
      || /^ID_FMP_CLASS_\d+$/.test(id)
      || (/_POWER_/.test(id) && keptNames.has(name))) out[id] = name;
  }
  return out;
}

export async function pruneNameMapFile() {
  const full = JSON.parse(await readFile(MAP_FILE, 'utf8')).map || {};
  const pruned = await pruneNameMap(full);
  await writeFile(MAP_FILE, JSON.stringify({ map: pruned }) + '\n', 'utf8');
  return { before: Object.keys(full).length, after: Object.keys(pruned).length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--check')) {
    const cur = JSON.parse(await readFile(MAP_FILE, 'utf8')).map || {};
    const pruned = await pruneNameMap(cur);
    const same = Object.keys(cur).length === Object.keys(pruned).length;
    console.log(`[name-map] ${Object.keys(cur).length} pairs on disk, ${Object.keys(pruned).length} after pruning`);
    process.exit(same ? 0 : 1);
  }
  const { before, after } = await pruneNameMapFile();
  console.log(`[name-map] pruned ${before} -> ${after} pairs`);
}
