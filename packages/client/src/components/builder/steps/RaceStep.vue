<script setup lang="ts">
/**
 * Race selection step — compact list with mechanical data.
 * Shows ability scores, speed, size for every race.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { sourcesReady } from '../../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../../stores/preferences.js';
import { useBuilderHomebrew } from '../../../composables/useBuilderHomebrew.js';
import { homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
import InlineChoices from '../InlineChoices.vue';
import AbilityChip from '../AbilityChip.vue';
import SkeletonRows from '../SkeletonRows.vue';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../../utils/searchQuery.js';
import { vSearchHighlight } from '../../../composables/searchHighlight.js';

const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
  buildPreview: [name: string, keyAbilities: string, suggested: string];
}>();
const store = useBuilderV3Store();
const { isPinned } = usePins();
const { excludeSourcesParam } = useBuilderSourceFilter();
const prefs = usePreferencesStore();
const { mergeHomebrew } = useBuilderHomebrew();

interface RaceOption {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  shortDescription: string | null;
  flavor: string | null;
  size: string | null;
  speed: string | null;
  abilityScores: string | null;
}

const races = ref<RaceOption[]>([]);
const loadingRaces = ref(true);
const searchQuery = ref('');

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

async function loadRaces() {
  loadingRaces.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    let url = BASE ? `${BASE}/api/builder/races` : '/api/builder/races';
    const params = new URLSearchParams();
    if (prefs.showHomebrew) params.set('includeHomebrew', 'true');
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    if (params.toString()) url += '?' + params.toString();
    const res = await fetch(url);
    races.value = mergeHomebrew(await res.json(), 'races');
  } catch (e) {
    console.error('Failed to load races:', e);
  } finally {
    loadingRaces.value = false;
  }
}

onMounted(loadRaces);
watch([() => prefs.showHomebrew, excludeSourcesParam, homebrewLoadVersion], loadRaces);

const filteredRaces = computed(() => {
  if (!searchQuery.value.trim()) return hoistPinnedEntries(races.value, isPinned);
  return hoistPinnedEntries(races.value.filter(r =>
    matchesSearch(searchQuery.value, [r.name, r.abilityScores, r.sourceBook])
  ), isPinned);
});

async function selectRace(race: RaceOption) {
  await store.setRace(race.internalId);
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', race.id, race.name);
  }
}

function previewRace(race: RaceOption, event: Event) {
  event.stopPropagation();
  emit('preview', race.id, race.name);
}

/** PHB-classic newcomer recommendations, mirroring the Class step's
 *  stars — the Race list gave a first-timer 48 undifferentiated options
 *  while Class curated six (UX audit 2026-08-22). Advisory badge only,
 *  no reordering. */
const GOOD_FIRST_PICKS = new Set(['Human', 'Dwarf', 'Elf', 'Halfling', 'Eladrin', 'Dragonborn', 'Tiefling', 'Half-Elf']);

/** Check if ability scores text contains actual ability names (not placeholder text) */
function hasRealAbilities(text: string): boolean {
  const abilities = ['str', 'con', 'dex', 'int', 'wis', 'cha', 'strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma'];
  const lower = text.toLowerCase();
  return abilities.some(a => lower.includes(a));
}

function formatAbilities(text: string | null): string {
  if (!text) return '—';
  // Shorten common patterns
  return text
    .replace(/\s+to one ability score of your choice/i, ' (choice)')
    .replace(/\s+ability score/gi, '')
    .replace(/\s+or\s+/gi, ' or ');
}

watch(() => store.raceInternalId, (id) => {
  // scroll selected into view
});
</script>

<template>
  <div class="race-step">
    <!-- Search -->
    <div class="search-bar">
      <input
        id="race-search" name="race-search" v-model="searchQuery" :title="SEARCH_SYNTAX_HINT"
        type="text"
        placeholder="Search races by name, ability, or source..."
        class="search-input"
        aria-label="Search races"
      />
      <span class="search-count" v-if="!loadingRaces">
        {{ filteredRaces.length }} {{ filteredRaces.length === 1 ? 'race' : 'races' }}
      </span>
    </div>

    <!-- Loading -->
    <SkeletonRows v-if="loadingRaces" :rows="9" />

    <!-- Race list -->
    <div v-else class="race-list" v-search-highlight="searchQuery">
      <template v-for="race in filteredRaces" :key="race.id">
        <!-- div+role, not <button>: the row CONTAINS the info button, and
             nested buttons are invalid HTML (vite flags it; screen readers
             flatten the pair unpredictably). -->
        <div
          class="race-row"
          role="button"
          tabindex="0"
          :class="{ selected: store.raceInternalId === race.internalId }"
          :aria-pressed="store.raceInternalId === race.internalId"
          @click="selectRace(race)"
          @keydown.enter.prevent="selectRace(race)"
          @keydown.space.prevent="selectRace(race)"
        >
          <div class="race-name-col">
            <span class="race-name">{{ race.name }}
              <span
                v-if="GOOD_FIRST_PICKS.has(race.name)"
                class="starter-badge"
                title="A classic, flexible race — a great first character"
              >★ good first pick</span>
            </span>
            <span class="race-source">{{ race.sourceBook }}</span>
          </div>
          <div class="race-abilities-col">
            <AbilityChip
              v-if="race.abilityScores && hasRealAbilities(race.abilityScores)"
              :abilities="race.abilityScores"
            />
            <!-- If ability text says "see the X race" it's a variant — just show "Select for options" -->
            <span v-else-if="race.abilityScores && race.abilityScores.toLowerCase().includes('see')" class="race-variant-hint">Select for options</span>
            <span v-else-if="race.abilityScores" class="race-abilities-text">
              {{ formatAbilities(race.abilityScores) }}
            </span>
          </div>
          <button
            type="button"
            class="row-info-btn"
            :aria-label="`View ${race.name} details`"
            @click="previewRace(race, $event)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
          </button>
        </div>

        <!-- Inline race choices (shown below selected race) -->
        <div v-if="store.raceInternalId === race.internalId && store.raceName" class="race-expanded">
          <InlineChoices
            :selection-types="['Racial Trait', 'Race Ability Bonus', 'Language', 'CountsAsRace', 'Power']"
            :exclude-categories="['$$CLASS', 'ID_FMP_CLASS']"
            source-bundle="race"
            @preview="(id, name) => emit('preview', id, name)"
            @build-preview="(name, ka, sug) => emit('buildPreview', name, ka, sug)"
          />
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.race-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* ── Search ───────────────────────────────────────────────── */
.search-bar {
  position: sticky;
  top: calc(-1 * var(--space-4));
  z-index: 5;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-shrink: 0;
  background: var(--bg-primary);
  padding: var(--space-2) 0;
  margin: calc(-1 * var(--space-2)) 0;
}

.search-input {
  flex: 1;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
 
}

.search-input:focus {
  border-color: var(--accent-gold);
}

.search-input::placeholder {
  color: var(--text-muted);
}

.search-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
}

/* ── Race List ────────────────────────────────────────────── */
.race-list {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

/* Same row language as the class list: 54px rows, chips right-aligned. */
.race-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-surface);
  border: none;
  cursor: pointer;
  text-align: left;
  border-left: 3px solid transparent;
  transition: background 0.15s ease, border-color 0.15s ease;
  min-height: 54px;
}

.race-row:hover {
  background: var(--bg-hover);
  border-left-color: rgba(196,163,90,0.25);
}

.race-row.selected {
  background: rgba(196,163,90,0.1);
  border-left-color: var(--accent-gold);
}

/* Name column */
.race-name-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.race-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.starter-badge {
  font-size: var(--text-3xs);
  font-weight: 700;
  color: var(--accent-gold);
  white-space: nowrap;
  margin-left: 6px;
  opacity: 0.9;
}

.race-row.selected .race-name {
  color: var(--accent-gold);
}

.race-source {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Abilities column */
.race-abilities-col {
  min-width: 0;
  display: flex;
  justify-content: flex-end;
}

.race-abilities {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-info-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-height: 44px;
  align-self: stretch;
  background: transparent;
  color: var(--text-muted);
  border: 1px solid transparent;
  border-left: 1px solid var(--border-subtle);
  border-radius: 0;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
  /* Eat the row's vertical padding so the button fills top-to-bottom. */
  margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-4)) calc(-1 * var(--space-3)) 0;
}

.row-info-btn:hover,
.row-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.1);
  color: var(--accent-gold);
  border-color: rgba(196, 163, 90, 0.3);
  outline: none;
}

.race-expanded {
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle);
}

.race-abilities-col {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
  align-items: center;
}

.race-abilities-text {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}

/* ── Desktop (≥1440): right detail pane is wide — hide redundant info button ── */
@media (min-width: 1440px) {
  .race-row {
    grid-template-columns: 1.2fr 1fr;
  }
  .row-info-btn {
    display: none;
  }
}

/* ── Laptop (1024–1439): keep info button visible, compact layout ── */
@media (min-width: 1024px) and (max-width: 1439px) {
  .race-row {
    grid-template-columns: 1fr auto auto;
  }
}

.race-variant-hint {
  font-size: var(--text-3xs);
  color: var(--accent-gold);
  font-style: italic;
}

/* ── Loading ──────────────────────────────────────────────── */
.loading-state {
  display: flex;
  justify-content: center;
  padding: var(--space-8);
}

.loading-spinner {
  width: 28px;
  height: 28px;
  border: 3px solid var(--border-primary);
  border-top-color: var(--accent-gold);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* ── Mobile ───────────────────────────────────────────────── */
@media (max-width: 767px) {
  .race-row {
    grid-template-columns: 1fr auto auto;
    padding: var(--space-2) var(--space-3);
    gap: var(--space-1);
  }

  /* Show ability chips on mobile — critical for race selection */
  .race-abilities-col {
    display: flex;
    gap: 2px;
  }

  .selection-footer {
    flex-direction: column;
    gap: var(--space-3);
    text-align: center;
  }

  .btn-continue {
    width: 100%;
  }
}

/* Centered fading rule between rows — separation without hard grid lines
 * (the maintainer's pick: neutral fade, 75% width, 2026-07-24). Theme-aware via
 * border-primary. Matches every builder list. */
.race-row { position: relative; }
.race-row:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
  width: 85%;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--row-sep), transparent);
  pointer-events: none;
}
</style>
