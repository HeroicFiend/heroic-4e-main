<script setup lang="ts">
/**
 * PartyWishlistCard — DM view of the party's item wishlists (roadmap A3).
 * Players star items in the compendium; this aggregates their lists so
 * treasure parcels can be things people actually want (DMG p.125).
 * Loads lazily on expand — zero reads for DMs who never open it.
 */
import { ref } from 'vue';
import { getPartyWishlists, type WishlistItem } from '../../firebaseWishlist.js';

const props = defineProps<{ members: Array<{ uid: string; username: string }> }>();

const open = ref(false);
const loading = ref(false);
const loaded = ref(false);
const lists = ref<Array<{ uid: string; username: string; items: WishlistItem[] }>>([]);

async function toggle(): Promise<void> {
  open.value = !open.value;
  if (!open.value || loaded.value) return;
  loading.value = true;
  try {
    const byUid = await getPartyWishlists(props.members.map(m => m.uid));
    lists.value = props.members.map(m => ({ uid: m.uid, username: m.username, items: byUid[m.uid] ?? [] }));
    loaded.value = true;
  } catch { /* shows the empty note */ }
  loading.value = false;
}

function refresh(): void {
  loaded.value = false;
  if (open.value) { open.value = false; void toggle(); }
}
defineExpose({ refresh });
</script>

<template>
  <div class="pw-card">
    <button class="pw-toggle" @click="toggle">
      <UiGlyph name="gift" /> Party wishlists {{ open ? '▾' : '▸' }}
    </button>
    <template v-if="open">
      <p v-if="loading" class="pw-note"><UiLoading /></p>
      <template v-else>
        <div v-for="l in lists" :key="l.uid" class="pw-member">
          <div class="pw-member-name">@{{ l.username }}</div>
          <p v-if="l.items.length === 0" class="pw-note">Nothing wished for yet.</p>
          <div v-else class="pw-items">
            <router-link
              v-for="it in l.items" :key="it.id"
              :to="`/entry/${it.id}`"
              class="pw-item"
            >
              <span class="pw-item-name">{{ it.name }}</span>
              <span class="pw-item-meta">
                <template v-if="it.level != null">Lvl {{ it.level }}</template>
                <template v-if="it.goldCost"> · {{ it.goldCost.toLocaleString() }} gp</template>
              </span>
            </router-link>
          </div>
        </div>
        <p class="pw-hint">Players add items with the gift button on any compendium item (its row, its page or the builder's item browser) and see their own list under Wishlist in the compendium. Seed treasure parcels from here.</p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.pw-card { margin-top: var(--space-3); }

.pw-toggle {
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); padding: var(--space-1) var(--space-3);
  font-size: var(--text-base); cursor: pointer;
}
.pw-toggle:hover { border-color: var(--accent-gold, #c9a227); }

.pw-member { margin-top: var(--space-2); }
.pw-member-name { font-weight: 700; font-size: var(--text-base); }

.pw-items { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: 4px; }
.pw-item {
  display: inline-flex; gap: 6px; align-items: baseline;
  border: 1px solid var(--border-primary); border-radius: 999px;
  padding: 2px 10px; text-decoration: none; font-size: var(--text-xs);
}
.pw-item:hover { border-color: var(--accent-gold, #c9a227); }
.pw-item-name { color: var(--text-primary); }
.pw-item-meta { color: var(--text-muted, #888); font-size: var(--text-2xs); }

.pw-note { color: var(--text-muted, #888); font-size: var(--text-xs); margin: 4px 0; }
.pw-hint { color: var(--text-muted, #888); font-size: var(--text-2xs); margin: var(--space-2) 0 0; }
</style>
