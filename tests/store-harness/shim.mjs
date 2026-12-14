/**
 * Headless-store runtime shim. Load with BOTH imports, tsx first:
 *
 *   node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/*.test.ts
 *
 * Provides what the real browser provides:
 *  - import.meta.env rewrite (via hooks.mjs)
 *  - a minimal in-memory IndexedDB (the interpreter cache layer)
 *  - fetch record/replay: interpreter data is served from the golden
 *    corpus (tests/data); everything else replays tests/data/http-fixtures.json.
 *    Set RECORD_HTTP=1 to capture missing fixtures: from RECORD_BASE when set, else from the site in the site
 *    settings (SITE_ORIGIN, scripts/lib/site-settings.mjs), else from the local API (it says so in one line).
 *    Replaying never touches the network.
 */
import { register } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { compendiumApiBase } from '../../scripts/lib/site-settings.mjs';

register('./hooks.mjs', import.meta.url);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, '..', 'data');
const FIXTURES_PATH = path.join(DATA, 'http-fixtures.json');

globalThis.__VITE_ENV__ = {};

// ── In-memory localStorage (Node's built-in is a stub without a backing
// file; the store autosaves on every recompute) ──
const lsMap = new Map();
globalThis.localStorage = {
  getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => { lsMap.set(k, String(v)); },
  removeItem: k => { lsMap.delete(k); },
  clear: () => { lsMap.clear(); },
  key: i => [...lsMap.keys()][i] ?? null,
  get length() { return lsMap.size; },
};

// ── Minimal IndexedDB (always-miss cache; writes accepted, dropped) ──
class FakeRequest {
  constructor(result) { this.result = result; this.onsuccess = null; this.onerror = null;
    queueMicrotask(() => this.onsuccess?.({ target: this })); }
}
class FakeStore {
  get() { return new FakeRequest(undefined); }
  getAll() { return new FakeRequest([]); }
  put() { return new FakeRequest(undefined); }
  clear() { return new FakeRequest(undefined); }
}
class FakeTx {
  constructor() { this.oncomplete = null; this.onerror = null;
    queueMicrotask(() => this.oncomplete?.()); }
  objectStore() { return new FakeStore(); }
}
class FakeDB {
  constructor() { this.objectStoreNames = { contains: () => true }; }
  transaction() { return new FakeTx(); }
  createObjectStore() { return new FakeStore(); }
  close() {}
}
globalThis.indexedDB = {
  open() {
    const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: new FakeDB() };
    queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
    return req;
  },
};

// ── fetch record/replay ──────────────────────────────────────
const realFetch = globalThis.fetch;
const fixtures = existsSync(FIXTURES_PATH) ? JSON.parse(readFileSync(FIXTURES_PATH, 'utf8')) : {};
const RECORD = process.env.RECORD_HTTP === '1';
let recordBase = null;
/** Where a missing fixture is recorded from (asked only when recording). */
const recordOrigin = () => (recordBase ??= compendiumApiBase({ envNames: ['RECORD_BASE'], label: 'store-harness' }));
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function keyFor(pathAndQuery, init) {
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? `#${init.body}` : '';
  return `${method} ${pathAndQuery}${body}`;
}

globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input.url;
  const u = new URL(raw, 'http://localhost'); // only the path and query are used
  const p = u.pathname;
  const pq = p + (u.search || '');

  // Interpreter data → golden corpus files (same payload shapes as the API)
  if (p === '/data/manifest.json') return json({ error: 'not found' }, 404);
  if (p === '/api/interpreter/scaffolding') {
    const d = JSON.parse(readFileSync(path.join(DATA, 'scaffolding.json'), 'utf8'));
    return json({ entries: d.entries, count: d.entries.length });
  }
  if (p === '/api/interpreter/name-map') {
    const d = JSON.parse(readFileSync(path.join(DATA, 'name-map.json'), 'utf8'));
    return json({ map: d.map, count: Object.keys(d.map).length });
  }
  const bundleMatch = p.match(/^\/api\/interpreter\/entry-bundle\/([^/]+)$/);
  if (bundleMatch) {
    const id = decodeURIComponent(bundleMatch[1]);
    const f = path.join(DATA, 'bundles', `${id}.json`);
    if (existsSync(f)) {
      const d = JSON.parse(readFileSync(f, 'utf8'));
      return json({ entries: d.entries, count: d.entries.length });
    }
    if (RECORD) {
      const res = await realFetch(`${recordOrigin()}${p}`, init);
      if (res.ok) {
        const d = await res.json();
        writeFileSync(f, JSON.stringify({ entries: d.entries }, null, 1));
        console.error(`[record] bundle ${id} (${d.entries.length} entries)`);
        return json({ entries: d.entries, count: d.entries.length });
      }
    }
    return json({ entries: [], count: 0 });
  }
  if (p === '/api/interpreter/entry-bundles') {
    // The client sends { ids } (api/interpreter.ts loadEntryBundles); the
    // old `internalIds` read matched nothing, so every batch load replayed
    // EMPTY — payload restores (restoreFromPayload) lost class/feats/theme
    // in the harness while working fine on prod.
    const body = JSON.parse(init?.body ?? '{}');
    const ids = body.ids ?? body.internalIds ?? [];
    const entries = [];
    for (const id of ids) {
      const f = path.join(DATA, 'bundles', `${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
      if (!existsSync(f) && RECORD) {
        const res = await realFetch(`${recordOrigin()}/api/interpreter/entry-bundle/${encodeURIComponent(id)}`);
        const d = await res.json().catch(() => null);
        if (d?.entries) {
          writeFileSync(f, JSON.stringify({ entries: d.entries }) + '\n');
          console.error(`[record] bundle ${id} (${d.entries.length} entries, batch)`);
        }
      }
      if (existsSync(f)) entries.push(...JSON.parse(readFileSync(f, 'utf8')).entries);
    }
    return json({ entries, count: entries.length });
  }

  // Everything else → fixtures (recorded when RECORD_HTTP=1)
  const key = keyFor(pq, init);
  if (key in fixtures) {
    const f = fixtures[key];
    return json(f.body, f.status ?? 200);
  }
  if (RECORD) {
    // RECORD_BASE overrides the recording origin — needed when the fixture
    // depends on data that exists locally but not yet on prod (unreleased
    // migrations, e.g. reminder batch 041). Run `npm run dev` (the API on
    // localhost) against the local DB and record with
    //   RECORD_HTTP=1 RECORD_BASE=http://localhost:<port> npm run test:store
    const res = await realFetch(`${recordOrigin()}${pq}`, init);
    const body = await res.json().catch(() => null);
    fixtures[key] = { status: res.status, body };
    writeFileSync(FIXTURES_PATH, JSON.stringify(fixtures, null, 1));
    console.error(`[record] ${key} -> ${res.status}`);
    return json(body, res.status);
  }
  throw new Error(`[store-harness] unfixtured request: ${key}\nRun with RECORD_HTTP=1 to capture it (see the top of tests/store-harness/shim.mjs for where from).`);
};
