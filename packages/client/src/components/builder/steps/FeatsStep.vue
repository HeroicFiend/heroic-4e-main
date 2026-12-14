<script setup lang="ts">
/**
 * Feats step — select feats from the available list.
 *
 * The interpreter context provides feat slot count.
 * The existing /api/builder/feats endpoint provides the feat list
 * with prerequisite checking against the character's current state.
 * Selections persist in the store.
 */
import { ref, computed, watch, onMounted, onUnmounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { sourcesReady } from '../../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../../stores/preferences.js';
import { useBuilderHomebrew } from '../../../composables/useBuilderHomebrew.js';
import { homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
import { stampHomebrewPrereqs } from '../../../composables/useHomebrewPrereqs.js';
import { buildCharacterCtxParams } from '../../../composables/useEligibilityParams.js';
import { dropsByHolder, takenFeatDropNote } from '@heroic4e/shared/rules/elementDrops.js';
import InlineChoices from '../InlineChoices.vue';
import SkeletonRows from '../SkeletonRows.vue';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { useRaceNames } from '../../../composables/useRaceNames.js';
import { categorizeFeat as categorizeFeatPure, type FeatCategory } from '../../../utils/featCategory.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../../utils/searchQuery.js';
import { vSearchHighlight } from '../../../composables/searchHighlight.js';
import { associatedPowerVerdict, characterPowerNames } from '../../../utils/featAssociatedPowers.js';
import { rememberFeatList, recallFeatList, pagesToRestore, nearestScroller } from '../../../utils/featListMemory.js';
import { restrictedSlotRefusal, type FeatKinds, type RestrictedSeat } from '../../../utils/restrictedFeatFit.js';

const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
}>();
const store = useBuilderV3Store();
const { excludeSourcesParam, exceptionSets, campaignVerdictOf, campaignRuleNames } = useBuilderSourceFilter();
/** 0.8.365: a taken feat the character's campaign bans says it is the campaign's rule. */
const takenBannedTitle = (f: { id?: string | null; internalId?: string | null }) => (campaignVerdictOf(f) === 'ban'
  ? `Banned by the campaign (${campaignRuleNames.value}) — the DM's rule: it stays until you remove it, and it is no longer offered in the list`
  : 'Banned for this character after it was taken: it stays until you remove it, and it is no longer offered in the list');
/** A taken feat the character has since banned (t408qZfh): kept, and its chip says so, never silently dropped. */
const takenBanned = (f: { id?: string | null; internalId?: string | null }) =>
  (!!f.id && exceptionSets.value.ban.has(f.id)) || (!!f.internalId && exceptionSets.value.ban.has(f.internalId));
const prefs = usePreferencesStore();
const { mergeHomebrew, homebrewVocabulary } = useBuilderHomebrew();
const { isPinned } = usePins();
const { raceNameSet } = useRaceNames();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

interface FeatItem {
  id: string;
  internalId: string;
  name: string;
  tier: string | null;
  sourceBook: string;
  printPrereqs: string | null;
  shortDescription: string | null;
  eligible?: boolean;
  eligibilityNote?: string;
  eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
  multiclassTarget?: string | null;
  /** Server-flagged: this feat ONLY grants Skill Training / Proficiency the
   *  character already has. Filtered out when prefs.hideRedundantFeats is on. */
  alreadySatisfied?: boolean;
  /** The feat's printed "Associated Powers" (server, since a user's QmCJr3ng). */
  associatedPowers?: string[];
  /** The feat's compendium category_refs (server, 0.8.362) — what a restricted feat slot reads. */
  categoryRefs?: string[];
}

const TIER_LEVEL: Record<string, number> = { Heroic: 1, Paragon: 11, Epic: 21 };

/** Master-detail commit model: clicking a row FOCUSES it (highlight +
 *  preview); the single action bar below carries the one Take/Remove
 *  button. Replaces a Take button on every row — the wall of buttons was
 *  the top visual complaint about this step. */
const pendingFeat = ref<FeatItem | null>(null);
// >=1024px auto-opens the preview pane on focus — below that the inline
// description under the focused row is the only pre-take reading surface.
const isWideViewport = ref(typeof window !== 'undefined' && window.innerWidth >= 1024);
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => { isWideViewport.value = window.innerWidth >= 1024; }, { passive: true });
}

function focusFeat(feat: FeatItem) {
  pendingFeat.value = pendingFeat.value?.id === feat.id ? null : feat;
  // Desktop pane only — on phones/tablets this emit opens the fullscreen
  // detail drawer OVER the Take Feat bar, hijacking every row tap. Touch
  // users get details via the explicit (i) button instead.
  if (pendingFeat.value && typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', feat.id, feat.name);
  }
}

function featSubtext(feat: FeatItem): string {
  const tierLvl = feat.tier ? TIER_LEVEL[feat.tier] : null;
  const prefix = tierLvl != null ? `Lvl ${tierLvl}` : null;
  const prereqs = feat.printPrereqs;
  if (prereqs && /^Level\b/i.test(prereqs)) {
    return prereqs;
  }
  if (prefix && prereqs) return `${prefix}, ${prereqs}`;
  if (prefix) return prefix;
  if (prereqs) return prereqs;
  return '';
}

/** The racial/class/multiclass/general split lives in utils/featCategory so
 *  it can be tested, and the race names come from the compendium's own race
 *  list instead of a hand-typed one (Hobgoblin feats read as General
 *  because 'hobgoblin' was never on the list). */
function categorizeFeat(feat: FeatItem): FeatCategory {
  return categorizeFeatPure(feat, raceNameSet.value);
}

const feats = ref<FeatItem[]>([]);
const loadingFeats = ref(false);
const loadingMore = ref(false);
const hasMore = ref(true);
const currentOffset = ref(0);
const PAGE_SIZE = 200;
// (QmCJr3ng): the list comes back as the player left it — search, category, letter, focused feat and
// scroll — after a visit to another step (utils/featListMemory.ts).
const featMemory = recallFeatList(store.draftId);
const searchQuery = ref(featMemory?.search ?? '');
const categoryFilter = ref<FeatCategory | null>((featMemory?.category as FeatCategory | null) ?? null);
// A–Z letter rail (phones): the feat list is paginated server-side, so a
// client-side scroll jump has nothing to land on — the rail filters by
// name prefix on the server instead (persona-audit deferred item).
const letterFilter = ref<string | null>(featMemory?.letter ?? null);
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
function tapLetter(l: string): void {
  letterFilter.value = letterFilter.value === l ? null : l;
  searchQuery.value = '';
  loadFeats();
}

const categoryLabels: Record<FeatCategory, string> = {
  racial: 'Racial',
  class: 'Class / Role',
  multiclass: 'Multiclass',
  general: 'General',
};

// Always show all categories — some may have 0 feats in the current page but more
// will load via pagination. Hiding categories based on loaded data is misleading.
const availableCategories: FeatCategory[] = ['racial', 'class', 'multiclass', 'general'];

// Sync with store
const selectedFeats = computed({
  get: () => store.selectedFeatList,
  set: (val) => store.setSelectedFeats(val),
});

const totalSlots = computed(() => store.featSlotCount);
const remainingSlots = computed(() => totalSlots.value - selectedFeats.value.length);

/** The race's Bonus Feat rows (a Human's): which taken feat fills it. A choice only with two or more feats. */
const raceBonusFeatRows = computed(() => selectedFeats.value.length >= 2 ? store.raceBonusPicks.feats : []);

// ── Bonus (house-rule) feat slots ─────────────────────────────
// The feature has always existed, but only inside the Customize panel:
// "Bonus feats are relatively common in games for things such as expertise
// feats and it is a little difficult to see where to go for them in the UI
// by default" (D&D Discord). Same cap (9) and same store value the
// panel edits — this is a second door to it, not a second setting.
const MAX_BONUS_FEAT_SLOTS = 9;
const bonusSlots = computed(() => store.bonusFeatSlots || 0);
const restrictedSlots = computed(() => ((store.featSlots ?? []) as Array<{ restriction?: string; categoryRef?: string; sourceEntryName: string }>).filter(s => !!s.restriction));

// 0.8.362 (lane B1's item 7): a restricted slot holds only its kind. Once the ordinary slots are full, a feat the open
// slot cannot hold is refused, and greys (or hides, under "Eligible only") with the reason (utils/restrictedFeatFit).
const restrictedSeats = computed((): RestrictedSeat[] => restrictedSlots.value
  .filter(s => !!s.categoryRef)
  .map(s => ({ categoryRef: s.categoryRef as string, restriction: s.restriction as string, sourceEntryName: s.sourceEntryName })));
/** Each feat's kinds by internal id, from every feat-list answer (and an ids lookup for taken feats not yet seen). */
const featKinds = ref<Record<string, FeatKinds>>({});
function noteFeatKinds(rows: readonly FeatItem[]): void {
  let next: Record<string, FeatKinds> | null = null;
  for (const r of rows) {
    if (!r.internalId || featKinds.value[r.internalId]) continue;
    if (!Array.isArray(r.categoryRefs) && r.multiclassTarget === undefined) continue;
    next ??= { ...featKinds.value };
    next[r.internalId] = { categoryRefs: Array.isArray(r.categoryRefs) ? r.categoryRefs : null, multiclassTarget: r.multiclassTarget };
  }
  if (next) featKinds.value = next;
}
function slotRefusal(feat: FeatItem): string | null {
  if (!restrictedSeats.value.length || isSelected(feat)) return null;
  const kinds: FeatKinds = featKinds.value[feat.internalId] ?? { categoryRefs: feat.categoryRefs ?? null, multiclassTarget: feat.multiclassTarget };
  const taken = selectedFeats.value.map(f => featKinds.value[f.internalId] ?? null);
  return restrictedSlotRefusal(kinds, taken, totalSlots.value - restrictedSeats.value.length, restrictedSeats.value);
}
/** The loaded rows with the restricted-slot verdict stamped on as an ordinary prerequisite miss. */
const slotJudgedFeats = computed((): FeatItem[] => {
  if (!restrictedSeats.value.length) return feats.value;
  return feats.value.map(f => {
    const why = slotRefusal(f);
    return why ? { ...f, eligible: false, eligibilityNote: why, eligibilityConfidence: 'full' as const } : f;
  });
});
// Taken feats the list never answered for (loaded from a save): their kinds by id, so seating them is judged.
watch([restrictedSeats, () => selectedFeats.value.map(f => f.internalId).join(',')], async () => {
  if (!restrictedSeats.value.length) return;
  const missing = selectedFeats.value.filter(f => f.id && !featKinds.value[f.internalId] && !String(f.id).startsWith('homebrew:'));
  if (!missing.length) return;
  try {
    const url = BASE ? `${BASE}/api/builder/feats` : '/api/builder/feats';
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: missing.map(f => f.id).join(','), level: String(store.level) }) });
    if (res.ok) { const data = await res.json(); noteFeatKinds((data.items || data) as FeatItem[]); }
  } catch { /* offline: unknown feats may sit in any slot */ }
}, { immediate: true });
function addBonusFeatSlot() {
  store.bonusFeatSlots = Math.min(MAX_BONUS_FEAT_SLOTS, bonusSlots.value + 1);
}
/** Only ever gives back an EMPTY slot: with no slot left over, removing one
 *  would put the character over its own count. */
const canRemoveBonusFeatSlot = computed(() => bonusSlots.value > 0 && remainingSlots.value > 0);
function removeBonusFeatSlot() {
  if (!canRemoveBonusFeatSlot.value) return;
  store.bonusFeatSlots = Math.max(0, bonusSlots.value - 1);
}

/** Level of the HIGHEST unfilled feat slot. Prereqs are checked at slot
 *  level (matching WotC's lock-in behavior), but feats aren't bound to
 *  specific slots here — checking against the lowest open slot told a
 *  level-8 character "Requires level 8" for Acolyte Power because their
 *  level-4 slot happened to be open (a user's Wisp, 2026-07-30). The
 *  highest open slot is what the pick can always legally occupy. */
const nextSlotLevel = computed(() => {
  const slots = store.featSlots; // already sorted ascending
  const filled = selectedFeats.value.length;
  if (filled >= slots.length) return store.level; // all filled, fall back to current level
  return slots[slots.length - 1]?.slotLevel ?? store.level;
});

/** 0.8.341 (hXEbAoilw — "which level feat is being selected"): the whole slot schedule, for the pill's tooltip —
 *  each slot's level and where it came from, the filled ones marked (feats fill the slots in level order). */
const slotScheduleTitle = computed(() => {
  const slots = store.featSlots;
  const filled = selectedFeats.value.length;
  if (!slots.length) return 'No feat slots yet.';
  const rows = slots.map((s, i) => `level ${s.slotLevel}${s.sourceEntryName ? ` (${s.sourceEntryName})` : ''}${i < filled ? ' - filled' : ''}`);
  return `Feat slots: ${rows.join('; ')}. A pick's prerequisites are judged at the level of the highest open slot.`;
});

const currentTier = computed(() => {
  if (store.level >= 21) return 'epic';
  if (store.level >= 11) return 'paragon';
  return 'heroic';
});

async function loadFeats(append = false) {
  if (append) {
    loadingMore.value = true;
  } else {
    loadingFeats.value = true;
    currentOffset.value = 0;
    hasMore.value = true;
  }
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    const params = new URLSearchParams({
      level: String(store.level),
      tier: currentTier.value,
      limit: String(PAGE_SIZE),
      offset: String(currentOffset.value),
      // Slot level for prereq checking — feats are checked against character
      // ability scores at the level the slot was granted, not current level.
      slotLevel: String(nextSlotLevel.value),
    });
    if (searchQuery.value.trim()) params.set('search', searchQuery.value.trim());
    if (letterFilter.value && !searchQuery.value.trim()) params.set('prefix', letterFilter.value);
    // Community toggle: hide feats from the Essentials line entirely.
    const ESSENTIALS_BOOKS = ['Heroes of the Fallen Lands', 'Heroes of the Forgotten Kingdoms'];
    const excluded = [
      ...(excludeSourcesParam.value ? excludeSourcesParam.value.split(',') : []),
      ...(prefs.hideEssentialsFeats ? ESSENTIALS_BOOKS : []),
    ];
    if (excluded.length > 0) params.set('excludeSources', excluded.join(','));
    if (prefs.showHomebrew) params.set('includeHomebrew', 'true');

    // Full character context for prerequisite checking — extracted to
    // useEligibilityParams (buildCharacterCtxParams) so the compendium's
    // character lens checks eligibility with this exact machinery. The
    // bug-history comments moved with the code; new context params belong
    // THERE, not here, or the lens silently drifts from the builder.
    for (const [k, v] of Object.entries(buildCharacterCtxParams(store))) params.set(k, v);

    // Build the request — switch to POST when the URL would exceed Varnish's
    // ~8KB limit. High-tier multiclass builds (Swordmage with many weapon
    // proficiencies, or any L11+ paragon character) can blow past that
    // easily once classFeatureNames + grantedPowerNames are both populated.
    // 7KB threshold leaves a margin for the request line + headers.
    const baseUrl = BASE ? `${BASE}/api/builder/feats` : '/api/builder/feats';
    const qs = params.toString();
    const res = qs.length < 7000
      ? await fetch(`${baseUrl}?${qs}`)
      : await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.fromEntries(params)),
        });
    if (res.ok) {
      const data = await res.json();
      const all: FeatItem[] = data.items || data;
      noteFeatKinds(all);
      // Show ALL feats — ineligible ones render greyed out (see .ineligible
      // CSS and the toggleFeat guard). Filtering out eligible:false here was
      // hiding hundreds of feats with subtle prereq misses (e.g., a power
      // granted by a class feature whose name didn't match the server's
      // power-prereq matcher) and giving users no clue what was missing.
      // Homebrew feats are merged in AFTER the server's answer and carry no
      // eligibility of their own — `printPrereqs` was printed under the row
      // and enforced by nothing (a dwarf could take a Quillfolk-only feat).
      // The shared printed-prerequisite evaluator judges those rows here, so
      // they grey out with a reason exactly like official ones.
      const merged = stampHomebrewPrereqs(
        mergeHomebrew(all, 'feats') as FeatItem[], store, homebrewVocabulary(),
      );
      if (append) {
        feats.value = [...feats.value, ...merged];
      } else {
        feats.value = merged;
      }
      // Pagination truth comes from the server (hasMore / nextOffset). The
      // old `offset += items.length` + `items.length >= PAGE_SIZE` heuristic
      // broke whenever the server's post-query dedup shortened a page — the
      // list stopped loading after the first page (A–B). Fallbacks keep the
      // pre-deploy client working against the new/old server either way.
      currentOffset.value = typeof data.nextOffset === 'number'
        ? data.nextOffset
        : currentOffset.value + all.length;
      hasMore.value = typeof data.hasMore === 'boolean'
        ? data.hasMore
        : all.length >= PAGE_SIZE;
    }
  } catch (e) {
    console.error('Failed to load feats:', e);
  } finally {
    loadingFeats.value = false;
    loadingMore.value = false;
  }
}

const filteredFeats = computed(() => {
  let result = slotJudgedFeats.value;

  // Exclude already-selected feats and already-granted feats (from class features, etc.)
  const selectedIds = new Set(selectedFeats.value.map(f => f.internalId));
  result = result.filter(f => !selectedIds.has(f.internalId) && !store.grantedIds.has(f.internalId));

  // Hide feats that only grant Skill Training / Proficiency the character
  // already has. Server-computed (alreadySatisfied); user can toggle in the
  // search bar.
  if (prefs.hideRedundantFeats) {
    result = result.filter(f => f.alreadySatisfied !== true);
  }

  // Hide feats whose prerequisites are not met. Default ON — keeps the
  // list clean. Toggle off to see what's blocked and why.
  if (prefs.hideIneligibleFeats && !store.featPrereqOverride) {
    result = result.filter(f => f.eligible !== false);
  }
  // 0.8.339 (p30opQRd): the ?-marked rows — a prerequisite the checker could not settle — are
  // kept by "Eligible only" on purpose (the feat may be takeable); this second toggle drops them too.
  if (prefs.hideUncertainFeats && !store.featPrereqOverride) {
    result = result.filter(f => f.eligibilityConfidence !== 'partial' || f.eligible === false);
  }

  // Category filter
  if (categoryFilter.value) {
    result = result.filter(f => categorizeFeat(f) === categoryFilter.value);
  }
  if (searchQuery.value.trim()) {
    return hoistPinnedEntries(result.filter(f =>
      matchesSearch(searchQuery.value, [f.name, f.shortDescription, f.printPrereqs])
    ), isPinned);
  }
  // Unfiltered browse: float the table staples to the top — the default
  // alphabetical list greeted newcomers with Aberrant Mark of Contagion
  // (persona audit). Stable partition, alphabetical within each half.
  // The user's own compendium ★ pins rank above the community staples.
  const popular = result.filter(isPopularFeat);
  const floated = popular.length > 0 ? [...popular, ...result.filter(f => !isPopularFeat(f))] : result;
  return hoistPinnedEntries(floated, isPinned);
});

/** How many loaded rows the eligible-only filter is holding back. Advisory
 *  only — the list is server-paginated, so this counts what arrived. */
const hiddenIneligibleCount = computed(() => {
  if (!prefs.hideIneligibleFeats || store.featPrereqOverride) return 0;
  const selectedIds = new Set(selectedFeats.value.map(f => f.internalId));
  return slotJudgedFeats.value.filter(f =>
    f.eligible === false
    && !selectedIds.has(f.internalId) && !store.grantedIds.has(f.internalId)
    && (!prefs.hideRedundantFeats || f.alreadySatisfied !== true)).length;
});

/** Community staples: near-universal picks a first character can't go
 *  wrong with. Advisory float + badge only, not a recommendation engine. */
const POPULAR_FEAT_NAMES = new Set([
  'Toughness', 'Improved Initiative', 'Improved Defenses', 'Durable',
  'Superior Will', 'Superior Fortitude', 'Superior Reflexes',
]);
function isPopularFeat(f: FeatItem): boolean {
  return POPULAR_FEAT_NAMES.has(f.name) || / Expertise$/.test(f.name);
}

function isSelected(feat: FeatItem): boolean {
  return selectedFeats.value.some(f => f.internalId === feat.internalId);
}

/** 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): a taken feat that drops a feature by name (Templar's Domain —
 *  Healer's Lore) — the feature is gone from the character, so the feat's own prerequisite reads unmet and the row
 *  greys. Say why, and that the feat stays taken. Keyed by internal id → the dropped features' names. */
const takenFeatDrops = computed(() => {
  const ids = selectedFeats.value.map(f => f.internalId).filter((x): x is string => !!x);
  const names = store.nameMap as Record<string, string> | undefined;
  const out = new Map<string, string[]>();
  for (const [id, dropped] of dropsByHolder(store.featBundles ?? [], ids)) out.set(id, dropped.map(d => names?.[d] ?? d));
  return out;
});
function ineligibleNote(feat: FeatItem): string | undefined {
  const dropped = isSelected(feat) && feat.internalId ? takenFeatDrops.value.get(feat.internalId) : undefined;
  return dropped ? takenFeatDropNote(dropped) : feat.eligibilityNote;
}

/** Feats the character already OWNS without spending a slot — id-based
 *  grants plus defaulted feature-bound selects (Ritual Casting → Ritual
 *  Caster). Shown with a ✓ and not re-takeable: taking one again would
 *  waste a feat slot for zero effect. */
const grantedFeatNameSet = computed(() => {
  const s = new Set<string>();
  for (const id of store.grantedIds) {
    if (id.startsWith('ID_FMP_FEAT_')) {
      const n = store.nameMap[id];
      if (n) s.add(n.toLowerCase());
    }
  }
  for (const n of (store.context?.grantedFeatNames ?? [])) s.add(String(n).toLowerCase());
  return s;
});

function isGranted(feat: FeatItem): boolean {
  return grantedFeatNameSet.value.has(feat.name.toLowerCase());
}

function toggleFeat(feat: FeatItem) {
  if (isSelected(feat)) {
    selectedFeats.value = selectedFeats.value.filter(f => f.internalId !== feat.internalId);
  } else {
    if (isGranted(feat)) return; // already owned via class/race grant
    if (remainingSlots.value <= 0) return;
    // Refuse to select ineligible feats. The row stays clickable so users
    // can still open the preview pane (via the explicit info button) to
    // read the description and prerequisites. The Customize panel's Feat
    // Prerequisite Override lifts this gate (a user's request).
    if (feat.eligible === false && !store.featPrereqOverride) return;
    // A restricted slot holds only its kind (judged live — the row's stamp may predate the last pick).
    if (slotRefusal(feat) && !store.featPrereqOverride) return;
    selectedFeats.value = [...selectedFeats.value, { id: feat.id, internalId: feat.internalId, name: feat.name }];
  }
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', feat.id, feat.name);
  }
}

function previewFeat(feat: FeatItem, event: Event) {
  event.stopPropagation();
  emit('preview', feat.id, feat.name);
}

// Infinite scroll via IntersectionObserver sentinel (compendium pattern).
// The old @scroll handler on .feat-list never fired — the list isn't its
// own scroll container (overflow: hidden, no max-height); the page scrolls.
// A sentinel observes against whichever ancestor actually scrolls.
const loadMoreSentinel = ref<HTMLElement | null>(null);
let scrollObserver: IntersectionObserver | null = null;

onMounted(() => {
  const scrollRoot = document.querySelector('.page-content');
  scrollObserver = new IntersectionObserver((entries) => {
    if (entries[0]?.isIntersecting && hasMore.value && !loadingMore.value && !loadingFeats.value) {
      loadFeats(true);
    }
  }, { root: null, rootMargin: '300px' });
});

// The sentinel lives inside the list's v-else branch, absent during the
// initial load — a one-shot observe always caught null and auto-load never
// armed (ported fix). Template refs are reactive: (re)observe on appear.
watch(loadMoreSentinel, (el) => {
  if (!scrollObserver) return;
  scrollObserver.disconnect();
  if (el) scrollObserver.observe(el);
});

onUnmounted(() => { scrollObserver?.disconnect(); scrollObserver = null; });

// Compendium entry pages deep-link here (?featSearch=<name>) via "Add to
// current character" — prefill the search so the feat is the first row.
const featRoute = useRoute();
const featRouter = useRouter();
onMounted(() => {
  const q = featRoute.query.featSearch;
  if (typeof q === 'string' && q) {
    searchQuery.value = q;
    const newQuery = { ...featRoute.query };
    delete newQuery.featSearch;
    void featRouter.replace({ query: newQuery });
  }
});

const rootEl = ref<HTMLElement | null>(null);
onMounted(async () => {
  await loadFeats();
  if (!featMemory) return;
  for (let i = pagesToRestore(featMemory.loadedOffset, PAGE_SIZE); i > 0 && hasMore.value; i--) await loadFeats(true);
  if (featMemory.focusedId) pendingFeat.value = feats.value.find(f => f.id === featMemory.focusedId) ?? null;
  await nextTick();
  const list = rootEl.value?.querySelector<HTMLElement>('.feat-list');
  if (list && featMemory.listScroll) list.scrollTop = featMemory.listScroll;
  const page = nearestScroller(rootEl.value);
  if (page && featMemory.pageScroll) page.scrollTop = featMemory.pageScroll;
});
onBeforeUnmount(() => {
  const list = rootEl.value?.querySelector<HTMLElement>('.feat-list');
  rememberFeatList({
    owner: store.draftId,
    search: searchQuery.value,
    category: categoryFilter.value,
    letter: letterFilter.value,
    focusedId: pendingFeat.value?.id ?? null,
    loadedOffset: currentOffset.value,
    listScroll: list?.scrollTop ?? 0,
    pageScroll: nearestScroller(rootEl.value)?.scrollTop ?? 0,
  });
});

/** Which of a feat's associated powers the character already has (QmCJr3ng). */
const knownPowerNames = computed(() => characterPowerNames({ selectedPowerMap: store.selectedPowerMap, grantedNames: store.grantedNames }));
function associatedVerdict(feat: FeatItem) {
  return feat.associatedPowers?.length ? associatedPowerVerdict(feat.associatedPowers, knownPowerNames.value) : null;
}
// Wrap in a lambda: watch passes (newVals, oldVals) — bare loadFeats would
// receive the new-values array as its `append` flag (truthy → stale append).
watch([() => store.level, () => store.className, () => store.raceName, excludeSourcesParam, () => prefs.showHomebrew, () => prefs.hideEssentialsFeats, nextSlotLevel, homebrewLoadVersion], () => loadFeats());

// Debounce search
let searchTimeout: ReturnType<typeof setTimeout>;
watch(searchQuery, (q) => {
  if (q.trim() && letterFilter.value) letterFilter.value = null;
}, { flush: 'sync' });
watch(searchQuery, () => {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(loadFeats, 300);
});

// Auto-load more when client-side filters (hide-ineligible, category, etc.)
// leave too few rows to overflow the list — otherwise the scroll handler
// never fires and the "Load more" button is the only way forward. Mirrors
// the equipment picker's behavior.
watch(filteredFeats, (list) => {
  if (hasMore.value && !loadingMore.value && !loadingFeats.value && list.length < 30) {
    loadFeats(true);
  }
});
</script>

<template>
  <div ref="rootEl" class="feats-step">
    <!-- Selected feats -->
    <div v-if="selectedFeats.length > 0" class="selected-feats">
      <div
        v-for="feat in selectedFeats"
        :key="feat.internalId"
        class="selected-feat"
        @click="emit('preview', feat.id, feat.name)"
      >
        <span class="selected-feat-name">{{ feat.name }}</span>
        <span v-if="takenBanned(feat)" class="selected-feat-banned" data-testid="taken-banned"
              :title="takenBannedTitle(feat)">{{ campaignVerdictOf(feat) === 'ban' ? 'banned by campaign' : 'banned' }}</span>
        <button class="remove-btn" @click.stop="toggleFeat(feat as any)">&times;</button>
      </div>
    </div>

    <!-- Which of the taken feats fills the race's Bonus Feat (a Human's) —
         recorded (utils/raceBonusPicks.ts); the .dnd4e export writes it under
         the trait, as the offline Character Builder does. Only a real choice
         (two or more feats) shows. -->
    <label v-for="b in raceBonusFeatRows" :key="b.key" class="race-bonus-pick"
      title="Which of your feats is the one your race's Bonus Feat gave you (a level-1 feat)">
      <span class="race-bonus-label">{{ b.label }}<template v-if="store.raceName"> ({{ store.raceName }})</template></span>
      <select :value="b.value ?? ''" @change="store.setRaceBonusPick(b.key, ($event.target as HTMLSelectElement).value)">
        <option v-for="f in selectedFeats" :key="f.internalId" :value="f.internalId">{{ f.name }}</option>
      </select>
    </label>

    <!-- Bonus feat slots, in reach of the step that uses them. The
         Customize panel's number input still edits the same value. -->
    <div class="bonus-slots-row">
      <!-- 0.8.362 (OK0qE0hH): an extra feat a feature grants of a restricted kind (Master of Many Paths). -->
      <span v-for="(r, i) in restrictedSlots" :key="`rs-${i}`" class="bonus-slots-badge" data-testid="restricted-feat-slot">
        +1 feat from {{ r.sourceEntryName }}: a {{ r.restriction }}
      </span>
      <span v-if="bonusSlots > 0" class="bonus-slots-badge">
        +{{ bonusSlots }} bonus feat {{ bonusSlots === 1 ? 'slot' : 'slots' }}
        <em>house rule</em>
      </span>
      <button
        class="bonus-slots-btn"
        :disabled="bonusSlots >= MAX_BONUS_FEAT_SLOTS"
        :title="bonusSlots >= MAX_BONUS_FEAT_SLOTS ? `${MAX_BONUS_FEAT_SLOTS} bonus slots is the maximum` : 'Adds one extra feat pick beyond the normal schedule'"
        @click="addBonusFeatSlot"
      >+ Add a bonus feat slot</button>
      <button
        v-if="bonusSlots > 0"
        class="bonus-slots-btn bonus-slots-btn--remove"
        :disabled="!canRemoveBonusFeatSlot"
        :title="canRemoveBonusFeatSlot ? 'Removes one empty bonus slot' : 'Drop a feat first — every bonus slot is filled'"
        @click="removeBonusFeatSlot"
      >&minus; Remove</button>
      <span class="bonus-slots-hint">
        House rule: many tables hand out an expertise feat free.
      </span>
    </div>

    <!-- Bug #7: inline pickers for parameterized feats. Linguist -> 3 languages,
         Skill Training -> 1 skill, Arcane Initiate -> 1 wizard at-will, etc.
         Feat rules emit pending selections during recompute (see store
         setSelectedFeats / step 8); this surfaces them with the same picker
         shape as RaceStep / ClassStep. The sourceBundle="feat" filter prevents
         class- or race-emitted Power selections (e.g., Wizard's spellbook)
         from leaking into this step. -->
    <!-- 'Racial Trait' covers feat-granted racial powers that carry their
         own follow-up choice: Past Soul (bladeling) grants Razor Storm,
         whose Str/Con/Dex pick is a Racial Trait select sourced from the
         POWER entry — it lives in the feat bundle, so without this type
         the choice rendered nowhere and sat stuck at "1 remaining"
         (a user's Revenant). Race-sourced trait selects stay on
         the Race step via each picker's source-bundle scope. -->
    <!-- ID_FMP_SKILL pipe categories are EXCLUDED: skill training only ever
         applies through the Skills step's trainedSkills set, so the pipe
         picker this used to render (Learned Spellcaster's Arcana/Nature/
         Religion) resolved a choice that granted nothing. The Skills step
         now offers those restricted lists itself (scoped picks). -->
    <InlineChoices
      v-if="selectedFeats.length > 0"
      :selection-types="['Skill Training', 'Language', 'Power', 'Class Feature', 'Proficiency', 'Implement', 'Weapon', 'Familiar', 'Racial Trait']"
      :exclude-categories="['ID_FMP_SKILL']"
      source-bundle="feat"
      @preview="(id, name) => emit('preview', id, name)"
    />

    <!-- Search bar with inline slot counter -->
    <div class="search-bar">
      <input
        id="feat-search" name="feat-search" v-model="searchQuery" :title="SEARCH_SYNTAX_HINT"
        type="text"
        placeholder="Search feats by name or prerequisite..."
        class="search-input"
        aria-label="Search feats"
      />
      <div
        class="feats-slot-pill"
        :class="{ done: remainingSlots === 0 && totalSlots > 0, over: remainingSlots < 0 }"
        :title="bonusSlots > 0 ? `Includes ${bonusSlots} house-rule bonus slot${bonusSlots === 1 ? '' : 's'}` : undefined"
      >
        <span class="slots-count">{{ selectedFeats.length }} / {{ totalSlots }}</span>
        <span v-if="remainingSlots > 0" class="slots-label">chosen · {{ remainingSlots }} left</span>
        <span v-else-if="remainingSlots === 0 && totalSlots > 0" class="slots-label">chosen</span>
        <!-- 0.8.341 (hXEbAoilw): the pick is judged at the level of the slot it fills; the page now says which. -->
        <span v-if="remainingSlots > 0" class="slots-next" :title="slotScheduleTitle">next pick: level {{ nextSlotLevel }} slot</span>
        <span v-if="bonusSlots > 0" class="slots-bonus">+{{ bonusSlots }} house rule</span>
      </div>

      <!-- Hide feats that duplicate skill training / proficiency the
           character already has. Default ON. -->
      <label class="hide-redundant-toggle" title="Hide Skill Training and Proficiency feats whose effects you already have">
        <input type="checkbox" v-model="prefs.hideRedundantFeats" />
        <span>Hide redundant</span>
      </label>

      <!-- Eligible-only is the DEFAULT (preferences.ts). Labelled as what it
           does rather than what it hides, so the list's own promise is
           readable at a glance — a user asked for eligible-only to be the
           default and could not tell from the old "Hide ineligible" wording
           whether it was on. -->
      <label class="hide-redundant-toggle" title="Show only feats you qualify for. Switch off to see what's blocked and why.">
        <input type="checkbox" v-model="prefs.hideIneligibleFeats" />
        <span>Eligible only</span>
      </label>

      <label class="hide-redundant-toggle" title="Also hide feats marked ? — ones whose prerequisite could not be checked (a spellscar, 'any arcane class'). You may still qualify for them.">
        <input type="checkbox" v-model="prefs.hideUncertainFeats" />
        <span>Hide unverified (?)</span>
      </label>

      <!-- Community request: exclude the Essentials feat line entirely. -->
      <label class="hide-redundant-toggle" title="Hide feats from Heroes of the Fallen Lands / Forgotten Kingdoms (the Essentials line)">
        <input type="checkbox" v-model="prefs.hideEssentialsFeats" />
        <span>Hide Essentials</span>
      </label>

      <!-- Category filter chips (desktop) -->
      <div class="category-filters desktop-only">
        <button
          class="cat-chip"
          :class="{ active: !categoryFilter }"
          @click="categoryFilter = null"
        >All</button>
        <button
          v-for="cat in availableCategories"
          :key="cat"
          class="cat-chip"
          :class="{ active: categoryFilter === cat }"
          @click="categoryFilter = categoryFilter === cat ? null : cat"
        >{{ categoryLabels[cat] }}</button>
        <!-- Surfaced from settings: "why is this feat greyed out / missing"
             is a recurring report family. Same remembered preference. -->
        <button
          class="cat-chip cat-chip--eligible"
          :class="{ active: prefs.hideIneligibleFeats }"
          :title="prefs.hideIneligibleFeats ? 'Showing only feats you qualify for — click to show all (ineligible grey out)' : 'Showing all feats — click to hide ones you don\'t qualify for'"
          @click="prefs.hideIneligibleFeats = !prefs.hideIneligibleFeats"
        >{{ prefs.hideIneligibleFeats ? '✓ ' : '' }}Eligible only</button>
      </div>
      <!-- Category filter dropdown (mobile) -->
      <select
        class="filter-select mobile-only"
        :value="categoryFilter ?? ''"
        @change="categoryFilter = ($event.target as HTMLSelectElement).value as FeatCategory || null"
      >
        <option value="">All Categories</option>
        <option v-for="cat in availableCategories" :key="cat" :value="cat">{{ categoryLabels[cat] }}</option>
      </select>
    </div>

    <!-- A–Z rail (phones): the list is server-paginated, so the rail
         filters by name prefix on the server (persona-audit deferred). -->
    <nav class="letter-rail" aria-label="Jump to letter">
      <button
        v-for="l in LETTERS"
        :key="l"
        class="lr-letter"
        :class="{ active: letterFilter === l }"
        @click="tapLetter(l)"
      >{{ l }}</button>
    </nav>
    <div v-if="letterFilter" class="letter-active-note">
      Feats starting with “{{ letterFilter }}”
      <button class="lr-clear" @click="letterFilter = null; loadFeats()">Show all</button>
    </div>

    <!-- Say out loud that the list is filtered, and give the way back. The
         toggle above was easy to miss, so "where did feat X go?" kept
         arriving as a bug report. -->
    <div v-if="prefs.hideIneligibleFeats && hiddenIneligibleCount > 0" class="letter-active-note">
      Showing feats you qualify for — {{ hiddenIneligibleCount }} hidden on this page.
      <button class="lr-clear" @click="prefs.hideIneligibleFeats = false">Show all</button>
    </div>

    <!-- Loading -->
    <SkeletonRows v-if="loadingFeats" :rows="9" />

    <!-- Feat list -->
    <div v-else class="feat-list" v-search-highlight="searchQuery">
      <div
        v-for="feat in filteredFeats"
        :key="feat.id"
        class="feat-row"
        role="button"
        tabindex="0"
        :class="{
          selected: isSelected(feat),
          focused: pendingFeat?.id === feat.id,
          disabled: !isSelected(feat) && remainingSlots <= 0,
          ineligible: feat.eligible === false && !store.featPrereqOverride,
          uncertain: feat.eligibilityConfidence === 'partial' && feat.eligible !== false,
        }"
        :title="feat.eligible === false && !store.featPrereqOverride ? (ineligibleNote(feat) || 'You do not meet this feat’s prerequisites yet') : undefined"
        @click="focusFeat(feat)"
        @keydown.enter.prevent="focusFeat(feat)"
        @keydown.space.prevent="focusFeat(feat)"
      >
        <div class="feat-name-col">
          <div class="feat-name-row">
            <span v-if="isSelected(feat)" class="feat-taken-check" aria-label="taken">✓</span>
            <span v-else-if="isGranted(feat)" class="feat-taken-check" aria-label="granted" title="Granted by your class or race — no slot used">✓</span>
            <span class="feat-name" :title="feat.name">{{ feat.name }}</span>
            <span v-if="!searchQuery && !categoryFilter && isPopularFeat(feat)" class="feat-popular" title="A near-universal staple pick">★</span>
            <span
              v-if="feat.tier && feat.tier !== 'heroic'"
              class="feat-tier-chip"
              :class="`feat-tier-chip--${feat.tier}`"
            >{{ feat.tier === 'paragon' ? 'Paragon' : 'Epic' }}</span>
            <span v-if="isGranted(feat) && !isSelected(feat)" class="feat-granted-tag">granted</span>
            <span v-if="feat.eligibilityConfidence === 'partial' && feat.eligible !== false" class="feat-uncertain" :title="feat.eligibilityNote || 'Eligibility could not be fully verified'">?</span>
          </div>
          <span class="feat-prereqs" v-if="featSubtext(feat)">{{ featSubtext(feat) }}</span>
          <span
            v-if="associatedVerdict(feat)"
            class="feat-assoc"
            :class="{ 'feat-assoc--known': associatedVerdict(feat)!.knownCount > 0 }"
            data-testid="feat-assoc"
          >{{ associatedVerdict(feat)!.summary }}</span>
          <!-- Small screens have no auto-opening preview pane, so a focused
               feat's benefit was unreadable until AFTER taking it.
               Expand it inline under the focused row instead. -->
          <span
            v-if="pendingFeat?.id === feat.id && feat.shortDescription && !isWideViewport"
            class="feat-inline-desc"
          >{{ feat.shortDescription }}</span>
        </div>
        <span class="feat-source" :title="feat.sourceBook">{{ feat.sourceBook }}</span>
      </div>
      <div v-if="loadingMore" class="loading-more">Loading more feats...</div>
      <button
        v-else-if="hasMore && filteredFeats.length > 0"
        class="load-more-btn"
        @click="loadFeats(true)"
      >Load more feats</button>
      <div ref="loadMoreSentinel" class="load-more-sentinel" aria-hidden="true"></div>
    </div>

    <!-- The ONE decisive action — appears when a feat is focused -->
    <div v-if="pendingFeat" class="feat-commit-bar">
      <div class="fcb-info">
        <span class="fcb-name">{{ pendingFeat.name }}</span>
        <span v-if="isGranted(pendingFeat) && !isSelected(pendingFeat)" class="fcb-warn">Already granted by your class or race — no slot needed</span>
        <span v-else-if="pendingFeat.eligible === false && store.featPrereqOverride" class="fcb-warn">{{ (pendingFeat.eligibilityNote || 'Prerequisites not met') + ' · override active' }}</span>
        <span v-else-if="pendingFeat.eligible === false" class="fcb-warn">{{ ineligibleNote(pendingFeat) || 'Prerequisites not met' }}</span>
        <span v-else-if="!isSelected(pendingFeat) && remainingSlots <= 0" class="fcb-warn">No feat slots remaining</span>
        <span
          v-else-if="pendingFeat.eligibilityConfidence === 'partial' && pendingFeat.printPrereqs"
          class="fcb-hint"
        >Couldn't fully verify — check: {{ pendingFeat.printPrereqs }}</span>
      </div>
      <button
        v-if="isSelected(pendingFeat)"
        class="btn btn--danger"
        @click="toggleFeat(pendingFeat)"
      >Remove</button>
      <button
        v-else
        class="btn btn--primary"
        :disabled="(pendingFeat.eligible === false && !store.featPrereqOverride) || remainingSlots <= 0"
        @click="toggleFeat(pendingFeat)"
      >Take Feat</button>
    </div>
  </div>
</template>

<style scoped>
.feats-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  height: 100%;
  min-height: 0;
}

/* Bonus (house-rule) feat slots — one quiet row, no taller than the chips
   above it, wrapping to two lines on a phone. */
.bonus-slots-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}
.race-bonus-pick {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  font-size: var(--text-xs); color: var(--text-secondary); flex-shrink: 0;
}
.race-bonus-label { font-weight: 600; }
.race-bonus-pick select {
  min-height: 32px; max-width: 100%;
  background: var(--bg-surface); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  font-size: var(--text-xs); padding: 2px var(--space-2);
}
.bonus-slots-badge {
  display: inline-flex; align-items: baseline; gap: var(--space-2);
  padding: 2px var(--space-2);
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.bonus-slots-badge em {
  font-style: normal; font-size: var(--text-xs);
  text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--text-muted);
}
.bonus-slots-btn {
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font: inherit; font-size: var(--text-sm);
  padding: 2px var(--space-2);
  cursor: pointer;
  min-height: 28px;
}
.bonus-slots-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.bonus-slots-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.bonus-slots-btn--remove { color: var(--text-muted); }
.bonus-slots-hint {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

/* Compact slot counter pill, lives inline with the search bar */
.feats-slot-pill {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
}
.feats-slot-pill .slots-count {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--accent-gold);
  font-variant-numeric: tabular-nums;
}
.feats-slot-pill .slots-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.feats-slot-pill .slots-bonus {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}
.feats-slot-pill .slots-next {
  font-size: var(--text-xs);
  color: var(--text-muted);
  cursor: help;
  border-bottom: 1px dotted currentColor;
}
.feats-slot-pill.done .slots-count { color: var(--accent-green); }
.feats-slot-pill.done { border-color: rgba(91,189,114,0.4); background: rgba(91,189,114,0.08); }
.feats-slot-pill.over .slots-count { color: var(--accent-red); }
.feats-slot-pill.over { border-color: rgba(217,91,91,0.4); background: rgba(217,91,91,0.08); }

.hide-redundant-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  flex-shrink: 0;
}
.hide-redundant-toggle input { cursor: pointer; accent-color: var(--accent-gold); }
.hide-redundant-toggle:hover { color: var(--text-primary); }

.selected-feats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  flex-shrink: 0;
}

.selected-feat {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  background: rgba(91,189,114,0.1);
  border: 1px solid rgba(91,189,114,0.3);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  color: var(--accent-green);
  cursor: pointer;
}

.selected-feat:hover { background: rgba(91,189,114,0.15); }
.selected-feat-name { font-weight: 500; }
.selected-feat-banned { font-size: var(--text-xs); color: var(--accent-red); border: 1px solid currentColor; border-radius: var(--border-radius-sm); padding: 0 var(--space-1); }
.remove-btn {
  background: none; border: none; color: var(--text-muted);
  cursor: pointer; font-size: var(--text-lg); padding: 0 2px;
}
.remove-btn:hover { color: var(--accent-red); }

.search-bar {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.search-input {
  flex: 1;
  min-width: 200px;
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

.category-filters {
  display: flex;
  gap: var(--space-1);
  flex-wrap: wrap;
  flex-basis: 100%;
  margin-top: var(--space-2);
}

.mobile-only { display: none; }

.cat-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: var(--space-1) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.cat-chip:hover { background: var(--bg-hover); border-color: var(--text-muted); }
.cat-chip.active { background: var(--bg-active); color: var(--accent-gold); border-color: var(--accent-gold); }
.cat-chip--eligible { margin-left: auto; }

.letter-rail { display: none; }
.letter-active-note {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-bottom: var(--space-2);
}
.lr-clear {
  padding: 2px 10px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  color: var(--accent-gold);
  font-size: var(--text-xs);
  cursor: pointer;
}

@media (max-width: 767px) {
  /* The A–Z rail is fixed to the right edge on phones. 0.8.357 (P3): the WHOLE step keeps clear of it — the search
     row's "3 / 3 chosen" and the category picker's arrow had been under the rail (only the bonus-slot row and the
     list had been moved out of its way). */
  .feats-step { padding-right: 26px; }
  .bonus-slots-hint { flex-basis: 100%; }

  .letter-rail {
    position: fixed;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    z-index: 40;
    display: flex;
    flex-direction: column;
    padding: 4px 2px;
    background: color-mix(in srgb, var(--bg-secondary) 85%, transparent);
    border-radius: 8px 0 0 8px;
    border: 1px solid var(--border-subtle);
    border-right: none;
  }
  .lr-letter {
    width: 22px;
    padding: 0;
    font-size: var(--text-3xs);
    line-height: 1.55;
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .lr-letter.active { color: var(--accent-gold); font-weight: 800; }
}

.feat-list {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.loading-more {
  padding: var(--space-3);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
  background: var(--bg-surface);
}

.load-more-btn {
  width: 100%;
  min-height: 48px;
  padding: var(--space-3);
  background: var(--bg-surface);
  border: none;
  color: var(--accent-gold);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease;
}

.load-more-btn:hover {
  background: rgba(196, 163, 90, 0.1);
}

.feat-row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: var(--space-3);
  /* Roomier: the old tight rows ran the prereq line into the next feat. */
  padding: var(--space-3) var(--space-4);
  background: var(--bg-surface);
  border: none;
  cursor: pointer;
  text-align: left;
  border-left: 3px solid transparent;
  transition: background 0.15s ease, border-color 0.15s ease;
  min-height: 54px;
}
.feat-row.focused {
  background: rgba(196, 163, 90, 0.08);
  border-left-color: var(--accent-gold);
}
.feat-taken-check {
  color: var(--accent-green, #5bbd72);
  font-weight: 700;
  font-size: var(--text-sm);
  flex-shrink: 0;
}

/* Tier chips — nothing distinguished heroic/paragon/epic feats in
 * the picker. Heroic stays unmarked (the default); higher tiers get a
 * colored chip in the 4e tier palette. */
.feat-tier-chip {
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.03em;
  padding: 0 var(--space-1); border-radius: var(--border-radius-sm); flex-shrink: 0;
}
.feat-tier-chip--paragon {
  color: #7ea7d8; border: 1px solid rgba(126, 167, 216, 0.35);
  background: rgba(126, 167, 216, 0.08);
}
.feat-tier-chip--epic {
  color: #b48ce0; border: 1px solid rgba(180, 140, 224, 0.35);
  background: rgba(180, 140, 224, 0.08);
}

.feat-granted-tag {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--accent-green, #5bbd72);
  padding: 0 var(--space-1);
  border: 1px solid rgba(91, 189, 114, 0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(91, 189, 114, 0.08);
  flex-shrink: 0;
}

/* Commit bar: pinned under the list, one gold decision at a time. */
.feat-commit-bar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  margin-top: var(--space-2);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius);
  flex-shrink: 0;
  /* Always in reach: the one decisive action must not require scrolling
   * past a long feat list. Sticky works in both the page-flow and
   * fixed-height layouts.
   * Sticks at 0 with a negative bottom margin canceling .step-content's
   * 16px padding, so the bar seats FLUSH against the Continue bar both
   * mid-scroll and at scroll end — the old 8px offset left slits above
   * and below with the feat list showing through (the maintainer, design pass
   * 2026-08-22). */
  position: sticky;
  bottom: 0;
  margin-bottom: calc(-1 * var(--space-4));
  z-index: 30;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  border-bottom: none;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
}
.fcb-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.fcb-name {
  font-weight: 700;
  color: var(--text-primary);
  font-size: var(--text-sm);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.fcb-warn { font-size: var(--text-xs); color: var(--accent-red, #d95b5b); }
.fcb-hint { font-size: var(--text-xs); color: var(--text-secondary, #bbb); font-style: italic; }

/* Make the new <div role="button"> row keyboard-navigable like the old <button>. */
.feat-row:focus-visible {
  outline: 2px solid var(--accent-gold);
  outline-offset: -2px;
}

.feat-row:hover { background: var(--bg-hover); border-left-color: rgba(196,163,90,0.25); }
.feat-row.selected {
  background: rgba(91,189,114,0.06);
  border-left-color: var(--accent-green);
}
/* Content-only dim — row opacity would dim the row separator too. */
.feat-row.disabled { cursor: not-allowed; }
.feat-row.disabled > * { opacity: 0.4; }
.feat-row.ineligible { cursor: not-allowed; }
.feat-row.ineligible > * { opacity: 0.5; }
.feat-row.ineligible .feat-popular {
  color: var(--accent-gold);
  font-size: var(--text-xs);
  flex-shrink: 0;
}

.feat-name { color: var(--text-muted); }
.feat-row.uncertain { opacity: 0.7; }
.feat-uncertain {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgba(196, 163, 90, 0.15);
  color: var(--accent-gold);
  font-size: var(--text-2xs);
  font-weight: 700;
  flex-shrink: 0;
  cursor: help;
  margin-left: var(--space-1);
}

.feat-name-col { display: flex; flex-direction: column; min-width: 0; }
.feat-name-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.feat-name {
  font-size: var(--text-sm); font-weight: 600; color: var(--text-primary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.feat-inline-desc {
  display: block;
  margin-top: 4px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  line-height: 1.45;
  white-space: normal;
}

.feat-prereqs {
  font-size: var(--text-sm); line-height: 1.45; margin-top: 2px;
  color: var(--text-secondary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* (QmCJr3ng): which associated powers the character already has. */
.feat-assoc { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.feat-assoc--known { color: var(--accent-gold); font-weight: 600; }
.feat-source {
  font-size: var(--text-xs); color: var(--text-muted); font-style: italic;
  white-space: nowrap; max-width: 170px; overflow: hidden; text-overflow: ellipsis;
  text-align: right;
}
.feat-check { width: 18px; text-align: center; color: var(--accent-green); font-weight: 700; font-size: var(--text-sm); }

.loading-state { display: flex; justify-content: center; padding: var(--space-8); }
.loading-spinner {
  width: 28px; height: 28px;
  border: 3px solid var(--border-primary); border-top-color: var(--accent-gold);
  border-radius: 50%; animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* Responsive layout note: .feat-row uses grid-template-columns: 1fr auto auto
   at every breakpoint. When .feat-source is display:none (laptop + mobile),
   its grid track collapses to zero and Take naturally sits next to the name. */

/* ── Laptop (1024–1439): dropdown filters, compact layout ── */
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
  .feat-source { display: none; }
}

@media (max-width: 767px) {
  /* A user's Hybrid Talent bug (ported from the classic builder): a tall
     pending-choice block squeezed the internal feat list to ~0px on phones
     with nothing scrollable. One column, page scrolls. */
  .feats-step { height: auto; }
  .feat-list { flex: none; min-height: 0; overflow-y: visible; }

  .feat-source { display: none; }
  /* Bigger tap target on mobile — row content area grows with row min-height. */
  .feat-row { min-height: 60px; padding: var(--space-3) var(--space-3); }
  .row-take-btn { min-height: 40px; padding: 6px 14px; font-size: var(--text-sm); }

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

  .feats-slot-pill {
    padding: 4px 10px;
  }
  .feats-slot-pill .slots-count {
    font-size: var(--text-xs);
  }
}

/* Centered fading rule between rows — separation without hard grid lines
 * (the maintainer's pick: neutral fade, 75% width, 2026-07-24). Theme-aware via
 * border-primary. Matches every builder list. */
.feat-row { position: relative; }
.feat-row:not(:last-child)::after {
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

/* Short viewports: the internal list scroll collapsed to a sliver — let
 * the page flow; the one decisive Take Feat bar pins to the screen so a
 * focused feat can always be committed. */
@media (max-height: 520px) {
  .feats-step { height: auto; }
  .feat-list {
    flex: none;
    overflow-y: visible;
    max-height: none;
  }
  .feat-commit-bar {
    position: fixed;
    left: var(--space-3);
    right: var(--space-3);
    bottom: var(--space-3);
    z-index: 90;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }
}
</style>
