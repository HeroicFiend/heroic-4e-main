<script setup lang="ts">
/**
 * Rituals section — acquire rituals / alchemical formulas / martial practices
 * (all live under category='ritual'; a `type` badge distinguishes them). This
 * is acquisition + a tracked list, not a casting simulator: legality is
 * advisory only (the builder is free-edit). The acquired list also renders on
 * the character sheet's ritual book.
 */
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { checkRitualLegality } from '@heroic4e/shared/rules/rituals.js';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { parseFreePracticeBuckets, parseFreeRitualBuckets, remainingFreePicks } from '../../../utils/ritualBudget.js';
import { useBuilderHomebrew, homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
const { mergeHomebrew } = useBuilderHomebrew();
watch(homebrewLoadVersion, () => loadRituals());

const emit = defineEmits<{ (e: 'preview', id: string, name: string): void }>();
const store = useBuilderV3Store();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

interface RitualItem {
  id: string; internalId: string; name: string; level: number | null;
  ritualType?: string; componentCost?: string; keySkill?: string;
  time?: string; marketPrice?: string; ritualCategory?: string;
}

const TYPE_FILTERS = ['Ritual', 'Alchemical Formula', 'Martial Practice'] as const;

// ── Advisory flags (resolved from the character; never blocks) ──
const hasRitualCasting = computed(() =>
  [...store.grantedNames].some(n => /ritual cast/i.test(n)) ||
  store.selectedFeatList.some(f => /ritual caster/i.test(f.name)));
// Free starting rituals belong to characters whose CLASS carries Ritual
// Casting (the class feature's book + picks). Taking the Ritual Caster
// FEAT — directly or via a multiclass feat like Learned Spellcaster —
// unlocks ritual USE only; those characters buy their rituals
// (tracker eab5VWSh). Provenance check: the feature must
// live in the class's own bundle, not arrive through feat grants.
const hasClassRitualCasting = computed(() =>
  store.classBundle.some(e => /ritual casting/i.test(e.name ?? '')));
const hasAlchemy = computed(() =>
  [...store.grantedNames].some(n => /^alchemist$/i.test(n)) ||
  store.selectedFeatList.some(f => /^alchemist$/i.test(f.name)));
const hasMartialPractice = computed(() =>
  [...store.grantedNames].some(n => /practiced study|martial practice/i.test(n)) ||
  store.selectedFeatList.some(f => /practiced study|martial practice/i.test(f.name)));

function advisoryFor(level: number | null, type?: string): string[] {
  return checkRitualLegality({
    ritualLevel: level, ritualType: type, characterLevel: store.level,
    hasRitualCasting: hasRitualCasting.value, hasAlchemy: hasAlchemy.value,
    hasMartialPractice: hasMartialPractice.value,
  }).notes;
}

const acquiredIds = computed(() => new Set(store.acquiredRituals.map(r => r.internalId)));

/** Rituals the class grants outright (Artificer's four, Druid's Animal
 *  Messenger, Invoker's Hand of Fate) — surfaced from FREEBEE grants, not
 *  user-removable, and not counted against the starting-pick budget. */
const grantedRituals = computed(() =>
  [...store.grantedIds]
    .filter(id => id.includes('_RITUAL_') && !acquiredIds.value.has(id))
    .map(id => ({ internalId: id, name: store.nameMap[id] || id }))
    .filter(r => r.name !== r.internalId)
    .sort((a, b) => a.name.localeCompare(b.name)));

// ── Browse picker (lazy) ──
const browseOpen = ref(false);
const search = ref('');
const typeFilter = ref<string>('');
const results = ref<RitualItem[]>([]);
const { isPinned } = usePins();
const displayResults = computed(() => hoistPinnedEntries(results.value, isPinned));
const loading = ref(false);
const hasMore = ref(false);
const offset = ref(0);
let searchTimer: ReturnType<typeof setTimeout>;

// While free picks remain, the browse defaults to the eligible levels so
// "pick two level-1 rituals" isn't answered with a 20-level list.
// One click shows everything again — advise-never-block still holds, and
// above-level acquisitions keep their ⚠ advisory (Master Mixer et al.).
const showAllLevels = ref(false);
// The budget the browse is answering: the feat's free martial practices while the browse shows practices, the class's
// free rituals otherwise.
const activeFreePicks = computed(() =>
  typeFilter.value === 'Martial Practice' ? practicePicks.value : freePicks.value);
const browseLevelCap = computed(() =>
  !showAllLevels.value && activeFreePicks.value.totalLeft > 0 ? activeFreePicks.value.maxEligibleLevel : null);
function toggleLevelCap() {
  showAllLevels.value = !showAllLevels.value;
  loadRituals();
}

async function loadRituals(append = false) {
  loading.value = true;
  if (!append) { offset.value = 0; results.value = []; }
  try {
    const params = new URLSearchParams({ limit: '100', offset: String(offset.value) });
    if (search.value.trim()) params.set('search', search.value.trim());
    if (typeFilter.value) params.set('ritualType', typeFilter.value);
    if (browseLevelCap.value) params.set('maxLevel', String(browseLevelCap.value));
    const url = BASE ? `${BASE}/api/builder/rituals?${params}` : `/api/builder/rituals?${params}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const items = (data.items ?? []) as RitualItem[];
      results.value = append ? [...results.value, ...items] : mergeHomebrew(items, 'rituals') as typeof results.value;
      hasMore.value = !!data.hasMore;
      offset.value = typeof data.nextOffset === 'number' ? data.nextOffset : offset.value + items.length;
    }
  } catch (e) {
    console.error('Failed to load rituals:', e);
  } finally {
    loading.value = false;
  }
}

function toggleBrowse() {
  browseOpen.value = !browseOpen.value;
  if (browseOpen.value && results.value.length === 0) loadRituals();
}

function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadRituals(), 300);
}
function onTypeFilter(t: string) {
  typeFilter.value = typeFilter.value === t ? '' : t;
  loadRituals();
}

function add(r: RitualItem) {
  store.addRitual({
    id: r.id, internalId: r.internalId, name: r.name, level: r.level,
    type: r.ritualType, keySkill: r.keySkill, componentCost: r.componentCost,
  });
}

// ── Class ritual book (PHB: Ritual Casting grants a book + starting
// rituals). Advisory presentation: a banner + one-click free book; the
// starting picks are ordinary acquisitions (rituals never charge gold).
const ownsRitualBook = computed(() =>
  store.selectedEquipmentList.some(e => /ritual book/i.test(e.name)));

// ── Free-ritual budget, parsed from the class's own "Free Rituals" text —
// the old hardcoded 2 shortchanged Wizards (three at 1st, plus two more at
// each of 5/11/15/21/25 of that level or lower) and overpaid Artificers
// (their four are named grants, no choice picks). 
// Parsing lives in utils/ritualBudget.ts (unit-tested).
const freeRitualText = computed(() =>
  (store.textProperties?.get?.('Free Rituals') ?? '').replace(/^\*\s*/, ''));
const freeBuckets = computed(() => {
  if (!hasClassRitualCasting.value) return [];
  const text = freeRitualText.value;
  // No parsable text (unusual class) — keep the old two-pick default.
  if (!text) return [{ maxLevel: 1, count: 2 }];
  return parseFreeRitualBuckets(text, store.level);
});
const freePicks = computed(() => remainingFreePicks(
  freeBuckets.value,
  store.acquiredRituals
    .filter(r => (r.type ?? 'Ritual') === 'Ritual')
    .map(r => r.level ?? 1),
));
const startingPicksLeft = computed(() => freePicks.value.totalLeft);

// ── Free martial practices (0.8.342): a FEAT's own `Free Martial Practices` line — Practiced Study's "You learn one
// martial practice of your level or lower." (migration 086) — gets the class ritual budget's treatment: a banner, the
// picks left, and a browse opened on practices of the eligible levels. Parsing in utils/ritualBudget.ts.
const freePracticeText = computed(() =>
  (store.textProperties?.get?.('Free Martial Practices') ?? '').replace(/^\*\s*/, ''));
const practiceBuckets = computed(() => parseFreePracticeBuckets(freePracticeText.value, store.level));
const practicePicks = computed(() => remainingFreePicks(
  practiceBuckets.value,
  store.acquiredRituals.filter(r => r.type === 'Martial Practice').map(r => r.level ?? 1),
));
/** The entry that printed the line (Practiced Study), for the banner. */
const practiceSource = computed(() =>
  (store.context?.appliedEntries ?? []).find(a =>
    a.effects.some(e => e.type === 'text' && (e as { key?: string }).key === 'Free Martial Practices'))?.entryName ?? null);
function browsePractices() {
  typeFilter.value = 'Martial Practice';
  showAllLevels.value = false;
  browseOpen.value = true;
  loadRituals();
}

// Ritual book pages: level pages per book-stored ritual (PHB p.300).
const bookPagesUsed = computed(() =>
  store.acquiredRituals
    .filter(r => (r.type ?? 'Ritual') === 'Ritual' && ((r as any).storage ?? 'book') === 'book')
    .reduce((sum, r) => sum + Math.max(1, r.level ?? 1), 0));

const addingBook = ref(false);
async function addFreeRitualBook() {
  if (addingBook.value || ownsRitualBook.value) return;
  addingBook.value = true;
  try {
    const url = BASE
      ? `${BASE}/api/builder/equipment?nameExact=Ritual%20Book&limit=1`
      : `/api/builder/equipment?nameExact=Ritual%20Book&limit=1`;
    const res = await fetch(url);
    const item = res.ok ? (await res.json()).items?.[0] : null;
    if (item) {
      store.setSelectedEquipment([...store.selectedEquipmentList, {
        id: item.id, internalId: item.internalId, name: item.name,
        goldCost: item.goldCost ?? undefined,
        acquiredFree: true,
      }]);
    }
  } finally {
    addingBook.value = false;
  }
}

function typeBadge(type?: string): string {
  if (type === 'Alchemical Formula') return 'Formula';
  if (type === 'Martial Practice') return 'Practice';
  return 'Ritual';
}
</script>

<template>
  <div class="ritual-section">
    <h4 class="section-title">Rituals &amp; Practices</h4>

    <!-- Class ritual book banner — CLASS-granted Ritual Casting only. A
         feat-taken caster (Ritual Caster directly, or via Learned
         Spellcaster) buys their book and rituals: the big-gate run showed
         them the "your class grants… free rituals picked ✓" text, wrong on
         both counts (tracker eab5VWSh follow-through). -->
    <div v-if="hasClassRitualCasting" class="rit-class-banner">
      <span class="rit-banner-text">
        Your class's Ritual Casting grants a <b>ritual book</b> and free
        starting rituals — no gold needed.
        <template v-if="freeRitualText"><br /><em>{{ freeRitualText }}</em></template>
        <template v-if="startingPicksLeft > 0">
          <br />Free picks remaining: <b>{{ startingPicksLeft }}</b>
          (level {{ freePicks.maxEligibleLevel }} or lower — pick below).
        </template>
        <template v-else><br />Free rituals picked ✓</template>
      </span>
      <button
        v-if="!ownsRitualBook"
        class="rit-book-btn"
        :disabled="addingBook"
        @click="addFreeRitualBook"
      >{{ addingBook ? 'Adding…' : '+ Ritual book (free)' }}</button>
      <button
        v-if="startingPicksLeft > 0 && !browseOpen"
        class="rit-book-btn"
        @click="toggleBrowse"
      >Browse rituals</button>
    </div>

    <!-- A feat's free martial practices (Practiced Study) — the same budget a class gives its free rituals. -->
    <div v-if="practiceBuckets.length" class="rit-class-banner" data-testid="free-practice-banner">
      <span class="rit-banner-text">
        <template v-if="practiceSource"><b>{{ practiceSource }}</b>: </template><em>{{ freePracticeText }}</em>
        <template v-if="practicePicks.totalLeft > 0">
          <br />Free practices remaining: <b>{{ practicePicks.totalLeft }}</b>
          (level {{ practicePicks.maxEligibleLevel }} or lower — pick below).
        </template>
        <template v-else><br />Free martial practice picked ✓</template>
      </span>
      <button
        v-if="practicePicks.totalLeft > 0 && !(browseOpen && typeFilter === 'Martial Practice')"
        class="rit-book-btn"
        @click="browsePractices"
      >Browse martial practices</button>
    </div>

    <!-- Class-granted rituals (free, not removable) -->
    <div v-if="grantedRituals.length" class="rit-acquired">
      <div v-for="r in grantedRituals" :key="r.internalId" class="rit-row rit-row--owned">
        <button class="rit-name-btn" @click="emit('preview', r.internalId, r.name)" :title="`View ${r.name}`">
          <span class="rit-name">{{ r.name }}</span>
          <span class="rit-badge">Class</span>
        </button>
      </div>
    </div>

    <!-- Acquired list -->
    <div v-if="store.acquiredRituals.length" class="rit-acquired">
      <div v-for="r in store.acquiredRituals" :key="r.internalId" class="rit-row rit-row--owned">
        <button class="rit-name-btn" @click="emit('preview', r.id, r.name)" :title="`View ${r.name}`">
          <span class="rit-name">{{ r.name }}</span>
          <span class="rit-badge">{{ typeBadge(r.type) }}</span>
          <span v-if="r.level != null" class="rit-meta">Lvl {{ r.level }}</span>
          <span v-if="r.keySkill" class="rit-meta">{{ r.keySkill }}</span>
          <span v-if="r.componentCost" class="rit-meta">{{ r.componentCost }}</span>
        </button>
        <button
          v-if="(r.type ?? 'Ritual') === 'Ritual'"
          class="rit-storage"
          :class="{ scroll: (r.storage ?? 'book') === 'scroll' }"
          :title="(r.storage ?? 'book') === 'book' ? 'In your ritual book — click to carry as a scroll instead' : 'On a scroll (one use, no book page) — click to scribe into your book'"
          @click="store.setRitualStorage(r.internalId, (r.storage ?? 'book') === 'book' ? 'scroll' : 'book')"
        >{{ (r.storage ?? 'book') === 'book' ? 'Book' : 'Scroll' }}</button>
        <span v-for="(note, i) in advisoryFor(r.level, r.type)" :key="i" class="rit-advisory" :title="note"><UiGlyph name="triangle-alert" /></span>
        <button class="rit-remove" @click="store.removeRitual(r.internalId)" aria-label="Remove">&times;</button>
      </div>
      <!-- PHB p.300: a ritual book holds 128 pages; a ritual fills pages
           equal to its level. Scroll-stored rituals take no pages
           (tracker mElvfIeB). Advisory, never a block. -->
      <p v-if="bookPagesUsed > 0" class="rit-pages" :class="{ over: bookPagesUsed > 128 }">
        Ritual book: {{ bookPagesUsed }}/128 pages{{ bookPagesUsed > 128 ? ' — over capacity, time for a second book' : '' }}
      </p>
    </div>
    <p v-else class="rit-empty">No rituals acquired.</p>

    <button class="rit-browse-toggle" @click="toggleBrowse">
      {{ browseOpen ? '▾' : '▸' }} Browse rituals
    </button>

    <!-- Browse picker -->
    <div v-if="browseOpen" class="rit-browse">
      <div class="rit-controls">
        <input v-model="search" @input="onSearchInput" class="rit-search" placeholder="Search rituals, formulas, practices…" />
        <div class="rit-type-chips">
          <button
            v-for="t in TYPE_FILTERS"
            :key="t"
            class="rit-chip"
            :class="{ active: typeFilter === t }"
            @click="onTypeFilter(t)"
          >{{ typeBadge(t) }}</button>
        </div>
      </div>

      <button
        v-if="activeFreePicks.totalLeft > 0"
        class="rit-level-toggle"
        @click="toggleLevelCap"
      >
        {{ browseLevelCap
          ? `Showing level ≤ ${browseLevelCap} for your free picks · Show all levels`
          : 'Showing all levels · Limit to free-pick levels' }}
      </button>

      <div v-if="loading && results.length === 0" class="rit-empty"><UiLoading /></div>
      <div v-else-if="results.length === 0" class="rit-empty">No matches.</div>
      <div v-else class="rit-results">
        <div v-for="r in displayResults" :key="r.internalId" class="rit-row">
          <button class="rit-name-btn" @click="emit('preview', r.id, r.name)">
            <span class="rit-name">{{ r.name }}</span>
            <span class="rit-badge">{{ typeBadge(r.ritualType) }}</span>
            <span v-if="r.level != null" class="rit-meta">Lvl {{ r.level }}</span>
            <span v-if="r.keySkill" class="rit-meta">{{ r.keySkill }}</span>
            <span v-if="r.componentCost" class="rit-meta">{{ r.componentCost }}</span>
          </button>
          <button
            class="rit-add"
            :disabled="acquiredIds.has(r.internalId)"
            @click="add(r)"
          >{{ acquiredIds.has(r.internalId) ? '✓' : 'Add' }}</button>
        </div>
        <button v-if="hasMore" class="rit-more" :disabled="loading" @click="loadRituals(true)">
          {{ loading ? 'Loading…' : 'Load more' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ritual-section { display: flex; flex-direction: column; gap: var(--space-2); }
.section-title {
  font-size: var(--text-sm); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted); margin: 0;
}
.rit-empty { font-size: var(--text-sm); color: var(--text-muted); margin: 0; font-style: italic; }
.rit-class-banner {
  display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;
  padding: var(--space-2) var(--space-3);
  background: rgba(155,109,217,0.06);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}
.rit-banner-text { flex: 1; min-width: 200px; }
.rit-book-btn {
  padding: 2px var(--space-2);
  background: transparent;
  border: 1px solid rgba(155,109,217,0.4);
  border-radius: var(--border-radius);
  color: var(--accent-purple);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  min-height: 28px;
}
.rit-book-btn:hover:not(:disabled) { background: rgba(155,109,217,0.12); }
.rit-book-btn:disabled { opacity: 0.6; cursor: default; }

.rit-acquired { display: flex; flex-direction: column; gap: 2px; }
.rit-storage {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  color: var(--text-secondary);
  font-size: var(--text-2xs);
  padding: 1px 8px;
  cursor: pointer;
  flex: none;
}
.rit-storage.scroll { color: var(--accent-gold); border-color: var(--accent-gold); }
.rit-pages { font-size: var(--text-xs); color: var(--text-muted); margin: 2px 0 0; }
.rit-pages.over { color: #e0975c; }
.rit-row {
  display: flex; align-items: center; gap: var(--space-2);
  padding: 4px 8px; background: var(--bg-surface); border-radius: var(--border-radius-sm);
}
.rit-row--owned { background: rgba(91,189,114,0.06); border: 1px solid rgba(91,189,114,0.2); }
.rit-name-btn {
  flex: 1; display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;
  background: none; border: none; cursor: pointer; text-align: left; padding: 0; min-width: 0;
}
.rit-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.rit-name-btn:hover .rit-name { color: var(--accent-gold); }
.rit-badge {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em;
  padding: 0 5px; border-radius: var(--border-radius-md); background: rgba(155,109,217,0.15);
  border: 1px solid rgba(155,109,217,0.4); color: var(--tier-epic, #9b6dd9);
}
.rit-meta { font-size: var(--text-xs); color: var(--text-muted); }
.rit-advisory { color: var(--accent-gold); font-size: var(--text-sm); cursor: help; }
.rit-remove { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-lg); padding: 0 4px; }
.rit-remove:hover { color: var(--accent-red); }
.rit-level-toggle {
  align-self: flex-start; background: none; border: none; cursor: pointer;
  color: var(--text-muted); font-size: var(--text-xs); padding: 0;
  text-decoration: underline dotted; text-underline-offset: 3px;
}
.rit-level-toggle:hover { color: var(--accent-gold); }

.rit-browse-toggle {
  align-self: flex-start; background: none; border: none; color: var(--accent-gold);
  font-size: var(--text-sm); font-weight: 600; cursor: pointer; padding: 2px 0;
}
.rit-browse { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2); border: 1px solid var(--border-subtle); border-radius: var(--border-radius); }
.rit-controls { display: flex; flex-direction: column; gap: var(--space-2); }
.rit-search {
  min-height: 38px; padding: 6px 10px; background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm);
}
.rit-search:focus { border-color: var(--accent-gold); outline: none; }
.rit-type-chips { display: flex; gap: var(--space-1); }
.rit-chip {
  padding: 3px 10px; font-size: var(--text-xs); border-radius: 999px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  color: var(--text-secondary); cursor: pointer;
}
.rit-chip.active { background: var(--bg-active); color: var(--accent-gold); border-color: var(--accent-gold); }
.rit-results { display: flex; flex-direction: column; gap: 2px; max-height: 320px; overflow-y: auto; }
.rit-add {
  min-width: 52px; min-height: 28px; padding: 2px 10px; font-size: var(--text-xs); font-weight: 600;
  color: var(--accent-gold); background: rgba(196,163,90,0.12);
  border: 1px solid rgba(196,163,90,0.35); border-radius: var(--border-radius-sm); cursor: pointer; flex-shrink: 0;
}
.rit-add:hover:not(:disabled) { background: rgba(196,163,90,0.24); }
.rit-add:disabled { opacity: 0.5; cursor: default; color: var(--accent-green); border-color: rgba(91,189,114,0.4); background: none; }
.rit-more {
  min-height: 36px; background: var(--bg-surface); border: none; color: var(--accent-gold);
  font-size: var(--text-sm); font-weight: 600; cursor: pointer; border-radius: var(--border-radius-sm);
}
.rit-more:hover:not(:disabled) { background: rgba(196,163,90,0.1); }
</style>
