/**
 * The character's race's example names and height/weight ranges (qfGa8GHw), read from the race's own compendium entry
 * (an official race by internal id — the entries route takes one — or a homebrew race through the homebrew resolver)
 * and parsed by utils/raceBiography.ts. One request per race per session.
 */
import { ref, watch } from 'vue';
import { api } from '../api/client.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { raceBiographyData, type RaceBiographyData } from '../utils/raceBiography.js';

const cache = new Map<string, Promise<RaceBiographyData | null>>();

export function loadRaceBiographyData(raceId: string): Promise<RaceBiographyData | null> {
  let p = cache.get(raceId);
  if (!p) {
    p = api.getEntry(raceId)
      .then(r => raceBiographyData((r.entry?.fields ?? null) as Record<string, unknown> | null))
      .catch(() => { cache.delete(raceId); return null; });
    cache.set(raceId, p);
  }
  return p;
}

export function useRaceBiography() {
  const store = useBuilderV3Store();
  const data = ref<RaceBiographyData | null>(null);
  const loading = ref(false);
  watch(() => store.raceInternalId as string | null, async (id) => {
    data.value = null;
    if (!id) return;
    loading.value = true;
    const d = await loadRaceBiographyData(id);
    if (store.raceInternalId === id) { data.value = d; loading.value = false; }
  }, { immediate: true });
  return { data, loading };
}
