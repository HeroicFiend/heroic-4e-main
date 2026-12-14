<script setup lang="ts">
/**
 * Epic Destiny selection — available at level 21+.
 * Same structure as ParagonStep.
 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import InlineChoices from '../InlineChoices.vue';
import { useConfirmDialog } from '../../../composables/useConfirmDialog.js';
import { filledPathChoices, pathCommitAction, pathSwitchConfirm } from '../../../utils/pathPick.js';
import { PATH_CHOICE_TYPES } from '../../../utils/choiceTypes.js';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { sourcesReady } from '../../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../../stores/preferences.js';
import { buildEligibilityParams } from '../../../composables/useEligibilityParams.js';
import { useBuilderHomebrew } from '../../../composables/useBuilderHomebrew.js';
import { homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../../utils/searchQuery.js';
import { vSearchHighlight } from '../../../composables/searchHighlight.js';
import { stampHomebrewPrereqs } from '../../../composables/useHomebrewPrereqs.js';
const { mergeHomebrew, homebrewVocabulary } = useBuilderHomebrew();
const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
}>();
const store = useBuilderV3Store();
const { isPinned } = usePins();
const { excludeSourcesParam, isEntryExcluded } = useBuilderSourceFilter();
const prefs = usePreferencesStore();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

interface DestinyOption {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  printPrereqs: string | null;
  shortDescription: string | null;
  eligible?: boolean;
  eligibilityNote?: string;
  eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
}

const destinies = ref<DestinyOption[]>([]);
const loadingDestinies = ref(true);
/** 0.8.323: a load that failed says so instead of leaving the previous list standing as if it were current. */
const loadError = ref<string | null>(null);
const searchQuery = ref('');
// Default to destinies the character qualifies for (epic destinies gate on
// class/ability prereqs); toggle to see the rest. Mirrors the paragon step.
const showAllDestinies = ref(false);

async function loadDestinies() {
  loadingDestinies.value = true;
  loadError.value = null;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    const params = new URLSearchParams({ limit: '200' });
    if (store.className) params.set('className', store.className);
    if (store.raceName) params.set('raceName', store.raceName);
    params.set('level', String(store.level));
    buildEligibilityParams(store, params);
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    if (prefs.showHomebrew) params.set('includeHomebrew', 'true');
    // 0.8.323: POST, not GET — the eligibility context plus a long source-exclusion list overran the URL
    // cap and the failed request left the previous list standing (see ParagonStep.vue).
    const url = BASE ? `${BASE}/api/builder/epic-destinies` : '/api/builder/epic-destinies';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(params)),
    });
    if (res.ok) {
      const data = await res.json();
      // Homebrew destinies carried no verdict (merged after the server judged the official ones); the feats'
      // printed-prerequisite evaluator (0.8.309) judges them, same as the paragon step.
      destinies.value = stampHomebrewPrereqs(
        mergeHomebrew(data.items || data, 'epicDestinies') as DestinyOption[], store, homebrewVocabulary(),
      );
    } else {
      destinies.value = [];
      loadError.value = `Epic destinies could not be loaded (HTTP ${res.status}). Reload the page to try again.`;
    }
  } catch (e) {
    console.error(e);
    destinies.value = [];
    loadError.value = 'Epic destinies could not be loaded. Check your connection and reload the page.';
  }
  finally { loadingDestinies.value = false; }
}

function isOfferable(d: DestinyOption): boolean {
  return d.eligible !== false;
}
const eligibleCount = computed(() => destinies.value.filter(isOfferable).length);

const filteredDestinies = computed(() => {
  // 0.8.323: the Sources filter judged once more on the list in hand (the server applies the same rule).
  let result = destinies.value.filter(d => !isEntryExcluded(d));
  if (!showAllDestinies.value) result = result.filter(isOfferable);
  if (searchQuery.value.trim()) {
    result = result.filter(d => matchesSearch(searchQuery.value, [d.name, d.printPrereqs]));
  }
  return hoistPinnedEntries(
    [...result].sort((a, b) => Number(isOfferable(b)) - Number(isOfferable(a))),
    isPinned,
  );
});

// (n1WLpTbd): a row click FOCUSES a destiny; the commit bar's Take button takes it, and leaving a destiny
// whose own choices are answered asks first (utils/pathPick.ts) — as on the paragon step.
const { confirmDialog } = useConfirmDialog();
const pendingDestiny = ref<DestinyOption | null>(null);
const isWideViewport = ref(typeof window !== 'undefined' && window.innerWidth >= 1024);
function onResize() { isWideViewport.value = window.innerWidth >= 1024; }
onMounted(() => window.addEventListener('resize', onResize, { passive: true }));
onUnmounted(() => window.removeEventListener('resize', onResize));

function focusDestiny(destiny: DestinyOption) {
  pendingDestiny.value = pendingDestiny.value?.id === destiny.id ? null : destiny;
  // Desktop pane only — below 1024 this would open the fullscreen detail
  // drawer over the list on every row tap. Touch uses the (i) button.
  if (pendingDestiny.value && isWideViewport.value) emit('preview', destiny.id, destiny.name);
}

const takenName = computed(() => destinies.value.find(d => d.internalId === store.epicDestinyInternalId)?.name
  ?? store.epicDestinyName ?? 'your current destiny');
const filledChoices = computed(() => filledPathChoices(store.resolvedChoices, store.epicDestinyBundle.map(e => e.internalId)));
const commitAction = computed(() => (pendingDestiny.value ? pathCommitAction(pendingDestiny.value.internalId, store.epicDestinyInternalId) : null));

async function takeDestiny(destiny: DestinyOption) {
  if (store.epicDestinyInternalId && store.epicDestinyInternalId !== destiny.internalId) {
    const ask = pathSwitchConfirm('epic destiny', takenName.value, destiny.name, filledChoices.value);
    if (ask && !(await confirmDialog(ask))) return;
  }
  await store.setEpicDestiny(destiny.internalId);
  pendingDestiny.value = null;
}

async function removeDestiny() {
  const ask = pathSwitchConfirm('epic destiny', takenName.value, null, filledChoices.value);
  if (ask && !(await confirmDialog(ask))) return;
  await store.setEpicDestiny(null);
  pendingDestiny.value = null;
}

onMounted(loadDestinies);
watch([() => store.className, () => store.raceName, () => store.level, excludeSourcesParam, homebrewLoadVersion], loadDestinies);
</script>

<template>
  <div class="epic-step">
    <div class="search-bar">
      <input id="epic-search" name="epic-search" v-model="searchQuery" :title="SEARCH_SYNTAX_HINT" type="text" placeholder="Search epic destinies..." class="search-input" aria-label="Search epic destinies" />
      <span class="search-count" v-if="!loadingDestinies">{{ filteredDestinies.length }} destinies</span>
    </div>

    <p v-if="loadError" class="empty-state">{{ loadError }}</p>

    <label v-if="!loadingDestinies" class="show-all-toggle">
      <input type="checkbox" v-model="showAllDestinies" />
      Show all destinies (including ones you don't qualify for)
      <span class="toggle-hint" v-if="!showAllDestinies">— {{ eligibleCount }} available for your character</span>
    </label>

    <div v-if="loadingDestinies" class="loading-state"><div class="loading-spinner" /></div>

    <div v-else-if="filteredDestinies.length === 0" class="empty-state">
      <p>No epic destinies match your character{{ searchQuery ? ' and search' : '' }}.</p>
      <button v-if="!showAllDestinies" class="link-btn" @click="showAllDestinies = true">Show all destinies</button>
    </div>

    <div v-else class="destiny-list" v-search-highlight="searchQuery">
      <div
        v-for="destiny in filteredDestinies"
        :key="destiny.id"
        class="destiny-row"
        role="button"
        tabindex="0"
        :class="{ selected: store.epicDestinyInternalId === destiny.internalId, focused: pendingDestiny?.id === destiny.id, ineligible: !isOfferable(destiny) }"
        :title="destiny.eligibilityNote || undefined"
        :data-testid="`destiny-row-${destiny.internalId}`"
        @click="focusDestiny(destiny)"
        @keydown.enter.prevent="focusDestiny(destiny)"
        @keydown.space.prevent="focusDestiny(destiny)"
      >
        <div class="destiny-name-col">
          <span class="destiny-name"><span v-if="store.epicDestinyInternalId === destiny.internalId" class="destiny-taken-check" aria-label="taken">✓</span>{{ destiny.name }}</span>
          <span class="destiny-prereqs" v-if="destiny.printPrereqs">{{ destiny.printPrereqs }}</span>
          <span class="destiny-prereqs destiny-miss" v-if="!isOfferable(destiny) && destiny.eligibilityNote">{{ destiny.eligibilityNote }}</span>
          <span v-if="pendingDestiny?.id === destiny.id && destiny.shortDescription && !isWideViewport" class="destiny-inline-desc">{{ destiny.shortDescription }}</span>
        </div>
        <span class="destiny-source">{{ destiny.sourceBook }}</span>
          <button
            type="button"
            class="row-info-btn"
            :aria-label="`View ${destiny.name} details`"
            @click.stop="emit('preview', destiny.id, destiny.name)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
          </button>
      </div>
    </div>

    <!-- The ONE decisive action for a focused destiny (n1WLpTbd) -->
    <div v-if="pendingDestiny && commitAction" class="path-commit-bar" data-testid="destiny-commit-bar">
      <div class="pcb-info">
        <span class="pcb-name">{{ pendingDestiny.name }}</span>
        <span v-if="commitAction === 'taken'" class="pcb-hint">Your epic destiny</span>
        <span v-else-if="!isOfferable(pendingDestiny)" class="pcb-warn">{{ pendingDestiny.eligibilityNote || 'Prerequisites not met' }}</span>
        <span v-else-if="commitAction === 'replace'" class="pcb-hint">Replaces {{ takenName }}<template v-if="filledChoices"> and clears its {{ filledChoices }} choice{{ filledChoices === 1 ? '' : 's' }}</template></span>
      </div>
      <button v-if="commitAction === 'taken'" class="btn btn--danger" @click="removeDestiny">Remove</button>
      <button v-else class="btn btn--primary" data-testid="destiny-take" @click="takeDestiny(pendingDestiny)">Take Destiny</button>
    </div>

    <!-- Destiny feature choices (e.g. Emergent Primordial's ability +2 and
         resist/damage-type picks) — the selects were pending in the engine
         but nothing rendered them (2026-07-31). -->
    <InlineChoices
      v-if="store.epicDestinyInternalId"
      :selection-types="PATH_CHOICE_TYPES"
      source-bundle="epic"
      @preview="(id, name) => emit('preview', id, name)"
    />

    <div v-if="store.epicDestinyInternalId" class="selection-footer">
      <span class="footer-name">{{ destinies.find(d => d.internalId === store.epicDestinyInternalId)?.name }}</span>
      <button class="btn-continue" @click="emit('next')">Continue →</button>
    </div>

  </div>
</template>

<style scoped>
.epic-step { display: flex; flex-direction: column; gap: var(--space-3); }
.search-bar { display: flex; align-items: center; gap: var(--space-3); flex-shrink: 0; }
.search-input { flex: 1; min-height: 44px; padding: var(--space-2) var(--space-3); background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm); }
.search-input:focus { border-color: var(--accent-gold); }
.search-input::placeholder { color: var(--text-muted); }
.search-count { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }

.show-all-toggle { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-xs); color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
.show-all-toggle input { cursor: pointer; }
.toggle-hint { color: var(--text-muted); }
.empty-state { padding: var(--space-6) var(--space-4); text-align: center; color: var(--text-muted); font-size: var(--text-sm); }
.link-btn { margin-top: var(--space-2); background: none; border: none; color: var(--accent-gold); cursor: pointer; text-decoration: underline; font-size: var(--text-sm); }
/* Content-only dim — row opacity would dim the row separator too. */
.destiny-row.ineligible > * { opacity: 0.5; }
.destiny-row.ineligible .destiny-name { color: var(--text-muted); }

.destiny-list { display: flex; flex-direction: column; background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; }
.destiny-row { display: grid; grid-template-columns: 1fr auto 44px; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); background: var(--bg-surface); border: none; cursor: pointer; text-align: left; border-left: 3px solid transparent; transition: background 0.15s ease, border-color 0.15s ease; min-height: 44px; }
.destiny-row:hover { background: var(--bg-hover); border-left-color: rgba(196,163,90,0.25); }
.destiny-row.selected { background: rgba(155,109,217,0.1); border-left-color: var(--accent-purple); }
.destiny-name-col { display: flex; flex-direction: column; min-width: 0; }
.destiny-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.destiny-row.selected .destiny-name { color: var(--accent-purple); }
.destiny-row.focused { background: var(--bg-hover); border-left-color: var(--accent-purple); }
.destiny-row:focus-visible { outline: 2px solid var(--accent-purple); outline-offset: -2px; }
.destiny-taken-check { color: var(--accent-purple); margin-right: 4px; }
.destiny-inline-desc { font-size: var(--text-xs); color: var(--text-secondary); white-space: normal; margin-top: 2px; }
/* The commit bar: the feat list's (FeatsStep .feat-commit-bar), as on the paragon step. */
.path-commit-bar { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-3); background: var(--bg-secondary); border: 1px solid var(--border-primary); border-left: 3px solid var(--accent-purple); border-radius: var(--border-radius); flex-shrink: 0; position: sticky; bottom: 0; z-index: 30; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35); }
.pcb-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pcb-name { font-weight: 700; color: var(--text-primary); font-size: var(--text-sm); }
.pcb-warn { font-size: var(--text-xs); color: var(--accent-red, #d95b5b); }
.pcb-hint { font-size: var(--text-xs); color: var(--text-secondary); }
.destiny-prereqs { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.destiny-miss { font-style: italic; }
.destiny-source { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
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
  margin: calc(-1 * var(--space-3)) 0;
  padding: 0;
}
.row-info-btn:hover,
.row-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.1);
  color: var(--accent-gold);
  border-color: rgba(196, 163, 90, 0.3);
  outline: none;
}

.selection-footer { display: flex; align-items: center; justify-content: space-between; padding: var(--space-3) var(--space-4); background: var(--bg-secondary); border: 1px solid var(--border-primary); border-top: 2px solid var(--accent-purple); border-radius: var(--border-radius); flex-shrink: 0; }
.footer-name { font-size: var(--text-base); font-weight: 600; color: var(--accent-purple); }
.btn-continue { padding: var(--space-2) var(--space-4); background: var(--accent-gold); color: var(--accent-ink); border: none; border-radius: var(--border-radius); font-weight: 600; font-size: var(--text-sm); cursor: pointer; }
.btn-continue:hover { filter: brightness(1.1); }

.loading-state { display: flex; justify-content: center; padding: var(--space-8); }
.loading-spinner { width: 28px; height: 28px; border: 3px solid var(--border-primary); border-top-color: var(--accent-gold); border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* Centered fading rule between rows — separation without hard grid lines
 * (the maintainer's pick: neutral fade, 75% width, 2026-07-24). Theme-aware via
 * border-primary. Matches every builder list. */
.destiny-row { position: relative; }
.destiny-row:not(:last-child)::after {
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
