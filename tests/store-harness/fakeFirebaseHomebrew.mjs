/**
 * Store-harness stand-in for packages/client/src/firebaseHomebrew.ts (0.8.342).
 *
 * The real module reads homebrew packs from Firestore, which a headless run cannot reach, so no store test could
 * load a homebrew pack end to end. hooks.mjs points every client import of firebaseHomebrew.js here. Everything is
 * the real module's, except the three reads homebrewResolve.ts uses to build a bundle: while a test has put packs on
 * `globalThis.__H4E_FAKE_HOMEBREW__` they are served from there; otherwise the real functions run as before.
 *
 *   globalThis.__H4E_FAKE_HOMEBREW__ = { packs: { [packId]: { pack: {...}, entries: [ { id, packId, ... } ] } } }
 */
export * from '../../packages/client/src/firebaseHomebrew.js';
import * as real from '../../packages/client/src/firebaseHomebrew.js';

const fake = () => globalThis.__H4E_FAKE_HOMEBREW__ ?? null;

export async function getHomebrewEntry(packId, entryId) {
  const f = fake();
  if (!f) return real.getHomebrewEntry(packId, entryId);
  return f.packs?.[packId]?.entries?.find(e => e.id === entryId) ?? null;
}

export async function getHomebrewPack(packId) {
  const f = fake();
  if (!f) return real.getHomebrewPack(packId);
  const p = f.packs?.[packId];
  return p ? { id: packId, ...p.pack } : null;
}

export async function listHomebrewEntries(packId) {
  const f = fake();
  if (!f) return real.listHomebrewEntries(packId);
  return [...(f.packs?.[packId]?.entries ?? [])];
}
