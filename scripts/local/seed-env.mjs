/**
 * The browser pieces the client's own modules need, for the seed (scripts/local/seed.mjs), which runs them in Node
 * so that every document it makes is written by the same code the app uses. Load with both imports, tsx first:
 *
 *   node --import tsx --import ./scripts/local/seed-env.mjs scripts/local/seed.mjs
 *
 * - `import.meta.env` as the development client sees it in emulator mode (the ports come from the LOCAL_* variables);
 * - a loopback `location` (the client's emulator mode refuses any other page);
 * - an in-memory localStorage and an IndexedDB that never holds anything (the rules engine's cache layer).
 */
import { register } from 'node:module';
import { LOCAL_PROJECT_ID, resolvePorts } from './config.mjs';

register('./client-hooks.mjs', import.meta.url);

const ports = resolvePorts();
const origin = `http://127.0.0.1:${ports.client}`;

globalThis.__VITE_ENV__ = {
  DEV: true,
  PROD: false,
  MODE: 'development',
  BASE_URL: '/',
  VITE_FIREBASE_EMULATORS: 'true',
  VITE_FIREBASE_PROJECT_ID: LOCAL_PROJECT_ID,
  VITE_FIREBASE_EMULATOR_AUTH_PORT: String(ports.auth),
  VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: String(ports.firestore),
  VITE_FIREBASE_EMULATOR_STORAGE_PORT: String(ports.storage),
  // The seed talks to the API directly (there is no development server's proxy in Node).
  VITE_API_URL: `http://127.0.0.1:${ports.api}`,
};

if (typeof globalThis.location === 'undefined') {
  globalThis.location = {
    hostname: '127.0.0.1', host: `127.0.0.1:${ports.client}`, port: String(ports.client), protocol: 'http:',
    origin, href: `${origin}/`, pathname: '/', search: '', hash: '',
  };
}

const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: k => { store.delete(k); },
  clear: () => { store.clear(); },
  key: i => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

class Req { constructor(result) { this.result = result; this.onsuccess = null; this.onerror = null; queueMicrotask(() => this.onsuccess?.({ target: this })); } }
class Store { get() { return new Req(undefined); } getAll() { return new Req([]); } put() { return new Req(undefined); } delete() { return new Req(undefined); } clear() { return new Req(undefined); } }
class Tx { constructor() { this.oncomplete = null; this.onerror = null; queueMicrotask(() => this.oncomplete?.()); } objectStore() { return new Store(); } }
class Db { constructor() { this.objectStoreNames = { contains: () => true }; } transaction() { return new Tx(); } createObjectStore() { return new Store(); } close() {} }
globalThis.indexedDB = {
  open() { const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: new Db() }; queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); }); return req; },
};
