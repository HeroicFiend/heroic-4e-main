import { mergeItemSetResponses } from './itemSetResponses.js';
/**
 * Interpreter data client — fetches and caches rule node data
 * for the client-side interpreter.
 *
 * Three data layers:
 * 1. Scaffolding (Level, Internal, Grants entries) — cached in IndexedDB forever
 * 2. Name map (38k ID→name pairs) — cached in IndexedDB forever
 * 3. Entry bundles (race/class grant chains) — cached per session
 *
 * The interpreter (from @heroic4e/shared/interpreter) runs entirely
 * in the browser using this cached data. Zero server computation.
 */

import type { EntryWithRules, ItemSetsData } from '@heroic4e/shared/interpreter';
import { fetchWithRetry } from './fetch-retry';
import { splitBundleByRoot } from './bundleRootChains.js';
import { isHomebrewId, resolveHomebrewBundle, applyHomebrewOverlays, bundleForAttachedSource, onPathCopyHealed } from '../utils/homebrewResolve.js';
import { usePreferencesStore } from '../stores/preferences.js';

// ── IndexedDB Cache ──────────────────────────────────────────

const DB_NAME = 'heroic4e-interpreter';
const DB_VERSION = 1;
const STORE_SCAFFOLDING = 'scaffolding';
const STORE_NAME_MAP = 'nameMap';
const STORE_BUNDLES = 'bundles';
const STORE_META = 'meta';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCAFFOLDING)) {
        db.createObjectStore(STORE_SCAFFOLDING, { keyPath: 'internalId' });
      }
      if (!db.objectStoreNames.contains(STORE_NAME_MAP)) {
        db.createObjectStore(STORE_NAME_MAP);
      }
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbPutAll(db: IDBDatabase, store: string, items: Array<{ key: string; value: unknown }>): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const { key, value } of items) {
      os.put(value, key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbGetAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

// ── API Base ─────────────────────────────────────────────────

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

async function fetchJSON<T>(path: string): Promise<T> {
  const url = BASE ? `${BASE}${path}` : path;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json();
}

async function postJSON<T>(path: string, body: unknown): Promise<T> {
  const url = BASE ? `${BASE}${path}` : path;
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json();
}

// ── In-Memory Caches ─────────────────────────────────────────
// After IndexedDB loads, keep in memory for instant access.

let scaffoldingEntries: EntryWithRules[] | null = null;
let nameMap: Record<string, string> | null = null;
const bundleCache = new Map<string, EntryWithRules[]>();

// ── Static Data Manifest ─────────────────────────────────────
// The two big startup payloads are published as hashed static JSON on the
// Hosting CDN (scripts/export-static-data.js). manifest.json is the version
// pointer: when its dataVersion changes, cached IndexedDB data is stale and
// gets cleared — this is how server-side data fixes reach returning users.

interface DataManifest {
  dataVersion: string;
  scaffolding: string;
  nameMap: string;
}

// Dev keeps reading the local API so the local DB stays the source of truth.
const USE_STATIC = !import.meta.env.DEV || import.meta.env.VITE_USE_STATIC_DATA === '1';

let manifestPromise: Promise<DataManifest | null> | null = null;

function loadManifest(): Promise<DataManifest | null> {
  if (!USE_STATIC) return Promise.resolve(null);
  manifestPromise ??= (async () => {
    try {
      const res = await fetchWithRetry('/data/manifest.json', { cache: 'no-cache' }, { retries: 1, timeoutMs: 8_000 });
      if (!res.ok) return null;
      const m = await res.json();
      return m && typeof m.dataVersion === 'string' ? m as DataManifest : null;
    } catch {
      return null; // manifest missing/unreachable → legacy API path
    }
  })();
  return manifestPromise;
}

/** Clear IndexedDB caches when the published data version changes. */
async function ensureDataVersion(db: IDBDatabase, manifest: DataManifest | null): Promise<void> {
  if (!manifest) return;
  const stored = await idbGet<string>(db, STORE_META, 'dataVersion');
  if (stored === manifest.dataVersion) return;
  const tx = db.transaction([STORE_SCAFFOLDING, STORE_NAME_MAP, STORE_BUNDLES, STORE_META], 'readwrite');
  tx.objectStore(STORE_SCAFFOLDING).clear();
  tx.objectStore(STORE_NAME_MAP).clear();
  tx.objectStore(STORE_BUNDLES).clear();
  tx.objectStore(STORE_META).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await idbPut(db, STORE_META, 'dataVersion', manifest.dataVersion);
  scaffoldingEntries = null;
  nameMap = null;
  bundleCache.clear();
}

// ── Public API ───────────────────────────────────────────────

/**
 * Load scaffolding entries (Level, Internal, Grants, etc.).
 * Fetched from API on first call, then cached in IndexedDB + memory.
 * Returns ~1,000 entries (~627KB).
 */
export async function loadScaffolding(): Promise<EntryWithRules[]> {
  if (scaffoldingEntries) return scaffoldingEntries;

  // Try IndexedDB first
  const db = await openDB();
  const meta = await idbGet<{ fetchedAt: number }>(db, STORE_META, 'scaffolding');

  if (meta) {
    const cached = await idbGetAll<EntryWithRules>(db, STORE_SCAFFOLDING);
    if (cached.length > 0) {
      scaffoldingEntries = cached;
      return scaffoldingEntries;
    }
  }

  // Fetch — static CDN file first (fast, survives API outages), API fallback
  const manifest = await loadManifest();
  let data: { entries: EntryWithRules[]; count: number };
  if (manifest) {
    try {
      const res = await fetchWithRetry(manifest.scaffolding);
      if (!res.ok) throw new Error(`static ${res.status}`);
      data = await res.json();
    } catch {
      data = await fetchJSON('/api/interpreter/scaffolding');
    }
  } else {
    data = await fetchJSON('/api/interpreter/scaffolding');
  }

  // Store in IndexedDB
  const tx = db.transaction(STORE_SCAFFOLDING, 'readwrite');
  const os = tx.objectStore(STORE_SCAFFOLDING);
  os.clear();
  for (const entry of data.entries) {
    os.put(entry);
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  await idbPut(db, STORE_META, 'scaffolding', { fetchedAt: Date.now() });

  scaffoldingEntries = data.entries;
  return scaffoldingEntries;
}

/**
 * Load the ID→name lookup map.
 * Fetched from API on first call, then cached in IndexedDB + memory.
 * Returns ~38k pairs (~1.9MB).
 */
export async function loadNameMap(): Promise<Record<string, string>> {
  if (nameMap) return nameMap;

  // Try IndexedDB first
  const db = await openDB();
  const cached = await idbGet<Record<string, string>>(db, STORE_NAME_MAP, 'map');

  if (cached && Object.keys(cached).length > 0) {
    nameMap = cached;
    return nameMap;
  }

  // Fetch — static CDN file first (fast, survives API outages), API fallback
  const manifest = await loadManifest();
  let data: { map: Record<string, string>; count: number };
  if (manifest) {
    try {
      const res = await fetchWithRetry(manifest.nameMap);
      if (!res.ok) throw new Error(`static ${res.status}`);
      data = await res.json();
    } catch {
      data = await fetchJSON('/api/interpreter/name-map');
    }
  } else {
    data = await fetchJSON('/api/interpreter/name-map');
  }

  // Store in IndexedDB
  await idbPut(db, STORE_NAME_MAP, 'map', data.map);

  nameMap = data.map;
  return nameMap;
}

/**
 * Overlays (AppendNodes imports) follow the same gate as the rest of
 * homebrew: the master toggle off means official bundles stay untouched.
 * Applied AFTER the cache so the cache always holds the pristine bundle and
 * a toggle flip takes effect on the next load. Guarded — callers without an
 * active Pinia (tests, tools) get no overlays.
 */
function withOverlays(entries: EntryWithRules[]): EntryWithRules[] {
  try {
    if (!usePreferencesStore().showHomebrew) return entries;
  } catch {
    return entries;
  }
  return applyHomebrewOverlays(entries);
}

/**
 * Load an entry bundle — the entry + all entries in its grant chain.
 * Used when the user selects a race, class, paragon path, etc.
 *
 * Three cache layers: memory (session) → IndexedDB (across visits, cleared
 * by the dataVersion handshake) → network. The IndexedDB layer is what
 * keeps a returning power user's browsing from re-fetching every option:
 * rapid race/class shopping on a cold tab piled up enough single-bundle
 * GETs to trip the API's per-IP limit and break recompute (one heavy
 * builder user hit the wall three days running, Aug 23–25) — and our own
 * deploy cadence made tabs cold more often via stale-chunk reloads.
 * Concurrent duplicate requests for the same id share one in-flight
 * promise instead of racing to the network.
 */
const bundleInflight = new Map<string, Promise<EntryWithRules[]>>();

/** Persist only in static-data mode (prod): the dataVersion handshake is
 *  what invalidates stored bundles, and dev's mutable local DB has no
 *  version pointer — persisting there would pin stale rules. */
async function canPersistBundles(): Promise<boolean> {
  return (await loadManifest()) !== null;
}

export async function loadEntryBundle(internalId: string): Promise<EntryWithRules[]> {
  const cached = bundleCache.get(internalId);
  if (cached) return withOverlays(cached);

  const inflight = bundleInflight.get(internalId);
  if (inflight) return withOverlays(await inflight);

  const load = (async (): Promise<EntryWithRules[]> => {
    // Homebrew ids never hit the server API — they resolve from Firestore
    // (or a character's saved snapshot) into the same EntryWithRules shape.
    // Session cache only: pack edits must show up on the next visit.
    if (isHomebrewId(internalId)) {
      const entries = await withOfficialGrants(await resolveHomebrewBundle(internalId));
      bundleCache.set(internalId, entries);
      return entries;
    }
    // 0.8.342: a part-imported entry picked by its ORIGINAL id (a Soulknife build, ID_SRJ_CLASS_FEATURE_6) lives in
    // the homebrew bundle that attached it; the official API has never heard of it (it answered with an error).
    const attached = bundleForAttachedSource(internalId);
    if (attached) return attached;

    // IndexedDB — survives reloads; ensureDataVersion clears it when the
    // published data changes.
    try {
      const db = await openDB();
      const stored = await idbGet<EntryWithRules[]>(db, STORE_BUNDLES, internalId);
      if (stored) {
        bundleCache.set(internalId, stored);
        return stored;
      }
    } catch { /* private mode / broken IDB — fall through to network */ }

    const data = await fetchJSON<{ entries: EntryWithRules[]; count: number }>(
      `/api/interpreter/entry-bundle/${encodeURIComponent(internalId)}`,
    );
    bundleCache.set(internalId, data.entries);
    try {
      if (await canPersistBundles()) {
        const db = await openDB();
        await idbPut(db, STORE_BUNDLES, internalId, data.entries);
      }
    } catch { /* best-effort persistence */ }
    return data.entries;
  })();

  bundleInflight.set(internalId, load);
  try {
    return withOverlays(await load);
  } finally {
    bundleInflight.delete(internalId);
  }
}

/**
 * 0.8.342 (Discord #homebrew): official elements a homebrew bundle GRANTS. An official bundle arrives with its whole
 * grant chain from the server; a homebrew one held only the pack's entries, so a homebrew class granting an official
 * feature (the Soulknife's Psionic Augmentation, ID_FMP_CLASS_FEATURE_1812) recorded the grant but never evaluated
 * the feature's own rules — no power points. The official targets the bundle's grant nodes name, and that the bundle
 * does not carry, are fetched as official bundles (their own chains included) and joined to it. Ids the server does
 * not know come back empty; a failed fetch leaves the bundle as it was.
 */
let scaffoldingIndex: { from: EntryWithRules[]; byId: Map<string, EntryWithRules> } | null = null;
/** The scaffolding by id (proficiencies, roles, power sources, the classes' grants elements…) — the store evaluates
 *  those from it, so they are never fetched; but what THEY grant may not be in it. */
function scaffoldingById(): Map<string, EntryWithRules> {
  if (!scaffoldingEntries) return new Map();
  if (scaffoldingIndex?.from !== scaffoldingEntries) {
    scaffoldingIndex = { from: scaffoldingEntries, byId: new Map(scaffoldingEntries.map(e => [e.internalId, e])) };
  }
  return scaffoldingIndex.byId;
}

async function withOfficialGrants(entries: EntryWithRules[]): Promise<EntryWithRules[]> {
  const have = new Set(entries.map(e => e.internalId));
  const scaffolding = scaffoldingById();
  const wanted = new Set<string>();
  // Walk the grant nodes: the bundle's own, and — through any scaffolding element they name — that element's too. A
  // class copied from the Warlock grants ID_INTERNAL_GRANTS_WARLOCK, which the scaffolding carries; the features IT
  // grants (Eldritch Pact and its pact pick) do not live there and must be fetched.
  const seen = new Set<string>();
  const queue: EntryWithRules[] = [...entries];
  while (queue.length > 0) {
    const e = queue.pop()!;
    for (const r of e.rules ?? []) {
      const n = r.attrs?.name;
      // An Alias grant is a part import marking its own original id as present — nothing to fetch.
      if (r.tag !== 'grant' || typeof n !== 'string' || !/^ID_/.test(n) || have.has(n) || r.attrs?.type === 'Alias') continue;
      if (seen.has(n)) continue;
      seen.add(n);
      const scaff = scaffolding.get(n);
      if (scaff) { queue.push(scaff); continue; }
      wanted.add(n);
    }
  }
  if (wanted.size === 0) return entries;
  try {
    const official = await loadEntryBundles([...wanted]);
    const out = [...entries];
    for (const e of official) {
      if (have.has(e.internalId)) continue;
      have.add(e.internalId);
      out.push(e);
    }
    return out;
  } catch {
    return entries;
  }
}

const categoryOptionsCache = new Map<string, Promise<Array<{ internalId: string; name: string }>>>();
/** The options of a select's category (ids and names), asked once a session. A failed ask is not kept. */
export function loadCategoryOptions(categoryId: string): Promise<Array<{ internalId: string; name: string }>> {
  let p = categoryOptionsCache.get(categoryId);
  if (!p) {
    p = fetchJSON<{ options?: Array<{ internalId: string; name: string }> }>(
      `/api/interpreter/category-options/${encodeURIComponent(categoryId)}`,
    ).then(d => d.options ?? []);
    p.catch(() => categoryOptionsCache.delete(categoryId));
    categoryOptionsCache.set(categoryId, p);
  }
  return p;
}

/**
 * Load multiple entry bundles at once.
 * Used when reconstructing a saved character (need race + class + path).
 */
export async function loadEntryBundles(internalIds: string[]): Promise<EntryWithRules[]> {
  // Homebrew ids resolve client-side; only official ids go to the batch API.
  const homebrewIds = internalIds.filter(id => isHomebrewId(id) && !bundleCache.has(id));
  for (const id of homebrewIds) {
    bundleCache.set(id, await withOfficialGrants(await resolveHomebrewBundle(id)));
  }
  // 0.8.342: part-imported entries named by their original id come from the homebrew bundle that attached them.
  for (const id of internalIds) {
    if (isHomebrewId(id) || bundleCache.has(id)) continue;
    const attached = bundleForAttachedSource(id);
    if (attached) bundleCache.set(id, attached);
  }

  // Check which IDs are already cached — memory first, then IndexedDB
  // (single-bundle fetches persist there; a restored character's identity
  // picks often match bundles the user already browsed).
  let uncached = internalIds.filter(id => !isHomebrewId(id) && !bundleCache.has(id));
  if (uncached.length > 0) {
    try {
      const db = await openDB();
      for (const id of uncached) {
        const stored = await idbGet<EntryWithRules[]>(db, STORE_BUNDLES, id);
        if (stored) bundleCache.set(id, stored);
      }
      uncached = uncached.filter(id => !bundleCache.has(id));
    } catch { /* private mode / broken IDB — batch-fetch everything */ }
  }

  if (uncached.length > 0) {
    // The batch endpoint caps at 20 ids per request. A saved character's
    // cold-cache restore (identity + every resolved choice) can exceed that
    // — high-level hybrids hit 20+ — and the 400 used to kill the whole
    // load, leaving characters "unloadable". Chunk and fetch in parallel.
    const CHUNK = 20;
    const chunks: string[][] = [];
    for (let i = 0; i < uncached.length; i += CHUNK) {
      chunks.push(uncached.slice(i, i + CHUNK));
    }
    const results = await Promise.all(chunks.map(ids =>
      postJSON<{ entries: EntryWithRules[]; count: number }>(
        '/api/interpreter/entry-bundles',
        { ids },
      ).then(data => ({ ids, entries: data.entries })),
    ));

    // Each chunk's response is ONE merged list for all its roots; cache each
    // root with its OWN grant chain (bundleRootChains.ts). Caching the merged
    // list under every id made a feat's bundle carry the race and class
    // chains of the save restore it was loaded with — the Feats step then
    // listed the race's and class's choices (0.8.330, 
    // ITbF1hcMmEYDz40rT8CF).
    for (const { ids, entries } of results) {
      for (const [id, chain] of splitBundleByRoot(entries, ids)) {
        bundleCache.set(id, chain);
      }
    }
  }

  // Merge all cached results
  const allEntries = new Map<string, EntryWithRules>();
  for (const id of internalIds) {
    const entries = bundleCache.get(id) || [];
    for (const entry of entries) {
      allEntries.set(entry.internalId, entry);
    }
  }
  return withOverlays([...allEntries.values()]);
}

/**
 * Build an EntryResolver function from the loaded name map.
 * The interpreter needs this when processing grant nodes to
 * look up granted entry names for `requires` checks.
 */
export function buildEntryResolver(
  scaffolding: EntryWithRules[],
  ...bundles: EntryWithRules[][]
): (internalId: string) => EntryWithRules | null {
  const lookup = new Map<string, EntryWithRules>();

  for (const entry of scaffolding) {
    lookup.set(entry.internalId, entry);
  }
  for (const bundle of bundles) {
    for (const entry of bundle) {
      lookup.set(entry.internalId, entry);
    }
  }

  return (id: string) => lookup.get(id) ?? null;
}

/**
 * Build a name resolver function from the name map.
 * Simpler than buildEntryResolver — just maps ID → name string.
 * Used for the requires checker.
 */
export function buildNameResolver(
  map: Record<string, string>,
): (internalId: string) => string | null {
  return (id: string) => map[id] ?? null;
}

/**
 * Initialize the interpreter data layer.
 * Call this on app startup — loads scaffolding + name map in parallel.
 * Subsequent calls are instant (cached).
 */
export async function initInterpreterData(): Promise<{
  scaffolding: EntryWithRules[];
  nameMap: Record<string, string>;
}> {
  // Version handshake first: if the published data version changed,
  // clear stale IndexedDB caches so the loads below fetch fresh data.
  const [db, manifest] = await Promise.all([openDB(), loadManifest()]);
  await ensureDataVersion(db, manifest);
  const [scaffolding, names] = await Promise.all([
    loadScaffolding(),
    loadNameMap(),
  ]);
  return { scaffolding, nameMap: names };
}

/**
 * Fetch item set membership + benefit entries for a list of equipped item internal IDs.
 * Used by the builder-v3 store whenever equipment changes, so active
 * set benefits can be evaluated into the character context.
 */
const itemSetsCache = new Map<string, ItemSetsData>();

export async function fetchItemSets(itemInternalIds: string[]): Promise<ItemSetsData> {
  // 0.8.349: a homebrew item belongs to no compendium item set — the server is never asked about its id.
  itemInternalIds = itemInternalIds.filter(id => !String(id).startsWith('homebrew:'));
  if (itemInternalIds.length === 0) {
    return { membership: {}, sets: [] };
  }
  // Cache key: sorted internal IDs joined — equipment changes invalidate it.
  const ids = [...new Set(itemInternalIds)].sort();
  const cacheKey = ids.join('|');
  const cached = itemSetsCache.get(cacheKey);
  if (cached) return cached;

  const chunks: ItemSetsData[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    chunks.push(await postJSON<ItemSetsData>('/api/interpreter/item-sets', { itemInternalIds: ids.slice(i, i + 50) }));
  }
  const data = mergeItemSetResponses(chunks);
  itemSetsCache.set(cacheKey, data);
  return data;
}

/**
 * Drop cached homebrew bundles (session cache only) so the next load
 * re-resolves them — used by the "pack updated" refresh flow.
 */
/** 0.8.351 (B-RULES3): a seeded path copy healed mid-session (utils/homebrewResolve healSeededPathCopy) — this cache's
 *  own array of it predates the heal (no official entries, the old unleveled grants); drop it so the next read
 *  resolves the healed bundle. Keyed by the root id, or an instance of it ("<root>#2"). */
onPathCopyHealed((rootId) => {
  for (const key of [...bundleCache.keys()]) {
    if (key === rootId || key.split('#')[0] === rootId) bundleCache.delete(key);
  }
});

export function evictHomebrewBundles(): void {
  for (const key of [...bundleCache.keys()]) {
    if (isHomebrewId(key)) bundleCache.delete(key);
  }
}

/**
 * Clear all cached interpreter data.
 * Used when data is known to have changed (e.g., after a patch).
 */
export async function clearInterpreterCache(): Promise<void> {
  scaffoldingEntries = null;
  nameMap = null;
  bundleCache.clear();
  itemSetsCache.clear();

  const db = await openDB();
  const tx = db.transaction([STORE_SCAFFOLDING, STORE_NAME_MAP, STORE_BUNDLES, STORE_META], 'readwrite');
  tx.objectStore(STORE_SCAFFOLDING).clear();
  tx.objectStore(STORE_NAME_MAP).clear();
  tx.objectStore(STORE_BUNDLES).clear();
  tx.objectStore(STORE_META).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
