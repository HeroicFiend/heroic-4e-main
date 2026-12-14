/**
 * Shared contributor-badge state: one module-level cache of userBadges/{uid}
 * reads feeding both the BadgeChips component and name coloring, so any
 * number of chips + colored names for one user cost a single Firestore read.
 *
 * A user may pick which of their badges leads ('primary' on their doc —
 * rules restrict the write to exactly that field, value must be a badge they
 * hold). Display order: primary first, then registry (prestige) order.
 */
import { ref, watch, type Ref } from 'vue';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { BADGES, BADGE_MAP, type BadgeDef } from '../data/badges.js';

export interface UserBadgeState {
  ids: string[];
  primary: string | null;
}

const badgeCache = new Map<string, Promise<UserBadgeState>>();
const REGISTRY_ORDER = new Map(BADGES.map((b, i) => [b.id, i]));

export function fetchUserBadges(uid: string): Promise<UserBadgeState> {
  let p = badgeCache.get(uid);
  if (!p) {
    p = getDoc(doc(getDb(), 'userBadges', uid))
      .then(snap => {
        const data = snap.data() ?? {};
        const list = Array.isArray(data.badges)
          ? (data.badges as unknown[]).filter((b): b is string => typeof b === 'string')
          : [];
        const primary = typeof data.primary === 'string' && list.includes(data.primary)
          ? data.primary
          : null;
        return { ids: list, primary };
      })
      .catch(() => ({ ids: [], primary: null }));
    badgeCache.set(uid, p);
  }
  return p;
}

/** Drop the cached doc (after the owner changes their primary pick). */
export function invalidateBadgeCache(uid: string): void {
  badgeCache.delete(uid);
}

/** Owner-only: set (or clear) which badge leads. Rules enforce ownership. */
export async function setPrimaryBadge(uid: string, badgeId: string | null): Promise<void> {
  await updateDoc(doc(getDb(), 'userBadges', uid), { primary: badgeId });
  invalidateBadgeCache(uid);
}

/** BadgeDefs in display order: primary first, then registry (prestige) order. */
export function resolveBadges(state: UserBadgeState): BadgeDef[] {
  const defs = state.ids
    .map(id => BADGE_MAP.get(id))
    .filter((b): b is BadgeDef => !!b)
    .sort((a, b) => (REGISTRY_ORDER.get(a.id) ?? 99) - (REGISTRY_ORDER.get(b.id) ?? 99));
  if (state.primary) {
    const i = defs.findIndex(d => d.id === state.primary);
    if (i > 0) defs.unshift(defs.splice(i, 1)[0]);
  }
  return defs;
}

/**
 * Reactive color of a user's leading badge (their pick, else most
 * prestigious), or null for no badges. Bind to a name's `style.color`.
 */
export function usePrimaryBadgeColor(uid: Ref<string | null | undefined>): Ref<string | null> {
  const color = ref<string | null>(null);
  watch(uid, async (u) => {
    color.value = null;
    if (!u) return;
    const state = await fetchUserBadges(u);
    if (u !== uid.value) return; // uid changed while loading
    const best = resolveBadges(state)[0];
    color.value = best?.color ?? null;
  }, { immediate: true });
  return color;
}
