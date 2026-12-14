<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import type { FirestoreCharacter } from '../../firebase.js';
import { listPublicCharacters } from '../../firebase.js';

const characters = ref<FirestoreCharacter[]>([]);
const loading = ref(true);

// Client-side filters over the fetched page — class list and tier chips
// derive from what's actually published, so empty filters never render.
const classFilter = ref('');
const tierFilter = ref<'' | 'heroic' | 'paragon' | 'epic'>('');

const classOptions = computed(() =>
  [...new Set(characters.value.map(c => c.className).filter((x): x is string => !!x))].sort());

const filtered = computed(() => characters.value.filter(c => {
  if (classFilter.value && c.className !== classFilter.value) return false;
  if (tierFilter.value) {
    const lvl = c.level ?? 1;
    const tier = lvl >= 21 ? 'epic' : lvl >= 11 ? 'paragon' : 'heroic';
    if (tier !== tierFilter.value) return false;
  }
  return true;
}));

onMounted(async () => {
  characters.value = await listPublicCharacters(60);
  loading.value = false;
});
</script>

<template>
  <div class="char-browser">
    <div v-if="loading" class="browser-loading">Loading characters…</div>

    <div v-else-if="characters.length === 0" class="browser-empty">
      No public characters yet. Share yours from your Characters page!
    </div>

    <div v-if="!loading && characters.length > 0" class="browser-filters">
      <select v-model="classFilter" aria-label="Filter by class">
        <option value="">All classes</option>
        <option v-for="c in classOptions" :key="c" :value="c">{{ c }}</option>
      </select>
      <button
        v-for="t in (['heroic', 'paragon', 'epic'] as const)" :key="t"
        class="tier-chip" :class="{ 'tier-chip--on': tierFilter === t }"
        @click="tierFilter = tierFilter === t ? '' : t"
      >{{ t }}</button>
      <span v-if="filtered.length !== characters.length" class="filter-count">{{ filtered.length }} of {{ characters.length }}</span>
    </div>

    <div v-else-if="false"></div>
    <div v-if="!loading && characters.length > 0" class="char-grid">
      <router-link
        v-for="char in filtered"
        :key="char.id"
        :to="{ name: 'character-public', params: { charId: char.id } }"
        class="char-card"
      >
        <div class="char-card-name">{{ char.name }}</div>
        <div class="char-card-meta">
          <span v-if="char.level" class="char-meta-item">Lv{{ char.level }}</span>
          <span v-if="char.raceName" class="char-meta-item">{{ char.raceName }}</span>
          <span v-if="char.className" class="char-meta-item char-class">{{ char.className }}</span>
          <span v-if="char.guideText" class="char-meta-item char-guide" title="Comes with a build guide"><UiGlyph name="book-open" /> Guide</span>
        </div>
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.char-browser { display: flex; flex-direction: column; gap: var(--space-4); }

.browser-loading, .browser-empty {
  color: var(--text-muted);
  font-size: var(--text-sm);
  text-align: center;
  padding: var(--space-8);
}

.char-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--space-3);
}

.char-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-decoration: none;
  transition: background 0.1s, border-color 0.1s;
}
.char-card:hover {
  background: var(--bg-hover);
  border-color: rgba(91,141,217,0.35);
  text-decoration: none;
}

.char-card-name {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.char-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.char-meta-item {
  font-size: var(--text-2xs);
  color: var(--text-muted);
  padding: 1px 5px;
  background: var(--bg-active);
  border-radius: var(--border-radius-sm);
}
.char-guide { color: var(--accent-gold, #c9a227); }

.char-class {
  color: var(--accent-blue);
  background: rgba(91,141,217,0.08);
}
.browser-filters {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-bottom: 12px;
}
.browser-filters select {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); padding: 4px 8px; font-size: var(--text-sm);
}
.tier-chip {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: 999px; color: var(--text-secondary); padding: 2px 12px;
  font-size: var(--text-xs); cursor: pointer; text-transform: capitalize;
}
.tier-chip--on { border-color: var(--accent); color: var(--text-primary); }
.filter-count { font-size: var(--text-xs); color: var(--text-muted, #888); }
</style>
