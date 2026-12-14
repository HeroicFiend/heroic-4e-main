<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import type { FirestoreHomebrewPack, HomebrewCategory } from '@heroic4e/shared';
import { listPublicPacks } from '../../firebaseHomebrew.js';
import { useAuthStore } from '../../stores/auth.js';
import { useHomebrew } from '../../composables/useHomebrew.js';

const auth = useAuthStore();
const homebrew = useHomebrew();
const { subscribe, unsubscribe, subscribedPacks, loadSubscribedPacks } = homebrew;

/** Sync subscribed check against loaded subscription state (same pattern as HomebrewPage). */
function isSubbed(packId: string): boolean {
  return subscribedPacks.value.some(p => p.id === packId);
}

const props = defineProps<{
  /** Pre-filter to one category (e.g. the community Monsters tab). */
  initialCategory?: HomebrewCategory;
}>();

const packs = ref<FirestoreHomebrewPack[]>([]);
const loading = ref(true);
const sortBy = ref<'subscribers' | 'recent'>('subscribers');
const filterCategory = ref<HomebrewCategory | ''>(props.initialCategory ?? '');
const searchQuery = ref('');

import { HOMEBREW_CATEGORY_LABELS } from '@heroic4e/shared';

const CATEGORIES: Array<{ value: HomebrewCategory | ''; label: string }> = [
  { value: '', label: 'All Categories' },
  ...Object.entries(HOMEBREW_CATEGORY_LABELS).map(([value, label]) => ({ value: value as HomebrewCategory, label })),
];

onMounted(() => { load(); void loadSubscribedPacks(); });
watch([sortBy, filterCategory], () => load());

async function load() {
  loading.value = true;
  try {
    let results = await listPublicPacks(sortBy.value, 50);
    if (filterCategory.value) {
      results = results.filter(p => p.categories.includes(filterCategory.value as HomebrewCategory));
    }
    if (searchQuery.value.trim()) {
      const q = searchQuery.value.toLowerCase();
      results = results.filter(p =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags?.some(t => t.toLowerCase().includes(q)) ||
        p.ownerUsername.toLowerCase().includes(q),
      );
    }
    packs.value = results;
  } finally {
    loading.value = false;
  }
}

function onSearch() {
  load();
}

async function toggleSubscribe(pack: FirestoreHomebrewPack) {
  if (!auth.currentUser) return;
  if (isSubbed(pack.id)) {
    await unsubscribe(pack.id);
  } else {
    await subscribe(pack.id);
  }
}

function categoryColor(cat: string): string {
  const colors: Record<string, string> = {
    power: 'var(--accent-blue)',
    feat: 'var(--accent-purple)',
    item: 'var(--accent-gold)',
    monster: '#e05252',
    race: '#5bbd72',
    class: 'var(--accent-amber)',
  };
  return colors[cat] ?? 'var(--text-muted)';
}
</script>

<template>
  <div class="pack-browser">
    <!-- Controls -->
    <div class="browser-controls">
      <input
        v-model="searchQuery"
        class="search-input"
        placeholder="Search packs, tags, authors..."
        @keydown.enter="onSearch"
      />
      <div class="sort-tabs">
        <button
          class="sort-tab"
          :class="{ 'sort-tab--active': sortBy === 'subscribers' }"
          @click="sortBy = 'subscribers'"
        >Popular</button>
        <button
          class="sort-tab"
          :class="{ 'sort-tab--active': sortBy === 'recent' }"
          @click="sortBy = 'recent'"
        >Recent</button>
      </div>
      <select v-model="filterCategory" class="category-filter">
        <option v-for="c in CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>
    </div>

    <div v-if="loading" class="browser-loading">Loading packs…</div>

    <div v-else-if="packs.length === 0" class="browser-empty">
      No public packs found. Be the first to share one!
    </div>

    <div v-else class="pack-grid">
      <div
        v-for="pack in packs"
        :key="pack.id"
        class="pack-card"
      >
        <div class="pack-card-top">
          <div class="pack-card-header">
            <router-link :to="{ name: 'homebrew-pack', params: { packId: pack.id } }" class="pack-name">
              {{ pack.name }}
            </router-link>
            <span class="pack-author">
              by
              <router-link :to="{ name: 'user-profile', params: { username: pack.ownerUsername } }" class="pack-author-link">
                @{{ pack.ownerUsername }}
              </router-link>
            </span>
          </div>
          <p v-if="pack.description" class="pack-desc">{{ pack.description }}</p>
        </div>
        <div class="pack-card-bottom">
          <div class="pack-cats">
            <span
              v-for="cat in pack.categories.slice(0, 4)"
              :key="cat"
              class="pack-cat"
              :style="{ color: categoryColor(cat), borderColor: categoryColor(cat) + '44' }"
            >{{ cat }}</span>
          </div>
          <div v-if="pack.tags?.length" class="pack-tags">
            <span v-for="tag in pack.tags.slice(0, 3)" :key="tag" class="pack-tag">{{ tag }}</span>
          </div>
          <div class="pack-meta">
            <span class="pack-stat">{{ Math.max(0, (pack.entryCount ?? 0) - (pack.hiddenEntryCount ?? 0)) }} entries</span>
            <span class="pack-stat">{{ pack.subscriberCount }} subs</span>
            <span v-if="pack.ratingAverage" class="pack-stat pack-rating">
              ★ {{ pack.ratingAverage.toFixed(1) }} ({{ pack.ratingCount }})
            </span>
          </div>
          <button
            v-if="auth.isSignedIn"
            class="subscribe-btn"
            :class="{ 'subscribe-btn--active': isSubbed(pack.id) }"
            @click="toggleSubscribe(pack)"
          >
            {{ isSubbed(pack.id) ? 'Subscribed' : 'Subscribe' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pack-browser { display: flex; flex-direction: column; gap: var(--space-4); }

.browser-controls {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.sort-tabs {
  display: flex;
  gap: 0;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}
.sort-tab {
  background: none;
  border: none;
  padding: 5px 14px;
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-muted);
  cursor: pointer;
  transition: background 0.1s;
}
.sort-tab:not(:last-child) { border-right: 1px solid var(--border-primary); }
.sort-tab--active { background: var(--bg-active); color: var(--text-primary); font-weight: 600; }

.search-input {
  flex: 1; min-width: 160px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 6px 10px;
  font-size: var(--text-sm);
  color: var(--text-primary);
}
.search-input::placeholder { color: var(--text-muted); }

.category-filter {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 5px 10px;
  font-size: var(--text-sm);
  color: var(--text-primary);
  cursor: pointer;
 
}

.browser-loading, .browser-empty {
  color: var(--text-muted);
  font-size: var(--text-sm);
  text-align: center;
  padding: var(--space-8);
}

.pack-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: var(--space-3);
}

.pack-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  transition: border-color 0.15s;
}
.pack-card:hover { border-color: rgba(91,141,217,0.35); }
.pack-card-top { display: flex; flex-direction: column; gap: 6px; flex: 1; }
.pack-card-bottom { display: flex; flex-direction: column; gap: var(--space-2); }

.pack-card-header { display: flex; flex-direction: column; gap: 2px; }
.pack-name {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  text-decoration: none;
}
.pack-name:hover { color: var(--accent-blue); }
.pack-author { font-size: var(--text-2xs); color: var(--text-muted); }
.pack-author-link { color: var(--accent-blue); text-decoration: none; }
.pack-author-link:hover { text-decoration: underline; }

.pack-desc {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.pack-cats { display: flex; flex-wrap: wrap; gap: 4px; }
.pack-cat {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 2px 6px;
  border-radius: var(--border-radius-sm);
  border: 1px solid;
  background: transparent;
}

.pack-tags { display: flex; flex-wrap: wrap; gap: 3px; }
.pack-tag {
  font-size: var(--text-3xs); padding: 1px 6px;
  background: var(--bg-active, #252830); border-radius: var(--border-radius-sm);
  color: var(--text-muted); text-transform: lowercase;
}

.pack-meta { display: flex; gap: var(--space-3); }
.pack-stat { font-size: var(--text-2xs); color: var(--text-muted); }
.pack-rating { color: var(--accent-amber); font-weight: 600; }

.subscribe-btn {
  padding: 5px 12px;
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  border: 1px solid rgba(91,141,217,0.4);
  background: rgba(91,141,217,0.08);
  color: var(--accent-blue);
  transition: all 0.1s;
  align-self: flex-start;
}
.subscribe-btn:hover { background: rgba(91,141,217,0.16); }
.subscribe-btn--active {
  background: var(--accent-blue);
  color: #fff;
  border-color: transparent;
}
</style>
