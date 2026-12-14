/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss): the signed-in viewer's homebrew visibility context — which campaigns they
 * run or play in, what those campaigns reveal, which items were given to their characters (utils/homebrewVisibility.ts
 * for the rule). useGiftInbox fills it once the viewer's campaigns are read; the homebrew bridge filters DM-only items
 * with it. Until it is filled, a DM-only item shows only to its pack's owner. A module of its own so the bridge (and
 * the store harness) can read it without importing the Firestore watchers.
 */
import { shallowRef, ref, watch } from 'vue';
import { emptyVisibilityContext, type HomebrewVisibilityContext } from '../utils/homebrewVisibility.js';

export const homebrewVisibilityContext = shallowRef<HomebrewVisibilityContext>(emptyVisibilityContext());

export function setHomebrewVisibilityContext(ctx: HomebrewVisibilityContext): void {
  homebrewVisibilityContext.value = ctx;
}

/** 0.8.351 (H-GIFT2): true once the context above reflects the signed-in viewer's campaigns and gifts (or there is no
 *  viewer). A page that judges ONE entry (a deep link) waits for it, so a revealed entry does not read "not found" in
 *  the first second after page load. */
export const homebrewVisibilityReady = ref(false);

export function markHomebrewVisibilityReady(ready: boolean): void {
  homebrewVisibilityReady.value = ready;
}

/** Resolves when the context is ready, or after `timeoutMs` (the judgement then uses what has loaded). */
export function whenHomebrewVisibilityReady(timeoutMs = 8000): Promise<boolean> {
  if (homebrewVisibilityReady.value) return Promise.resolve(true);
  return new Promise(resolve => {
    let stop: (() => void) | null = null;
    const timer = setTimeout(() => { stop?.(); resolve(false); }, timeoutMs);
    stop = watch(homebrewVisibilityReady, (v) => {
      if (!v) return;
      clearTimeout(timer);
      stop?.();
      resolve(true);
    });
  });
}
