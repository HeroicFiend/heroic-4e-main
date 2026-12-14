import { mergeItemSetResponses } from './itemSetResponses.js';
import { groupSnapshotEntries } from '../utils/homebrewSnapshotSources.js';
import type { EntryWithRules, ItemSetsData } from '@heroic4e/shared/interpreter';

export interface SnapshotFailure { stage: string; message: string }

/**
 * Stages whose failure DEGRADES the snapshot rather than invalidating it.
 *
 * Both of this runtime's equipment-details reads are load-time re-reads of
 * something the save already carries — the item rules and the parsed Property
 * effects. Losing one means the character keeps what it was saved with, which
 * is a derivation and not a hole in one. Named here rather than guessed at the
 * call site because the transport records the failure by URL, underneath
 * whatever the caller catches.
 */
const ENRICHMENT_STAGE = /(?:^|\/)api\/interpreter\/equipment-details(?:$|\?)|^equipment (?:rules|properties)$/;

export interface BuilderSnapshotRuntime {
  headless: true;
  fetch: typeof fetch;
  initInterpreterData(): Promise<{ scaffolding: EntryWithRules[]; nameMap: Record<string, string> }>;
  loadEntryBundle(id: string): Promise<EntryWithRules[]>;
  loadEntryBundles(ids: string[]): Promise<EntryWithRules[]>;
  fetchItemSets(ids: string[]): Promise<ItemSetsData>;
  track<T>(stage: string, promise: Promise<T>): Promise<T>;
  fail(stage: string, error: unknown): void;
  assertActive(): void;
  drain(tick: () => Promise<unknown>): Promise<void>;
  dispose(): void;
  failures: SnapshotFailure[];
  /** Enrichment stages that failed. The snapshot is still valid; the
   *  character simply kept what it was saved with. */
  warnings: SnapshotFailure[];
}

/** No shared caches, Pinia, IndexedDB or preference-dependent overlays. The one source besides the API is
 *  the save's own homebrew snapshot (`homebrewEntries`): the converted bundles of the pack entries the
 *  character uses, embedded at save time, served here for `homebrew:` ids the way the live builder serves
 *  them from its cache (deriveCharacterSnapshot decides which references qualify). */
export function createCharacterSnapshotData(options: {
  fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal;
  checkEntry?: (entry: EntryWithRules) => void;
  homebrewEntries?: EntryWithRules[];
} = {}): BuilderSnapshotRuntime {
  const transport = options.fetch ?? globalThis.fetch.bind(globalThis);
  const controller = new AbortController();
  const pending = new Set<Promise<unknown>>();
  const failures: SnapshotFailure[] = [];
  const warnings: SnapshotFailure[] = [];
  const timeoutMs = Math.min(120000, Math.max(1, options.timeoutMs ?? 30000));
  const base = import.meta.env?.VITE_API_URL ?? '';
  let disposed = false;
  const fail = (stage: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    // An ENRICHMENT's failure degrades; it does not invalidate the snapshot.
    // The only things this runtime asks equipment-details for are the two
    // load-time re-reads — the item-rules refresh and the Property-effect
    // re-parse — and both leave the character with exactly what it was
    // SAVED with, which is a derivation, not a hole in one. Treating them as
    // failures made `deriveCharacterSnapshot` return `unresolved` and
    // `loadHeroSetup` throw, so one equipment-details outage took the delve
    // seat away from every character holding an official item. (The builder's
    // own equip-time fetches of the same endpoint are user actions and never
    // run under this runtime.)
    const list = ENRICHMENT_STAGE.test(stage) ? warnings : failures;
    if (!list.some(f => f.stage === stage && f.message === message)) list.push({ stage, message });
  };
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) abort();
  const deadline = setTimeout(abort, timeoutMs);
  const assertActive = () => {
    if (disposed || controller.signal.aborted) throw new Error('Snapshot cancelled or timed out');
  };
  function track<T>(stage: string, promise: Promise<T>): Promise<T> {
    const result = promise.then(value => { assertActive(); return value; }, error => { throw error; });
    const observed = result.then(() => {}, error => { fail(stage, error); });
    pending.add(observed);
    void observed.then(() => pending.delete(observed));
    return result;
  }
  const singleRequest: typeof fetch = (input, init) => track(String(input), (async () => {
    assertActive();
    let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Snapshot cancelled or timed out'));
      controller.signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      const response = await Promise.race([transport(input, { ...init, signal: controller.signal }), aborted]);
      assertActive();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await Promise.race([response.json(), aborted]);
      assertActive();
      const url = String(input);
      const ids: string[] = typeof init?.body === 'string' ? JSON.parse(init.body).ids ?? [] : [];
      if (url.includes('/equipment-details')) {
        if (!Array.isArray(data?.items) || data.items.some((e: {rawRules?: unknown}) => !Array.isArray(e.rawRules)) || ids.some(id => !data.items.some((e: {id?: string}) => e.id === id))) throw new Error('Missing equipment details');
      } else if (url.includes('/race-info/')) {
        if (!data || typeof data.languages !== 'string') throw new Error('Missing race information');
      } else if (url.includes('/entry-details')) {
        if (!Array.isArray(data?.entries) || ids.some(id => !data.entries.some((e: {id?: string; internalId?: string}) => e.id === id || e.internalId === id))) throw new Error('Missing entry details');
      } else if (url.includes('/resolve-ids')) {
        if (!Array.isArray(data?.entries) || ids.some(id => !data.entries.some((e: {id?: string}) => e.id === id))) throw new Error('Missing migration entries');
      }
      // Own the parsed response; neither shared transport objects nor caches escape.
      return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } finally { controller.signal.removeEventListener('abort', cancel); }
  })());
  // Store helpers issue these requests directly during restore. Split here so
  // only this isolated adapter changes; each chunk retains validation/abort tracking.
  const request: typeof fetch = (input, init) => track(String(input), (async () => {
    const url = String(input).split('?')[0];
    const boundary = url.endsWith('/api/interpreter/equipment-details') ? { limit: 30, field: 'items' }
      : url.endsWith('/api/builder/resolve-ids') ? { limit: 200, field: 'entries' }
      : url.endsWith('/api/builder/entry-details') ? { limit: 150, field: 'entries' } : null;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (!boundary || !Array.isArray(body?.ids) || body.ids.length <= boundary.limit) return singleRequest(input, init);
    const ids = [...new Set(body.ids)];
    const rows: unknown[] = [];
    for (let i = 0; i < ids.length; i += boundary.limit) {
      const response = await singleRequest(input, { ...init, body: JSON.stringify({ ...body, ids: ids.slice(i, i + boundary.limit) }) });
      const data = await response.json();
      assertActive();
      rows.push(...data[boundary.field]);
    }
    return new Response(JSON.stringify({ [boundary.field]: rows }), { headers: { 'Content-Type': 'application/json' } });
  })());
  const json = async (url: string, body?: unknown) => {
    const r = await request(`${base}${url}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return r.json();
  };
  function entries(value: unknown, roots: string[] = []): EntryWithRules[] {
    if (!Array.isArray(value) || value.some(e => !e || typeof e.internalId !== 'string' || !Array.isArray(e.rules))) throw new Error('Malformed rule bundle');
    if (roots.some(id => !value.some(e => e.internalId === id))) throw new Error('Missing rule bundle root');
    for (const entry of value) options.checkEntry?.(entry);
    return structuredClone(value);
  }
  const cache = new Map<string, EntryWithRules[]>();
  // Snapshot-served homebrew, grouped by root id (a synthesized child is `<root>#trait0`), the grouping
  // homebrewResolve's seedHomebrewCache uses. 0.8.342: a part-imported root's group also holds the pack elements its
  // bundle carries under their ORIGINAL ids (a class's features, a picked build); such an id is served from the
  // group that carries it, never asked of the compendium, which has never heard of it.
  const { byRoot: homebrewByRoot, carrierOf } = groupSnapshotEntries(options.homebrewEntries ?? []);
  const isHomebrew = (id: string) => id.startsWith('homebrew:') || carrierOf.has(id);
  const loadEntryBundles = (ids: string[]) => track('bundles', (async () => {
    assertActive();
    for (const id of new Set(ids.filter(isHomebrew))) {
      if (cache.has(id)) continue;
      const group = homebrewByRoot.get(carrierOf.get(id) ?? id.split('#')[0]);
      if (!group) throw new Error(`Missing homebrew bundle root ${id}`);
      cache.set(id, structuredClone(group));
    }
    const missing = [...new Set(ids)].filter(id => !isHomebrew(id) && !cache.has(id));
    for (let i = 0; i < missing.length; i += 20) {
      const chunk = missing.slice(i, i + 20);
      const data = await json('/api/interpreter/entry-bundles', { ids: chunk });
      const bundle = entries(data.entries, chunk);
      for (const id of chunk) cache.set(id, bundle);
    }
    return structuredClone([...new Map(ids.flatMap(id => cache.get(id) ?? []).map(e => [e.internalId, e])).values()]);
  })());
  return {
    headless: true, fetch: request, track, fail, failures, warnings, assertActive,
    initInterpreterData: () => track('initialization', (async () => {
      const [rules, names] = await Promise.all([json('/api/interpreter/scaffolding'), json('/api/interpreter/name-map')]);
      if (!Array.isArray(rules?.entries) || !rules.entries.length) throw new Error('Missing scaffolding');
      if (!names?.map || !Object.keys(names.map).length || typeof names.map !== 'object' || Object.values(names.map).some(n => typeof n !== 'string')) throw new Error('Malformed name map');
      return { scaffolding: entries(rules.entries), nameMap: structuredClone(names.map) };
    })()),
    loadEntryBundles, loadEntryBundle: id => loadEntryBundles([id]),
    fetchItemSets: ids => track('item sets', (async () => {
      if (!ids.length) return { membership: {}, sets: [] };
      const unique = [...new Set(ids)];
      const chunks: ItemSetsData[] = [];
      for (let i = 0; i < unique.length; i += 50) {
        chunks.push(await json('/api/interpreter/item-sets', { itemInternalIds: unique.slice(i, i + 50) }));
      }
      return mergeItemSetResponses(chunks);
    })()),
    async drain(tick) {
      // Bound both time and cascades; microtask turns capture nested hydration.
      for (let turn = 0; turn < 100; turn++) {
        assertActive();
        await tick();
        assertActive();
        if (pending.size) {
          let cancel!: () => void;
          const aborted = new Promise<never>((_, reject) => {
            cancel = () => reject(new Error('Snapshot cancelled or timed out'));
            controller.signal.addEventListener('abort', cancel, { once: true });
          });
          try { await Promise.race([Promise.all([...pending]), aborted]); }
          finally { controller.signal.removeEventListener('abort', cancel); }
          continue;
        }
        await tick();
        assertActive();
        if (!pending.size) return;
      }
      throw new Error('Snapshot hydration did not settle');
    },
    dispose() { disposed = true; clearTimeout(deadline); controller.abort(); options.signal?.removeEventListener('abort', abort); cache.clear(); },
  };
}
