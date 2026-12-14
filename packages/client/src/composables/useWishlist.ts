/**
 * The signed-in player's item wishlist, shared by every screen that shows a wishlist button (KEHaSnwt).
 *
 * "Wishlist and pinning are confusingly similar": both were a star, the wishlist button lived only on the full item
 * page, and a player had nowhere to see their own list. The wishlist now has its own glyph (Lucide `gift`), a button on
 * the compendium's item rows, the quick view and the builder's item browser, and one drawer listing it with sort and
 * filter (components/compendium/WishlistDrawer.vue). Storage is unchanged: wishlists/{uid}/items/{entryId}
 * (firebaseWishlist.ts), which the DM's Party Wishlists card and the treasure parcels read.
 *
 * Module-level state: one list per tab, loaded when the user signs in, updated optimistically on a toggle.
 */
import { ref, computed, watch } from 'vue';
import { useFirebaseAuth } from '../firebase.js';
import type { WishlistItem } from '../firebaseWishlist.js';

/** The categories a wishlist takes: things a character can own (the full item page's own test, plus implements). */
export const WISHLIST_CATEGORIES: ReadonlySet<string> = new Set(['weapon', 'armor', 'gear', 'item', 'magic-item', 'superior-implement']);
export function canWishlist(category: string | null | undefined): boolean {
  return WISHLIST_CATEGORIES.has(String(category ?? ''));
}

export type WishlistSort = 'added' | 'name' | 'level' | 'price';

function addedMs(v: unknown): number {
  if (v && typeof v === 'object') {
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  return typeof v === 'number' ? v : 0;
}

/** Sort a copy: newest first, by name, by level (low first, no level last), by price (low first, none last). */
export function sortWishlist<T extends Pick<WishlistItem, 'name' | 'level' | 'goldCost' | 'addedAt'>>(items: readonly T[], by: WishlistSort): T[] {
  const list = [...items];
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  const nullLast = (x: number | null | undefined) => (x == null ? Number.POSITIVE_INFINITY : x);
  if (by === 'name') return list.sort(byName);
  if (by === 'level') return list.sort((a, b) => nullLast(a.level) - nullLast(b.level) || byName(a, b));
  if (by === 'price') return list.sort((a, b) => nullLast(a.goldCost) - nullLast(b.goldCost) || byName(a, b));
  return list.sort((a, b) => addedMs(b.addedAt) - addedMs(a.addedAt));
}

/** Filter by category ('' = all) and a name search. */
export function filterWishlist<T extends Pick<WishlistItem, 'name' | 'category'>>(items: readonly T[], category: string, search: string): T[] {
  const q = search.trim().toLowerCase();
  return items.filter(i => (!category || i.category === category) && (!q || i.name.toLowerCase().includes(q)));
}

const items = ref<WishlistItem[]>([]);
const loaded = ref(false);
let started = false;
let loadedFor: string | null = null;

function start() {
  if (started) return;
  started = true;
  const { currentUser } = useFirebaseAuth();
  watch(currentUser, async (user) => {
    if (!user) { items.value = []; loaded.value = false; loadedFor = null; return; }
    if (loadedFor === user.uid) return;
    loadedFor = user.uid;
    try {
      const { getWishlist } = await import('../firebaseWishlist.js');
      items.value = await getWishlist(user.uid, 500);
      loaded.value = true;
    } catch { /* offline — buttons read unlit; the next toggle still writes */ }
  }, { immediate: true });
}

export interface WishlistEntry {
  id: string;
  internalId?: string | null;
  name: string;
  category: string;
  level?: number | null;
  goldCost?: number | null;
}

export function useWishlist() {
  start();
  const { currentUser } = useFirebaseAuth();
  const ids = computed(() => new Set(items.value.map(i => i.id)));
  const count = computed(() => items.value.length);
  const busy = ref(new Set<string>());

  function isWishlisted(id: string): boolean {
    return ids.value.has(id);
  }

  /** Add or remove; the button reads the new state at once and goes back if the write fails. */
  async function toggle(entry: WishlistEntry): Promise<boolean> {
    const user = currentUser.value;
    if (!user || busy.value.has(entry.id)) return false;
    busy.value = new Set([...busy.value, entry.id]);
    const before = items.value;
    const wl = await import('../firebaseWishlist.js');
    try {
      if (ids.value.has(entry.id)) {
        items.value = before.filter(i => i.id !== entry.id);
        await wl.removeWishlistItem(user.uid, entry.id);
      } else {
        const row = {
          id: entry.id,
          internalId: entry.internalId ?? entry.id,
          name: entry.name,
          category: entry.category,
          level: entry.level ?? null,
          goldCost: entry.goldCost ?? null,
        };
        items.value = [{ ...row, addedAt: Date.now() }, ...before];
        await wl.addWishlistItem(user.uid, row);
      }
      return true;
    } catch {
      items.value = before;
      return false;
    } finally {
      const next = new Set(busy.value); next.delete(entry.id); busy.value = next;
    }
  }

  async function remove(id: string): Promise<void> {
    const it = items.value.find(i => i.id === id);
    if (it) await toggle(it);
  }

  return { items, loaded, count, isWishlisted, toggle, remove, busy, signedIn: computed(() => !!currentUser.value) };
}
