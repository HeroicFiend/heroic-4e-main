/**
 * The client's runtime, headless — for scripts that compile a sheet THROUGH the sheet's own path
 * (packages/client/src/proving/heroSetup.ts) outside a browser. Load with both imports, tsx first:
 *
 *   node --import tsx --import ./scripts/lib/client-env.mjs scripts/lib/seated-audit.mjs
 *
 * What it provides (the store harness's shim does the same for the builder store; that one replays
 * recorded fixtures, this one talks to the API):
 *  - `import.meta.env` rewritten to `globalThis.__VITE_ENV__` (tests/store-harness/hooks.mjs), with
 *    VITE_API_URL pointing at the API (H4E_API, else the deployed site in the site settings, SITE_ORIGIN — the
 *    deployed data carries the curation patches the local mirror does not — else the local API, said in one line)
 *    and DEV on so the interpreter loads bundles from the API, not static files;
 *  - an in-memory localStorage and an always-miss IndexedDB (the interpreter's cache layer);
 *  - a GET cache in front of fetch, so a hundred sheets do not fetch the same card a hundred times.
 */
import { register } from 'node:module';
import { compendiumApiBase, projectId } from './site-settings.mjs';
import { LOCAL_PROJECT_ID } from '../local/config.mjs';

register('../../tests/store-harness/hooks.mjs', import.meta.url);

globalThis.__VITE_ENV__ = {
  DEV: true,
  VITE_API_URL: process.env.H4E_API ?? compendiumApiBase({ label: 'client-env' }),
  // Never used to sign in (the key is a placeholder): the configured project when there is one, else the local one.
  VITE_FIREBASE_API_KEY: 'headless', VITE_FIREBASE_PROJECT_ID: projectId() ?? LOCAL_PROJECT_ID,
};

const lsMap = new Map();
globalThis.localStorage = {
  getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => { lsMap.set(k, String(v)); },
  removeItem: k => { lsMap.delete(k); },
  clear: () => { lsMap.clear(); },
  key: i => [...lsMap.keys()][i] ?? null,
  get length() { return lsMap.size; },
};

class FakeRequest { constructor(result) { this.result = result; this.onsuccess = null; this.onerror = null; queueMicrotask(() => this.onsuccess?.({ target: this })); } }
class FakeStore { get() { return new FakeRequest(undefined); } getAll() { return new FakeRequest([]); } put() { return new FakeRequest(undefined); } delete() { return new FakeRequest(undefined); } clear() { return new FakeRequest(undefined); } }
class FakeTx { constructor() { this.oncomplete = null; this.onerror = null; queueMicrotask(() => this.oncomplete?.()); } objectStore() { return new FakeStore(); } }
class FakeDB { constructor() { this.objectStoreNames = { contains: () => true }; } transaction() { return new FakeTx(); } createObjectStore() { return new FakeStore(); } close() {} }
globalThis.indexedDB = {
  open() { const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: new FakeDB() }; queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); }); return req; },
};

const realFetch = globalThis.fetch;
const getCache = new Map();
globalThis.__h4eFetchStats = { requests: 0, cached: 0, retries: 0 };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** The API rate-limits (429) and a Cloud Run revision swap answers 5xx for a moment: back off and retry, up to six times. */
const fetchWithBackoff = async (input, init) => {
  let res;
  for (let attempt = 0; attempt < 6; attempt++) {
    res = await realFetch(input, init);
    if (res.status !== 429 && res.status < 500) return res;
    globalThis.__h4eFetchStats.retries += 1;
    const retryAfter = parseFloat(res.headers.get('retry-after') ?? '') * 1000;
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1500 * 2 ** attempt);
  }
  return res;
};
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') { globalThis.__h4eFetchStats.requests += 1; return fetchWithBackoff(input, init); }
  if (getCache.has(url)) { globalThis.__h4eFetchStats.cached += 1; const c = getCache.get(url); return new Response(c.body, { status: c.status, headers: c.headers }); }
  globalThis.__h4eFetchStats.requests += 1;
  const res = await fetchWithBackoff(input, init);
  const body = await res.arrayBuffer();
  const headers = { 'Content-Type': res.headers.get('content-type') ?? 'application/json' };
  getCache.set(url, { body, status: res.status, headers });
  return new Response(body, { status: res.status, headers });
};
