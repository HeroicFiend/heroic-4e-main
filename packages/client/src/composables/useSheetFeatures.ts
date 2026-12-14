/**
 * 0.8.363 (lane T2 item 4 — rwRO9d6l, sTxamgem): the Features group on the sheet's play views (Digital,
 * Classic, Dense). The campaign table's power bar lists the hero's features that have something to do (Nature's Wrath,
 * Shadow Walk, Sneak Attack …) in a group of its own; the sheets listed them only as names among the class features.
 *
 * This is the SAME list from the SAME function — `useTableFeatures` (the delve's loader `loadHeroSources` and the
 * shared `compileFeature`, read by `tableFeaturesFrom`) — fed from the character the sheet shows (the builder store's
 * own payload). Each feature keeps its action type, its use limit, its moment and its text; the table-only Use button is
 * not offered on a sheet. As on the table, a feature the sheet also lists as a power stays a power.
 */
import { computed } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useTableFeatures } from './useTableFeatures.js';

/** The sheet's group key, opened and closed like the power groups (useSheetGroupCollapse). */
export const SHEET_FEATURES_GROUP = 'Features';

export function useSheetFeatures(opts: { powerNames: () => string[] }) {
  const store = useBuilderV3Store();
  // The payload as text, so the loader runs again only when the character itself changes (a fresh object on every read
  // of the store would reload the features on every keystroke elsewhere on the page).
  const payloadText = computed(() => {
    if (!store.classInternalId && !store.raceInternalId) return '';
    try { return JSON.stringify(store.serializePayload()); } catch { return ''; }
  });
  const build = computed(() => (payloadText.value ? JSON.parse(payloadText.value) as Record<string, unknown> : null));
  const { features, loading } = useTableFeatures({
    build,
    level: computed(() => store.level || 1),
    abilities: computed(() => (store.totalAbilities ?? {}) as unknown as Record<string, number>),
    className: computed(() => store.className ?? null),
    barNames: computed(() => opts.powerNames()),
  });
  return { features, loading };
}
