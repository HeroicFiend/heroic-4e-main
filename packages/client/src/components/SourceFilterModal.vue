<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useSourceFilter } from '../composables/useSourceFilter.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { getOverrideSummary, overridesRegistryVersion } from '../utils/homebrewResolve.js';
import { ensureHomebrewPacksLoaded } from '../composables/useBuilderHomebrew.js';
import { api } from '../api/client.js';
import ModalBase from './ui/ModalBase.vue';
import { useRoute } from 'vue-router';
import SourceExceptionsSection from './builder/SourceExceptionsSection.vue';
import SourcePresetsSection from './SourcePresetsSection.vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';

const emit = defineEmits<{ close: [] }>();

// 0.8.363 (t408qZfh): while a character is open in the builder, its per-entry exceptions sit on top.
const route = useRoute();
const inBuilder = computed(() => /^\/builder(?:[/?]|$)/.test(route.path));
// 0.8.369 (WHpMxJ74): the books of the campaigns the open character is linked to, for "Match the campaign's books".
const builderStore = useBuilderV3Store();
const linkedCampaign = computed(() => {
  const linked = inBuilder.value ? builderStore.campaignSourceRules : null;
  return linked && linked.rules.excludedBooks.length ? { names: linked.names.join(', '), rules: linked.rules } : null;
});

// Per-source entry counts — a toggle should show its consequences ("hide
// this book" = "hide these 1,204 entries"), not be a blind checkbox.
// Global (category-less) counts, fetched once per open; failure just
// renders the list without numbers.
const sourceCounts = ref<Record<string, number> | null>(null);
onMounted(async () => {
  try {
    const data = await api.getFacetCounts({ facets: ['source'], includeHomebrew: true });
    sourceCounts.value = data.counts?.source ?? null;
  } catch (e) { console.error('Source filter: failed to load facet counts:', e); sourceCounts.value = null; }
});
/** A book's count includes the shorthand rows that follow it ("DMG" poisons and monsters under the
 *  Dungeon Master's Guide). */
function countFor(name: string): number | null {
  const own = sourceCounts.value?.[name];
  if (own == null && !sourceCounts.value) return null;
  // A row shared by two printings ("HoS") is counted once, under the first.
  const total = (own ?? 0) + aliasesFor(name)
    .filter(a => aliasBooks(a)[0] === name)
    .reduce((n, a) => n + (sourceCounts.value?.[a] ?? 0), 0);
  return own == null && total === 0 ? null : total;
}
/** Shorthand rows worth naming on a book's row — the abbreviation badge already says "DMG". */
function extraAliases(source: { name: string; abbreviation?: string | null }): string[] {
  return aliasesFor(source.name).filter(a => a !== source.abbreviation);
}
const {
  sourceGroups, disabledCount, aliasesFor, aliasBooks,
  isSourceDisabled, toggleSource, toggleGroup, enableAll, disableAll, applyPreset,
  isGroupCollapsed, toggleGroupCollapse,
} = useSourceFilter();

// ── Homebrew overrides (pinned row — the maintainer's policy: always visible when
// installed, warning when active, one toggle to switch off) ─────────────────
const prefs = usePreferencesStore();
onMounted(() => { void ensureHomebrewPacksLoaded(); });
const overrideSummary = computed(() => {
  void overridesRegistryVersion.value; // reactive dep on registrations
  void prefs.overridesEnabled;         // re-derive `enabled` on toggle
  return getOverrideSummary();
});
const overrideBreakdown = computed(() => {
  const s = overrideSummary.value;
  const bits: string[] = [];
  if (s.replaces) bits.push(`${s.replaces} replacement${s.replaces === 1 ? '' : 's'}`);
  if (s.removes) bits.push(`${s.removes} removal${s.removes === 1 ? '' : 's'}`);
  if (s.deletes) bits.push(`${s.deletes} deletion${s.deletes === 1 ? '' : 's'}`);
  if (s.obsoletes) bits.push(`${s.obsoletes} hidden`);
  return bits.join(', ');
});

const search = ref('');
const q = computed(() => search.value.toLowerCase().trim());

/** Filter groups by search query — hides groups with no matching sources */
const filteredGroups = computed(() => {
  if (!q.value) return sourceGroups.value;
  return sourceGroups.value.map(group => ({
    ...group,
    sources: group.sources.filter(s =>
      s.name.toLowerCase().includes(q.value) ||
      (s.abbreviation && s.abbreviation.toLowerCase().includes(q.value)) ||
      aliasesFor(s.name).some(a => a.toLowerCase().includes(q.value))
    ),
  })).filter(g => g.sources.length > 0);
});
</script>

<template>
  <ModalBase :open="true" @update:open="val => { if (!val) $emit('close') }" title="Source Books" size="lg">
    <template #header>
      <div class="sfm-header-row">
        <span class="sfm-title">Source Books</span>
        <button v-if="disabledCount > 0" class="sfm-enable-all" @click="enableAll">
          Enable all
        </button>
        <button class="sfm-enable-all" @click="disableAll">
          Disable all
        </button>
      </div>
    </template>

    <!-- Hint + search (sticky below header) -->
    <div class="sfm-toolbar">
      <!-- Table profiles: one tap instead of ninety checkboxes -->
      <div class="sfm-presets">
        <span class="sfm-presets-label">Presets:</span>
        <button class="sfm-preset" @click="applyPreset('all')">Everything</button>
        <button class="sfm-preset" title="Core Rulebooks only — hides supplements, settings, and magazines" @click="applyPreset('core')">Core books only</button>
        <button class="sfm-preset" title="Hide Dragon and Dungeon magazine content, keep every book" @click="applyPreset('no-magazines')">No magazines</button>
      </div>
      <div class="sfm-hint">
        Uncheck source books to hide their content.
        <span v-if="disabledCount > 0" class="sfm-count">{{ disabledCount }} hidden</span>
      </div>
      <div class="sfm-homebrew-note">
        <template v-if="prefs.showHomebrew">
          Homebrew is on <UiGlyph name="flask-conical" /> — packs you subscribe to appear in the builder and compendium.
        </template>
        <template v-else>
          Homebrew is off — subscribed packs won't show in the builder until the
          flask icon in the top bar is lit.
          <button class="sfm-hb-enable" @click="prefs.showHomebrew = true">Turn on</button>
        </template>
      </div>
      <input
        v-model="search"
        class="sfm-search"
        type="text"
        placeholder="Search sources..."
      />
    </div>

    <!-- Body (scrolls) -->
    <div class="sfm-body">
      <!-- 0.8.369 (WHpMxJ74): the person's own named presets; in the builder, match the linked campaigns' books -->
      <SourcePresetsSection v-if="!q" class="sfm-own-presets" :campaign="linkedCampaign" />
      <SourceExceptionsSection v-if="inBuilder && !q" />
      <!-- Pinned: homebrew overrides of OFFICIAL content (own view only).
           Rendered above every source group whenever any are installed. -->
      <div v-if="overrideSummary.destructive > 0" class="sfm-overrides" :class="{ 'sfm-overrides--off': !prefs.overridesEnabled }">
        <label class="sfm-overrides-label">
          <input
            type="checkbox"
            class="sfm-checkbox"
            v-model="prefs.overridesEnabled"
          />
          <span class="sfm-overrides-warn"><UiGlyph name="triangle-alert" /></span>
          <span class="sfm-overrides-name">Homebrew overrides</span>
          <span class="sfm-overrides-detail">
            {{ overrideBreakdown }} to official content, from
            {{ overrideSummary.packIds.length }} pack{{ overrideSummary.packIds.length === 1 ? '' : 's' }}
          </span>
        </label>
        <div class="sfm-overrides-hint">
          {{ prefs.overridesEnabled
            ? 'Active — official elements are modified in YOUR view only. Uncheck to see everything unmodified.'
            : 'Switched off — official content is unmodified. Your override packs stay installed.' }}
        </div>
      </div>

      <div v-for="group in filteredGroups" :key="group.key" class="sfm-group">

        <!-- Group header -->
        <div class="sfm-group-header">
          <button
            v-if="!q"
            class="sfm-collapse-btn"
            type="button"
            @click="toggleGroupCollapse(group.key)"
          >{{ isGroupCollapsed(group.key) ? '▸' : '▾' }}</button>
          <label class="sfm-group-label">
            <input
              type="checkbox"
              class="sfm-checkbox sfm-group-checkbox"
              :checked="!group.allDisabled"
              :indeterminate="group.someDisabled && !group.allDisabled"
              @change="toggleGroup(group.key, !group.allDisabled)"
            />
            <span class="sfm-group-name" :class="{ 'sfm-group-name--homebrew': group.key === 'homebrew' }">
              {{ group.label }}
            </span>
            <span class="sfm-group-count">({{ group.sources.length }})</span>
            <span v-if="group.someDisabled" class="sfm-group-hidden-count">
              {{ group.sources.filter(s => isSourceDisabled(s.name)).length }} hidden
            </span>
          </label>
        </div>
        <p v-if="group.hint && (!!q || !isGroupCollapsed(group.key))" class="sfm-group-hint">{{ group.hint }}</p>

        <!-- Source list (1 column, collapsible — always open when searching) -->
        <div v-if="!!q || !isGroupCollapsed(group.key)" class="sfm-source-list">
          <label
            v-for="source in group.sources"
            :key="source.id"
            class="sfm-source-item"
            :class="{ 'sfm-source-hidden': isSourceDisabled(source.name) }"
          >
            <input
              type="checkbox"
              class="sfm-checkbox"
              :checked="!isSourceDisabled(source.name)"
              @change="toggleSource(source.name)"
            />
            <span class="sfm-source-name">{{ source.name }}</span>
            <span v-if="countFor(source.name) !== null" class="sfm-source-count">{{ countFor(source.name)!.toLocaleString() }}</span>
            <!-- Some adventure imports carry their full title as the "abbreviation" —
                 only real shorthand (PHB, AV2…) earns the badge. -->
            <span
              v-if="source.abbreviation && source.abbreviation.length <= 8"
              class="sfm-source-abbr"
              :title="aliasesFor(source.name).includes(source.abbreviation) ? `Entries the compendium files under ${source.abbreviation} (monsters, traps, poisons…) follow this book` : undefined"
            >{{ source.abbreviation }}</span>
            <span
              v-if="extraAliases(source).length"
              class="sfm-source-alias"
              :title="`Entries the compendium files under ${extraAliases(source).join(', ')} (monsters, traps, poisons…) follow this book`"
            >+ {{ extraAliases(source).join(', ') }}</span>
          </label>
        </div>

      </div>

      <div v-if="filteredGroups.length === 0 && q" class="sfm-empty">
        No sources match "{{ search }}"
      </div>
      <div v-if="sourceGroups.length === 0" class="sfm-loading">
        Loading sources...
      </div>
    </div>
  </ModalBase>
</template>

<style scoped>
.sfm-header-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.sfm-title {
  font-size: var(--text-lg);
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}

.sfm-enable-all {
  font-size: var(--text-sm);
  color: var(--accent-blue);
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}
.sfm-enable-all:hover { opacity: 0.8; }

/* Toolbar: hint + search */
.sfm-toolbar {
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.sfm-presets {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.sfm-presets-label { font-size: var(--text-xs); color: var(--text-muted); }
.sfm-preset {
  padding: 3px 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-lg);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-family: inherit;
  cursor: pointer;
}
.sfm-preset:hover { border-color: var(--accent-gold); color: var(--text-primary); }
@media (pointer: coarse) { .sfm-preset { min-height: 38px; padding: 6px 14px; } }

.sfm-homebrew-note {
  font-size: var(--text-xs);
  color: var(--text-muted);
  padding: var(--space-1) 0;
  line-height: 1.5;
}

.sfm-hb-enable {
  background: none;
  border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  padding: 1px 8px;
  margin-left: 4px;
  cursor: pointer;
}

.sfm-hb-enable:hover {
  background: color-mix(in srgb, var(--accent-gold) 12%, transparent);
}

.sfm-hint {
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.sfm-count {
  color: var(--accent-amber);
  font-weight: 600;
}

.sfm-search {
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: var(--text-sm);
 
}
.sfm-search:focus { border-color: var(--accent-blue); }
.sfm-search::placeholder { color: var(--text-muted); }

.sfm-own-presets {
  padding: 8px 10px; margin-bottom: 10px;
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-md);
}

/* Body: scroll container */
/* Pinned homebrew-overrides row */
.sfm-overrides {
  display: flex; flex-direction: column; gap: 4px;
  padding: 10px 12px; margin-bottom: 10px;
  border: 1px solid rgba(196,163,90,0.5); border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.08);
}
.sfm-overrides--off { border-color: var(--border-subtle); background: var(--bg-surface); opacity: 0.85; }
.sfm-overrides-label { display: flex; align-items: center; gap: 8px; cursor: pointer; flex-wrap: wrap; }
.sfm-overrides-warn { font-size: var(--text-sm); }
.sfm-overrides--off .sfm-overrides-warn { filter: grayscale(1); opacity: 0.6; }
.sfm-overrides-name { font-weight: 700; color: var(--accent-gold); font-size: var(--text-sm); }
.sfm-overrides--off .sfm-overrides-name { color: var(--text-secondary); }
.sfm-overrides-detail { font-size: var(--text-xs); color: var(--text-secondary); }
.sfm-overrides-hint { font-size: var(--text-xs); color: var(--text-muted); padding-left: 26px; }

.sfm-body {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: var(--space-2) var(--space-3) var(--space-4);
}

/* Group */
.sfm-group {
  margin-bottom: var(--space-1);
}

.sfm-group-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--border-radius-sm);
  background: var(--bg-active);
  margin-bottom: 2px;
}

.sfm-collapse-btn {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: 1px solid var(--border-primary);
  cursor: pointer;
  color: var(--text-secondary);
  font-size: var(--text-base);
  border-radius: var(--border-radius-sm);
  padding: 0;
}
.sfm-collapse-btn:hover { background: var(--bg-hover); color: var(--text-primary); border-color: var(--text-muted); }

.sfm-group-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1;
  cursor: pointer;
  user-select: none;
}

.sfm-group-name {
  font-weight: 600;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.sfm-group-name--homebrew {
  color: var(--accent-amber, #d4a017);
}

.sfm-group-count {
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--text-muted);
  text-transform: none;
  letter-spacing: 0;
}

.sfm-group-hidden-count {
  font-size: var(--text-xs);
  color: var(--accent-amber);
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
  margin-left: auto;
}

/* Source list — single column */
.sfm-source-list {
  display: flex;
  flex-direction: column;
  padding: var(--space-1) var(--space-2) var(--space-2);
}

.sfm-source-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 32px;
  padding: 4px var(--space-2);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  font-size: var(--text-sm);
  transition: background 0.1s;
  user-select: none;
}
.sfm-source-item:hover { background: var(--bg-hover); }

/* Whole-row tap targets on touch — 14px checkboxes were miss-prone. */
@media (pointer: coarse) {
  .sfm-source-item { min-height: 44px; }
  .sfm-group-header { min-height: 44px; }
  .sfm-collapse-btn { width: 40px; height: 40px; }
  .sfm-checkbox { width: 20px; height: 20px; }
}

.sfm-source-count {
  flex-shrink: 0;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.sfm-source-item.sfm-source-hidden .sfm-source-count { opacity: 0.5; }

.sfm-source-item.sfm-source-hidden .sfm-source-name {
  color: var(--text-muted);
  text-decoration: line-through;
  opacity: 0.6;
}

.sfm-checkbox {
  flex-shrink: 0;
  cursor: pointer;
  accent-color: var(--accent-blue);
  width: 14px;
  height: 14px;
}

.sfm-group-checkbox {
  width: 14px;
  height: 14px;
}

.sfm-source-name {
  flex: 1;
  min-width: 0;
}

.sfm-group-hint {
  margin: 0 0 var(--space-2);
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.4;
}
.sfm-source-alias {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 9rem;
}
.sfm-source-abbr {
  font-size: var(--text-xs);
  color: var(--text-muted);
  flex-shrink: 0;
  font-family: var(--font-mono, monospace);
}

.sfm-loading,
.sfm-empty {
  padding: var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-sm);
  text-align: center;
}
</style>
