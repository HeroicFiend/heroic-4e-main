<script setup lang="ts">
/**
 * Class selection step — compact list with role, power source, key abilities.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useToast } from '../../../composables/useToast.js';
import { classPickFailureMessage } from '../../../utils/requestFailure.js';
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
const toast = useToast();
const { isPinned } = usePins();
const { excludeSourcesParam } = useBuilderSourceFilter();

/** Bespoke power picks (Bladespells, Stances, Tricks) render on the Powers
 *  tab — this just tells the user where they went. */
const hasBespokePowerPicks = computed(() =>
  store.pendingSelections.some((s: any) =>
    s.selectionType === 'Power' && !!s.category &&
    !/,(ID_INTERNAL_CATEGORY_)?(AT-?WILL|ENCOUNTER|DAILY|UTILITY)\b/i.test(s.category)));
const prefs = usePreferencesStore();
const { mergeHomebrew } = useBuilderHomebrew();

interface ClassOption {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  shortDescription: string | null;
  role: string | null;
  powerSource: string | null;
  keyAbilities: string | null;
  hpFirstLevel: string | null;
  healingSurges: string | null;
  supportLevel: string | null;
  isHybrid: boolean;
}

const classes = ref<ClassOption[]>([]);
const loadingClasses = ref(true);
const searchQuery = ref('');
const roleFilter = ref<string | null>(null);

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

async function loadClasses() {
  loadingClasses.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    let url = BASE ? `${BASE}/api/builder/classes` : '/api/builder/classes';
    const params = new URLSearchParams();
    if (prefs.showHomebrew) params.set('includeHomebrew', 'true');
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    if (params.toString()) url += '?' + params.toString();
    const res = await fetch(url);
    const data: ClassOption[] = await res.json();
    const filtered = data.filter(c =>
      c.supportLevel !== 'unsupported' &&
      // Hide individual hybrid halves (Hybrid Fighter, etc.) — only show base "Hybrid"
      !(c.name.startsWith('Hybrid ') && c.name !== 'Hybrid')
    );
    classes.value = mergeHomebrew(filtered, 'classes') as ClassOption[];
  } catch (e) {
    console.error('Failed to load classes:', e);
  } finally {
    loadingClasses.value = false;
  }
}

onMounted(async () => {
  await loadClasses();
  // If a divine class is already selected (restored character), load deities
  if (isDivine.value && deities.value.length === 0) loadDeities();
});
watch([() => prefs.showHomebrew, excludeSourcesParam, homebrewLoadVersion], loadClasses);

/** Split combined roles like "Defender and Striker" into individual roles */
function parseRoles(role: string | null): string[] {
  if (!role) return [];
  return role.split(/\s+and\s+/i).map(r => r.trim()).filter(Boolean);
}

/** Tint class for a role badge — dual-role classes stay neutral. */
function roleBadgeClass(role: string | null): string {
  const roles = parseRoles(role);
  if (roles.length !== 1) return '';
  const r = roles[0].toLowerCase();
  return ['controller', 'defender', 'leader', 'striker'].includes(r) ? `role-badge--${r}` : '';
}

const roles = computed(() => {
  const set = new Set<string>();
  for (const c of classes.value) {
    for (const r of parseRoles(c.role)) set.add(r);
  }
  // While the list loads the derived set is empty and the filter row
  // vanished, causing a layout jump when data landed (design pass) —
  // the four 4e roles always exist, so show them from the start.
  if (set.size === 0) return ['Controller', 'Defender', 'Leader', 'Striker'];
  return [...set].sort();
});

const filteredClasses = computed(() => {
  let result = classes.value;
  // Community toggle: some tables exclude Essentials-design classes.
  if (prefs.hideEssentialsClasses) {
    result = result.filter(c => c.supportLevel !== 'essentials');
  }
  if (roleFilter.value) {
    result = result.filter(c => parseRoles(c.role).includes(roleFilter.value!));
  }
  if (searchQuery.value.trim()) {
    result = result.filter(c =>
      matchesSearch(searchQuery.value, [c.name, c.powerSource, c.keyAbilities, c.sourceBook]));
  }
  // Pin Hybrid to the bottom — it's an advanced mechanic, and as the first
  // row (no role/source/ability chips) it read as broken to new users.
  // The user's compendium ★ pins float above everything (incl. Hybrid,
  // if someone actually stars it).
  return hoistPinnedEntries([...result].sort((a, b) => {
    if (a.name === 'Hybrid') return 1;
    if (b.name === 'Hybrid') return -1;
    return a.name.localeCompare(b.name);
  }), isPinned);
});

/** The community's standard first-character recommendations: simple,
 *  PHB-classic mechanics covering all four roles. Advisory badge only —
 *  no reordering (veterans keep their alphabetical muscle memory). */
const GOOD_FIRST_PICKS = new Set(['Fighter', 'Cleric', 'Rogue', 'Wizard', 'Ranger', 'Warlord']);

/** "Core,Player's Handbook 3" → "Core, Player's Handbook 3". */
function formatSource(src: string | null): string {
  return src ? src.replace(/,(?=\S)/g, ', ') : '';
}

const roleColors: Record<string, string> = {
  Defender: 'var(--accent-blue)',
  Striker: 'var(--accent-red)',
  Leader: 'var(--accent-green)',
  Controller: 'var(--accent-purple)',
};


async function selectClass(cls: ClassOption) {
  // lane V (telemetry): the class's rules are fetched here; a failed request escaped the click ("Failed to fetch",
  // "Load failed") and left the class marked as picked with no rules — and a second pick of it did nothing. It is now
  // said, and the pick is let go so the same class can be picked again (utils/requestFailure.ts).
  try {
    await store.setClass(cls.internalId);
  } catch (err) {
    console.warn('[builder] class load failed:', err);
    toast.error(classPickFailureMessage(cls.name, err));
    try { await store.setClass(null); } catch { /* nothing to fetch for no class */ }
    return;
  }
  store.classBaseKeyAbilities = cls.keyAbilities || '';
  store.buildKeyAbilities = ''; // Reset build-specific when changing class
  // Load deities if this is a divine class
  if (cls.powerSource?.includes('Divine') && deities.value.length === 0) {
    loadDeities();
  }
  // At desktop (≥1024px) the right detail pane is visible — auto-populate it on row click.
  // Below 1024px the info button is the explicit trigger to open the bottom-sheet modal.
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', cls.id, cls.name);
  }
}

function previewClass(cls: ClassOption, event: Event) {
  event.stopPropagation();
  emit('preview', cls.id, cls.name);
}

// ── Deity picker for divine classes ──
interface DeityItem { id: string; internalId: string; name: string; alignment?: string }
const deities = ref<DeityItem[]>([]);
const deitySearch = ref('');
const loadingDeities = ref(false);

const isDivine = computed(() => {
  const sel = classes.value.find(c => c.internalId === store.classInternalId);
  return sel?.powerSource?.includes('Divine') ?? false;
});

const filteredDeities = computed(() => {
  if (!deitySearch.value.trim()) return hoistPinnedEntries(deities.value, isPinned);
  return hoistPinnedEntries(deities.value.filter(d => matchesSearch(deitySearch.value, [d.name])), isPinned);
});

async function loadDeities() {
  loadingDeities.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    const params = new URLSearchParams();
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    const url = BASE ? `${BASE}/api/builder/deities?${params}` : `/api/builder/deities?${params}`;
    const res = await fetch(url);
    if (res.ok) deities.value = await res.json();
  } catch { /* silent */ }
  finally { loadingDeities.value = false; }
}

function selectDeity(internalId: string) {
  const isDeselect = store.deityName === internalId;
  store.setDeity(isDeselect ? null : internalId);
  if (!isDeselect && typeof window !== 'undefined' && window.innerWidth >= 1024) {
    const deity = deities.value.find(d => d.internalId === internalId);
    if (deity) emit('preview', deity.id, deity.name);
  }
}

function previewDeity(deity: DeityItem, event: Event) {
  event.stopPropagation();
  emit('preview', deity.id, deity.name);
}
</script>

<template>
  <div class="class-step">
    <!-- Filters -->
    <div class="filter-bar">
      <input
        id="class-search" name="class-search" v-model="searchQuery" :title="SEARCH_SYNTAX_HINT"
        type="text"
        placeholder="Search classes by name, source, or ability..."
        class="search-input"
        aria-label="Search classes"
      />
      <div class="role-filters desktop-only">
        <button
          class="role-chip"
          :class="{ active: !roleFilter }"
          @click="roleFilter = null"
        >All</button>
        <button
          v-for="role in roles"
          :key="role"
          class="role-chip"
          :class="{ active: roleFilter === role }"
          @click="roleFilter = roleFilter === role ? null : role"
        >{{ role }}</button>
        <button
          class="role-chip role-chip--essentials"
          :class="{ active: prefs.hideEssentialsClasses }"
          :title="prefs.hideEssentialsClasses ? 'Essentials classes hidden — click to show' : 'Hide Essentials-design classes (Knight, Slayer, Thief, …)'"
          @click="prefs.hideEssentialsClasses = !prefs.hideEssentialsClasses"
        >{{ prefs.hideEssentialsClasses ? 'Essentials: off' : 'Essentials: on' }}</button>
      </div>
      <select
        class="filter-select mobile-only"
        aria-label="Filter classes by role"
        :value="roleFilter ?? ''"
        @change="roleFilter = ($event.target as HTMLSelectElement).value || null"
      >
        <option value="">All Roles</option>
        <option v-for="role in roles" :key="role" :value="role">{{ role }}</option>
      </select>
      <!-- One line of role vocabulary for newcomers (persona audit). -->
      <p class="role-gloss">Defender soaks hits · Striker deals damage · Leader heals &amp; boosts allies · Controller shapes the battlefield</p>
    </div>

    <!-- Loading -->
    <SkeletonRows v-if="loadingClasses" :rows="9" />

    <!-- Class list -->
    <div v-else class="class-list" v-search-highlight="searchQuery">
      <template v-for="cls in filteredClasses" :key="cls.id">
        <!-- div+role, not <button>: the row CONTAINS the info button, and
             nested buttons are invalid HTML (vite flags it; screen readers
             flatten the pair unpredictably). -->
        <div
          class="class-row"
          role="button"
          tabindex="0"
          :class="{ selected: store.classInternalId === cls.internalId }"
          :aria-pressed="store.classInternalId === cls.internalId"
          @click="selectClass(cls)"
          @keydown.enter.prevent="selectClass(cls)"
          @keydown.space.prevent="selectClass(cls)"
        >
          <div class="class-name-col">
            <span class="class-name">{{ cls.name }}
              <span
                v-if="GOOD_FIRST_PICKS.has(cls.name)"
                class="starter-badge"
                title="A classic, straightforward class — a great first character"
              >★ good first pick</span>
            </span>
            <span class="class-source">{{ formatSource(cls.sourceBook) }}</span>
          </div>
          <div class="class-role-col">
            <!-- One badge per role: "Defender and Striker" as a single badge
                 overflowed into the power-source column (Berserker, Skald…). -->
            <span v-if="cls.name === 'Hybrid'" class="role-badge">Advanced</span>
            <span
              v-for="r in parseRoles(cls.role)"
              :key="r"
              class="role-badge"
              :class="roleBadgeClass(r)"
            >{{ r }}</span>
          </div>
          <div class="class-source-col">
            <span class="power-source">{{ cls.name === 'Hybrid' ? 'Combine two classes' : cls.powerSource }}</span>
          </div>
          <div class="class-abilities-col">
            <AbilityChip v-if="cls.keyAbilities" :abilities="cls.keyAbilities" />
          </div>
          <button
            type="button"
            class="row-info-btn"
            :aria-label="`View ${cls.name} details`"
            @click="previewClass(cls, $event)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
          </button>
        </div>

        <!-- Inline subclass choices (shown below selected class) -->
        <div v-if="store.classInternalId === cls.internalId && store.className" class="class-expanded">
          <InlineChoices
            :selection-types="['Class Feature', 'Trait Package', 'Build', 'Companion', 'Familiar', 'Proficiency', 'Hybrid Class', 'Power']"
            :exclude-categories="['$$CLASS,']"
            source-bundle="class"
            power-selects-mode="exclude"
            @preview="(id, name) => emit('preview', id, name)"
            @build-preview="(name, ka, sug) => emit('buildPreview', name, ka, sug)"
          />
          <p v-if="hasBespokePowerPicks" class="power-picks-pointer">
            Power choices from your class features (marked on the Powers tab) are picked there.
          </p>

          <!-- Deity picker for divine classes -->
          <div v-if="isDivine" class="deity-picker">
            <div class="deity-header">
              <span>Choose Deity</span>
              <span v-if="store.deityDisplayName" class="deity-selected-name">{{ store.deityDisplayName }}</span>
              <span v-else class="deity-none-selected">None selected</span>
            </div>
            <input
              v-model="deitySearch" :title="SEARCH_SYNTAX_HINT"
              type="text"
              class="deity-search"
              placeholder="Search deities..."
              aria-label="Search deities"
            />
            <div v-if="loadingDeities" class="deity-loading"><UiLoading /></div>
            <div v-else class="deity-list" v-search-highlight="deitySearch">
              <div
                v-for="d in filteredDeities"
                :key="d.id"
                class="deity-btn"
                :class="{ selected: store.deityName === d.internalId }"
                @click="selectDeity(d.internalId)"
              >
                <span class="deity-name">{{ d.name }}</span>
                <button
                  type="button"
                  class="deity-info-btn"
                  :aria-label="`View ${d.name} details`"
                  @click.stop="previewDeity(d, $event)"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="16" x2="12" y2="12"></line>
                    <line x1="12" y1="8" x2="12.01" y2="8"></line>
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* Natural height — the step area is the single scroll context (an inner
 * scrollbar caused the title scroll-chaining weirdness). The filter bar
 * stays sticky so search/filters remain reachable mid-list. */
.class-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* ── Filters ──────────────────────────────────────────────── */
.filter-bar {
  position: sticky;
  top: calc(-1 * var(--space-4));
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex-shrink: 0;
  background: var(--bg-primary);
  padding: var(--space-2) 0;
  margin: calc(-1 * var(--space-2)) 0;
}

.search-input {
  width: 100%;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
 
}

.search-input:focus { border-color: var(--accent-gold); }
.search-input::placeholder { color: var(--text-muted); }

.mobile-only { display: none; }

.role-filters {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.role-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary);
  background: none;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}

.role-chip:hover {
  border-color: var(--text-muted);
  background: var(--bg-hover);
}

.role-chip.active {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196,163,90,0.08);
}
@media (pointer: coarse) { .role-chip { min-height: 42px; } }

/* ── Class List ───────────────────────────────────────────── */
.class-list {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.role-gloss {
  margin: var(--space-1) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.starter-badge {
  font-size: var(--text-3xs);
  font-weight: 700;
  color: var(--accent-gold);
  white-space: nowrap;
  margin-left: 6px;
  opacity: 0.9;
}

.class-row {
  display: grid;
  grid-template-columns: minmax(140px, 1fr) auto auto minmax(auto, max-content) auto;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-surface);
  border: none;
  border-left: 3px solid transparent;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s ease, border-color 0.15s ease;
  /* Tall enough for the stacked name + source without the source overflowing
   * into the next row (was 44px, which clipped the two-line content). */
  min-height: 54px;
}

.class-row:hover {
  background: var(--bg-hover);
  border-left-color: rgba(196,163,90,0.25);
}

.class-row.selected {
  background: rgba(196,163,90,0.1);
  border-left-color: var(--accent-gold);
}

.class-name-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.class-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.class-row.selected .class-name { color: var(--accent-gold); }

.class-source {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.class-role-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

/* Role badges carry their 4e role color — kills the grey-on-grey read. */
.role-badge {
  display: inline-block;
  padding: 2px var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--text-secondary);
  background: var(--bg-hover);
  border-radius: var(--border-radius-sm);
  white-space: nowrap;
}
.role-badge--controller { color: color-mix(in srgb, var(--role-controller) 60%, var(--chip-ink, #fff)); background: color-mix(in srgb, var(--role-controller) 13%, transparent); border: 1px solid color-mix(in srgb, var(--role-controller) 35%, transparent); }
.role-badge--defender { color: color-mix(in srgb, var(--role-defender) 60%, var(--chip-ink, #fff)); background: color-mix(in srgb, var(--role-defender) 13%, transparent); border: 1px solid color-mix(in srgb, var(--role-defender) 35%, transparent); }
.role-badge--leader { color: color-mix(in srgb, var(--role-leader) 60%, var(--chip-ink, #fff)); background: color-mix(in srgb, var(--role-leader) 13%, transparent); border: 1px solid color-mix(in srgb, var(--role-leader) 35%, transparent); }
.role-badge--striker { color: color-mix(in srgb, var(--role-striker) 60%, var(--chip-ink, #fff)); background: color-mix(in srgb, var(--role-striker) 13%, transparent); border: 1px solid color-mix(in srgb, var(--role-striker) 35%, transparent); }

.power-source {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}

.class-abilities-col {
  display: flex;
  gap: 2px;
  flex-wrap: nowrap;
  justify-content: flex-end;
  white-space: nowrap;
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

.class-expanded {
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle);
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

@keyframes spin { to { transform: rotate(360deg); } }

/* ── Desktop (≥1440): right detail pane is visible — hide redundant info button ── */
@media (min-width: 1440px) {
  .class-row {
    grid-template-columns: 1.2fr 0.7fr 0.6fr 1fr;
  }
  .row-info-btn {
    display: none;
  }
}

/* ── Laptop (1024–1439): compact layout — dropdown filters, fewer columns ── */
@media (min-width: 1024px) and (max-width: 1439px) {
  .desktop-only { display: none; }
  .mobile-only { display: block; }
  .filter-select {
    width: 100%;
    min-height: 36px;
    padding: var(--space-1) var(--space-3);
    background: var(--bg-surface);
    border: 1px solid var(--border-primary);
    border-radius: var(--border-radius);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-family: inherit;
  }
  .filter-select:focus { border-color: var(--accent-gold); }

  .class-row {
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }
  .class-source-col,
  .class-role-col {
    display: none;
  }
  .row-info-btn {
    display: none;
  }
}

/* ── Mobile ───────────────────────────────────────────────── */
@media (max-width: 767px) {
  .class-row {
    grid-template-columns: 1fr auto auto;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
  }

  .desktop-only { display: none; }
  .mobile-only { display: block; }
  .filter-select {
    width: 100%;
    min-height: 44px;
    padding: var(--space-2) var(--space-3);
    background: var(--bg-surface);
    border: 1px solid var(--border-primary);
    border-radius: var(--border-radius);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-family: inherit;
  }
  .filter-select:focus { border-color: var(--accent-gold); }

  /* Hide power source and role on mobile — keep ability chips */
  .class-source-col,
  .class-role-col {
    display: none;
  }

  /* Show ability chips on mobile — this is critical class info */
  .class-abilities-col {
    display: flex;
    gap: 2px;
  }

  .selection-footer {
    flex-direction: column;
    gap: var(--space-3);
    text-align: center;
  }

  .btn-continue { width: 100%; }
}

/* ── Deity Picker (divine classes) ─────────────────────── */
.power-picks-pointer {
  margin: var(--space-2) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}

.deity-picker {
  margin-top: var(--space-3);
  padding: var(--space-3);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  border-left: 3px solid var(--accent-gold);
}

.deity-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--accent-gold);
  margin-bottom: var(--space-2);
}

.deity-selected-name {
  text-transform: none;
  font-weight: 700;
  color: var(--text-primary);
  background: rgba(196, 163, 90, 0.15);
  padding: 1px 8px;
  border-radius: var(--border-radius-md);
  border: 1px solid var(--accent-gold);
}

.deity-none-selected {
  text-transform: none;
  color: var(--text-muted);
  font-style: italic;
  font-weight: 400;
}

.deity-search {
  width: 100%;
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
  margin-bottom: var(--space-2);
}
.deity-search:focus { border-color: var(--accent-gold); }
.deity-search::placeholder { color: var(--text-muted); }

.deity-loading {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}

.deity-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  max-height: 280px;
  overflow-y: auto;
}

.deity-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: all 0.1s;
  white-space: nowrap;
}
.deity-btn:hover { border-color: var(--accent-gold); background: var(--bg-hover); }
.deity-btn.selected {
  border-color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.15);
  color: var(--accent-gold);
}
.deity-name { flex: 1; }
.deity-info-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  background: transparent;
  color: var(--text-muted);
  border: none;
  border-left: 1px solid var(--border-subtle);
  border-radius: 0;
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-3)) calc(-1 * var(--space-2)) 0;
  align-self: stretch;
  transition: all 0.15s ease;
}
.deity-info-btn:hover,
.deity-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.15);
  color: var(--accent-gold);
  outline: none;
}
@media (min-width: 1024px) {
  .deity-info-btn { display: none; }
}

/* Centered fading rule between rows — separation without hard grid lines
 * (the maintainer's pick: neutral fade, 75% width, 2026-07-24). Theme-aware via
 * border-primary. Matches every builder list. */
.class-row { position: relative; }
.class-row:not(:last-child)::after {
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
