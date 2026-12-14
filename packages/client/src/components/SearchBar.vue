<script setup lang="ts">
import { ref, watch } from 'vue';
import { api, type SearchResult } from '../api/client.js';
import { useRouter } from 'vue-router';
import { useDebounceFn } from '@vueuse/core';

const emit = defineEmits<{ search: [query: string] }>();
const router = useRouter();

const query = ref('');
const results = ref<SearchResult[]>([]);
const showDropdown = ref(false);
const loading = ref(false);

const doTypeahead = useDebounceFn(async (q: string) => {
  if (q.length < 2) { results.value = []; return; }
  loading.value = true;
  try {
    const data = await api.search(q, { mode: 'typeahead', limit: 8 });
    results.value = data.items;
    showDropdown.value = true;
  } catch {
    // 0.8.361 (telemetry: "Failed to fetch" as an unhandled rejection, six times from phones on /entry): a typeahead
    // request lost to the network is not an error to raise — the list keeps what it had and the next keystroke asks again.
  } finally {
    loading.value = false;
  }
}, 200);

watch(query, (val) => {
  if (val.length >= 2) doTypeahead(val);
  else { results.value = []; showDropdown.value = false; }
});

function handleSubmit() {
  if (query.value.trim()) {
    showDropdown.value = false;
    emit('search', query.value.trim());
  }
}

function goToEntry(id: string) {
  showDropdown.value = false;
  query.value = '';
  router.push({ name: 'entry-detail', params: { id } });
}

function handleBlur() {
  // Delay to allow click on dropdown item
  setTimeout(() => { showDropdown.value = false; }, 200);
}

function categoryLabel(cat: string): string {
  const map: Record<string, string> = {
    power: 'Power', feat: 'Feat', item: 'Item', class: 'Class', race: 'Race',
    monster: 'Monster', trap: 'Trap', glossary: 'Glossary', weapon: 'Weapon',
    armor: 'Armor', ritual: 'Ritual', deity: 'Deity', background: 'Background',
    companion: 'Companion', familiar: 'Familiar', theme: 'Theme',
    'paragon-path': 'Path', 'epic-destiny': 'Destiny',
    'class-feature': 'Feature', 'racial-trait': 'Trait',
    disease: 'Disease', poison: 'Poison', gear: 'Gear',
  };
  return map[cat] || cat;
}
</script>

<template>
  <div class="search-bar" @keydown.escape="showDropdown = false">
    <form @submit.prevent="handleSubmit" class="search-form">
      <svg class="search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M11 11l3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>
      <input
        v-model="query"
        type="text"
        placeholder="Search compendium..."
        class="search-input"
        aria-label="Search"
        @focus="query.length >= 2 && (showDropdown = true)"
        @blur="handleBlur"
        autocomplete="off"
      />
    </form>

    <div v-if="showDropdown && results.length > 0" class="search-dropdown">
      <button
        v-for="r in results"
        :key="r.entry.id"
        class="search-result"
        @mousedown.prevent="goToEntry(r.entry.id)"
      >
        <span class="result-name">{{ r.entry.name }}</span>
        <span class="result-meta">
          <span class="chip">{{ categoryLabel(r.entry.category) }}</span>
          <span v-if="r.entry.level !== null" class="result-level">Lvl {{ r.entry.level }}</span>
          <span v-if="r.entry.sourceBook" class="result-source">{{ r.entry.sourceBook }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.search-bar { position: relative; }

.search-form {
  display: flex;
  align-items: center;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 0 var(--space-3);
  transition: border-color 0.15s;
}
.search-form:focus-within { border-color: var(--accent-blue); }

.search-icon { color: var(--text-muted); flex-shrink: 0; }

.search-input {
  flex: 1;
  /* min-width:0 beats the input's intrinsic ~200px size — without it the
     input spilled past its shrunken container at 1024–1439 and the
     Sources/Homebrew buttons rendered ON TOP of it (persona audit). */
  min-width: 0;
  border: none;
  background: none;
  color: var(--text-primary);
  padding: var(--space-2) var(--space-2);
}
.search-input::placeholder { color: var(--text-muted); }

.search-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  box-shadow: var(--shadow-md);
  z-index: 200;
  max-height: 400px;
  overflow-y: auto;
}

.search-result {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  background: none;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  border-bottom: 1px solid var(--border-subtle);
}
.search-result:last-child { border-bottom: none; }
.search-result:hover { background: var(--bg-hover); }

.result-name { font-weight: 500; font-size: var(--text-sm); }
.result-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.result-level { color: var(--text-secondary); }
.result-source {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 150px;
}
</style>
