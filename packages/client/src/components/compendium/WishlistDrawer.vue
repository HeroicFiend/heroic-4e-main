<script setup lang="ts">
/**
 * Wishlist drawer (KEHaSnwt: "I can't figure out how as a player to see all the stuff I've wishlisted in one
 * place"). The signed-in player's own wishlist — the list the DM's Party Wishlists card and the treasure parcels read —
 * grouped by category like the pinboard, with a sort, a category filter and a name search.
 */
import { compendiumCategoryLabel } from '../../utils/compendiumCategoryLabel.js';
import { ref, computed } from 'vue';
import { useWishlist, sortWishlist, filterWishlist, type WishlistSort } from '../../composables/useWishlist.js';

const emit = defineEmits<{ close: [] }>();
const wishlist = useWishlist();

const sortBy = ref<WishlistSort>('added');
const category = ref('');
const search = ref('');

const SORTS: Array<{ id: WishlistSort; label: string }> = [
  { id: 'added', label: 'Newest first' },
  { id: 'name', label: 'Name' },
  { id: 'level', label: 'Level' },
  { id: 'price', label: 'Price' },
];

/** The compendium's own category names ("Magic Items", not "Item"). */
const catLabel = compendiumCategoryLabel;

const categories = computed(() => [...new Set(wishlist.items.value.map(i => i.category))].sort());
const shown = computed(() => sortWishlist(filterWishlist(wishlist.items.value, category.value, search.value), sortBy.value));
/** Grouped by category (as the pinboard is), each group in the chosen order. */
const groups = computed(() => {
  const by = new Map<string, typeof shown.value>();
  for (const it of shown.value) {
    const list = by.get(it.category);
    if (list) list.push(it); else by.set(it.category, [it]);
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
});

function price(gp: number | null): string {
  if (gp == null) return '';
  return gp >= 1000 ? `${(gp / 1000).toFixed(gp % 1000 === 0 ? 0 : 1)}k gp` : `${gp} gp`;
}
</script>

<template>
  <div class="wish-backdrop" @click.self="emit('close')">
    <aside class="wish-drawer" role="dialog" aria-label="Your wishlist">
      <header class="wish-header">
        <h2 class="wish-title"><UiGlyph name="gift" /> Wishlist <span class="wish-count">{{ wishlist.count.value }}</span></h2>
        <button class="wish-close" aria-label="Close" @click="emit('close')"><UiGlyph name="x" /></button>
      </header>

      <p v-if="!wishlist.signedIn.value" class="wish-empty">Sign in to keep a wishlist your DM can see.</p>
      <p v-else-if="wishlist.count.value === 0" class="wish-empty">
        Nothing on your wishlist yet. Tap the gift on any item (here in the compendium, on its page, or in the
        builder's item browser) to add it. Your DM sees the party's wishlists when planning treasure.
      </p>

      <template v-else>
        <div class="wish-controls">
          <input v-model="search" class="wish-search" type="search" placeholder="Search your wishlist…" aria-label="Search your wishlist" />
          <select v-model="sortBy" class="wish-select" aria-label="Sort">
            <option v-for="s in SORTS" :key="s.id" :value="s.id">{{ s.label }}</option>
          </select>
          <select v-if="categories.length > 1" v-model="category" class="wish-select" aria-label="Category">
            <option value="">All categories</option>
            <option v-for="c in categories" :key="c" :value="c">{{ catLabel(c) }}</option>
          </select>
        </div>
        <div class="wish-body">
          <p v-if="shown.length === 0" class="wish-empty">Nothing matches.</p>
          <div v-for="[cat, list] in groups" :key="cat" class="wish-group">
            <h3 class="wish-group-title">{{ catLabel(cat) }} <span class="wish-group-count">{{ list.length }}</span></h3>
            <div v-for="it in list" :key="it.id" class="wish-row">
              <router-link :to="`/entry/${it.id}`" class="wish-link" @click="emit('close')">
                {{ it.name }}<span v-if="it.level != null" class="wish-meta">Lvl {{ it.level }}</span><span v-if="it.goldCost != null" class="wish-meta">{{ price(it.goldCost) }}</span>
              </router-link>
              <button class="wish-remove" :aria-label="`Take ${it.name} off your wishlist`" title="Take it off your wishlist" @click="wishlist.remove(it.id)"><UiGlyph name="x" /></button>
            </div>
          </div>
        </div>
      </template>
    </aside>
  </div>
</template>

<style scoped>
.wish-backdrop { position: fixed; inset: 0; z-index: 200; background: rgba(0, 0, 0, 0.5); display: flex; justify-content: flex-end; }
.wish-drawer {
  width: 400px; max-width: 94vw; height: 100%;
  background: var(--bg-secondary); border-left: 1px solid var(--border-primary);
  display: flex; flex-direction: column;
}
.wish-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-primary);
}
.wish-title { display: flex; align-items: center; gap: 8px; font-size: var(--text-lg); font-weight: 700; }
.wish-title :deep(.ui-glyph) { color: var(--accent-blue); }
.wish-count { color: var(--accent-blue); font-size: var(--text-sm); }
.wish-close {
  display: flex; align-items: center; justify-content: center; width: 36px; height: 36px;
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); cursor: pointer;
}
.wish-close:hover { color: var(--text-primary); border-color: var(--accent-blue); }
.wish-empty { padding: var(--space-4); color: var(--text-muted); font-size: var(--text-sm); line-height: 1.5; }
.wish-controls { display: flex; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-3) var(--space-3) 0; }
.wish-search {
  flex: 1 1 100%; min-width: 0; background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); color: var(--text-primary); font-size: var(--text-sm); padding: 6px 8px;
}
.wish-select {
  flex: 1; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm); padding: 5px 6px;
}
.wish-body { flex: 1; overflow-y: auto; padding: var(--space-2) var(--space-3); }
.wish-group { margin-bottom: var(--space-3); }
.wish-group-title {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted);
  padding-bottom: 4px; border-bottom: 1px solid var(--border-subtle); margin-bottom: 4px;
}
.wish-group-count { color: var(--accent-blue); }
.wish-row { display: flex; align-items: center; gap: var(--space-2); min-height: 36px; }
@media (pointer: coarse) { .wish-row { min-height: 44px; } }
.wish-link {
  flex: 1; min-width: 0; color: var(--text-primary); text-decoration: none; font-size: var(--text-sm);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.wish-link:hover { color: var(--accent-blue); }
.wish-meta { margin-left: 6px; font-size: var(--text-xs); color: var(--text-muted); }
.wish-remove {
  display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex-shrink: 0;
  background: none; border: none; border-radius: var(--border-radius-sm); color: var(--text-muted); cursor: pointer;
}
.wish-remove:hover { color: var(--accent-red); background: var(--bg-hover); }
@media (pointer: coarse) { .wish-remove { width: 44px; height: 44px; } }
</style>
