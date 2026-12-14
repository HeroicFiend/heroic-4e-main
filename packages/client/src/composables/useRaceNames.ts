/**
 * The compendium's race names, loaded once per session and shared.
 *
 * The Feats step needs them to tell a racial feat from a general one. It used
 * to carry its own hand-typed list, which never had the Dragon-magazine and
 * Monster-Manual races on it (a user's Hobgoblin feats read as General). This
 * asks the same endpoint the Race step asks and caches the answer; callers
 * get the fallback list until it arrives, so nothing waits on the network.
 */
import { ref } from 'vue';
import { buildRaceNameSet } from '../utils/featCategory.js';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/** Lowercased race names + subrace parent words. Starts as the fallback. */
export const raceNameSet = ref<Set<string>>(buildRaceNameSet([]));

let loaded = false;
let inFlight: Promise<void> | null = null;

export function loadRaceNames(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (inFlight) return inFlight;
  const url = BASE ? `${BASE}/api/builder/races` : '/api/builder/races';
  inFlight = fetch(url)
    .then(res => (res.ok ? res.json() : []))
    .then((rows: unknown) => {
      const names = Array.isArray(rows)
        ? rows.map(r => String((r as { name?: unknown })?.name ?? '')).filter(Boolean)
        : [];
      if (names.length > 0) {
        raceNameSet.value = buildRaceNameSet(names);
        loaded = true;
      }
    })
    .catch(() => { /* fallback list stands */ })
    .finally(() => { inFlight = null; });
  return inFlight;
}

export function useRaceNames() {
  void loadRaceNames();
  return { raceNameSet };
}
