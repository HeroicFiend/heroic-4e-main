<script setup lang="ts">
/**
 * Powers step — select powers for each slot from the class power list.
 *
 * The interpreter's context provides power slots (from Level entries).
 * The existing /api/builder/powers endpoint provides the power picker list.
 * User picks one power per slot. Selections persist in the store.
 */
import { fetchGrantedPowerMeta, grantedCategory, grantedCoverageIds } from './grantedPowers.js';
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { sourcesReady } from '../../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../../stores/preferences.js';
import { powerRowModel, showsCard, type PowerRowModel } from '../../../utils/powerRow.js';
import { useBuilderHomebrew, homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
import { useToast } from '../../../composables/useToast.js';
import { existingPowerCandidates, filterExistingPowersByRule, parseExistingPowerCategory, ruleNeedsFacts, factsFromSlotKey, type ExistingPowerFacts } from '../../../utils/existingPowerOptions.js';
import { existingPowerFacts, ensureExistingPowerFacts } from '../../../composables/existingPowerFacts.js';
import { buildCharacterCtxParams } from '../../../composables/useEligibilityParams.js';
import PowerCardV3, { type PowerCardData } from '../PowerCardV3.vue';
import { collectExtraLines, bookOrderSlots, withStoredOrder } from '../../powercards/types.js';
import { powerTextAdditionsFor } from '@heroic4e/shared/rules/powerTextAdditions.js';
import InlineChoices from '../InlineChoices.vue';
import { grantTypesById } from '../../../utils/grantKinds.js';
import { getCachedHomebrewEntries } from '../../../utils/homebrewResolve.js';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { parseSearch, isEmptySearch, matchesSearch, stripTags, SEARCH_SYNTAX_HINT } from '../../../utils/searchQuery.js';
import { vSearchHighlight } from '../../../composables/searchHighlight.js';
import { hybridHalfOf as halfOfClass, pairingRefuses, slotPairingVerdict, hybridAtWillGapAt, requiredHalvesForGap, type AtWillGap, type PairingVerdict } from '../../../utils/hybridPowerPairing.js';
import { isSecondUseWithoutFirst, passesExactSlotLevel } from '../../../utils/hybridSubclassPicks.js';
import { slotSwapOffersFor } from '../../../utils/slotSwapFeats.js';
import { swapQuotaByUsage, multiclassPicksByUsage, swapOfferOpen, swapOverflow, type SwapReplacement } from '../../../utils/multiclassSwapQuota.js';
import { isMulticlassPickSlot, swapExemptSlot, grantedSwapHeldEntries } from '../../../utils/grantedPowerSwap.js';
import GrantedPowerSwaps from './GrantedPowerSwaps.vue';

const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
  /** True while the card picker owns the screen — the page hides its
   *  header/action bar/detail pane. */
  immersive: [active: boolean];
}>();
const store = useBuilderV3Store();
const { excludeSourcesParam } = useBuilderSourceFilter();
const prefs = usePreferencesStore();
const { mergeHomebrew, searchHomebrewByName } = useBuilderHomebrew();
const { isPinned } = usePins();
const toast = useToast();

// ── House-rule powers (SDIhG4MSGhdsmaJo3AfW, 0.8.326) ─────────
// "My DM gives us a free Wild Talent at creation, but I could not add it." Any
// power — official or from your homebrew — joins the character as a bonus
// entry (the Customize panel's list), outside every slot and class rule. A
// power of your own is written in Homebrew first, then found here.
const houseRulePowers = computed(() => (store.bonusEntries ?? []).filter(e => e.category === 'power'));
const hrOpen = ref(false);
const hrQuery = ref('');
const hrLoading = ref(false);
const hrResults = ref<Array<{ id: string; internalId: string; name: string; detail: string; homebrew: boolean }>>([]);
let hrTimer: ReturnType<typeof setTimeout> | null = null;
function onHouseRuleInput() {
  if (hrTimer) clearTimeout(hrTimer);
  hrTimer = setTimeout(() => { void runHouseRuleSearch(); }, 300);
}
async function runHouseRuleSearch(q = hrQuery.value) {
  const query = q.trim();
  if (query.length < 2) { hrResults.value = []; return; }
  hrLoading.value = true;
  const hb = searchHomebrewByName(query, 'power').map(it => ({
    id: String(it.id ?? it.internalId ?? ''), internalId: String(it.internalId ?? it.id ?? ''),
    name: String(it.name ?? ''), detail: 'Homebrew', homebrew: true,
  })).filter(r => r.internalId && r.name);
  try {
    const params = new URLSearchParams({ q: query, category: 'power', limit: '25' });
    const res = await fetch(`${BASE}/api/search?${params}`);
    const data = res.ok ? await res.json() : { items: [] };
    const official = (data.items ?? []).map((it: { entry?: Record<string, unknown> }) => {
      const e = (it.entry ?? it) as Record<string, unknown>;
      return {
        id: String(e.id ?? ''), internalId: String(e.internalId ?? e.id ?? ''), name: String(e.name ?? ''),
        detail: [e.displayText, e.sourceBook].filter(Boolean).join(' · '), homebrew: false,
      };
    }).filter((r: { internalId: string; name: string }) => r.internalId && r.name);
    hrResults.value = [...hb, ...official];
  } catch {
    hrResults.value = hb;
  } finally {
    hrLoading.value = false;
  }
}
function wildTalents() {
  hrQuery.value = 'Wild Talent Cantrip';
  void runHouseRuleSearch();
}
function addHouseRulePower(r: { id: string; internalId: string; name: string }) {
  if (houseRulePowers.value.some(e => (e.internalId || e.id) === r.internalId)) return;
  store.bonusEntries.push({ id: r.id || r.internalId, internalId: r.internalId, name: r.name, category: 'power' });
  void store.refreshBonusEntryBundles();
  toast.success(`${r.name} added as a house-rule power.`);
}
function removeHouseRulePower(internalId: string) {
  const i = store.bonusEntries.findIndex(e => e.category === 'power' && (e.internalId || e.id) === internalId);
  if (i < 0) return;
  store.bonusEntries.splice(i, 1);
  void store.refreshBonusEntryBundles();
}

// Hybrid at-will rule (PHB3): a hybrid character's at-will attack powers must
// include at least one from EACH parent class (humans' bonus at-will is free).
// Enforced here: the picker restricts the last available slot(s) to the
// not-yet-covered class, and picks that would make the rule unsatisfiable are
// blocked outright.
const isHybrid = computed(() => !!store.hybridClassNames && store.hybridClassNames.length >= 2);

// Skill powers (PHB3) show in the Utility tab with the skill as their
// "class" — badge them so the source of e.g. an Acrobatics power is clear.
// Training counts however it was gained: chosen picks (trainedSkillNames)
// AND class-granted trainings (e.g. Swordmage auto-trains Arcana), which
// live in grantedIds as ID_INTERNAL_SKILL_TRAINING_*.
// 0.8.363 (H7cvmyZ4): plus the store's one answer (trainedSkillSet), which holds a feat's chosen training.
const allTrainedSkills = computed(() => {
  const set = new Set([...store.trainedSkillNames, ...(store.trainedSkillSet as Set<string>)]);
  for (const id of store.grantedIds) {
    if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const name = store.nameMap[id];
      if (name) set.add(name);
    }
  }
  return [...set];
});
const trainedSkillSet = computed(() => new Set(allTrainedSkills.value.map(s => s.toLowerCase())));
function isSkillPower(p: PowerItem): boolean {
  return !!p.className && trainedSkillSet.value.has(p.className.toLowerCase());
}

const atWillSlotCount = computed(() => (slotsByUsage.value['At-Will'] ?? []).length);

/** Parent class of the at-will selected in slot i, lowercased. Persisted on
 *  the pick itself; falls back to the loaded picker list for older autosaves. */
function atWillClassAt(i: number): string | null {
  const sel = store.selectedPowerMap[slotKey('At-Will', i)];
  if (!sel) return null;
  const cn = sel.className
    ?? availablePowers.value.find(p => p.internalId === sel.internalId)?.className;
  return cn ? cn.toLowerCase() : null;
}

/** SB1 (Discord): an Essentials half's powers are stored under its PARENT class — a hybrid Sentinel's
 *  at-wills are Druid powers — so a power's class maps back to the half it satisfies before the hybrid rules
 *  compare it with the half names ("this slot must come from Sentinel" had listed nothing, and a Sentinel pick
 *  never counted as the Sentinel's). `hybridClassNames` and `hybridQueryClassNames` come from the same choice
 *  keys in the same order. A class that is no half comes back as itself. */
function hybridHalfOf(powerClass: string | null | undefined): string | null {
  // 0.8.331: the reading lives in utils/hybridPowerPairing.ts, shared with the Retrain wizard.
  return halfOfClass(powerClass, store.hybridClassNames, store.hybridQueryClassNames);
}

/** Indices of the STARTING (1st-level) at-will slots. PHB3 p.135 binds
 *  "one from each class" to these two specifically — at-wills gained later
 *  (psionic augmentation at 3/7, PHB3 p.137) choose freely from either
 *  class. Binding every at-will slot let two same-class picks through at
 *  level 1 and then wrongly forced the level-3 slot (a user's
 *  Ardent|Battlemind report). */
function level1AtWillIndices(): number[] {
  const slots = slotsByUsage.value['At-Will'] ?? [];
  return slots.map((s, i) => ({ lvl: s.slotLevel ?? 1, i }))
    .filter(x => x.lvl <= 1).map(x => x.i);
}

/** Coverage of the hybrid parents by LEVEL-1 at-will picks in slots OTHER
 *  than the active one: which parents are missing, how many L1 slots remain.
 *  Returns null when the active slot isn't a level-1 slot (no restriction). */
function hybridAtWillGap(idx: number = activeSlotIndex.value): AtWillGap | null {
  if (!isHybrid.value) return null;
  // 0.8.363: the reading lives in utils/hybridPowerPairing.ts (hybridAtWillGapAt), unit-tested with the swap note.
  return hybridAtWillGapAt({
    parents: store.hybridClassNames ?? [],
    level1Indices: level1AtWillIndices(),
    halfAt: (i) => hybridHalfOf(atWillClassAt(i)),
    grantedAtWillHalves: grantedPowerMeta.value
      .filter(g => g.category === 'At-Will').map(g => hybridHalfOf(g.className) ?? g.className),
  }, idx);
}

/** When the remaining empty slots are exactly what's needed to cover the
 *  missing parent class(es), the active slot is restricted to them. */
const activeSlotRequiredClasses = computed((): string[] | null => {
  if (activeUsage.value !== 'At-Will' || grantedPowerState.value !== 'ready') return null;
  if (store.hybridPairingOverride) return null;
  // Touch reactive deps so this recomputes on pick/slot changes.
  void store.selectedPowerMap; void activeSlotIndex.value;
  return atWillRequiredClassesAt(activeSlotIndex.value);
});

/** The parent class(es) the at-will slot `idx` has to come from under the hybrid at-will rule, or null. */
function atWillRequiredClassesAt(idx: number): string[] | null {
  return requiredHalvesForGap(hybridAtWillGap(idx), (store.hybridClassNames ?? []).length);
}

/** 0.8.363 (zkYg1hhH): does the hybrid rule (PHB3 p.135, one power of each class per category) keep the
 *  multiclass class's powers out of slot `idx` of `usage`? The same readings the picker filters by
 *  (atWillRequiredClassesAt for at-wills, the pairing verdict for the rest), so the group's swap note cannot
 *  promise a power the slot's list leaves out. Read only for the usage whose granted powers are loaded. */
function swapClosedByHybridRule(usage: string, idx: number): boolean {
  if (!isHybrid.value || store.hybridPairingOverride || grantedPowerState.value !== 'ready' || usage !== activeUsage.value) return false;
  if (!store.multiclassClassName || !store.multiclassSwapUsages.has(usage.toLowerCase())) return false;
  if (usage === 'At-Will') return !!atWillRequiredClassesAt(idx);
  return pairingRefuses(pairingVerdictFor(usage, idx), hybridHalfOf(store.multiclassClassName));
}

/** Per swap usage: the slots the hybrid rule closes to the swap (by their power's name), and whether that is all. */
const hybridSwapClosed = computed((): Record<string, { names: string[]; all: boolean }> => {
  void store.selectedPowerMap; void grantedPowerMeta.value; void activeUsage.value;
  const out: Record<string, { names: string[]; all: boolean }> = {};
  for (const usage of Object.keys(slotsByUsage.value)) {
    const slots = slotsByUsage.value[usage] ?? [];
    const closed = slots.map((_, i) => i).filter(i => swapClosedByHybridRule(usage, i));
    out[usage] = {
      names: closed.map(i => store.selectedPowerMap[slotKey(usage, i)]?.name ?? 'an empty slot'),
      all: slots.length > 0 && closed.length === slots.length,
    };
  }
  return out;
});
const activeSlotSwapClosed = computed(() => swapClosedByHybridRule(activeUsage.value, activeSlotIndex.value));

/** PHB3 p.135 pairing for an encounter / daily / utility slot (utils/hybridPowerPairing.ts): which class the
 *  slot refuses, read from the OTHER slots of the category and the granted powers of it. A pick saved without
 *  its class (older autosaves) borrows it from the loaded list, as the at-will rule does. */
function pairingVerdictFor(usage: string, activeIdx: number): PairingVerdict {
  const parents = (store.hybridClassNames ?? []).map(c => c.toLowerCase());
  const slots = slotsByUsage.value[usage] ?? [];
  // 0.8.331: slotPairingVerdict is the one reading the Retrain wizard asks too (encounter / daily / utility here;
  // the at-will slots keep the coverage rule above).
  return slotPairingVerdict({
    parents,
    usage,
    slotLevels: slots.map(s => s.slotLevel),
    pickHalves: slots.map((_, i) => {
      const sel = store.selectedPowerMap[slotKey(usage, i)];
      if (!sel) return undefined;
      return hybridHalfOf(sel.className
        ?? availablePowers.value.find(p => p.internalId === sel.internalId)?.className);
    }),
    activeIndex: activeIdx,
    granted: grantedPowerMeta.value
      .map(g => ({ category: g.category, className: hybridHalfOf(g.className) ?? g.className })),
  });
}

/** The active encounter / daily / utility slot's pairing restriction, when one binds — the picker hides what
 *  the slot would refuse and says why (0.8.330, 0Ru6bJMHrWT2V6kXvZvi). Null with the Customize
 *  panel's pairing override on (the pick is then only advised against, as before). */
const activeSlotPairing = computed((): PairingVerdict | null => {
  if (!isHybrid.value || activeUsage.value === 'At-Will' || grantedPowerState.value !== 'ready') return null;
  if (store.hybridPairingOverride) return null;
  void store.selectedPowerMap; void activeSlotIndex.value;
  const verdict = pairingVerdictFor(activeUsage.value, activeSlotIndex.value);
  return verdict.blockedHalf ? verdict : null;
});

function titleCase(s: string): string {
  return s.replace(/\b\w/g, c => c.toUpperCase());
}
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/** Granted-power meta for the hybrid pairing rules. PHB3 p.135 counts every
 *  power you HAVE, but the slot checks only saw PICKS — an Essentials-style
 *  hybrid half (Executioner: granted at-wills, Details-tab poison/utility
 *  selects) never fills slots, so the rules demanded a class the picker
 *  can't supply and blocked the other half's picks entirely (
 *  Paladin|Executioner QZVs0ytL). Hydrated once per granted-set change,
 *  hybrids only. */
const activeUsage = ref('At-Will');
const grantedPowerMeta = ref<Array<{ category: string; className: string }>>([]);
const grantedPowerState = ref<'loading' | 'ready' | 'error'>('loading');
const grantedPowerRetry = ref(0);
watch(
  () => ({
    classes: (store.hybridClassNames ?? []).join('|'),
    ids: (store.hybridClassNames ?? []).length >= 2 ? grantedCoverageIds(store.grantedIds) : [],
    usage: activeUsage.value,
    retry: grantedPowerRetry.value,
  }),
  async ({ ids: allIds, usage }, _previous, onCleanup) => {
    // Loaded source fields can rule out unrelated categories without waiting
    // for a network row (some granted entries are not materialized there).
    const bundles = [...store.choiceBundles, ...store.classBundle, ...store.raceBundle,
      ...store.themeBundle, ...store.featBundles, ...store.paragonPathBundle, ...store.epicDestinyBundle];
    const ids = allIds.filter(id => {
      const fields = bundles.find(e => e.internalId === id)?.specifics;
      const category = fields ? grantedCategory(fields) : '';
      return !category || category === usage;
    });
    let current = true;
    onCleanup(() => { current = false; });
    grantedPowerMeta.value = [];
    grantedPowerState.value = ids.length ? 'loading' : 'ready';
    if (!ids.length) return;
    try {
      const url = BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details';
      // sg9oZb3twOkvEFXxqbmQ: the coverage read lives in grantedPowers.ts, tested on its
      // own — a classless granted power whose source is loaded (Hunter's Quarry on a Hybrid Ranger) is
      // skipped, not thrown. CoUM7T0o6oIeuEwXKWn0: so is a Class id no entry carries (the
      // Ghost of the Past theme power); only a partial response throws now.
      const out = await fetchGrantedPowerMeta(url, ids, bundles, store.nameMap);
      if (!current) return;
      grantedPowerMeta.value = out;
      grantedPowerState.value = 'ready';
    } catch {
      if (current) grantedPowerState.value = 'error';
    }
  },
  { immediate: true, flush: 'sync' },
);

interface PowerItem {
  id: string;
  internalId: string;
  name: string;
  level: number | null;
  sourceBook: string;
  actionType: string | null;
  powerUsage: string | null;
  /** 'Attack' | 'Utility' | 'Feature' — present on homebrew items; the
   *  official API pre-filters by it server-side. */
  powerType?: string | null;
  attackType: string | null;
  fullAttackType: string | null;
  attackAbility: string | null;
  damageDice: string | null;
  keywords: string[];
  shortDescription: string | null;
  // Bug #8: parent class of the power (Fighter, Wizard, etc.). Required for
  // hybrid characters so the UI can show class badges and warn when the user
  // picks duplicate-parent at-wills.
  className: string | null;
  /** 0.8.361: a feat's own power offered to this slot (utils/slotSwapFeats.ts) — it has no level of its own. */
  featSlotSwap?: boolean;
  /** 0.8.349: an Essentials subclass hybrid's own pick (Dread Smite, Assassin's Strike (Hybrid), Hybrid Poison
   *  Use N) — server-flagged from its positive "Hybrid <class>" prerequisite. */
  hybridSubclassPick?: boolean;
  /** 0.8.367 (RITQlUX3): the stored printed order of the card's lines (migration 105), beside `fields`. */
  fieldOrder?: string[] | null;
  /** Full card fields (Target/Attack/Hit/Effect/…) + flavor — the picker
   *  renders complete power cards inline. */
  fields?: Record<string, string> | null;
  flavor?: string | null;
}

/** Map a picker list item onto the shared PowerCardV3 data shape. Multi-
 *  attack powers put their first attack in 'Primary Attack'/'Primary Target'
 *  and everything else (secondary targets, sustains, augment folds) flows
 *  through extraLines — the preview was silently dropping those sections
 *  (a user's Thundering Armor report). */
function cardData(power: PowerItem): PowerCardData {
  const f = power.fields ?? {};
  const attackKey = f['Attack'] ? 'Attack' : 'Primary Attack';
  const targetKey = f['Target'] ? 'Target' : f['Targets'] ? 'Targets' : 'Primary Target';
  const extraLines = [
    ...(collectExtraLines(f, new Set(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', 'Requirement', 'Prerequisite', 'Prerequisites', attackKey, targetKey])) ?? []),
    // An "Add text to power" rule on one of the character's entries puts a
    // line here too, labelled with that entry's name — the picker's card
    // and the sheet's card say the same thing.
    ...powerTextAdditionsFor(store.powerTextAdditions,
      { name: power.name, id: power.id, internalId: power.internalId })
      .map((r, i) => ({ key: `added-text:${r.label}:${i}`, label: r.label, text: r.text })),
  ];
  return {
    name: power.name,
    flavor: power.flavor ?? undefined,
    usage: f['Power Usage'] || power.powerUsage,
    type: f['Power Type'] || power.powerType,
    level: power.level,
    actionType: f['Action Type'] || power.actionType,
    attackType: f['Attack Type'] || power.fullAttackType || power.attackType,
    attack: f[attackKey] ?? null,
    target: f[targetKey] ?? null,
    hit: f['Hit'],
    miss: f['Miss'],
    effect: f['Effect'],
    special: f['Special'],
    trigger: f['Trigger'],
    // Book order: Prerequisite/Requirement print ABOVE the effect, never at
    // the bottom (skill powers / racial utilities / monk utilities).
    requirement: f['Requirement'],
    prerequisite: f['Prerequisite'] ?? f['Prerequisites'],
    extraLines,
    // 0.8.367 (RITQlUX3): Thundering Armor reads Primary Target / Effect / Secondary Target / Attack / Hit.
    ...bookOrderSlots(withStoredOrder(f, power.fieldOrder), { target: targetKey, attack: attackKey }, extraLines),
    keywords: power.keywords?.length ? power.keywords : (f['Keywords'] ? f['Keywords'].split(', ') : []),
    className: power.className,
    display: f['Display'],
    sourceBook: power.sourceBook,
  };
}

/** True when the API sent enough fields to render a real card body. */
/** The full cards are an option, not a requirement. `expandedRow`
 *  holds the one compact row whose card is open. */
const expandedRow = ref<string | null>(null);
function rowOf(power: PowerItem): PowerRowModel { return powerRowModel(power); }
function rendersCard(power: PowerItem): boolean {
  if (expandedRow.value === power.id) return true;
  return showsCard(power, prefs.powerPickerView, prefs.powerPickerCardsForUtility, activeUsage.value);
}

function hasCardBody(power: PowerItem): boolean {
  const f = power.fields ?? {};
  return !!(f['Attack'] || f['Hit'] || f['Effect'] || f['Target'] || f['Targets'] || f['Trigger']);
}

// Group power slots by usage — CANONICAL order: a slot's array position
// is its persistence key (selectedPowerMap keys are `${usage}:${index}`),
// so this order must never change for saved characters.
const slotsByUsage = computed(() => {
  const groups: Record<string, Array<{
    name?: string; slotLevel: number; source: string;
    keywordFilters?: Array<{ keyword: string; negate: boolean }>;
  }>> = {};
  for (const slot of store.powerSlots) {
    const usage = slot.usage;
    if (!groups[usage]) groups[usage] = [];
    groups[usage].push(slot);
  }
  return groups;
});

/** 0.8.362 (zkYg1hhH): each multiclass power-swap feat trades ONE power (utils/multiclassSwapQuota.ts). */
const swapQuota = computed(() => swapQuotaByUsage(((store as any).context?.replacements ?? []) as SwapReplacement[]));
const multiclassPicks = computed(() => {
  const exempt = new Set<string>();
  for (const [usage, slots] of Object.entries(slotsByUsage.value)) {
    slots.forEach((s, i) => { if (swapExemptSlot(s)) exempt.add(`${usage}:${i}`); });
  }
  // 0.8.362 (8eih2tH0): a granted power traded away by the same feat holds the usage's swap too.
  const held = { ...(store.selectedPowerMap as Record<string, { name: string; className?: string }>),
    ...grantedSwapHeldEntries(store.appliedGrantedPowerSwaps ?? []) };
  return multiclassPicksByUsage(held, store.multiclassClassName ? [store.multiclassClassName] : [], exempt);
});
const swapOverflows = computed(() => swapOverflow(swapQuota.value, multiclassPicks.value));
/** The swap a usage's feat allows is already held by another slot (names it, for the group's note). */
function swapHeldElsewhere(usage: string): string | null {
  const held = multiclassPicks.value.get(usage.toLowerCase()) ?? [];
  const allowed = swapQuota.value.get(usage.toLowerCase()) ?? 0;
  // Over the limit, the overflow note below says it instead.
  return allowed > 0 && held.length === allowed ? held.map(h => h.name).join(', ') : null;
}

/** DISPLAY order: level-ascending, carrying each slot's canonical index —
 *  the raw list concatenates class slots then spellbook copies (2, 6, 10,
 *  16, 22, 2, 6, 10, 16, 22 — "all over the place"). A stable
 *  sort pairs each level's class slot with its spellbook twin. Only the
 *  template reads this; every handler keeps the canonical index. */
const displaySlotsByUsage = computed(() => {
  const out: Record<string, Array<{
    name?: string; slotLevel: number; source: string; canonicalIdx: number;
    keywordFilters?: Array<{ keyword: string; negate: boolean }>;
  }>> = {};
  for (const [usage, slots] of Object.entries(slotsByUsage.value)) {
    out[usage] = slots
      .map((s, i) => ({ ...s, canonicalIdx: i }))
      .sort((a, b) => a.slotLevel - b.slotLevel || a.canonicalIdx - b.canonicalIdx);
  }
  return out;
});

/** Slots granted by a spellbook-style feature — badge them so the pair of
 *  same-level cards reads as "slot + book copy" ("no indication
 *  of which one is for the spellbook"). */
function isSpellbookSlot(slot: { source: string }): boolean {
  return /spellbook|sword magic|remembered wizardry|aerenal arcanist/i.test(slot.source ?? '');
}

/** Keyword restriction on the active slot (Druid's beast-form/non-beast
 *  at-wills, Sentinel's non-beast picks). Filters the picker list only —
 *  already-selected powers are never invalidated. */
const activeSlotKeywordFilters = computed(() => {
  const slot = slotsByUsage.value[activeUsage.value]?.[activeSlotIndex.value];
  return slot?.keywordFilters?.length ? slot.keywordFilters : null;
});

/** Short human label for a slot's keyword restriction: "Beast Form" /
 *  "Non-Beast Form" / "Beast Form, Non-Fire" (joined). */
function slotFilterLabel(slot: { keywordFilters?: Array<{ keyword: string; negate: boolean }> }): string | null {
  if (!slot.keywordFilters?.length) return null;
  return slot.keywordFilters
    .map(f => (f.negate ? 'Non-' : '') + titleCase(f.keyword))
    .join(', ');
}

const usageOrder = ['At-Will', 'Encounter', 'Daily', 'Utility'];

const orderedUsages = computed(() =>
  usageOrder.filter(u => slotsByUsage.value[u]?.length > 0)
);

// Active usage tab

// Available powers for current usage (from API)
const availablePowers = ref<PowerItem[]>([]);
/** Powers hidden from the current picker load by the Sources filter. */
const hiddenBySources = ref(0);
const hiddenByPrereqs = ref(0);
const loadingPowers = ref(false);

// Current slot index being filled
const activeSlotIndex = ref(0);

function slotKey(usage: string, index: number): string {
  return `${usage}:${index}`;
}

function getSelectedPower(usage: string, index: number) {
  return store.selectedPowerMap[slotKey(usage, index)] ?? null;
}

async function loadPowers(usage: string) {
  loadingPowers.value = true;
  hiddenBySources.value = 0;
  hiddenByPrereqs.value = 0;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    // For hybrid classes, query both component classes and merge results.
    // Query names ride hybridQueryClassNames (Essentials halves mapped
    // through _ParentClass — "Sentinel" powers are stored under "Druid");
    // the raw half names stay in ctx for prereq/negation checks.
    const hybridNames = store.hybridQueryClassNames;
    const singleClassName = store.powerQueryClassName;
    if (!hybridNames && !singleClassName) return;

    const classNames = hybridNames || [singleClassName!];

    const slots = slotsByUsage.value[usage];
    const earnedLevel = slots?.[activeSlotIndex.value]?.slotLevel || 1;
    // Slots whose effective usage differs from their pick category
    // (Bladesinger's Daily slots list wizard Encounter spells) fetch by
    // the slot's pickUsage instead of the group usage.
    const fetchUsage = (slots?.[activeSlotIndex.value] as any)?.pickUsage || usage;
    // Apply the replacement schedule to EMPTY slots too: a level-17 sorcerer's
    // L1 encounter slot picks level-13 powers, its L3 slot level-17 powers.
    // Previously the replacement level only applied when refilling an
    // already-selected power, so fresh high-level builds never saw their
    // top-level powers (issue 2026-04-12 "can't see sorcerer 17s").
    // S11 (E5): the level comes from the class's own replace nodes through the
    // store (psionic at-will swaps at 7/13/17/23/27 included), the static
    // table only where the data is silent. `earnedLevel` stays as the floor.
    let slotLevel = Math.max(earnedLevel, store.slotEffectiveLevel(usage, activeSlotIndex.value));

    // A filled slot with a pending replacement prompt can also pick up to the
    // highest replacement level reached (legacy path, kept for the ↑ upgrade flow).
    const currentPower = getSelectedPower(usage, activeSlotIndex.value);
    const replacement = getReplacementForUsage(usage);
    if (currentPower && replacement && replacement.maxLevel > slotLevel) {
      slotLevel = replacement.maxLevel;
    }

    // PHB3 skill powers: a class utility slot may take a skill power of the
    // slot's level or lower for a skill the character is trained in. Skill
    // powers are stored with the skill as their class name (e.g. "Acrobatics"
    // Utility 10 → className "Acrobatics"), so trained skills query as extra
    // "classes" on the Utility tab only.
    // Racial utility powers ride the same idiom (Ventriloquist Prank is
    // className "Pixie") and RAW lets them replace a class utility of their
    // level or higher — a Pixie's L2/6/10 utilities never appeared at all.
    //
    // Eternal Seeker's Seeker of the Many Paths: powers gained at 22+ may
    // come from ANY class — one unrestricted query replaces the per-class
    // ones (every 22-29 slot was still class-locked).
    const seekerAnyClass = store.grantedIds.has('ID_FMP_CLASS_FEATURE_691') && slotLevel >= 22;
    // Theme powers ride the same className idiom (Blood for Spiders is
    // className "Widow of Arach-Tinilith"): Dark Sun/Dragon themes let you
    // take the theme's power of the appropriate level INSTEAD of a class
    // power whenever you gain or replace one — attacks and utilities both.
    // They never appeared in any picker (users' Dune
    // Trader report).
    // store.themeName holds the theme's INTERNAL ID despite the name
    // (setTheme(internalId) assigns it straight through) — the powers API
    // filters by display name, so resolve it or the theme query silently
    // returns nothing (re-gate catch: Slick Negotiator stayed invisible).
    const themeDisplay = store.themeName
      ? (store.nameMap[store.themeName]
        ?? store.themeBundle.find(e => e.internalId === store.themeName)?.name
        ?? null)
      : null;
    const themeNames = themeDisplay ? [themeDisplay] : [];
    // Cross-class feat picks (Initiate of the Old Faith: druid at-wills
    // for any class) — the slot carries the class id; resolve and fetch it.
    const slotClassId = (slots?.[activeSlotIndex.value] as any)?.classIdFilter as string | undefined;
    const slotClassName = slotClassId ? (store.nameMap[slotClassId] ?? null) : null;
    // 0.8.362 (zkYg1hhH): a Paragon Multiclassing pick ("$$MULTICLASS,encounter,7") lists the class the
    // character multiclasses into, and nothing else — no own-class, skill, racial or theme rows.
    const pmcSlot = isMulticlassPickSlot(slots?.[activeSlotIndex.value]);
    const pmcName = pmcSlot ? (store.paragonMulticlassClassName ?? null) : null;
    const queryNames: Array<string | null> = pmcSlot
      ? (pmcName ? [pmcName] : [])
      : seekerAnyClass
      ? [null]
      : usage === 'Utility'
        // powersAsClassNames: PowersAsClass textstrings widen the utility
        // pool to another class's list (Order Adept level 5 → Wizard
        // utilities for spellbook-less characters; wave-2 H11).
        ? [...classNames, ...store.powersAsClassNames, ...allTrainedSkills.value, ...(store.raceName ? [store.raceName, `${store.raceName} Racial`] : []), ...themeNames]
        : [...classNames, ...themeNames];
    if (slotClassName && !queryNames.includes(slotClassName)) queryNames.push(slotClassName);
    lastSlotLevel.value = slotLevel;
    lastQueryNames.value = queryNames.filter((n): n is string => !!n).map(n => n.toLowerCase());

    const allPowers: PowerItem[] = [];

    // Either-usage slots (hybrid Psionic Augmentation: "encounter OR
    // augmentable at-will") fetch each usage's list and merge — the cards
    // carry their own usage bands, so the mixed list self-explains.
    const slotExtraUsages: string[] =
      (slots?.[activeSlotIndex.value] as any)?.extraUsages ?? [];
    const fetchUsages = usage === 'Utility' ? ['Utility'] : [fetchUsage, ...slotExtraUsages];

    for (const [cn, fu] of queryNames.flatMap(cn => fetchUsages.map(fu => [cn, fu] as const))) {
      const params = new URLSearchParams({
        level: String(slotLevel),
        // 100 truncated big classes mid-alphabet: a level-27 wizard has 124
        // encounter candidates, so Steal Time (S) never arrived and the
        // exact-level filter showed NOTHING at L27. The any-class
        // Seeker query needs the full server cap.
        limit: seekerAnyClass ? '1000' : '500',
      });
      if (cn) params.set('className', cn);

      if (usage === 'Utility') {
        params.set('powerType', 'Utility');
        params.set('includeUnleveled', 'true');
      } else {
        params.set('powerUsage', fu);
        params.set('powerType', 'Attack');
      }

      // Exclude sub-variant powers (Archery Mastery, Augment N, Boon) from the
      // standard power picker. These are class-feature-granted powers for Essentials
      // classes (Hunter, Mage, etc.) and psionic augments — they shouldn't appear
      // as free picks for the parent class (e.g., standard Ranger shouldn't see
      // Aimed Shot (Archery Mastery) which is Hunter-only).
      // Essentials classes don't use the power picker for at-wills (they're granted
      // as class features), so this filter doesn't affect them.
      params.set('excludeSubvariants', 'true');

      if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
      if (prefs.showHomebrew) params.set('includeHomebrew', 'true');

      // Snapshot BEFORE the character ctx rides along — the sources-count
      // probe below must compare like against like (no ctx, no prereq
      // filtering) or exclusion counts inflate.
      const preCtxParams = new URLSearchParams(params);

      // Character context → server-side prereq checks, same machinery as
      // feats: racial powers (Eldritch Tactics is eladrin-only), parent-
      // class powers marked "!Sentinel", trained-skill prereqs. POST keeps
      // high-level ctx payloads clear of URL limits.
      for (const [k, v] of Object.entries(buildCharacterCtxParams(store))) params.set(k, v);
      const url = BASE ? `${BASE}/api/builder/powers` : `/api/builder/powers`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(params)),
      });
      let fetchedCount = 0;
      if (res.ok) {
        const data = await res.json();
        let items: PowerItem[] = data.items || data;
        // This query IS the theme's own list, and the character HAS the
        // theme — its powers' "requires <theme>" prereqs are satisfied by
        // construction, but the server ctx doesn't carry themes, so it
        // full-confidence-failed them and the picker hid every theme power
        // it was supposed to be adding (big-gate catch: Slick Negotiator
        // vanished behind the "1 power hidden" banner).
        if (cn && themeDisplay && cn === themeDisplay) {
          items = items.map(p => ((p as any).eligible === false
            ? { ...p, eligible: undefined, eligibilityConfidence: undefined, eligibilityNote: undefined } as PowerItem
            : p));
        }
        // Full-confidence misses are unpickable rules-wise — hide them and
        // count for the transparency hint (the empty-picker lesson).
        const pickable = items.filter(p => !((p as any).eligible === false && (p as any).eligibilityConfidence === 'full'));
        hiddenByPrereqs.value += items.length - pickable.length;
        fetchedCount = items.length;
        allPowers.push(...pickable);
      }

      // Sources-filter transparency: when exclusions are active, count what
      // they hid — an empty picker with no explanation reads as a bug
      // (a user's hybrid assassin vs a Dragon Magazine exclusion).
      if (excludeSourcesParam.value) {
        try {
          const openParams = new URLSearchParams(preCtxParams);
          openParams.delete('excludeSources');
          const openRes = await fetch(BASE
            ? `${BASE}/api/builder/powers?${openParams}`
            : `/api/builder/powers?${openParams}`);
          if (openRes.ok) {
            const openData = await openRes.json();
            const openCount = (openData.items || openData).length;
            if (openCount > fetchedCount) hiddenBySources.value += openCount - fetchedCount;
          }
        } catch { /* count is best-effort */ }
      }
    }

    // Multiclass power-swap feats (Acolyte/Novice/Adept Power): the matching
    // usage's slots also offer the multiclass class's powers. The endpoint
    // existed since V2; the UI never called it (a user couldn't lock in their
    // Acolyte Power swap).
    if (!pmcSlot && store.multiclassClassName && store.multiclassSwapUsages.has(usage.toLowerCase())) {
      try {
        const mcParams = new URLSearchParams({
          targetClassName: store.multiclassClassName,
          level: String(slotLevel),
          swapType: usage.toLowerCase(),
          // The endpoint's default page is 50 rows ordered by level — a
          // Warlock's encounter list ran out at level 7, so a level-30
          // Novice Power saw heroic powers only (IhYIiWxD).
          // The class list above asks for 500 for the same reason.
          limit: '500',
        });
        if (excludeSourcesParam.value) mcParams.set('excludeSources', excludeSourcesParam.value);
        // 0.8.362 (zkYg1hhH): Paragon Multiclassing's at-will swap — the swap endpoint serves encounter,
        // utility and daily only, so the at-will list is the multiclass class's own at-will attack list.
        const atWill = usage === 'At-Will';
        if (atWill) {
          mcParams.delete('targetClassName'); mcParams.delete('swapType');
          mcParams.set('className', store.multiclassClassName);
          mcParams.set('powerUsage', 'At-Will'); mcParams.set('powerType', 'Attack'); mcParams.set('excludeSubvariants', 'true');
        }
        const mcPath = atWill ? 'powers' : 'multiclass-powers';
        const mcRes = await fetch(BASE
          ? `${BASE}/api/builder/${mcPath}?${mcParams}`
          : `/api/builder/${mcPath}?${mcParams}`);
        if (mcRes.ok) {
          const mcData = await mcRes.json();
          allPowers.push(...(mcData.items || []));
        }
      } catch { /* the class list still shows */ }
    }

    // 0.8.361 (JRrLkXkz): feats that let one slot take the feat's own power (Mist Form in a 10th-level
    // or higher utility slot, the weapon Novice / Expert / Specialist powers, the familiar feats). The data names
    // the power and the kind of slot (utils/slotSwapFeats.ts); the power is a "Feat Power" entry with no class, so
    // no class list carries it and it is looked up by name through the search the site already has.
    for (const offer of slotSwapOffersFor(store.slotSwapReplacements, usage, slotLevel)) {
      try {
        const sRes = await fetch(`${BASE}/api/search?q=${encodeURIComponent(offer.powerName)}&limit=20`);
        if (!sRes.ok) continue;
        const hits = ((await sRes.json()).items ?? []) as Array<{ entry?: Record<string, unknown> }>;
        const hit = hits.map(h => (h.entry ?? h) as Record<string, any>)
          .find(e => e.category === 'power' && String(e.name ?? '').toLowerCase() === offer.powerName.toLowerCase());
        if (!hit?.internalId) continue;
        allPowers.push({
          id: hit.id, internalId: hit.internalId, name: hit.name, level: hit.level ?? null,
          sourceBook: hit.sourceBook ?? '', actionType: hit.actionType ?? null, powerUsage: hit.powerUsage ?? null,
          attackType: hit.attackType ?? null, fullAttackType: null, attackAbility: null, damageDice: null,
          keywords: hit.keywords ?? [], shortDescription: hit.shortDescription ?? hit.flavor ?? null,
          className: 'Feat power', featSlotSwap: true,
        } as PowerItem);
      } catch { /* the class list still shows */ }
    }

    // Deduplicate by internalId (in case both classes share powers)
    const seen = new Set<string>();
    const deduped = allPowers.filter(p => {
      if (seen.has(p.internalId)) return false;
      seen.add(p.internalId);
      return true;
    });

    // Homebrew powers merge in unfiltered (the server filters never saw
    // them) — apply the same class/usage/level gates the API applied to
    // official powers. Blank className means "any class" (permissive).
    const merged = mergeHomebrew(deduped, 'powers') as PowerItem[];
    const classSet = new Set(queryNames.filter(Boolean).map(c => (c as string).toLowerCase()));
    availablePowers.value = merged.filter(p => {
      if (!String(p.internalId ?? '').startsWith('homebrew:')) return true;
      // 0.8.342: a CBLoader pack writes each augment level of a psionic power as its own element ("Attack on the
      // Wind (Augment 1)", `_AugmentParent` = the power) — part of the parent's card, never a pick of its own.
      const pf = (p as { fields?: Record<string, string> | null }).fields;
      if (pf?.['_AugmentParent'] || pf?.['_SupportsID']) return false;
      const cls = (p.className ?? '').toLowerCase();
      if (cls && classSet.size > 0 && !classSet.has(cls)) return false;
      if (usage === 'Utility') {
        if (p.powerType && p.powerType !== 'Utility') return false;
      } else {
        if ((p.powerUsage ?? '') !== fetchUsage) return false;
        if (p.powerType === 'Utility') return false;
      }
      if (p.level != null && p.level > slotLevel) return false;
      return true;
    }).sort((a, b) => a.name.localeCompare(b.name));
    // Alphabetical after merging class + skill + multiclass + homebrew
    // queries — the concatenation order read as random.
    // Change (0.8.330, OoTuxAbUf9gqH1Zct7lo): open with the slot's current
    // power already chosen, as the reporter drew it — its button keeps it.
    if (pickingSlot.value && !focusedPower.value && currentPickRow.value) {
      focusedPower.value = currentPickRow.value;
    }
  } catch (e) {
    console.error('Failed to load powers:', e);
  } finally {
    loadingPowers.value = false;
  }
}

function switchUsage(usage: string) {
  activeUsage.value = usage;
  activeSlotIndex.value = 0;
  loadPowers(usage);
}

// ── Slot-first picking mode ─────────────────────────────────
// Home view = the character's power-card canvas; opening a slot swaps the
// step into a focused chooser for that one slot (the preview pane stays
// live). Replaces the old usage-tabs-over-list layout.
const pickingSlot = ref<{ usage: string; idx: number } | null>(null);
/** The card the user clicked — its own gold Take (on that card) commits it. */
const focusedPower = ref<PowerItem | null>(null);

// ── Change: the power being replaced ────────────────────────
// 0.8.330 (OoTuxAbUf9gqH1Zct7lo): "Change" opened the picker with
// the slot's own power filtered out as "already taken", so nothing said what
// was being changed. The current pick now leads the list, marked "Current
// pick" and chosen (gold ring) when the list opens; its button KEEPS it
// (closes the picker, no change) — taking any other card replaces it.
/** The slot's current pick while a Change is open, or null (empty slot / canvas). */
const currentSlotPick = computed(() => pickingSlot.value
  ? getSelectedPower(pickingSlot.value.usage, pickingSlot.value.idx)
  : null);
function isCurrentPick(power: PowerItem): boolean {
  const cur = currentSlotPick.value;
  if (!cur) return false;
  return power.id === cur.id || (!!cur.internalId && power.internalId === cur.internalId);
}
/** The current pick as a row of the loaded list (null when the list does not carry it — a pick from another
 *  list, e.g. a multiclass swap; the picker head still names it). */
const currentPickRow = computed(() => availablePowers.value.find(isCurrentPick) ?? null);

/** Slot card tap: an EMPTY slot opens the picker; a FILLED slot previews
 *  the chosen power (right pane on desktop, detail drawer on touch) —
 *  changing a pick is the explicit Change button only (the maintainer, round 9). */
function slotCardClick(usage: string, idx: number) {
  const sel = getSelectedPower(usage, idx);
  if (!sel) {
    openPicker(usage, idx);
    return;
  }
  previewingId.value = sel.id;
  emit('preview', sel.id, sel.name);
}

/** True when this slot's power is the one showing in the preview pane. */
function isSlotPreviewing(usage: string, idx: number): boolean {
  const sel = getSelectedPower(usage, idx);
  return !!sel && previewingId.value === sel.id;
}

function openPicker(usage: string, idx: number) {
  activeUsage.value = usage;
  activeSlotIndex.value = idx;
  loadPowers(usage);
  pickingSlot.value = { usage, idx };
  focusedPower.value = null;
  emit('immersive', true);
}

function closePicker() {
  pickingSlot.value = null;
  focusedPower.value = null;
  powerSearch.value = '';
  emit('immersive', false);
}

function focusPower(power: PowerItem) {
  focusedPower.value = focusedPower.value?.id === power.id ? null : power;
}

function commitFocused() {
  if (!focusedPower.value) return;
  // Keeping the current pick is no change at all — togglePower would read it
  // as "taken" and REMOVE it from the slot.
  if (isCurrentPick(focusedPower.value)) { closePicker(); return; }
  togglePower(focusedPower.value);
  // togglePower→selectPower closes the picker; a Remove stays in place so
  // the user can immediately pick a replacement.
  if (pickingSlot.value) focusedPower.value = null;
}

// Enter confirms the focused card — the tap-then-Take guard stays for
// mis-clicks, but keyboard users shouldn't need a second pointer trip
// to the Take button (UX audit 2026-08-22). Ignored while typing in the
// search box.
function onPickerKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' || !focusedPower.value) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  e.preventDefault();
  commitFocused();
}
onMounted(() => window.addEventListener('keydown', onPickerKeydown));
onUnmounted(() => window.removeEventListener('keydown', onPickerKeydown));

// Search/filter
const powerSearch = ref('');

/** Effective level of the slot being filled (replacement schedule applied). */
const activeSlotEffLevel = computed(() => {
  const slots = slotsByUsage.value[activeUsage.value];
  const earned = slots?.[activeSlotIndex.value]?.slotLevel ?? 1;
  return Math.max(earned, store.slotEffectiveLevel(activeUsage.value, activeSlotIndex.value));
});

/** Search placeholder doubles as slot context — the level being picked is
 *  far more meaningful than a slot ordinal ("Slot 3" told users nothing). */
const searchPlaceholder = computed(() => {
  if (activeUsage.value === 'At-Will') return 'Search At-Will powers…';
  const lvl = activeSlotEffLevel.value;
  if (isSpellbookDailyGroup(activeUsage.value)) {
    return `Search Encounter spells (used as Daily) · Level ${lvl}…`;
  }
  return showLowerLevels.value
    ? `Search ${activeUsage.value} powers · up to Level ${lvl}…`
    : `Search ${activeUsage.value} powers · Level ${lvl}…`;
});
// Default-on at power-replacement levels (13/17/23/27 for Encounter, 15/19/25/29 for
// Daily, etc.) so the user sees the full eligible pool of swap candidates instead of
// an empty picker. Re-evaluates per usage tab. (Bug #6 / Bug #1.)
const showLowerLevels = ref(false);

// 0.8.342 (YOlUMP9efKQd8deHOoaz / wgpvT9LkrSjayDvwhG5S): a power searched for in a slot that cannot hold it just
// wasn't there — Summon Imp is a level-5 daily, and in the level-1 daily slot (or a level-9 one with lower levels
// hidden) the list said nothing. When the search finds nothing here, the compendium is asked, and a power of this class
// that belongs elsewhere says where.
const lastSlotLevel = ref(1);
const lastQueryNames = ref<string[]>([]);
const searchHint = ref('');
let searchHintTimer: ReturnType<typeof setTimeout> | undefined;
let searchHintSeq = 0;


/** 0.8.342: a homebrew class with nothing to offer for this slot (no pack power names it, and it has no parent list). */
const homebrewClassHasNoPowers = computed(() =>
  String(store.classInternalId ?? '').startsWith('homebrew:')
  && store.powerQueryClassName === store.className
  && !powerSearch.value.trim()
  && filteredPowers.value.length === 0);

const filteredPowers = computed(() => {
  let powers = availablePowers.value;

  // Powers already taken in another slot don't appear at all — 4e forbids
  // duplicate picks, and the "✓ Taken" badge kept getting clipped
  // (the maintainer: just remove them from the list).
  powers = powers.filter(p => !isSelected(p));
  // 0.8.349: "Dread Smite (Second Use)" — Dragon 400: "If you already have dread smite, you gain an additional use of
  // the power if you select it again." The second-use row is offered once the first is held (Holy Smite and
  // Combined Attack are filed the same way).
  {
    // 0.8.351 (B-HYB2): not the pick in the slot being edited — choosing the second use there would replace the first.
    const editing = slotKey(activeUsage.value, activeSlotIndex.value);
    const held = Object.entries(store.selectedPowerMap).filter(([k]) => k !== editing).map(([, s]) => s?.name ?? '');
    powers = powers.filter(p => !isSecondUseWithoutFirst(p.name, held));
  }

  // Powers the character is already GRANTED (class-feature powers like
  // Skald's Aura) aren't picks either — CB lists them as class utilities,
  // so they showed up as choosable duplicates.
  powers = powers.filter(p => !p.internalId || !store.grantedIds.has(p.internalId));

  // Unleveled powers are class-feature GRANTS, never slot picks: Knight/
  // Slayer stances in utility slots, then the general case — Executioner
  // at-wills, Blackguard's Shroud of Shadow — leaking into the base
  // classes' pickers (two reports). Every legit pick carries a
  // level; unconditional across all usage tabs, since both the At-Will
  // tab and "include lower levels" skip the exact-level branch below.
  powers = powers.filter(p => p.level !== null || p.featSlotSwap === true);

  const activeSlotObj = slotsByUsage.value[activeUsage.value]?.[activeSlotIndex.value] as
    { classIdFilter?: string; pickUsage?: string; multiclassPick?: boolean } | undefined;
  const pmcSlot = isMulticlassPickSlot(activeSlotObj);

  // Filter to exact slot level by default (e.g., level 3 encounter only)
  // At-Will powers have no meaningful level distinction, so skip for them.
  // A Paragon Multiclassing pick is "of 7th level or lower" — its whole list shows.
  if (!showLowerLevels.value && activeUsage.value !== 'At-Will'
      && activeSlotObj?.pickUsage !== 'At-Will' && !pmcSlot) {
    const slots = slotsByUsage.value[activeUsage.value];
    const earned = slots?.[activeSlotIndex.value]?.slotLevel ?? null;
    if (earned !== null) {
      // Compare against the slot's EFFECTIVE level (replacement schedule
      // applied) — the same level the picker fetches and the label shows.
      const targetLevel = Math.max(earned, store.slotEffectiveLevel(activeUsage.value, activeSlotIndex.value));
      // 0.8.349 (q3x1XcOywpW4uTX0gTuE): a hybrid blackguard takes Dread Smite (a level-1 row) "whenever
      // you have the opportunity to gain or replace a class encounter attack power that has a level" (Dragon 400) —
      // at 3rd level too, where the exact-level list hid it even once the server sent it. Same for a hybrid
      // executioner's Assassin's Strike (Hybrid). Dailies (the Hybrid Poison Use rows) keep to their own level.
      powers = powers.filter(p => p.featSlotSwap === true || passesExactSlotLevel(p, targetLevel));
    }
  }

  // Hybrid at-will rule: when this is the last chance to cover a parent
  // class, only show that class's powers.
  const required = activeSlotRequiredClasses.value;
  if (required) {
    powers = powers.filter(p => p.className && required.includes(hybridHalfOf(p.className) ?? p.className.toLowerCase()));
  }
  // The same rule for encounter / daily / utility slots (PHB3 p.135: with two
  // or more powers of a category, one from each class). Take refused these
  // but the list still offered them (0.8.330, 0Ru6bJMHrWT2V6kXvZvi).
  const pairing = activeSlotPairing.value;
  if (pairing) {
    powers = powers.filter(p => !pairingRefuses(pairing, hybridHalfOf(p.className)));
  }

  // 0.8.362 (zkYg1hhH): the multiclass class's powers stay in this slot's list only while the usage's swap
  // is unused, or when this slot is the one holding it (to change it). A cross-class feature slot is not a swap.
  const mcName = (store.multiclassClassName ?? '').toLowerCase();
  if (mcName && !activeSlotObj?.classIdFilter && !pmcSlot && store.multiclassSwapUsages.has(activeUsage.value.toLowerCase())
      && !swapOfferOpen(activeUsage.value, slotKey(activeUsage.value, activeSlotIndex.value), swapQuota.value, multiclassPicks.value)) {
    powers = powers.filter(p => (p.className ?? '').toLowerCase() !== mcName);
  }

  // Cross-class feat slots (classIdFilter): list ONLY the scoped class —
  // Initiate of the Old Faith's pick is druid beast-form at-wills, not
  // the character's own encounter list.
  if (activeSlotObj?.classIdFilter) {
    const scoped = (store.nameMap[activeSlotObj.classIdFilter] ?? '').toLowerCase();
    if (scoped) powers = powers.filter(p => (p.className ?? '').toLowerCase() === scoped);
  }
  // 0.8.362 (zkYg1hhH): a Paragon Multiclassing pick lists only the class the character multiclasses into.
  if (pmcSlot) {
    const scoped = (store.paragonMulticlassClassName ?? '').toLowerCase();
    powers = powers.filter(p => !!scoped && (p.className ?? '').toLowerCase() === scoped);
  }

  // Slot keyword restriction (Druid: one at-will must have Beast Form, one
  // must not; Sentinel's non-beast picks) — filter by the power's keywords.
  const kf = activeSlotKeywordFilters.value;
  if (kf) {
    powers = powers.filter(p => kf.every(f => {
      const has = p.keywords.some(k => k.toLowerCase() === f.keyword.toLowerCase());
      return f.negate ? !has : has;
    }));
  }

  // Words match independently, -word excludes, "quoted" is a phrase,
  // a OR b either (utils/searchQuery.ts; Discord 2026-09-21).
  const parsed = parseSearch(powerSearch.value);
  const searchHit = (p: PowerItem) => matchesSearch(parsed, [
    p.name,
    p.keywords,
    p.actionType,
    p.attackAbility,
    p.powerUsage,
    p.className,
    p.fullAttackType || p.attackType,
    p.shortDescription,
    p.flavor,
    Object.values(p.fields ?? {}).map(stripTags),
  ]);
  if (!isEmptySearch(parsed)) {
    powers = powers.filter(searchHit);
  }

  // Stable order: level, then name. Matters most on the Utility tab, where
  // per-class + per-skill API queries concatenated into a jumbled list.
  // Unleveled powers (rare ritual-like utilities) sort last, not first.
  // Compendium-pinned (★) powers float above the rest, each half sorted.
  const sorted = hoistPinnedEntries([...powers].sort((a, b) =>
    // 0.8.361: a feat's own power (no level) leads the list — at the end of 160 cards nobody would find it.
    (a.featSlotSwap ? -1 : a.level ?? Infinity) - (b.featSlotSwap ? -1 : b.level ?? Infinity) || a.name.localeCompare(b.name)
  ), isPinned);
  // Change: the power being replaced leads the list (0.8.330,
  // OoTuxAbUf9gqH1Zct7lo). It is what the slot holds, so the slot filters
  // above (level, hybrid pairing, keywords) do not hide it — only a search
  // that does not match it does.
  const current = currentPickRow.value;
  if (current && (isEmptySearch(parsed) || searchHit(current))) {
    return [current, ...sorted.filter(p => p.id !== current.id)];
  }
  return sorted;
});

// The Take lives on the chosen card, so a choice the list stops showing (a
// search, the level toggle) has no Take on screen any more — drop it rather
// than leave Enter committing a card nobody can see.
// (declared after filteredPowers: the getter runs at setup)
watch([powerSearch, () => filteredPowers.value.length, showLowerLevels, activeUsage], () => {
  clearTimeout(searchHintTimer);
  searchHint.value = '';
  const q = powerSearch.value.trim();
  if (q.length < 3 || !pickingSlot.value) return;
  const ql = q.toLowerCase();
  if (filteredPowers.value.some(p => p.name.toLowerCase().includes(ql))) return;
  const seq = ++searchHintSeq;
  searchHintTimer = setTimeout(async () => {
    try {
      const params = new URLSearchParams({ q, category: 'power', mode: 'typeahead', limit: '10' });
      const res = await fetch(`${BASE}/api/search?${params}`);
      if (!res.ok || seq !== searchHintSeq) return;
      const data = await res.json() as { items?: Array<{ entry?: Record<string, unknown> } & Record<string, unknown>> };
      const rows = (data.items ?? []).map(it => (it.entry ?? it) as { name?: string; level?: number | null; className?: string | null; powerUsage?: string | null; powerType?: string | null });
      const hit = rows.find(r => (r.className ?? '') && lastQueryNames.value.includes(String(r.className).toLowerCase())
        && String(r.name ?? '').toLowerCase().includes(ql));
      if (!hit || seq !== searchHintSeq) return;
      const lvl = hit.level ?? null;
      const usage = hit.powerType === 'Utility' ? 'Utility' : String(hit.powerUsage ?? '').replace(/\s*\(.*$/, '');
      const slotUsage = activeUsage.value;
      if (usage && slotUsage && usage.toLowerCase() !== String(slotUsage).toLowerCase()) {
        searchHint.value = `${hit.name} is ${/^[aeiou]/i.test(usage) ? 'an' : 'a'} ${usage} power, so it is chosen in a ${usage} slot, not this one.`;
      } else if (lvl != null && lvl > lastSlotLevel.value) {
        searchHint.value = `${hit.name} is a level ${lvl} power, so this level ${lastSlotLevel.value} slot can't hold it. It is offered in a slot of level ${lvl} or higher.`;
      } else if (lvl != null && lvl < lastSlotLevel.value && !showLowerLevels.value) {
        searchHint.value = `${hit.name} is a level ${lvl} power. Tick "Include lower levels" to see it in this slot.`;
      }
    } catch { /* no hint */ }
  }, 450);
});

watch(filteredPowers, list => {
  const f = focusedPower.value;
  if (f && !list.some(p => p.id === f.id)) focusedPower.value = null;
});

/** Format action type for compact display */
function formatAction(action: string | null): string {
  if (!action) return '';
  // The data glues some ("MoveAction", Noxious Step); "No Action" is a phrase of its own.
  if (/^no\s*action$/i.test(action.trim())) return 'No action';
  return action
    .replace(/^(Standard|Move|Minor|Free|Opportunity)Action$/i, '$1')
    .replace(/\s+[Aa]ction$/, '')
    .replace(/^Immediate Interrupt$/i, 'Imm. Interrupt')
    .replace(/^Immediate Reaction$/i, 'Imm. Reaction');
}

// Power replacements from interpreter (level-based upgrades)
const replacements = computed(() => {
  return store.powerReplacements
    // S11 (E5): a swap the character has not reached yet is not on offer
    // (the replace node's Level attr gates it; the interpreter already skips
    // nodes above the character's level, this keeps the read honest).
    .filter(r => r.level === undefined || r.level <= store.level)
    .map(r => {
      // Parse powerswap: "$$CLASS,daily,29" → { usage: 'Daily', maxLevel: 29 }
      const parts = r.powerswap.split(',');
      const rawUsage = parts[1] ? parts[1].trim() : '';
      const usage = /at.?will/i.test(rawUsage) ? 'At-Will' : rawUsage.charAt(0).toUpperCase() + rawUsage.slice(1);
      const maxLevel = parts[2] ? parseInt(parts[2], 10) : store.level;
      return { ...r, usage, maxLevel };
    });
});

/** The highest swap on offer for a usage (a psion at 30 has five at-will
 *  offers; the first in data order was 7). */
function getReplacementForUsage(usage: string) {
  let best: (typeof replacements.value)[number] | undefined;
  for (const r of replacements.value) {
    if (r.usage.toLowerCase() !== usage.toLowerCase()) continue;
    if (!best || r.maxLevel > best.maxLevel) best = r;
  }
  return best;
}

// Auto-toggle "include lower levels" ON when the active usage tab has a power
// replacement available for the character's current level (Bug #6 / Bug #1 — at
// L13/17/23/27 Encounter and L15/19/25/29 Daily, the picker would otherwise show
// zero powers because the slot's exact level has no new powers — only swap
// candidates from earlier levels qualify).
// Utility defaults ON always: a utility slot legally takes any class utility
// of the slot's level OR LOWER (PHB/RC), so the exact-level default was hiding
// legal picks (and dropping them from imported characters' pickers).
watch(
  [activeUsage, () => store.level, replacements],
  () => {
    showLowerLevels.value = activeUsage.value === 'Utility'
      || !!getReplacementForUsage(activeUsage.value);
  },
  { immediate: true },
);

// Currently previewing power (for highlight)
const previewingId = ref<string | null>(null);

function previewPower(power: PowerItem) {
  previewingId.value = power.id;
  emit('preview', power.id, power.name);
}

function selectPower(power: PowerItem) {
  const usage = activeUsage.value;
  const key = slotKey(usage, activeSlotIndex.value);

  // Unknown coverage must never permit a pick or report a false class quota.
  if (isHybrid.value && grantedPowerState.value !== 'ready') {
    toast.error(grantedPowerState.value === 'loading'
      ? 'Loading granted powers. Please try again shortly.'
      : 'Could not load granted powers. Retry before choosing a power.');
    return;
  }

  // Hybrid at-will rule: block a pick that would make "one at-will from each
  // parent class" impossible to satisfy with the slots that remain. The
  // Customize-panel pairing override downgrades the block to an advisory.
  if (isHybrid.value && usage === 'At-Will') {
    const gap = hybridAtWillGap();
    if (gap) {
      const pickClass = hybridHalfOf(power.className);
      const missingAfter = gap.missing.filter(c => c !== pickClass);
      const slotsLeftAfter = gap.slotsLeft - 1;
      if (missingAfter.length > slotsLeftAfter) {
        if (store.hybridPairingOverride) {
          toast.info(`Hybrid rule (PHB3 p.135): one at-will should come from ${missingAfter.map(titleCase).join(' or ')}. Kept anyway (pairing override active).`);
        } else {
          toast.error(`Hybrid characters must take at least one at-will from each class — this slot needs to come from ${missingAfter.map(titleCase).join(' or ')}.`);
          return;
        }
      }
    }
  }

  // PHB3 p.135 pairing rule for the OTHER categories (encounter/daily/
  // utility): "if you have at least two powers in the same category, at
  // least one of those powers must come from each of your hybrid classes."
  // Blocks like the at-will rule, but only the pick that makes pairing
  // impossible (open slots in the category can still fix it, so same-class
  // picks pass while empties remain; skill/racial utilities are neutral —
  // only parent-class picks count; a single slot never binds — 
  // MPqn8OHKuN83OkxZoGz9). Pairing override downgrades to advisory.
  // 0.8.330 (0Ru6bJMHrWT2V6kXvZvi): the reading moved to
  // utils/hybridPowerPairing.ts so the picker LIST hides what this refuses
  // (filteredPowers) — the level-3 encounter picker offered both classes.
  if (isHybrid.value && usage !== 'At-Will') {
    const verdict = pairingVerdictFor(usage, activeSlotIndex.value);
    if (pairingRefuses(verdict, hybridHalfOf(power.className))) {
      if (store.hybridPairingOverride) {
        toast.info(`Hybrid rule (PHB3 p.135): with two or more ${usage.toLowerCase()} powers, at least one should come from each of your classes — these are all ${titleCase(verdict.blockedHalf ?? '')}. Kept anyway (pairing override active).`);
      } else {
        toast.error(`Hybrid characters need at least one ${usage.toLowerCase()} power from each class — this slot needs to come from ${titleCase(verdict.requiredHalf ?? '')}.`);
        return;
      }
    }
  }

  store.setSelectedPower(key, { id: power.id, internalId: power.internalId, name: power.name, className: power.className ?? undefined });

  // Preview the selected power — desktop right pane only.
  // Mobile/tablet use the info (i) button to open the drawer explicitly.
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    previewPower(power);
  }
  // Commit returns to the slot canvas so the choice lands visibly on its
  // card — the canvas is the step's home view.
  closePicker();
}

// Existing-power selects (Quickened Spellcasting's "choose an arcane
// at-will attack power that you KNOW", existing="true" in data): a
// chooser over the character's current powers, never a new pick slot
// (follow-up). Choice key avoids the 'Power:' prefix so the
// grantedIds registration can't swallow an owned power. Value is the
// power's UUID — resolveChoice skips bundle-loading for non-ID values.
const existingPowerSelects = computed(() =>
  ((store.pendingSelections ?? []) as Array<{ selectionType: string; existing?: boolean; category?: string; sourceEntryId: string; sourceEntryName: string }>)
    .filter(s => s.selectionType === 'Power' && s.existing && !!s.category));

// The one answer key every reader shares (store.existingPowerChoice) — this
// section used to write "Existing Power:<source>", which only it read back:
// Rattling Exploit stayed "remaining" and never added its keyword (0.8.326).
function existingChoiceKey(sel: { sourceEntryId: string }): string {
  return `Power:${sel.sourceEntryId}`;
}
/**
 * 0.8.354: the powers the rule allows, read whole (utils/existingPowerOptions.ts). This list used to read only "at-will /
 * encounter / daily" off the rule and offer the SLOT of that name — for Lorekeeper's Revelation ("Utility,Daily Usage")
 * every daily attack and no utility, so the right answer was not there; a keyword ("daily,ARCANE"), a class or a list of
 * power ids (Warlord's Chains) was not read at all, and a power the class grants (never in a slot) was never offered.
 * Picks keep their uuid as the option value (what this picker has always saved); a granted power its internal id (what
 * the inline picker saves) — store.existingPowerChoice reads either.
 */
function existingCandidates(sel: { category?: string; sourceEntryId: string }): Array<{ id: string; name: string }> {
  const picks = Object.entries(store.selectedPowerMap) as Array<[string, { id: string; internalId?: string | null; name: string }]>;
  const candidates = existingPowerCandidates({ selected: picks.map(([, p]) => p), grantedIds: store.grantedIds, nameMap: store.nameMap });
  const rule = parseExistingPowerCategory(sel.category);
  if (ruleNeedsFacts(rule)) ensureExistingPowerFacts(candidates.map(c => c.id));
  // A pick's slot already says its usage and kind; the lookup adds class and keywords when it lands.
  const facts: Record<string, ExistingPowerFacts> = {};
  for (const [slot, p] of picks) if (p.internalId) facts[p.internalId] = factsFromSlotKey(slot);
  for (const c of candidates) { const known = existingPowerFacts.value[c.id]; if (known) facts[c.id] = { ...facts[c.id], ...known }; }
  const saved = store.existingPowerChoice(sel.sourceEntryId) ?? null;
  const savedInternal = saved ? picks.find(([, p]) => p.id === saved)?.[1].internalId ?? saved : null;
  const uuidOf = new Map(picks.filter(([, p]) => !!p.internalId).map(([, p]) => [p.internalId as string, p.id]));
  return filterExistingPowersByRule(candidates, rule, facts, savedInternal).map(c => ({ id: uuidOf.get(c.id) ?? c.id, name: c.name }));
}
/** The saved answer as this picker's option value (a pick's uuid). The Feats
 *  step's inline picker saves the power's internal id for the same key. */
function existingSelectedValue(sel: { sourceEntryId: string }): string {
  const v = store.existingPowerChoice(sel.sourceEntryId);
  if (!v) return '';
  const hit = Object.values(store.selectedPowerMap).find(p => p.id === v || p.internalId === v);
  return hit?.id ?? v;
}
function onExistingChoice(sel: { sourceEntryId: string }, e: Event): void {
  const v = (e.target as HTMLSelectElement).value;
  if (v) void store.resolveChoice(existingChoiceKey(sel), v);
}

/** Picks whose slot index exceeds the live slot count for a usage. */
function overflowPicks(usage: string): Array<{ key: string; name: string }> {
  const liveCount = (slotsByUsage.value[usage] ?? []).length;
  const out: Array<{ key: string; name: string }> = [];
  for (const [key, p] of Object.entries(store.selectedPowerMap)) {
    const i = key.lastIndexOf(':');
    if (key.slice(0, i) !== usage) continue;
    const idx = Number(key.slice(i + 1));
    if (Number.isFinite(idx) && idx >= liveCount) out.push({ key, name: p.name });
  }
  return out;
}

function clearSlot(usage: string, index: number) {
  store.setSelectedPower(slotKey(usage, index), null);
  activeSlotIndex.value = index;
}

function deselectPower(power: PowerItem) {
  const usage = activeUsage.value;
  const map = store.selectedPowerMap;
  // Find the slot that has this power and clear it
  for (const [key, p] of Object.entries(map)) {
    if (p.id === power.id) {
      store.setSelectedPower(key, null);
      return;
    }
  }
}

function togglePower(power: PowerItem) {
  if (isSelected(power)) {
    deselectPower(power);
  } else {
    selectPower(power);
  }
}

function isSelected(power: PowerItem): boolean {
  const usage = activeUsage.value;
  const map = store.selectedPowerMap;
  return Object.entries(map).some(
    ([k, p]) => k.startsWith(`${usage}:`) && p.id === power.id
  );
}

function getSlotCount(usage: string): number {
  return slotsByUsage.value[usage]?.length || 0;
}

function getFilledCount(usage: string): number {
  const slots = slotsByUsage.value[usage] || [];
  return slots.filter((_, i) => store.selectedPowerMap[slotKey(usage, i)]).length;
}

/** Wizard-style Spellbook: the data grants TWO daily/utility picks per slot
 *  level (both go in the book; one is prepared per day). Without a note the
 *  doubled slot cards read as a bug. */
const hasSpellbook = computed(() =>
  [...store.grantedNames].some(n => /spellbook/i.test(n))
);

/** Bespoke power picks (Bladespells, Stances, Tricks — pipe-style Power
 *  selects from class features) render HERE with the other power decisions
 *  instead of buried in the Class tab. */
/** 0.8.351 (B-HYB2): the picked powers that ask a Class Feature choice of their own (the poison recipe). */
const pickedPowerChoiceSources = computed((): string[] => {
  const picked = new Set(Object.values(store.selectedPowerMap).map(p => (p?.internalId || p?.id) ?? '').filter(Boolean));
  if (!picked.size) return [];
  return [...new Set(store.pendingSelections
    .filter((s: { selectionType: string; sourceEntryId: string }) => s.selectionType === 'Class Feature' && picked.has(s.sourceEntryId))
    .map((s: { sourceEntryId: string }) => s.sourceEntryId))];
});

const hasBespokePowerPicks = computed(() =>
  store.pendingSelections.some((s: any) =>
    s.selectionType === 'Power' && !!s.category &&
    !/,(ID_INTERNAL_CATEGORY_)?(AT-?WILL|ENCOUNTER|DAILY|UTILITY)\b/i.test(s.category)));

/** Bladesinger-style usage quirk: the engine now applies select-scoped
 *  "Power Usage" modifies, so these slots arrive with their EFFECTIVE
 *  usage (Daily) and a pickUsage naming the list they pick from
 *  (Encounter). Display helpers only need to spot pickUsage slots to
 *  show the explanatory note and search placeholder. */
function slotDisplayUsage(_slot: { name?: string }, usage: string): string {
  return usage;
}

function groupDisplayUsage(usage: string): string {
  return usage;
}

function isSpellbookDailyGroup(usage: string): boolean {
  const slots = slotsByUsage.value[usage] ?? [];
  return slots.length > 0 && slots.every(s => {
    const pu = (s as any).pickUsage;
    return typeof pu === 'string' && pu !== usage;
  });
}

/** Granted powers (class features, racial powers, …) for the no-slots
 *  view — essentials users had no way to READ their at-wills here.
 *  Universal basics every character has are noise, not information. */
const UNIVERSAL_POWERS = new Set([
  'Melee Basic Attack', 'Ranged Basic Attack', 'Bull Rush Attack',
  'Grab Attack', 'Opportunity Attack', 'Second Wind',
  // Power-source scaffolding entries carry _POWER_ ids but aren't powers.
  'Arcane', 'Divine', 'Martial', 'Primal', 'Psionic', 'Shadow', 'Elemental',
]);
// 0.8.342: a homebrew power a homebrew theme or feature grants is typed (Power) by its grant node and named
// by its pack — the id test alone never saw it.
const grantedPowerTypes = computed(() => grantTypesById(store.context?.appliedEntries));
const grantedPowerChips = computed(() =>
  [...store.grantedIds]
    .filter(id => /_POWER_/.test(id) || (id.startsWith('homebrew:') && grantedPowerTypes.value.get(id)?.has('power') === true))
    .map(id => ({ id, name: store.nameMap[id]
      ?? (id.startsWith('homebrew:') ? getCachedHomebrewEntries([id]).find(e => e.internalId === id)?.name : undefined)
      ?? id }))
    .filter(p => p.name !== p.id && !UNIVERSAL_POWERS.has(p.name))
    .sort((a, b) => a.name.localeCompare(b.name))
);

async function previewGrantedPower(p: { id: string; name: string }) {
  // A homebrew power previews by its own id (the detail drawer reads packs); the server has never heard of it.
  if (p.id.startsWith('homebrew:')) { emit('preview', p.id, p.name); return; }
  try {
    const url = BASE
      ? `${BASE}/api/interpreter/resolve-id/${encodeURIComponent(p.id)}`
      : `/api/interpreter/resolve-id/${encodeURIComponent(p.id)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.id) emit('preview', data.id, p.name);
    }
  } catch { /* ignore */ }
}

/** Plain-language gloss per usage — shown next to the section title. */
const USAGE_GLOSS: Record<string, string> = {
  'At-Will': 'use every turn',
  'Encounter': 'once per fight',
  'Daily': 'once per day',
  'Utility': 'helpful non-attacks',
};

const usageColors: Record<string, string> = {
  'At-Will': 'var(--power-at-will)',
  'Encounter': 'var(--power-encounter)',
  'Daily': 'var(--power-daily)',
  'Utility': 'var(--accent-blue)',
};

onMounted(() => {
  if (orderedUsages.value.length > 0) {
    activeUsage.value = orderedUsages.value[0];
    loadPowers(orderedUsages.value[0]);
  }
  window.addEventListener('h4e:powers-goto-usage', onGotoUsage);
});
onUnmounted(() => window.removeEventListener('h4e:powers-goto-usage', onGotoUsage));

/** Summary sidebar "Power Slots" bookmark: land on this usage's group.
 *  Leaves picking mode first so the home view is visible. */
function onGotoUsage(e: Event): void {
  const usage = String((e as CustomEvent).detail ?? '');
  if (!usage) return;
  pickingSlot.value = null;
  void nextTick(() => {
    document.getElementById(`builder-usage-${usage}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

watch(() => store.className, () => {
  if (orderedUsages.value.length > 0) {
    loadPowers(activeUsage.value);
  }
});

// Re-merge when the homebrew bridge finishes loading AFTER this step
// mounted (cold load straight into the builder — a user's missing
// homebrew race, same family for powers).
watch(homebrewLoadVersion, () => {
  if (orderedUsages.value.length > 0) loadPowers(activeUsage.value);
});
</script>

<template>
  <div class="powers-step" :class="{ picking: !!pickingSlot }" :style="{ '--usage-color': usageColors[activeUsage] || 'var(--accent-gold)' }">
    <!-- 0.8.362 (8eih2tH0): a swap feat trading a power the class GRANTS (a vampire's attacks). -->
    <GrantedPowerSwaps v-if="!pickingSlot" @preview="(id, name) => emit('preview', id, name)" />
    <!-- No power slots -->
    <div v-if="orderedUsages.length === 0" class="no-powers">
      <p v-if="!store.className">Select a class first</p>
      <p v-else-if="store.isEssentials">
        {{ store.className }} is an Essentials class — at-will attack powers are granted as class features.
        <span v-if="store.powerSlots.length === 0">No selectable power slots at this level.</span>
      </p>
      <p v-else>No power slots available at level {{ store.level }}.</p>
      <!-- Bespoke power picks (Stances, Tricks, Bladespells) — power
           decisions belong on the Powers tab. -->
      <div v-if="hasBespokePowerPicks" class="feature-power-picks">
        <h4 class="fpp-title">Power choices from your class features</h4>
        <InlineChoices
          :selection-types="['Power', 'Class Feature']"
          source-bundle="class"
          power-selects-mode="only"
          @preview="(id, name) => emit('preview', id, name)"
        />
      </div>
      <!-- The powers the class DID grant — pick-blind was the complaint
           (Discord 2026-07-24): the tab said "granted as class
           features" but never showed them. Tap a chip to read the card. -->
      <div v-if="grantedPowerChips.length" class="granted-powers">
        <h4 class="gp-title">Your granted powers</h4>
        <div class="gp-chips">
          <button
            v-for="p in grantedPowerChips"
            :key="p.id"
            class="gp-chip"
            @click="previewGrantedPower(p)"
          >{{ p.name }}</button>
        </div>
        <p class="gp-hint">Granted automatically by your class, race, and features — tap one to read it.</p>
      </div>
    </div>

    <!-- ── HOME VIEW: your powers as 4e slot cards ─────────────────────
         The step is about YOUR character's loadout; picking happens in a
         focused in-page mode (below) with the preview pane fully usable. -->
    <template v-else-if="!pickingSlot">
      <div class="usage-groups">
        <section
          v-for="usage in orderedUsages"
          :key="usage"
          :id="`builder-usage-${usage}`"
          class="usage-group"
          :style="{ '--usage-color': usageColors[groupDisplayUsage(usage)] || usageColors[usage] || 'var(--accent-gold)' }"
        >
          <header class="usage-group-head">
            <h3 class="usage-group-title">{{ groupDisplayUsage(usage) }}</h3>
            <!-- Three words of gloss: newcomers were never told what the
                 usage words MEAN (persona audit). -->
            <span v-if="USAGE_GLOSS[groupDisplayUsage(usage)]" class="usage-gloss">{{ USAGE_GLOSS[groupDisplayUsage(usage)] }}</span>
            <span class="usage-group-count">{{ getFilledCount(usage) }} / {{ getSlotCount(usage) }}</span>
            <span v-if="getReplacementForUsage(usage)" class="replace-badge" title="A higher-level replacement is available — open a filled slot to swap">↑ swap available</span>
          </header>
          <p
            v-if="isSpellbookDailyGroup(usage)"
            class="spellbook-note"
          >Spellbook: these are wizard encounter spells prepared from your spellbook — each is usable once per day.</p>
          <p
            v-else-if="hasSpellbook && (usage === 'Daily' || usage === 'Utility')"
            class="spellbook-note"
          >Spellbook: you learn two spells per level — fill every slot. You prepare one of each pair per day.</p>
          <!-- The swap MENU is this group's own slot picker — nothing on the
               feat itself says so, and a user went looking for one there
               ("the adept power feat doesn't have a menu that lets you
               trade out a daily"). Say it where the trade happens. -->
          <p
            v-if="store.multiclassClassName && store.multiclassSwapUsages.has(usage.toLowerCase())"
            class="spellbook-note"
            data-testid="mc-swap-note"
          ><template v-if="hybridSwapClosed[usage]?.all">Multiclass power swap: no slot here can take a {{ store.multiclassClassName }} {{ groupDisplayUsage(usage).toLowerCase() }} power. The hybrid rule (PHB3 p.135) keeps at least one {{ groupDisplayUsage(usage).toLowerCase() }} power from each of your classes, and each one here is the only one of its class<template v-if="usage === 'At-Will'"> (a third at-will, such as a human's bonus at-will, could be swapped)</template>.</template><template v-else>Multiclass power swap: open any slot here (Change on a filled one) — {{ store.multiclassClassName }} {{ groupDisplayUsage(usage).toLowerCase() }} powers are in its list, and picking one trades the slot's power away. The swap feat trades one power<template v-if="swapHeldElsewhere(usage)">; {{ swapHeldElsewhere(usage) }} holds it, so only that slot lists {{ store.multiclassClassName }} powers until it is changed back</template>.<template v-if="hybridSwapClosed[usage]?.names.length"> Not {{ hybridSwapClosed[usage].names.join(' or ') }}: the hybrid rule (PHB3 p.135) keeps at least one {{ groupDisplayUsage(usage).toLowerCase() }} power from each of your classes, and {{ hybridSwapClosed[usage].names.length === 1 ? 'it is' : 'each is' }} the only one of its class.</template></template></p>
          <!-- A saved build from before the one-power limit: said, not changed. -->
          <p
            v-for="o in swapOverflows.filter(x => x.usage === usage.toLowerCase())"
            :key="`swap-over-${o.usage}`"
            class="spellbook-note swap-overflow"
            data-testid="swap-overflow"
          >This build holds {{ o.names.length }} {{ store.multiclassClassName }} {{ groupDisplayUsage(usage).toLowerCase() }} powers ({{ o.names.join(', ') }}); its swap {{ o.allowed === 1 ? 'feat trades one power' : `feats trade ${o.allowed}` }}. Change the extra one back to a power of your own class.</p>
          <!-- Display order sorts by level (class slot + its spellbook twin
               pair up); every handler uses the slot's CANONICAL index —
               array position is the persistence key and must not move. -->
          <div class="power-slot-grid">
            <div
              v-for="slot in displaySlotsByUsage[usage]"
              :key="slot.canonicalIdx"
              class="power-slot-card"
              :class="{ filled: !!getSelectedPower(usage, slot.canonicalIdx), previewing: isSlotPreviewing(usage, slot.canonicalIdx) }"
              role="button"
              tabindex="0"
              :title="getSelectedPower(usage, slot.canonicalIdx) ? 'View power details' : undefined"
              @click="slotCardClick(usage, slot.canonicalIdx)"
              @keydown.enter.prevent="slotCardClick(usage, slot.canonicalIdx)"
            >
              <div class="psc-band">
                <span>{{ slotDisplayUsage(slot, usage) }}<span v-if="isSpellbookSlot(slot)" class="psc-book" title="A spellbook copy — you know this spell in addition to the slot's pick, and prepare one of the pair per day"><UiGlyph name="book-open" /></span><span v-if="slot.source === 'House Rule'" class="psc-houserule" title="Bonus slot from the Customize panel's house rules">House Rule</span></span>
                <span>Level {{ Math.max(slot.slotLevel, store.slotEffectiveLevel(usage, slot.canonicalIdx)) }}</span>
              </div>
              <template v-if="getSelectedPower(usage, slot.canonicalIdx)">
                <div class="psc-name">{{ getSelectedPower(usage, slot.canonicalIdx)!.name }}</div>
                <div class="psc-actions">
                  <button class="psc-change" @click.stop="openPicker(usage, slot.canonicalIdx)" :aria-label="`Change ${getSelectedPower(usage, slot.canonicalIdx)!.name}`">Change</button>
                  <button class="psc-clear" @click.stop="clearSlot(usage, slot.canonicalIdx)" :aria-label="`Remove ${getSelectedPower(usage, slot.canonicalIdx)!.name}`">Remove</button>
                </div>
              </template>
              <template v-else>
                <div class="psc-empty">
                  <span class="psc-plus">+</span>
                  <span class="psc-empty-label">Choose a power</span>
                  <span v-if="slotFilterLabel(slot)" class="psc-filter">{{ slotFilterLabel(slot) }}</span>
                </div>
              </template>
            </div>
          </div>

          <!-- Picks beyond today's slot layout (old saves, class churn —
               Sariel's third at-will). Never silently dropped: shown here
               with a remove, so the character stays editable (free-edit
               philosophy; a user's "missing powers" were these). -->
          <div v-if="overflowPicks(usage).length" class="overflow-picks">
            <span class="overflow-label">Extra picks beyond your {{ usage.toLowerCase() }} slots — remove or keep:</span>
            <span v-for="o in overflowPicks(usage)" :key="o.key" class="overflow-chip">
              {{ o.name }}
              <button class="overflow-x" :aria-label="`Remove ${o.name}`" @click="store.setSelectedPower(o.key, null)">✕</button>
            </span>
          </div>
        </section>

        <!-- Choices made over powers you already know (Quickened
             Spellcasting picks WHICH at-will gets the minor-action mode). -->
        <section v-if="existingPowerSelects.length" class="usage-group feature-power-picks">
          <header class="usage-group-head">
            <h3 class="usage-group-title">Choices on Powers You Know</h3>
          </header>
          <!-- 0.8.354: data-focus-key — a "choices remaining" row for one of these now scrolls to it (it landed at the top). -->
          <div v-for="sel in existingPowerSelects" :key="sel.sourceEntryId" class="existing-pick-row" :data-focus-key="existingChoiceKey(sel)">
            <span class="ep-source">{{ sel.sourceEntryName }}</span>
            <select
              class="ep-select"
              :value="existingSelectedValue(sel)"
              :aria-label="`Choose a power for ${sel.sourceEntryName}`"
              @change="onExistingChoice(sel, $event)"
            >
              <option value="" disabled>Choose a power you know…</option>
              <option v-for="c in existingCandidates(sel)" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
        </section>

        <!-- Bespoke power picks on the canvas too (a Bladesinger has Daily
             slots AND Bladespell picks — both are power decisions). -->
        <section v-if="hasBespokePowerPicks" class="usage-group feature-power-picks">
          <header class="usage-group-head">
            <h3 class="usage-group-title">Feature Power Picks</h3>
          </header>
          <InlineChoices
            :selection-types="['Power', 'Class Feature']"
            source-bundle="class"
            power-selects-mode="only"
            @preview="(id, name) => emit('preview', id, name)"
          />
        </section>

        <!-- 0.8.351 (B-HYB2): a choice a picked power asks for — the poison recipe of a "Hybrid Poison Use N" daily
             (Dragon 400: a hybrid executioner may learn a recipe instead of a daily). It was counted as pending and
             sent to the Class step, where nothing rendered it. -->
        <section v-if="pickedPowerChoiceSources.length" class="usage-group feature-power-picks" data-testid="picked-power-choices">
          <header class="usage-group-head">
            <h3 class="usage-group-title">Choices on your picks</h3>
          </header>
          <InlineChoices
            :selection-types="['Class Feature']"
            :source-ids="pickedPowerChoiceSources"
            power-selects-mode="only"
            @preview="(id, name) => emit('preview', id, name)"
          />
        </section>

        <!-- Granted powers ALWAYS visible on the canvas — a Warpriest has
             Daily slots, so their domain at-wills never hit the empty
             state and were invisible here (round 2). -->
        <section v-if="grantedPowerChips.length" class="usage-group granted-powers granted-powers--canvas">
          <header class="usage-group-head">
            <h3 class="usage-group-title gp-canvas-title">Granted</h3>
            <span class="usage-group-count">{{ grantedPowerChips.length }}</span>
          </header>
          <div class="gp-chips gp-chips--left">
            <button
              v-for="p in grantedPowerChips"
              :key="p.id"
              class="gp-chip"
              @click="previewGrantedPower(p)"
            >{{ p.name }}</button>
          </div>
          <p class="gp-hint gp-hint--left">From your class features, race, and choices — tap one to read it. They're always available; no slot needed.</p>
        </section>

        <!-- House-rule powers: a power the table grants outside the rules
             (a Dark Sun wild talent at creation, a DM's boon). -->
        <section class="usage-group house-rule-powers">
          <header class="usage-group-head">
            <h3 class="usage-group-title">House-rule powers</h3>
            <span v-if="houseRulePowers.length" class="usage-group-count">{{ houseRulePowers.length }}</span>
            <button type="button" class="btn btn--sm hr-add-btn" :aria-expanded="hrOpen" @click="hrOpen = !hrOpen">{{ hrOpen ? 'Done' : '+ Add a power' }}</button>
          </header>
          <div v-if="houseRulePowers.length" class="gp-chips gp-chips--left">
            <span v-for="p in houseRulePowers" :key="p.internalId || p.id" class="gp-chip hr-chip">
              <button type="button" class="hr-chip-name" @click="emit('preview', p.id, p.name)">{{ p.name }}</button>
              <button type="button" class="hr-chip-x" :aria-label="`Remove ${p.name}`" @click="removeHouseRulePower(p.internalId || p.id)">✕</button>
            </span>
          </div>
          <div v-if="hrOpen" class="hr-search">
            <div class="hr-search-row">
              <input v-model="hrQuery" type="search" class="form-input" placeholder="Find any power by name…" aria-label="Find a power to add" @input="onHouseRuleInput" />
              <button type="button" class="btn btn--sm" title="Dark Sun's wild talents — the psionic cantrips any character can have" @click="wildTalents">Wild talents</button>
            </div>
            <p v-if="hrLoading" class="gp-hint gp-hint--left">Searching…</p>
            <ul v-else-if="hrResults.length" class="hr-results">
              <li v-for="r in hrResults" :key="r.internalId">
                <button type="button" class="hr-result" :disabled="houseRulePowers.some(e => (e.internalId || e.id) === r.internalId)" @click="addHouseRulePower(r)">
                  <span class="hr-result-name">{{ r.name }}</span>
                  <span class="hr-result-detail">{{ r.detail }}</span>
                </button>
                <button type="button" class="pick-info-btn" :aria-label="`View ${r.name}`" @click="emit('preview', r.id, r.name)">ⓘ</button>
              </li>
            </ul>
            <p v-else-if="hrQuery.trim().length >= 2" class="gp-hint gp-hint--left">No power by that name.</p>
          </div>
          <p class="gp-hint gp-hint--left">
            Your table's extra powers — they sit outside every slot and class rule and show on the sheet like granted
            ones. For a power of your own, write it in Homebrew, then find it here by name.
          </p>
        </section>
      </div>
    </template>

    <!-- ── PICKING MODE: focused chooser for ONE slot ────────────────── -->
    <template v-else>
      <!-- One compact sticky row: Back + search (context lives in the
           placeholder) + level toggle. The old title row spent ~60px of
           the scarcest resource, vertical room. -->
      <div class="picking-head">
        <button class="btn btn--sm" @click="closePicker" aria-label="Back to your powers">← Back</button>
        <input
          id="power-search" name="power-search"
          v-model="powerSearch"
          type="text"
          :placeholder="searchPlaceholder"
          class="power-search"
          aria-label="Filter powers"
          :title="SEARCH_SYNTAX_HINT"
        />
        <label v-if="activeUsage !== 'At-Will'" class="level-filter-toggle">
          <input type="checkbox" v-model="showLowerLevels" />
          Include lower levels
        </label>
      </div>

      <p v-if="searchHint" class="change-note" data-testid="power-search-hint">{{ searchHint }}</p>

      <!-- Change: say what is being replaced (0.8.330,
           OoTuxAbUf9gqH1Zct7lo) — the card itself leads the list when the
           list carries it. -->
      <div v-if="currentSlotPick" class="change-note" data-testid="change-note">
        Changing <strong>{{ currentSlotPick.name }}</strong> — it stays in this slot unless you take another power.
      </div>

      <!-- Hybrid at-will restriction notice -->
      <div v-if="isHybrid && grantedPowerState !== 'ready'" role="status" class="hybrid-rule-note">
        <span v-if="grantedPowerState === 'loading'">Loading granted powers before checking hybrid choices…</span>
        <template v-else>Could not load granted powers.
          <button type="button" @click="grantedPowerRetry++">Retry</button>
        </template>
      </div>
      <div v-if="activeSlotRequiredClasses" class="hybrid-rule-note">
        Hybrid rule: one at-will from each class — this slot must come from
        <strong>{{ activeSlotRequiredClasses.map(titleCase).join(' or ') }}</strong><template
          v-if="activeSlotSwapClosed">, so it cannot take a {{ store.multiclassClassName }} power for your multiclass swap</template>.
      </div>
      <div v-if="activeSlotPairing" class="hybrid-rule-note" data-testid="hybrid-pairing-note">
        Hybrid rule (PHB3): with two or more {{ activeUsage.toLowerCase() }} powers, at least one must come from
        each of your classes. The class powers you already have here are all
        {{ titleCase(activeSlotPairing.blockedHalf ?? '') }}, so this slot lists
        <strong>{{ titleCase(activeSlotPairing.requiredHalf ?? '') }}</strong> powers<template
          v-if="activeUsage === 'Utility' && !activeSlotPairing.blocksNonHalf"> (and skill or racial powers)</template><template
          v-if="activeSlotSwapClosed">, and no {{ store.multiclassClassName }} power for your multiclass swap</template>.
      </div>

      <!-- Slot keyword restriction notice (Druid beast-form at-wills) -->
      <div v-if="activeSlotKeywordFilters" class="hybrid-rule-note">
        This slot only takes
        <strong>{{ activeSlotKeywordFilters.map(f => (f.negate ? 'non-' : '') + titleCase(f.keyword)).join(', ') }}</strong>
        powers — the list below is filtered to match.
      </div>

      <!-- Sources-filter transparency (a user's "empty" hybrid assassin) -->
      <div v-if="!loadingPowers && hiddenBySources > 0" class="sources-hint">
        {{ hiddenBySources }} power{{ hiddenBySources === 1 ? '' : 's' }} hidden by your Sources filter — adjust it from the header if something you expect is missing.
      </div>
      <div v-if="!loadingPowers && hiddenByPrereqs > 0" class="sources-hint">
        {{ hiddenByPrereqs }} power{{ hiddenByPrereqs === 1 ? '' : 's' }} hidden — this character doesn't meet their prerequisites (race, class, or trained skills).
      </div>

      <!-- View: full cards or a scannable list. "showing the entire
           cards should be an option rather than mandatory. It should also
           list an option to just show on utilities usage." -->
      <div v-if="!loadingPowers" class="pv-toolbar">
        <div class="pv-switch" role="group" aria-label="Power list view">
          <button
            type="button" class="pv-chip" :class="{ active: prefs.powerPickerView === 'cards' }"
            @click="prefs.powerPickerView = 'cards'"
          >Cards</button>
          <button
            type="button" class="pv-chip" :class="{ active: prefs.powerPickerView === 'compact' }"
            @click="prefs.powerPickerView = 'compact'"
          >Compact list</button>
        </div>
        <label v-if="prefs.powerPickerView === 'compact'" class="pv-util"
          title="Utility powers keep their full card while attacks stay as rows">
          <input type="checkbox" v-model="prefs.powerPickerCardsForUtility" />
          <span>Cards for utilities</span>
        </label>
      </div>

      <!-- Power list -->
      <div v-if="loadingPowers" class="loading-state">
        <div class="loading-spinner" />
      </div>

      <!-- 0.8.342: say why a homebrew class's slot is empty instead of showing a blank list. -->
      <p v-else-if="homebrewClassHasNoPowers" class="no-powers" data-testid="homebrew-no-powers">
        No powers for {{ store.className }} fit this slot yet. A homebrew power is listed here when its Class field
        names the class ("{{ store.className }}") and its usage and level fit the slot. A class started from an
        official one uses that class's power list.
      </p>
      <!-- Candidates as FULL 4e power cards. TAP A CARD to choose it — the
           chosen card (only that one) grows its own gold Take (the maintainer's
           flow, 2026-07-24). No buttons on the other cards: the card itself
           is the whole tap target. -->
      <div v-else class="power-card-grid" v-search-highlight="powerSearch">
        <!-- The grid item holds two siblings: the card (the tap target,
             role="button") and, on the chosen card only, its Take — never a
             button inside a role="button", which screen readers flatten. -->
        <div
          v-for="power in filteredPowers"
          :key="power.id"
          class="pmc-shell"
          :class="{ focused: focusedPower?.id === power.id, current: isCurrentPick(power) }"
        >
        <!-- Change: the power this slot holds now (0.8.330, OoTuxAbUf9gqH1Zct7lo). -->
        <span v-if="isCurrentPick(power)" class="pmc-current-flag" data-testid="current-pick-flag">✓ Current pick</span>
        <div
          class="pmc-hit"
          role="button"
          tabindex="0"
          :aria-label="power.name"
          :aria-pressed="focusedPower?.id === power.id"
          @click="focusPower(power)"
          @keydown.enter.prevent.stop="focusedPower?.id === power.id ? commitFocused() : focusPower(power)"
          @keydown.space.prevent="focusPower(power)"
        >
          <span v-if="isHybrid && power.className" class="power-class-badge pmc-badge-float">{{ power.className }}</span>
          <span
            v-else-if="activeUsage === 'Utility' && isSkillPower(power)"
            class="power-class-badge pmc-badge-float"
            :title="`Skill power — takes a class utility slot (trained in ${power.className})`"
          >{{ power.className }}</span>
          <!-- Compact row: the same power as one scannable line, with the
               full card on request. One row model per power (a <template>
               v-for over a single-item list is Vue's local-variable idiom) —
               the first cut called powerRowModel nine times per row. -->
          <template v-if="!rendersCard(power)">
            <div v-for="row in [rowOf(power)]" :key="power.id" class="pv-row">
              <div class="pv-row-head">
                <span class="pv-row-name">{{ row.name }}</span>
                <span v-if="row.level" class="pv-row-lvl">{{ row.level }}</span>
                <span v-if="row.usage" class="pv-row-usage">{{ row.usage }}</span>
                <button
                  type="button" class="pv-row-expand"
                  :aria-label="`Show the full card for ${power.name}`"
                  @click.stop="expandedRow = expandedRow === power.id ? null : power.id"
                >Card</button>
              </div>
              <div class="pv-row-meta">
                <span v-if="row.action">{{ row.action }}</span>
                <span v-if="row.range">· {{ row.range }}</span>
                <span v-if="row.keywords" class="pv-row-kw">· {{ row.keywords }}</span>
              </div>
              <div v-if="row.line" class="pv-row-line">
                <b v-if="row.lineLabel">{{ row.lineLabel }}:</b> {{ row.line }}
              </div>
            </div>
          </template>
          <PowerCardV3 v-else-if="hasCardBody(power)" :power="cardData(power)" />
          <div v-else class="power-mini-card">
            <div class="pmc-band">
              <span class="pmc-name" :title="power.name">{{ power.name }}</span>
              <span class="pmc-lvl" v-if="power.level != null">Lvl {{ power.level }}</span>
            </div>
            <div class="pmc-body">
              <div class="pmc-line">
                <b v-if="power.actionType">{{ formatAction(power.actionType) }}</b>
                <span v-if="power.fullAttackType || power.attackType"> · {{ power.fullAttackType || power.attackType }}</span>
              </div>
              <div class="pmc-keywords" v-if="power.keywords.length > 0">{{ power.keywords.join(', ') }}</div>
              <div class="pmc-desc" v-if="power.shortDescription">{{ power.shortDescription }}</div>
            </div>
          </div>
        </div>
          <!-- The chosen card's Take, on the card the player tapped. The old
               commit was ONE bar pinned to the bottom of the screen: on a
               phone it lay over whatever card text sat there, far from the
               tap (the maintainer on Android). Sticky inside this card's
               grid item, so a card taller than the screen keeps its Take in
               view without covering any other card. Enter/Space stop here, so
               the button alone acts on them (not the picker's window-level
               Enter handler). -->
          <button
            v-if="focusedPower?.id === power.id"
            type="button" class="pmc-take"
            @click.stop="commitFocused"
            @keydown.enter.stop
            @keydown.space.stop
          >{{ isCurrentPick(power) ? `Keep ${power.name}` : `Take ${power.name}` }}</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.powers-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  position: relative; /* positioning context for the bottom fade */
}
/* Picking mode owns the viewport (in practice .step-content still does the
 * scrolling — see .power-card-grid). The HOME view deliberately does NOT
 * size itself — natural height means the
 * step area is the only scroll context, so the page title scrolls away
 * normally instead of the scroll-chaining weirdness (title stuck until
 * the inner list bottomed out). */
.powers-step.picking { height: 100%; }

.no-powers {
  padding: var(--space-8);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.granted-powers {
  margin-top: var(--space-5);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}
.gp-title {
  margin: 0 0 var(--space-3);
  font-family: var(--font-display);
  font-size: var(--text-lg);
  color: var(--text-primary);
}
.gp-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2);
}
/* House-rule powers (0.8.326) */
.house-rule-powers .usage-group-head { align-items: center; }
.hr-add-btn { margin-left: auto; }
.hr-chip { display: inline-flex; align-items: center; gap: 4px; padding-right: var(--space-1); }
.hr-chip-name { background: none; border: none; color: inherit; font: inherit; cursor: pointer; padding: 0; }
.hr-chip-x { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-xs); padding: 2px 4px; }
.hr-chip-x:hover { color: var(--accent-red); }
.hr-search { display: flex; flex-direction: column; gap: var(--space-2); margin: var(--space-2) 0; }
.hr-search-row { display: flex; gap: var(--space-2); align-items: center; }
.hr-search-row .form-input { flex: 1; min-width: 0; }
.hr-results { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 320px; overflow-y: auto; }
.hr-results li { display: flex; align-items: center; gap: var(--space-1); }
.hr-result { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left;
  padding: var(--space-1) var(--space-2); background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); color: var(--text-primary); cursor: pointer; }
.hr-result:hover:not(:disabled) { border-color: var(--accent-gold); }
.hr-result:disabled { opacity: 0.5; cursor: default; }
.hr-result-name { font-size: var(--text-sm); font-weight: 600; }
.hr-result-detail { font-size: var(--text-xs); color: var(--text-muted); }
.gp-chip {
  min-height: 36px;
  padding: var(--space-1) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid color-mix(in srgb, var(--power-at-will) 35%, var(--border-primary));
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.gp-chip:hover { border-color: var(--power-at-will); background: var(--bg-hover); }
@media (pointer: coarse) { .gp-chip { min-height: 42px; } }
.gp-hint {
  margin-top: var(--space-3);
  font-size: var(--text-xs);
  color: var(--text-muted);
}

/* Canvas variant: left-aligned section under the slot groups. */
.feature-power-picks {
  margin-top: var(--space-3);
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-md);
  text-align: left;
}

.fpp-title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
}

.granted-powers--canvas {
  margin-top: 0;
  padding-top: 0;
  border-top: none;
}
.gp-canvas-title { color: var(--text-secondary); }
.gp-chips--left { justify-content: flex-start; }
.gp-hint--left { text-align: left; }

/* ── Slot canvas: your powers as 4e-style cards ───────────── */
.usage-groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.usage-group { scroll-margin-top: 60px; }

.usage-group-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.usage-gloss {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
  white-space: nowrap;
}

.usage-group-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--usage-color, var(--text-primary));
}
.usage-group-count {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--text-muted);
}
.replace-badge {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  font-weight: 700;
  margin-left: auto;
}

.spellbook-note {
  margin: 0 0 var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.power-slot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--space-3);
}

/* The card: usage-colored band on top, exactly like a 4e power card. */
.power-slot-card {
  display: flex;
  flex-direction: column;
  min-height: 118px;
  background: var(--bg-surface);
  border: 1px solid color-mix(in srgb, var(--usage-color, var(--accent-gold)) 30%, var(--border-primary));
  border-radius: var(--border-radius);
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
}
.power-slot-card:hover {
  border-color: var(--usage-color, var(--accent-gold));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
  transform: translateY(-1px);
}
.power-slot-card:focus-visible {
  outline: 2px solid var(--usage-color, var(--accent-gold));
  outline-offset: 2px;
}
/* This slot's power is showing in the preview pane. */
.power-slot-card.previewing {
  border-color: var(--usage-color, var(--accent-gold));
  box-shadow: 0 0 0 1px var(--usage-color, var(--accent-gold));
}

.psc-band {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px var(--space-3);
  background: color-mix(in srgb, var(--usage-color, var(--accent-gold)) 78%, #000);
  color: #fff;
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.power-slot-card:not(.filled) .psc-band {
  background: color-mix(in srgb, var(--usage-color, var(--accent-gold)) 22%, var(--bg-surface));
  color: var(--usage-color, var(--text-secondary));
}
.psc-book { margin-left: 5px; font-size: 0.85em; cursor: help; }
/* Bonus slot from the Customize panel — the sweep caught the promised
 * badge never rendering (the panel copy says slots arrive "marked"). */
.psc-houserule {
  margin-left: 6px; padding: 1px 5px; border-radius: var(--border-radius-sm);
  font-size: 0.72em; letter-spacing: 0.02em;
  border: 1px solid currentColor; opacity: 0.85; cursor: help;
}

.psc-name {
  flex: 1;
  padding: var(--space-3);
  font-weight: 600;
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.35;
}
.psc-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 var(--space-3) var(--space-2);
}
/* Change is a real button now — tapping the card body previews instead. */
.psc-change {
  background: none;
  border: none;
  padding: 4px 6px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
  border-radius: var(--border-radius-sm);
}
.psc-change:hover {
  color: var(--usage-color, var(--accent-gold));
  background: color-mix(in srgb, var(--usage-color, var(--accent-gold)) 12%, transparent);
}
.psc-clear {
  background: none;
  border: none;
  padding: 4px 6px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
  border-radius: var(--border-radius-sm);
}

.overflow-picks {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 8px; padding: 8px 10px;
  border: 1px dashed var(--border-primary, #2a2d35); border-radius: var(--border-radius-md);
}
.overflow-label { font-size: var(--text-xs); color: var(--text-muted, #8b90a0); }
.overflow-chip {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: var(--text-xs); font-weight: 600; color: var(--text-primary, #e6e8ee);
  border: 1px solid var(--border-primary, #2a2d35); border-radius: 999px;
  padding: 2px 4px 2px 10px;
}
.overflow-x {
  background: none; border: none; color: var(--text-muted, #8b90a0);
  cursor: pointer; padding: 2px 6px; border-radius: 999px;
}
.overflow-x:hover { color: var(--accent-red); }

.existing-pick-row { display: flex; align-items: center; gap: 10px; padding: 6px 0; }
.ep-source { font-size: var(--text-sm); font-weight: 600; color: var(--text-secondary); }
.ep-select {
  background: var(--bg-surface, var(--bg-primary)); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm); padding: 5px 8px;
  max-width: 260px;
}
.psc-clear:hover { color: #fff; background: var(--accent-red, #d95b5b); }
/* 0.8.357 (P3): under a thumb these two words were 24px high and 60px apart from nothing — a full row high on a
   touch screen, and wide enough to hit. */
@media (pointer: coarse) {
  .psc-change, .psc-clear { min-height: 40px; min-width: 64px; padding: 4px 10px; font-size: var(--text-sm); }
}

.psc-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: var(--space-3);
  color: var(--text-muted);
}
.psc-plus {
  font-size: var(--text-2xl);
  line-height: 1;
  color: color-mix(in srgb, var(--usage-color, var(--accent-gold)) 70%, var(--text-muted));
}
.psc-empty-label { font-size: var(--text-sm); }
.psc-filter {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--usage-color, var(--accent-gold));
}

/* ── Picking row — one sticky line: Back + search + level toggle. ── */
.picking-head {
  position: sticky;
  top: calc(-1 * var(--space-4));
  z-index: 5;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
  background: var(--bg-primary);
  padding: var(--space-2) 0;
  margin-top: calc(-1 * var(--space-2));
}
/* min-width: 0 — a text input's intrinsic width (~180px) floors flex
 * shrinking, which shoved the "Include lower levels" toggle offscreen on
 * phones. */
.picking-head .power-search { flex: 1; min-width: 0; }
.picking-head .btn { flex-shrink: 0; min-height: 44px; }

.hybrid-rule-note {
  margin: 4px 0 8px;
  padding: 6px 10px;
  border: 1px solid var(--accent, #c4a35a);
  border-radius: var(--border-radius);
  background: color-mix(in srgb, var(--accent, #c4a35a) 10%, transparent);
  color: var(--text-primary, #e8e6e1);
  font-size: var(--text-sm);
}

.power-search {
  flex: 1;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.power-search:focus { border-color: var(--accent-gold); }
.power-search::placeholder { color: var(--text-muted); }

.level-filter-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  cursor: pointer;
}
.level-filter-toggle input { cursor: pointer; }

/* ── Power List ───────────────────────────────────────────── */
/* ── Candidate mini power cards ───────────────────────────── */
.power-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  /* max-content rows: the cards' overflow:hidden zeroes their automatic
   * minimum size, letting auto rows compress to slivers inside this
   * definite-height scroll container. */
  grid-auto-rows: max-content;
  gap: var(--space-4) var(--space-3);
  align-content: start;
  /* start (not stretch): shells must hug their card — stretched shells made
   * the focus ring/hover shadow hang below shorter cards. */
  align-items: start;
  flex: 1;
  /* Not a scroll container: the grid never had a bounded height (the
   * height:100% chain stops at .step-anim's min-height), so .step-content
   * is what scrolls — and an overflow:auto here only trapped the chosen
   * card's sticky Take inside the grid's own box, where it never stuck. */
  overflow: visible;
  /* 4px breathing room on all sides so focus rings at the grid edges
   * don't get clipped; deep bottom padding so the last row can scroll
   * fully clear of the container edge. */
  padding: 4px 4px var(--space-6);
  margin: -4px -4px 0;
}

/* Bottom fade in picking mode: a mid-card cut at the scroll edge reads
 * as "more below" instead of looking clipped against the footer. */
.powers-step.picking::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 26px;
  background: linear-gradient(to bottom, transparent, var(--bg-primary));
  pointer-events: none;
  z-index: 30;
}

/* Shell around each candidate card (the grid item): the card inside it
 * (.pmc-hit) is the WHOLE tap target, the chosen card's Take its sibling.
 * Focused (about to take) = gold ring round both; already taken = green flag. */
.pmc-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: var(--border-radius);
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.15s ease;
}
.pmc-shell:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
}
.pmc-hit {
  display: flex;
  flex-direction: column;
  border-radius: inherit;
}
.pmc-hit:focus-visible {
  outline: 2px solid var(--usage-color, var(--accent-gold));
  outline-offset: 2px;
}
.pmc-shell.focused {
  outline: 3px solid var(--accent-gold);
  outline-offset: 2px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
}
/* Change: the power the slot holds now (0.8.330). A quieter ring than the
 * chosen card's, so it still reads as "what you had" once another card is
 * chosen. */
.pmc-shell.current:not(.focused) {
  outline: 2px dashed color-mix(in srgb, var(--accent-gold) 70%, transparent);
  outline-offset: 2px;
}
.pmc-current-flag {
  align-self: flex-start;
  margin: 0 0 2px 6px;
  padding: 1px 8px;
  border-radius: var(--border-radius-md);
  font-size: var(--text-3xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--accent-ink);
  background: var(--accent-gold);
}
.change-note {
  margin: 4px 0 8px;
  padding: 6px 10px;
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  background: color-mix(in srgb, var(--accent-gold) 8%, transparent);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
/* In-flow above the card, not overhanging it — the old top:-10px absolute
 * badge collided with the row above and slid half-under the sticky search
 * row while scrolling ("class tag floating half between the cards").
 * Costs one small line of height, only on cards that have it. */
.pmc-badge-float {
  align-self: flex-start;
  margin: 0 0 2px 6px;
}

/* The chosen card's own commit: in the card's flow (it takes its own room
 * under the card body, inside the gold ring), sticky to the bottom of the
 * scroll area so a card taller than the screen keeps it in view. Sticky
 * never leaves the card's box — it can't sit over another card. The old
 * viewport-fixed bar/pill covered whatever was at the screen's bottom edge
 * (the next card on a phone, the footer on a desktop). */
.pmc-take {
  position: sticky;
  bottom: calc(var(--space-2) + env(safe-area-inset-bottom, 0px));
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  min-height: 48px;
  margin-top: var(--space-2);
  padding: 0 var(--space-4);
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-size: var(--text-base);
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: filter 0.15s ease;
}
.pmc-take:hover { filter: brightness(1.1); }
.pmc-take:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
@media (max-width: 767px) {
  /* Ported: four usage tabs + badges exceed a phone width; the bar swipes
     instead of clipping the Utility tab. */
  .usage-tabs {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }
  .usage-tabs::-webkit-scrollbar { display: none; }
  .usage-tab { flex: 0 0 auto; padding: var(--space-2); white-space: nowrap; }
}

/* Compact list: rows instead of cards. The grid keeps its columns —
   at one column on a phone the rows stack, at three on a desktop they read
   as a dense index. */
.pv-toolbar { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-2); flex-wrap: wrap; }
.pv-switch { display: inline-flex; gap: 2px; }
.pv-chip {
  background: var(--bg-secondary); color: var(--text-secondary);
  border: 1px solid var(--border-color, #3a3a42); border-radius: var(--border-radius-sm);
  padding: 3px 10px; font-size: var(--text-xs); cursor: pointer;
}
.pv-chip.active { background: var(--bg-active); color: var(--accent-gold); border-color: var(--accent-gold); }
.pv-util { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-xs); color: var(--text-secondary); cursor: pointer; }
.pv-row {
  border: 1px solid var(--border-color, #3a3a42); border-radius: var(--border-radius);
  padding: var(--space-2); background: var(--bg-secondary);
}
.pv-row-head { display: flex; align-items: baseline; gap: var(--space-1); flex-wrap: wrap; }
.pv-row-name { font-weight: 600; color: var(--text-primary); }
.pv-row-lvl, .pv-row-usage { font-size: var(--text-2xs); color: var(--text-muted); }
.pv-row-expand {
  margin-left: auto; background: none; border: 1px solid var(--border-color, #3a3a42);
  border-radius: var(--border-radius-sm); color: var(--accent-gold); font-size: var(--text-2xs);
  padding: 1px 7px; cursor: pointer;
}
.pv-row-meta { display: flex; flex-wrap: wrap; gap: 0 4px; font-size: var(--text-2xs); color: var(--text-muted); margin-top: 2px; }
.pv-row-kw { font-style: italic; }
.pv-row-line { font-size: var(--text-xs); color: var(--text-secondary); margin-top: var(--space-1); }

.power-mini-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid color-mix(in srgb, var(--usage-color, var(--accent-gold)) 30%, var(--border-primary));
  border-radius: var(--border-radius);
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
}
.power-mini-card:hover {
  border-color: var(--usage-color, var(--accent-gold));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
  transform: translateY(-1px);
}
.power-mini-card:focus-visible {
  outline: 2px solid var(--usage-color, var(--accent-gold));
  outline-offset: 2px;
}
.pmc-band {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-2);
  padding: 5px var(--space-3);
  background: color-mix(in srgb, var(--usage-color, var(--accent-gold)) 78%, #000);
  color: #fff;
}
.pmc-name {
  font-weight: 700;
  font-size: var(--text-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pmc-lvl { font-size: var(--text-xs); font-weight: 700; opacity: 0.85; flex-shrink: 0; }

.pmc-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: var(--space-2) var(--space-3);
}
.pmc-line { font-size: var(--text-xs); color: var(--text-secondary); }
.pmc-line b { color: var(--text-primary); font-weight: 600; }
.pmc-keywords {
  font-size: var(--text-xs);
  color: var(--usage-color, var(--accent-gold));
  font-weight: 600;
}
.pmc-desc {
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Bug #8: parent-class badge for hybrid characters */
.power-class-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 1px 6px;
  border-radius: var(--border-radius-md);
  background: rgba(196, 163, 90, 0.15);
  border: 1px solid rgba(196, 163, 90, 0.4);
  color: var(--accent-gold);
  flex-shrink: 0;
}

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

@media (max-width: 767px) {
  .power-card-grid { grid-template-columns: 1fr; }
}

/* Short viewports: the page flows (the shell scrolls, not the step), so
 * the scroll-edge fade goes; the chosen card's sticky Take pins to the
 * shell's bottom edge the same way. */
@media (max-height: 520px) {
  .powers-step.picking { height: auto; }
  .power-card-grid {
    flex: none;
    overflow-y: visible;
    margin: 0;
    padding: 4px;
  }
  .powers-step.picking::after { display: none; }
}

.sources-hint {
  padding: 6px 10px;
  border: 1px dashed rgba(196,163,90,0.5);
  border-radius: var(--border-radius);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  line-height: 1.4;
}
</style>
