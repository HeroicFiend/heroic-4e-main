<script setup lang="ts">
/**
 * Paragon Path selection — available at level 11+.
 * Loads paths from existing API, filtered by class.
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
// 0.8.347: a homebrew path naming the character's class joins the class's own group (kept on its own line — a
// source pin reads the import above as written).
import { stampHomebrewClassMatch } from '../../../composables/useHomebrewPrereqs.js';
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

interface PathOption {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  printPrereqs: string | null;
  shortDescription: string | null;
  matchesClass?: boolean | null;
  eligible?: boolean;
  eligibilityNote?: string;
  eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
}

// Show only paths this character can actually take (class-matched or
// prereq-eligible) unless the user opts to see everything. Without this the
// step dumped all 579 paragon paths — including race- and class-locked ones
// a character can't take — which reads as a wall.
const showAllPaths = ref(false);

const paths = ref<PathOption[]>([]);
const loadingPaths = ref(true);
/** 0.8.323: a load that failed says so instead of leaving the previous list standing as if it were current. */
const loadError = ref<string | null>(null);
const searchQuery = ref('');

async function loadPaths() {
  loadingPaths.value = true;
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
    // 0.8.323 (Discord — "I removed dragon magazine sources, but I'm getting dragon magazine paragon
    // options"): POST, not GET. The eligibility context plus a long exclusion list (every Dragon and Dungeon issue is
    // 2.3 KB on its own) pushed the query string past the URL cap, the request failed, and the step silently kept
    // whatever list it had — filter and all. The body has no such limit (the equipment picker made the same move).
    const url = BASE ? `${BASE}/api/builder/paragon-paths` : '/api/builder/paragon-paths';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(params)),
    });
    if (res.ok) {
      const data = await res.json();
      // Homebrew paths merge in after the server judged the official ones and carried no verdict, so every
      // one was offered to everyone. The feats' printed-prerequisite evaluator (0.8.309) judges them here:
      // a miss is hidden by default and greyed under "Show all", with the reason, like an official path.
      // 0.8.347: a homebrew path naming the character's class in its prerequisites joins the class's own group.
      paths.value = stampHomebrewClassMatch(stampHomebrewPrereqs(
        mergeHomebrew(data.items || data, 'paragonPaths') as PathOption[], store, homebrewVocabulary(),
      ), store);
    } else {
      paths.value = [];
      loadError.value = `Paragon paths could not be loaded (HTTP ${res.status}). Reload the page to try again.`;
    }
  } catch (e) {
    console.error(e);
    paths.value = [];
    loadError.value = 'Paragon paths could not be loaded. Check your connection and reload the page.';
  }
  finally { loadingPaths.value = false; }
}

/** A path is offered by default if it names the character's class in its
 *  prereqs, or its prereqs otherwise check out (generic paths). */
function isOfferable(p: PathOption): boolean {
  return p.matchesClass === true || p.eligible !== false;
}

const eligibleCount = computed(() => paths.value.filter(isOfferable).length);

const filteredPaths = computed(() => {
  // 0.8.323: the Sources filter judged once more on the list in hand — a path from a switched-off book
  // never shows, whatever request the list came from (the server applies the same rule; this is the backstop).
  let result = paths.value.filter(p => !isEntryExcluded(p));
  if (!showAllPaths.value) result = result.filter(isOfferable);
  if (searchQuery.value.trim()) {
    result = result.filter(p => matchesSearch(searchQuery.value, [p.name, p.printPrereqs]));
  }
  // Class-matched paths first, then other eligible, then the rest — each
  // group alphabetical (the API already sorts by name). Compendium ★
  // pins float above all three groups.
  return hoistPinnedEntries([...result].sort((a, b) => {
    const rank = (p: PathOption) => (p.matchesClass === true ? 0 : isOfferable(p) ? 1 : 2);
    return rank(a) - rank(b);
  }), isPinned);
});

// (n1WLpTbd): a row click FOCUSES a path (its card in the detail pane, its summary under the row on a
// small screen) — it no longer takes it. The commit bar's Take button does, and leaving a path whose own choices are
// answered asks first (utils/pathPick.ts). The feat list's master-detail pattern.
const { confirmDialog } = useConfirmDialog();
const pendingPath = ref<PathOption | null>(null);
const isWideViewport = ref(typeof window !== 'undefined' && window.innerWidth >= 1024);
function onResize() { isWideViewport.value = window.innerWidth >= 1024; }
onMounted(() => window.addEventListener('resize', onResize, { passive: true }));
onUnmounted(() => window.removeEventListener('resize', onResize));

function focusPath(path: PathOption) {
  pendingPath.value = pendingPath.value?.id === path.id ? null : path;
  // Desktop pane only — below 1024 this would open the fullscreen detail
  // drawer over the list on every row tap. Touch uses the (i) button.
  if (pendingPath.value && isWideViewport.value) emit('preview', path.id, path.name);
}

const takenName = computed(() => paths.value.find(p => p.internalId === store.paragonPathInternalId)?.name
  ?? store.paragonPathName ?? 'your current path');
const filledChoices = computed(() => filledPathChoices(store.resolvedChoices, store.paragonPathBundle.map(e => e.internalId)));
const commitAction = computed(() => (pendingPath.value ? pathCommitAction(pendingPath.value.internalId, store.paragonPathInternalId) : null));

async function takePath(path: PathOption) {
  if (store.paragonPathInternalId && store.paragonPathInternalId !== path.internalId) {
    const ask = pathSwitchConfirm('paragon path', takenName.value, path.name, filledChoices.value);
    if (ask && !(await confirmDialog(ask))) return;
  }
  await store.setParagonPath(path.internalId);
  pendingPath.value = null;
}

async function removePath() {
  const ask = pathSwitchConfirm('paragon path', takenName.value, null, filledChoices.value);
  if (ask && !(await confirmDialog(ask))) return;
  await store.setParagonPath(null);
  pendingPath.value = null;
}

onMounted(loadPaths);
watch([() => store.className, () => store.raceName, () => store.level, excludeSourcesParam, homebrewLoadVersion], loadPaths);
</script>

<template>
  <div class="paragon-step">
    <div class="search-bar">
      <input id="paragon-search" name="paragon-search" v-model="searchQuery" :title="SEARCH_SYNTAX_HINT" type="text" placeholder="Search paragon paths..." class="search-input" aria-label="Search paragon paths" />
      <span class="search-count" v-if="!loadingPaths">{{ filteredPaths.length }} paths</span>
    </div>

    <p v-if="loadError" class="empty-state">{{ loadError }}</p>

    <label v-if="!loadingPaths" class="show-all-toggle">
      <input type="checkbox" v-model="showAllPaths" />
      Show all paths (including ones you don't qualify for)
      <span class="toggle-hint" v-if="!showAllPaths">— {{ eligibleCount }} available for your character</span>
    </label>

    <div v-if="loadingPaths" class="loading-state"><div class="loading-spinner" /></div>

    <div v-else-if="filteredPaths.length === 0" class="empty-state">
      <p>No paragon paths match your character{{ searchQuery ? ' and search' : '' }}.</p>
      <button v-if="!showAllPaths" class="link-btn" @click="showAllPaths = true">Show all paths</button>
    </div>

    <div v-else class="path-list" v-search-highlight="searchQuery">
      <div
        v-for="path in filteredPaths"
        :key="path.id"
        class="path-row"
        role="button"
        tabindex="0"
        :class="{ selected: store.paragonPathInternalId === path.internalId, focused: pendingPath?.id === path.id, ineligible: !isOfferable(path) }"
        :title="path.eligibilityNote || undefined"
        :data-testid="`path-row-${path.internalId}`"
        @click="focusPath(path)"
        @keydown.enter.prevent="focusPath(path)"
        @keydown.space.prevent="focusPath(path)"
      >
        <div class="path-name-col">
          <span class="path-name">
            <span v-if="store.paragonPathInternalId === path.internalId" class="path-taken-check" aria-label="taken">✓</span>
            {{ path.name }}
            <span v-if="path.matchesClass === true" class="badge-class">{{ store.className }}</span>
          </span>
          <span class="path-prereqs" v-if="path.printPrereqs">{{ path.printPrereqs }}</span>
          <span class="path-prereqs path-miss" v-if="!isOfferable(path) && path.eligibilityNote">{{ path.eligibilityNote }}</span>
          <span v-if="pendingPath?.id === path.id && path.shortDescription && !isWideViewport" class="path-inline-desc">{{ path.shortDescription }}</span>
        </div>
        <span class="path-source">{{ path.sourceBook }}</span>
          <button
            type="button"
            class="row-info-btn"
            :aria-label="`View ${path.name} details`"
            @click.stop="emit('preview', path.id, path.name)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
          </button>
      </div>
    </div>

    <!-- The ONE decisive action for a focused path (n1WLpTbd) -->
    <div v-if="pendingPath && commitAction" class="path-commit-bar" data-testid="path-commit-bar">
      <div class="pcb-info">
        <span class="pcb-name">{{ pendingPath.name }}</span>
        <span v-if="commitAction === 'taken'" class="pcb-hint">Your paragon path</span>
        <span v-else-if="!isOfferable(pendingPath)" class="pcb-warn">{{ pendingPath.eligibilityNote || 'Prerequisites not met' }}</span>
        <span v-else-if="commitAction === 'replace'" class="pcb-hint">Replaces {{ takenName }}<template v-if="filledChoices"> and clears its {{ filledChoices }} choice{{ filledChoices === 1 ? '' : 's' }}</template></span>
      </div>
      <button v-if="commitAction === 'taken'" class="btn btn--danger" @click="removePath">Remove</button>
      <button v-else class="btn btn--primary" data-testid="path-take" @click="takePath(pendingPath)">Take Path</button>
    </div>

    <!-- Path feature choices — selects granted by paragon-path features had
         no renderer on this step (same gap as epic destinies). -->
    <InlineChoices
      v-if="store.paragonPathInternalId"
      :selection-types="PATH_CHOICE_TYPES"
      source-bundle="paragon"
      @preview="(id, name) => emit('preview', id, name)"
    />

    <div v-if="store.paragonPathInternalId" class="selection-footer">
      <span class="footer-name">{{ paths.find(p => p.internalId === store.paragonPathInternalId)?.name }}</span>
      <button class="btn-continue" @click="emit('next')">Continue →</button>
    </div>

  </div>
</template>

<style scoped>
.paragon-step { display: flex; flex-direction: column; gap: var(--space-3); }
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

.badge-class { display: inline-block; margin-left: var(--space-2); padding: 1px 6px; font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--accent-ink); background: var(--accent-gold); border-radius: var(--border-radius-sm); vertical-align: middle; }
/* Content-only dim — row opacity would dim the row separator too. */
.path-row.ineligible > * { opacity: 0.5; }
.path-row.ineligible .path-name { color: var(--text-muted); }

.path-list { display: flex; flex-direction: column; background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; }
.path-row { display: grid; grid-template-columns: 1fr auto 44px; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); background: var(--bg-surface); border: none; cursor: pointer; text-align: left; border-left: 3px solid transparent; transition: background 0.15s ease, border-color 0.15s ease; min-height: 44px; }
.path-row:hover { background: var(--bg-hover); border-left-color: rgba(196,163,90,0.25); }
.path-row.selected { background: rgba(196,163,90,0.1); border-left-color: var(--accent-gold); }
.path-name-col { display: flex; flex-direction: column; min-width: 0; }
.path-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.path-row.selected .path-name { color: var(--accent-gold); }
.path-row.focused { background: var(--bg-hover); border-left-color: var(--accent-gold); }
.path-row:focus-visible { outline: 2px solid var(--accent-gold); outline-offset: -2px; }
.path-taken-check { color: var(--accent-gold); margin-right: 4px; }
.path-inline-desc { font-size: var(--text-xs); color: var(--text-secondary); white-space: normal; margin-top: 2px; }
/* The commit bar: the feat list's (FeatsStep .feat-commit-bar) — sticky so a focused path can be taken without
 * scrolling past the list. */
.path-commit-bar { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-3); background: var(--bg-secondary); border: 1px solid var(--border-primary); border-left: 3px solid var(--accent-gold); border-radius: var(--border-radius); flex-shrink: 0; position: sticky; bottom: 0; z-index: 30; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35); }
.pcb-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pcb-name { font-weight: 700; color: var(--text-primary); font-size: var(--text-sm); }
.pcb-warn { font-size: var(--text-xs); color: var(--accent-red, #d95b5b); }
.pcb-hint { font-size: var(--text-xs); color: var(--text-secondary); }
.path-prereqs { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.path-miss { font-style: italic; }
.path-source { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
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

.selection-footer { display: flex; align-items: center; justify-content: space-between; padding: var(--space-3) var(--space-4); background: var(--bg-secondary); border: 1px solid var(--border-primary); border-top: 2px solid var(--accent-gold); border-radius: var(--border-radius); flex-shrink: 0; }
.footer-name { font-size: var(--text-base); font-weight: 600; color: var(--accent-gold); }
.btn-continue { padding: var(--space-2) var(--space-4); background: var(--accent-gold); color: var(--accent-ink); border: none; border-radius: var(--border-radius); font-weight: 600; font-size: var(--text-sm); cursor: pointer; }
.btn-continue:hover { filter: brightness(1.1); }

.loading-state { display: flex; justify-content: center; padding: var(--space-8); }
.loading-spinner { width: 28px; height: 28px; border: 3px solid var(--border-primary); border-top-color: var(--accent-gold); border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* Centered fading rule between rows — separation without hard grid lines
 * (the maintainer's pick: neutral fade, 75% width, 2026-07-24). Theme-aware via
 * border-primary. Matches every builder list. */
.path-row { position: relative; }
.path-row:not(:last-child)::after {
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
