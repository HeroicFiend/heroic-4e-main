<script setup lang="ts">
/**
 * Inline choice buttons — renders subclass/feature options as
 * clickable buttons below a selected list item.
 *
 * Single click = select + preview (emit preview event).
 * Handles both pipe-separated options and category-based lookups.
 */
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { categoryLevelCap, withinLevelCap } from '../../utils/assassinPoisons.js';
import { parseLevelMacroCategory, filterLevelMacroOptions } from '../../utils/levelMacroChoice.js';
import { extendThroughChoices, isClassOwnedId } from '../../utils/choiceSourceClosure.js';
import { canSelectHybridClass, type HybridClassOption } from '../../utils/hybridClassChoices.js';
import { getCachedHomebrewEntries, isHomebrewId, getOverlaysForId, overridesRegistryVersion } from '../../utils/homebrewResolve.js';
import { useBuilderHomebrew } from '../../composables/useBuilderHomebrew.js';
// 0.8.338: a homebrew select's options from the user's own packs (see useBuilderHomebrew.homebrewOptionsInCategory).
const { homebrewOptionsInCategory, homebrewHybridClassOptions } = useBuilderHomebrew();
import { overlayAddedOptions, mergeTalentOptions } from '../../utils/hybridTalentOptions.js';
import { existingPowerCandidates, filterExistingPowersByRule, parseExistingPowerCategory, ruleNarrows, ruleNeedsFacts } from '../../utils/existingPowerOptions.js';
import { existingPowerFacts, ensureExistingPowerFacts } from '../../composables/existingPowerFacts.js';
import { filterAlreadyProficient } from '../../utils/proficiencySummary.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../utils/searchQuery.js';
import { grantedPowerOf, isWrapperCandidate, sameNamedPower } from '../../utils/wrapperPreview.js';
import { loadEntryBundle } from '../../api/interpreter.js';
import { weaponCategoryIds, weaponOfProficiency, mergeWeaponProficiencyOptions } from '../../utils/weaponCategoryChoice.js';
import { vSearchHighlight } from '../../composables/searchHighlight.js';
// 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ): the Sources filter reaches a feature choice's options.
import { useBuilderSourceFilter } from '../../composables/useBuilderSourceFilter.js';
import { partitionChoiceOptionsBySources, SOURCE_FILTERED_SELECTION_TYPES } from '../../utils/choiceSourceFilter.js';
import { choiceOptionSourceBook, rememberChoiceOptionSources, ensureChoiceOptionSources } from '../../composables/choiceOptionSources.js';
const { excludedSourceSet, exceptionSets } = useBuilderSourceFilter();

/** Options an AppendNodes overlay adds to a computed Class Feature pick
 *  (Hybrid Talent). Reads the pick's SOURCE entry as the builder actually
 *  loaded it — overlay rules are merged into the bundle at load time — so
 *  the Sources homebrew toggle is honoured without a second gate. */
function overlayOptionsFor(sourceEntryId: string): Array<{ id: string; name: string; homebrew?: boolean }> {
  // Touch the registry version so the picker re-derives when a pack loads
  // or a subscription changes (the registry itself is a plain Map).
  void overridesRegistryVersion.value;
  if (!sourceEntryId || !sourceEntryId.startsWith('ID_')) return [];
  const entry = (store.featBundles as any[]).find(e => e.internalId === sourceEntryId)
    ?? (store.choiceBundles as any[]).find(e => e.internalId === sourceEntryId);
  if (!entry) return [];
  return overlayAddedOptions(
    entry.rules,
    getOverlaysForId(sourceEntryId),
    id => store.nameMap[id] || homebrewOptionName(id),
  );
}

/** Display name for a homebrew pipe-option id (synthetic child entries). */
function homebrewOptionName(id: string): string | null {
  if (!isHomebrewId(id)) return null;
  return getCachedHomebrewEntries([id]).find(e => e.internalId === id)?.name ?? null;
}

const props = defineProps<{
  /** Only show choices from these selection types */
  selectionTypes?: string[];
  /** Skip selections whose category starts with any of these prefixes */
  excludeCategories?: string[];
  /** Only show selections whose sourceEntryId is in this set (or whose source entry is in the given bundle) */
  sourceBundle?: 'theme' | 'background' | 'race' | 'class' | 'feat' | 'paragon' | 'epic';
  /** Level-up wizard: only show selections introduced at this character level
   *  (grantedAtLevel). Undefined = all levels (normal step rendering). */
  onlyLevel?: number;
  /** Bespoke power picks (Bladespells, Stances, Tricks — pipe-style Power
   *  selects) belong on the Powers tab with the other power decisions.
   *  'exclude' hides them here (Class tab); 'only' renders JUST
   *  them (Powers tab). Same keys either way — saves are interchangeable. */
  powerSelectsMode?: 'exclude' | 'only';
  /** 0.8.351 (B-HYB2): only these source entries — the Powers step's "Choices on your picks" (a picked power's own
   *  select: the poison recipe a "Hybrid Poison Use N" pick asks for). Wins over `sourceBundle`. */
  sourceIds?: string[];
}>();

const emit = defineEmits<{
  preview: [entryId: string, entryName: string];
  buildPreview: [name: string, keyAbilities: string, suggested: string];
}>();

const store = useBuilderV3Store();
/** 0.8.342: the id a "$$CLASS" category means. A part-imported class names its own builds, features and power lists by
 *  its ORIGINAL id (Scythe and Shroud's Deathwarden: ID_TIV_CLASS_FH-SS_100_1) — the alias its bundle grants — not the
 *  pack's homebrew id; a class with a parent (an Essentials subclass, a copy of an official class) means the parent. */
function classMacroId(): string | null {
  const id = store.classInternalId;
  const root = id ? store.classBundle.find(e => e.internalId === id) : undefined;
  if (root && String(id).startsWith('homebrew:') && !root.specifics?.['_ParentClass']) {
    const alias = root.rules?.find(r => r.tag === 'grant' && r.attrs?.type === 'Alias')?.attrs?.name;
    if (typeof alias === 'string' && alias) return alias;
  }
  return store.powerQueryClassId || store.classInternalId || null;
}
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// Cache for category-based option lookups
const categoryOptionsCache = ref<Record<string, Array<HybridClassOption>>>({});
const loadingCategories = ref<Set<string>>(new Set());

// Clear dilettante power cache when class changes (so it re-filters correctly)
watch(() => store.className, () => {
  for (const key of Object.keys(categoryOptionsCache.value)) {
    if (key.startsWith('dilettante:')) delete categoryOptionsCache.value[key];
  }
});

interface ChoiceGroup {
  key: string;
  label: string;
  options: Array<{ id: string; name: string; parentName?: string; shortDescription?: string; searchText?: string; homebrew?: boolean; outsideSources?: string; banned?: boolean }>;
  selectedId: string | null;
  optional: boolean;
  loading: boolean;
  /** 0.8.351 (T-CORE): options the Sources filter is hiding from this choice right now ("Show them" lists them). */
  hiddenBySources?: number;
  /** 0.8.351 (T-CORE): every option is from a book the Sources filter leaves out, so all of them are listed. */
  allOutsideSources?: boolean;
  /** 0.8.351 (T-CORE): the options are the character's own (a power you know) — never narrowed by the Sources filter. */
  noSourceFilter?: boolean;
  /** 0.8.353 (T-CORE2): the options before the Sources filter narrowed them. A select's default is looked up here: the
   *  filter now reaches languages and skills too, and a default is the rules' answer, so a hidden default still applies. */
  allOptions?: ChoiceGroup['options'];
  /** Explanatory message shown when the picker can't offer options yet
   *  (e.g. Hybrid Talent before the hybrid classes are chosen). A picker
   *  must never render silently empty. */
  note?: string;
  /** 0.8.345: the option list came back EMPTY after every lookup — nothing to answer. Said in place (`note`) and
   *  reported to the store so the pending badge stops counting it (usePendingSelections). */
  unanswerable?: boolean;
}

const defaultTypes = ['Class Feature', 'Trait Package', 'Build'];

/** Filter out options the character already has (via grantedIds).
 *  Prevents duplicate selections like picking Common when it's already granted. */
function filterAlreadyGranted(options: Array<{ id: string; name: string }>, keepId?: string | null): Array<{ id: string; name: string }> {
  // keepId: the group's own resolved choice — chosen Familiar/Companion picks
  // register as granted, and without the exemption they'd vanish from their
  // own picker (looking unresolved and unswitchable).
  return options.filter(o => o.id === keepId || !store.grantedIds.has(o.id));
}

/** Filter out skills the character is already trained in (Bug #2).
 *  Skill Training selections shouldn't offer skills the character has, since
 *  picking a duplicate is wasted (4e stacking rules don't double-count). */
function filterAlreadyTrainedSkills(options: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  if (store.trainedSkillNames.length === 0) return options;
  const trained = new Set(store.trainedSkillNames.map((s: string) => s.toLowerCase()));
  return options.filter(o => !trained.has(o.name.toLowerCase()));
}

/**
 * Filter restricted languages using data-driven flags from the API.
 * Language entries have fields.restricted=true for secret/unavailable languages.
 */
function filterRestrictedLanguages(options: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  // Check the cached category options for restriction flags
  const langCache = Object.entries(categoryOptionsCache.value)
    .find(([key]) => key.includes('Language') || key.includes('language'));
  if (!langCache) return options;
  const cachedEntries = langCache[1];
  const restrictedIds = new Set(
    cachedEntries
      .filter((e: any) => e.fields?.restricted === true || e.fields?.restricted === 'true')
      .map((e: any) => e.internalId)
  );
  if (restrictedIds.size === 0) return options;
  return options.filter(o => !restrictedIds.has(o.id));
}

/**
 * Sort languages: core PHB languages first (using data-driven core flag),
 * then campaign-specific alphabetically.
 */
function sortLanguages(options: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  const langCache = Object.entries(categoryOptionsCache.value)
    .find(([key]) => key.includes('Language') || key.includes('language'));
  if (!langCache) return options;
  const cachedEntries = langCache[1];
  const coreIds = new Set(
    cachedEntries
      .filter((e: any) => e.fields?.core === true || e.fields?.core === 'true')
      .map((e: any) => e.internalId)
  );
  return [...options].sort((a, b) => {
    const aCore = coreIds.has(a.id) ? 0 : 1;
    const bCore = coreIds.has(b.id) ? 0 : 1;
    if (aCore !== bCore) return aCore - bCore;
    return a.name.localeCompare(b.name);
  });
}

/** For multi-slot selections, filter out options already chosen in sibling slots */
function filterSiblingSelections(
  options: Array<{ id: string; name: string }>,
  selType: string, sourceEntryId: string, currentSlot: number, totalSlots: number,
): Array<{ id: string; name: string }> {
  if (totalSlots <= 1) return options;
  const siblingChoices = new Set<string>();
  for (let i = 0; i < totalSlots; i++) {
    if (i === currentSlot) continue;
    const sibKey = `${selType}:${sourceEntryId}:${i}`;
    const chosen = store.resolvedChoices[sibKey];
    if (chosen) siblingChoices.add(chosen);
  }
  if (siblingChoices.size === 0) return options;
  return options.filter(o => !siblingChoices.has(o.id));
}

// Build a set of entry IDs from a specific bundle for source filtering.
// For race/class bundles, also includes choiceBundles (transitive choices from that bundle).
const sourceBundleIds = computed((): Set<string> | null => {
  if (props.sourceIds) return new Set(props.sourceIds);
  if (!props.sourceBundle) return null;
  const ids = new Set<string>();
  let bundle: Array<{ internalId: string }> = [];
  if (props.sourceBundle === 'theme') bundle = store.themeBundle as any || [];
  else if (props.sourceBundle === 'background') bundle = store.backgroundBundle as any || [];
  else if (props.sourceBundle === 'race') bundle = store.raceBundle as any || [];
  else if (props.sourceBundle === 'class') bundle = store.classBundle as any || [];
  else if (props.sourceBundle === 'feat') bundle = store.featBundles as any || [];
  else if (props.sourceBundle === 'paragon') bundle = (store as any).paragonPathBundle || [];
  else if (props.sourceBundle === 'epic') bundle = (store as any).epicDestinyBundle || [];
  for (const e of bundle) ids.add(e.internalId);
  // For race/class, also include choice bundles so cascading selections (e.g.,
  // Dragonborn → Dragon Breath → element choice) still show.
  if (props.sourceBundle === 'race' || props.sourceBundle === 'class') {
    const choices = (store.choiceBundles as any) || [];
    for (const e of choices) ids.add(e.internalId);
  }
  // 0.8.291 (Discord): the choice bundles are one merged list, so a CLASS feature's pick — the
  // Artificer's Healing Infusion (Resistive Formula / Shielding Elixir, asked by class feature 862) — was listed
  // under the Race step too. A class-owned source (a class, a class feature, a hybrid class) is never the race's.
  if (props.sourceBundle === 'race') {
    for (const id of [...ids]) if (isClassOwnedId(id)) ids.delete(id);
  }
  // 0.8.362 (wARkboLl): a pick opened by one of this step's own answers (Hybrid Talent → Bardic Virtue →
  // Virtue of Cunning / Prescience / Valor) is this step's too; the chosen entry sits in the shared choice bundles.
  if (props.sourceBundle !== 'race' && props.sourceBundle !== 'class') {
    const pool = new Map<string, { internalId: string; rules?: Array<{ tag: string; attrs?: Record<string, string | undefined> }> }>();
    for (const e of [...((store.choiceBundles as any) || []), ...bundle]) pool.set(e.internalId, e);
    return extendThroughChoices(ids, store.resolvedChoices, id => pool.get(id));
  }
  return ids;
});

/** 0.8.351 (T-CORE): choices whose Sources-hidden options the player asked to see ("Show them"), this visit. */
const showAllSources = ref<Set<string>>(new Set());
function toggleShowAllSources(key: string) {
  const next = new Set(showAllSources.value);
  if (next.has(key)) next.delete(key); else next.add(key);
  showAllSources.value = next;
}
// Declared BEFORE the choices computed: the watch below it runs immediately, and applySourceFilter reads this set
// (0.8.352: with a Sources filter on, the builder crashed at setup on a temporal-dead-zone error).

const choices = computed((): ChoiceGroup[] => {
  const types = props.selectionTypes || defaultTypes;
  const groups: ChoiceGroup[] = [];
  const seen = new Set<string>();
  const allowedSources = sourceBundleIds.value;

  // Pre-scan: count how many selections share each base key (type+source).
  // When >1, the key needs category appended to disambiguate (e.g., Dragon Breath
  // Power emits both "Ability Choice" and "Element Choice" as Racial Trait selections).
  const keyCollisions = new Map<string, number>();
  for (const sel of store.pendingSelections) {
    if (!types.includes(sel.selectionType)) continue;
    if (allowedSources && !allowedSources.has(sel.sourceEntryId)) continue;
    if (props.onlyLevel !== undefined && (sel.grantedAtLevel ?? 1) !== props.onlyLevel) continue;
    const bk = `${sel.selectionType}:${sel.sourceEntryId}`;
    keyCollisions.set(bk, (keyCollisions.get(bk) || 0) + (sel.count || 1));
  }

  for (const sel of store.pendingSelections) {
    if (!types.includes(sel.selectionType)) continue;
    // Slot-style Power selects (category "<class>,daily,1" etc.) ARE the
    // Powers tab's slots — rendering them here too made a phantom duplicate
    // whose answer went nowhere (Skald's Master of Story and Song dailies).
    // Only pipe/list-style Power selects (pact at-wills, Eldritch
    // Blast) belong in the inline choices.
    // $$NOT_CLASS selects (Dilettante) never become slots — the interpreter
    // skips them in slot-building — so they must render here or nowhere
    // (half-elf had no Dilettante pick on any tab).
    // A power-you-know pick ("existing") is never a slot, whatever its
    // category says: Rattling Exploit's "martial,encounter" read as the
    // Encounter slots, and the Feats step showed nothing to answer (0.8.326).
    if (sel.selectionType === 'Power' && !sel.existing
        && !(sel.category ?? '').toUpperCase().startsWith('$$NOT_CLASS')
        // "$$LEVEL,ID_FMP_CLASS_9,encounter" (Tome of Readiness) is a feature's own pick, not a slot: the slot reader
        // skips it too, so it renders here (levelMacroChoice.ts).
        && !(sel.category ?? '').toUpperCase().startsWith('$$LEVEL')
        && /,(ID_INTERNAL_CATEGORY_)?(AT-?WILL|ENCOUNTER|DAILY|UTILITY)\b/i.test(sel.category ?? '')) continue;
    // Pipe-style Power selects can render on the Class tab (default), be
    // excluded from it, or be the ONLY thing rendered (Powers tab section).
    // 'only' also keeps FOLLOW-UP selects that live on a power entry itself
    // (Eldritch Blast's CHA/CON choice appears the moment the power is
    // picked — right below the pick, no tab-hopping).
    if (props.powerSelectsMode === 'only'
        && sel.selectionType !== 'Power'
        && !/_POWER_/.test(sel.sourceEntryId ?? '')) continue;
    if (props.powerSelectsMode === 'exclude' && sel.selectionType === 'Power') continue;
    // Source bundle filter: only show selections whose source entry is in the allowed bundle
    if (allowedSources && !allowedSources.has(sel.sourceEntryId)) continue;
    // Level-up wizard: restrict to selections introduced at this level.
    if (props.onlyLevel !== undefined && (sel.grantedAtLevel ?? 1) !== props.onlyLevel) continue;
    // Skip selections with excluded category prefixes
    if (props.excludeCategories && sel.category) {
      const cat = sel.category;
      if (props.excludeCategories.some((prefix: string) => cat.startsWith(prefix))) continue;
    }
    // Allow empty category for certain selection types. For Language with no
    // explicit Category (e.g., Linguist's `<select type="Language" number="3">`),
    // we treat it as "any language" — fall through to the descriptive-category
    // path below using the literal "Language" string as the lookup key.
    // Familiar works the same way: Arcane Familiar's select is
    // `<select type="Familiar" number="1"/>` — any familiar qualifies.
    if (!sel.category && sel.selectionType !== 'Race Ability Bonus'
        && sel.selectionType !== 'Hybrid Class'
        && sel.selectionType !== 'Language'
        && sel.selectionType !== 'Familiar') continue;

    // For selections with count > 1 (e.g., Hybrid Class: pick 2), expand into multiple slots
    const count = sel.count || 1;
    for (let slotIdx = 0; slotIdx < count; slotIdx++) {
    const baseKey = `${sel.selectionType}:${sel.sourceEntryId}`;
    // When multiple selections share the same type+source (e.g., Dragon Breath
    // emits both Ability Choice and Element Choice from the same Power entry),
    // append category to the key so they're treated as separate choice groups.
    const needsDisambig = keyCollisions.get(baseKey)! > 1;
    const key = count > 1
      ? `${baseKey}:${slotIdx}`
      : needsDisambig && sel.category
        ? `${baseKey}:${sel.category}`
        : baseKey;
    if (seen.has(key)) continue;
    seen.add(key);

    // Default category for type-only selections (e.g., Linguist's Language
    // select has no Category attribute — fall back to the type as the lookup
    // string, which matches the category_refs convention for language entries).
    let category = sel.category
      || (sel.selectionType === 'Language' ? 'Language' : '')
      || (sel.selectionType === 'Familiar' ? 'Familiar' : '');

    // Existing-power selects (Arcane Admixture: "choose one arcane power
    // you already know") — options are the CHARACTER'S powers, not a
    // compendium category. Without this branch the picker either listed
    // every arcane power in the game or nothing (a user's admixture had
    // no target power saved).
    // A user again (Discord, 2026-09-12): their Binder's at-wills (Echoing Dirge, Shadow Claws) are
    // GRANTED by the pact and never sit in a slot, so a list built from the picks alone could not offer
    // any of them — and it offered every pick whatever its keywords. Picks + granted powers, kept to the
    // rule's keyword once entry-details has answered (existingPowerOptions.ts; a missing row stays).
    if (sel.existing && sel.selectionType === 'Power') {
      const candidates = existingPowerCandidates({
        selected: Object.values(store.selectedPowerMap ?? {}),
        grantedIds: store.grantedIds,
        nameMap: store.nameMap,
      });
      const label = sel.name || sel.sourceEntryName || 'Choose Power';
      // One answer for the source (store.existingPowerChoice) — the Powers
      // step's picker saves the pick's uuid, this one the internal id.
      const saved = store.existingPowerChoice(sel.sourceEntryId) ?? null;
      const selectedId = saved
        ? (Object.values(store.selectedPowerMap ?? {}) as Array<{ id?: string; internalId?: string }>)
          .find(p => p?.id === saved)?.internalId ?? saved
        : null;
      // 0.8.354: the WHOLE rule, not only a bare keyword — "Utility,Daily Usage" (Lorekeeper's Revelation), "daily,arcane"
      // (Archspell), "Encounter usage,weapon" (Sword of Kings), a class id, a list of power ids (Warlord's Chains). A list
      // of ids needs no lookup; anything else waits for the powers' details (existingPowerFacts.ts), and a power whose
      // details never arrive stays listed.
      const rule = parseExistingPowerCategory(category);
      if (ruleNarrows(rule) && candidates.length) {
        const ids = candidates.map(c => c.id);
        if (ruleNeedsFacts(rule)) ensureExistingPowerFacts(ids);
        const facts = existingPowerFacts.value;
        const waiting = ruleNeedsFacts(rule) && ids.some(id => facts[id] === undefined);
        if (waiting) groups.push({ key, label, options: [], selectedId, optional: sel.optional, loading: true });
        else groups.push({ key, label, options: filterExistingPowersByRule(candidates, rule, facts, selectedId), selectedId, optional: sel.optional, loading: false, noSourceFilter: true });
        continue;
      }
      groups.push({ key, label, options: candidates, selectedId, optional: sel.optional, loading: false, noSourceFilter: true });
      continue;
    }

    // 0.8.358: a weapon proficiency "of your choice" among weapon CATEGORIES — "Simple|Military" (the backgrounds
    // Gritty Sergeant and Noble Bred for War), "Military" (the feat Battle Cleric Armaments). The proficiencies are
    // filed under ID_INTERNAL_CATEGORY_<WORD>; asked by the bare word the data answers "Choose Nothing" and nothing
    // else, and the pipe was read as two options called Simple and Military.
    const weaponCats = sel.selectionType === 'Proficiency' ? weaponCategoryIds(category) : null;
    if (weaponCats) {
      const cacheKey = `weapon-categories:${weaponCats.join('|')}`;
      const cached = categoryOptionsCache.value[cacheKey];
      const label = `${sel.name || 'Weapon proficiency'}${count > 1 ? ` ${slotIdx + 1}` : ''}`;
      if (cached) {
        let allOpts = cached.map(o => ({ id: o.internalId, name: weaponOfProficiency(o.name) }));
        // A weapon the character is already proficient with is not a choice (as for the other proficiency picks).
        const fresh = filterAlreadyProficient(cached.map(o => ({ id: o.internalId, name: o.name })), store.proficiencies ?? [], store.resolvedChoices[key]);
        if (fresh.length > 0 || sel.optional) { const keep = new Set(fresh.map(o => o.id)); allOpts = allOpts.filter(o => keep.has(o.id)); }
        if (count > 1) allOpts = filterSiblingSelections(allOpts, sel.selectionType, sel.sourceEntryId, slotIdx, count);
        groups.push({ key, label, options: allOpts, selectedId: store.resolvedChoices[key] || null, optional: sel.optional, loading: false });
      } else {
        if (!loadingCategories.value.has(cacheKey)) fetchWeaponCategoryOptions(cacheKey, weaponCats);
        groups.push({ key, label, options: [], selectedId: null, optional: sel.optional, loading: true });
      }
      continue;
    }

    // Pipe-separated options (IDs, ability names, or entry display names)
    if (category.includes('|')) {
      const ids = category.split('|').filter(Boolean);
      // Use a contextual label based on the selection type
      let pipeLabel = sel.name;
      if (!pipeLabel) {
        if (sel.selectionType === 'Race Ability Bonus') pipeLabel = 'Choose Ability';
        else if (sel.selectionType === 'Language') pipeLabel = 'Choose Language';
        else if (sel.selectionType === 'Skill Training') pipeLabel = 'Choose Skill';
        else if (sel.selectionType === 'Power') pipeLabel = sel.sourceEntryName || 'Choose Power';
        else if (sel.selectionType === 'Class Feature') pipeLabel = 'Choose Feature';
        else pipeLabel = 'Select Option';
      }
      if (count > 1) pipeLabel = `${pipeLabel} ${slotIdx + 1}`;

      // Entry-backed pipe lists sometimes carry DISPLAY NAMES instead of ids
      // (e.g. Hybrid Shaman's spirit: "Protector Spirit (Hybrid)|…"). Using
      // the name as an id 404s the bundle fetch and the feature never lands
      // on the build — resolve names to real entries first.
      const ENTRY_BACKED = ['Class Feature', 'Racial Trait', 'Trait Package'];
      // homebrew: ids are real entry ids (resolved client-side) — never
      // send them through the server name-search.
      if (ENTRY_BACKED.includes(sel.selectionType) && ids.some(s => !s.startsWith('ID_') && !s.startsWith('homebrew:'))) {
        const cacheKey = `pipe-names:${sel.selectionType}:${category}`;
        const cached = categoryOptionsCache.value[cacheKey];
        if (cached) {
          // Heal picks stored under the display name (older sessions).
          const stored = store.resolvedChoices[key];
          if (stored && !stored.startsWith('ID_')) {
            const healed = cached.find(o => o.name === stored);
            if (healed && healed.internalId !== stored) {
              void store.resolveChoice(key, healed.internalId);
            }
          }
          groups.push({
            key,
            label: pipeLabel,
            options: filterAlreadyGranted(cached.map(o => ({ id: o.internalId, name: o.name })), store.resolvedChoices[key]),
            selectedId: store.resolvedChoices[key] || null,
            optional: sel.optional,
            loading: false,
          });
        } else if (!loadingCategories.value.has(cacheKey)) {
          fetchPipeNameOptions(cacheKey, ids);
          groups.push({ key, label: pipeLabel, options: [], selectedId: null, optional: sel.optional, loading: true });
        }
        continue;
      }

      const allOpts = ids.map(id => ({ id, name: store.nameMap[id] || homebrewOptionName(id) || id }));
      groups.push({
        key,
        label: pipeLabel,
        options: filterAlreadyGranted(allOpts, store.resolvedChoices[key]),
        selectedId: store.resolvedChoices[key] || null,
        optional: sel.optional,
        loading: false,
      });
      continue;
    }

    // No category (e.g., Human Race Ability Bonus — any ability)
    if (!category && sel.selectionType === 'Race Ability Bonus') {
      const abilities = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'];
      groups.push({
        key,
        label: 'Ability Bonus (+2)',
        options: abilities.map(a => ({ id: a, name: a })),
        selectedId: store.resolvedChoices[key] || null,
        optional: false,
        loading: false,
      });
      continue;
    }

    // Hybrid Class selection — fetch all hybrid class entries
    if (sel.selectionType === 'Hybrid Class') {
      const cacheKey = 'hybrid-classes';
      const cached = categoryOptionsCache.value[cacheKey];
      const label = count > 1 ? `Hybrid Class ${slotIdx + 1}` : 'Hybrid Class';
      if (cached) {
        // Keep saved choices visible, even if illegal; never silently rewrite them.
        const opts = cached.filter(o => o.internalId === store.resolvedChoices[key]
          || canSelectHybridClass(cached, store.resolvedChoices, key, o.internalId))
          .map(o => ({ id: o.internalId, name: o.name }));
        groups.push({ key, label, options: opts, selectedId: store.resolvedChoices[key] || null, optional: false, loading: false });
      } else if (!loadingCategories.value.has(cacheKey)) {
        loadingCategories.value.add(cacheKey);
        fetchHybridClasses(cacheKey);
        groups.push({ key, label, options: [], selectedId: null, optional: false, loading: true });
      }
      continue;
    }

    // $$NOT_CLASS powers (Dilettante: at-will from another class)
    if (category.startsWith('$$NOT_CLASS')) {
      const cacheKey = `dilettante:${store.className}`;
      const cached = categoryOptionsCache.value[cacheKey];
      const label = sel.name || 'Dilettante Power';
      if (cached) {
        // Browsable, not just searchable: chips carry class +
        // attack ability, sort groups by class (the books' order), and
        // the filter matches class / ability ("charisma") / keywords /
        // attack type — not just the power name.
        const opts = filterAlreadyGranted(cached.map((o: any) => ({
          id: o.internalId,
          name: o.name,
          parentName: [o.className, o.attackAbility].filter(Boolean).join(' · '),
          searchText: [
            o.className, o.attackAbility, expandAbilities(o.attackAbility),
            ...(o.keywords ?? []), o.fullAttackType,
          ].filter(Boolean).join(' ').toLowerCase(),
        })), store.resolvedChoices[key]);
        groups.push({ key, label, options: opts, selectedId: store.resolvedChoices[key] || null, optional: false, loading: false });
      } else if (!loadingCategories.value.has(cacheKey)) {
        loadingCategories.value.add(cacheKey);
        fetchDilettantePowers(cacheKey);
        groups.push({ key, label, options: [], selectedId: null, optional: false, loading: true });
      }
      continue;
    }

    // $$HYBRID (Hybrid Talent feat): the options are the class-feature
    // suites of the character's two hybrid classes — keyed in the data by
    // the hybrid class ids. Without this branch the literal "$$HYBRID"
    // reached the options endpoint and the picker was empty, making
    // Hybrid Talent unusable (a user's hybrid-ardent mantle report).
    if (category === '$$HYBRID') {
      const hybridIds = Object.entries(store.resolvedChoices)
        .filter(([k]) => k.startsWith('Hybrid Class:'))
        .map(([, v]) => v)
        .filter((v): v is string => typeof v === 'string' && v.startsWith('ID_'));
      const label = sel.name || 'Hybrid Talent Option';
      // Options a homebrew overlay appends to the feat itself (
      // Reddit): an appended `grant` of a Class Feature joins the computed
      // list instead of being handed over silently. The store drops the same
      // grant nodes when it evaluates the feat, so the feature lands on the
      // pick, like every computed option.
      const overlayOpts = filterAlreadyGranted(overlayOptionsFor(sel.sourceEntryId), store.resolvedChoices[key])
        .map(o => ({ ...o, homebrew: true }));
      // A group is ALWAYS pushed from here on. The old flow pushed nothing
      // while a fetch was in flight or when the hybrid classes weren't
      // resolved yet, so the picker rendered silently empty — the
      // selection-order-dependent "Hybrid Talent blanks the picker" report.
      // Both classes still unchosen: show nothing but the explanation — not
      // even the overlay's options. A lone homebrew option here would be
      // auto-resolved as a one-option group before the stock list exists.
      if (hybridIds.length < 2) {
        groups.push({
          key, label, options: [], selectedId: null, optional: sel.optional, loading: false,
          note: 'Choose both of your hybrid classes (Class step) first — the Hybrid Talent options come from them.',
        });
        continue;
      }
      const cacheKey = `hybrid-talent:${hybridIds.slice().sort().join('+')}`;
      const cached = categoryOptionsCache.value[cacheKey];
      // 0.8.339 (pixhZIveTD9XgKzXBhVm): a second Hybrid Talent — the Paragon Hybrid path grants one at
      // 11 — offered the feature the first one already chose (Song of Rest twice). A Class Feature pick is not in
      // grantedIds (the store grants only familiars, companions, racial traits and powers from the choice loop), so
      // the already-granted filter never saw it: every OTHER $$HYBRID pick on the character is excluded here.
      const otherTalentPicks = new Set(Object.entries(store.resolvedChoices)
        .filter(([k, v]) => k !== key && k.startsWith('Class Feature:') && typeof v === 'string' && v.startsWith('ID_'))
        .map(([, v]) => v as string));
      if (cached) {
        const stock = filterAlreadyGranted(cached.map(o => ({ id: o.internalId, name: o.name })), store.resolvedChoices[key])
          .filter(o => !otherTalentPicks.has(o.id));
        const opts = mergeTalentOptions(stock, overlayOpts);
        groups.push({
          key, label, options: opts,
          selectedId: store.resolvedChoices[key] || null,
          optional: sel.optional, loading: false,
          note: opts.length === 0 ? 'No selectable options — your hybrid classes\' feature suites may already be granted.' : undefined,
        });
      } else {
        if (!loadingCategories.value.has(cacheKey)) {
          loadingCategories.value.add(cacheKey);
          fetchHybridTalentOptions(cacheKey, hybridIds);
        }
        // Still loading the computed list — the overlay's options ride along
        // but the group stays `loading` so a lone homebrew option is never
        // auto-resolved as the only answer.
        groups.push({
          key, label, options: overlayOpts,
          selectedId: store.resolvedChoices[key] || null,
          optional: sel.optional, loading: true,
        });
      }
      continue;
    }

    // $$CLASS Build suggestions: optional, zero-rule flavor picks (CB's
    // "suggested build" concept). They were hidden outright ("suggestions
    // are outdated"), but the select still existed in the data, so anything
    // that surfaced unresolved choices showed a pick with NO UI to make it
    // (tracker NTjz2KOI). Render as an explicitly-optional
    // labeled row instead; options come from the class's Build category.
    if (category === '$$CLASS' && sel.selectionType === 'Build') {
      const classId = classMacroId();
      if (!classId) continue;
      const cacheKey = `build:${classId}`;
      const cached = categoryOptionsCache.value[cacheKey];
      if (cached) {
        groups.push({
          key, label: 'Build (optional suggestion)',
          options: cached.map(o => ({ id: o.internalId, name: o.name })),
          selectedId: store.resolvedChoices[key] || null,
          optional: true, loading: false,
        });
      } else {
        if (!loadingCategories.value.has(cacheKey)) {
          loadingCategories.value.add(cacheKey);
          fetchOptions(cacheKey, classId, 'Build');
        }
        groups.push({ key, label: 'Build (optional suggestion)', options: [], selectedId: null, optional: true, loading: true });
      }
      continue;
    }

    // "$$LEVEL,Skill Power", "$$LEVEL,ID_FMP_CLASS_9,encounter": a power of your level or lower (Skill Power, Skill
    // Swap, Tome of Readiness, Monastic Perfection, Martial Cross-Training, Scoundrel Training). The lookup used to
    // receive the macro itself and came back empty (n7dAxGbC); utils/levelMacroChoice.ts.
    const levelMacro = sel.selectionType === 'Power' ? parseLevelMacroCategory(category) : null;
    if (levelMacro) {
      const label = `${sel.name || sel.sourceEntryName || 'Choose Power'}${count > 1 ? ` ${slotIdx + 1}` : ''}`;
      const cacheKey = `level-macro:${levelMacro.lookup}:Power`;
      const cached = categoryOptionsCache.value[cacheKey];
      if (cached) {
        const kept = filterLevelMacroOptions(cached as Array<{ internalId: string; name: string; fields?: Record<string, unknown> }>, levelMacro, {
          level: store.level,
          isTrained: (skill: string) => ((store.stats?.get(`${skill} Trained`) ?? 0) > 0),
          selectedId: store.resolvedChoices[key] ?? null,
        });
        let allOpts = filterAlreadyGranted(kept.map(o => ({ id: o.internalId, name: o.name })), store.resolvedChoices[key]);
        if (count > 1) allOpts = filterSiblingSelections(allOpts, sel.selectionType, sel.sourceEntryId, slotIdx, count);
        groups.push({
          key, label, options: allOpts,
          selectedId: store.resolvedChoices[key] || null,
          optional: sel.optional, loading: false,
          note: allOpts.length === 0 && levelMacro.skillPower
            ? 'No skill power of your level or lower belongs to a skill you are trained in.' : undefined,
        });
      } else {
        if (!loadingCategories.value.has(cacheKey)) fetchOptions(cacheKey, levelMacro.lookup, 'Power');
        groups.push({ key, label, options: [], selectedId: null, optional: sel.optional, loading: true });
      }
      continue;
    }

    // $$Class macro: "$$Class,at-will,1" means "this character's class" —
    // substitute the power-query class ID (parent class for subclass
    // variants: Skald's at-wills live on the Bard list). Without this the
    // literal macro reached the options endpoint and the picker was empty.
    if (category.startsWith('$$Class,') && store.powerQueryClassId) {
      category = store.powerQueryClassId + category.slice('$$Class'.length);
    }

    // Category-based lookup (ID-based, comma-separated intersection, or text)
    // All go through the same category-options API endpoint.
    //
    // Formats handled:
    //   "ID_FMP_CLASS_FEATURE_777"                       → single ID lookup
    //   "ID_A,ID_B"                                      → intersection (entry in ALL)
    //   "Dragonborn Subrace"                              → text category (use sourceEntryId)
    //   "Assassin Poison,1"                               → text + level filter (strip level)
    {
      // Determine the lookup key for the API
      let lookupCategory = category;
      // Label: use the most descriptive available name for this choice group.
      // Multi-word text categories are usually feature names ("Blade Magic",
      // "Dragonborn Subrace"). Single-word/short categories ("Starting", "24")
      // are filter keywords — fall back to selectionType for those.
      const isDescriptiveCategory = category && !category.startsWith('ID_')
        && !category.startsWith('$$') && category.includes(' ');
      let label = sel.name
        || (isDescriptiveCategory ? category.replace(/,/g, ' - ') : null);
      if (!label) {
        if (sel.selectionType === 'Race Ability Bonus') label = 'Choose Ability';
        else if (sel.selectionType === 'Language') label = 'Choose Language';
        else if (sel.selectionType === 'Skill Training') label = 'Choose Skill';
        // The granting feature's name beats a generic label — with several
        // power-pick groups side by side ("Bladespells" + "Bladesinger
        // Cantrips"), "Choose Power ×6" was indistinguishable.
        else if (sel.selectionType === 'Power') label = sel.sourceEntryName || 'Choose Power';
        // The granting feature names the choice (Eternal Seeker's Seeking
        // Destiny showed a bare "Choose Feature").
        else if (sel.selectionType === 'Class Feature') label = sel.sourceEntryName || 'Choose Feature';
        else if (sel.selectionType === 'Racial Trait') label = 'Choose Trait';
        else if (sel.selectionType === 'Familiar') label = 'Choose Familiar';
        else if (sel.selectionType === 'Companion') label = 'Choose Companion';
        // Revenant's Past Life ("Choose your Race in Life") — the select's
        // category is a negated id, so the descriptive-category path misses.
        else if (sel.selectionType === 'CountsAsRace') label = 'Race in Life';
        else label = 'Select Option';
      }
      if (count > 1) label = `${label} ${slotIdx + 1}`;

      // Text-based categories: use the text itself as the lookup key.
      // category_refs in the data store the text string (e.g., "Blade Magic").
      // If that returns 0 results, fetchOptions retries with sourceEntryId
      // and then ID_INTERNAL_CATEGORY_ prefix.
      if (!category.startsWith('ID_')) {
        // Strip trailing level number if present (e.g., "Assassin Poison,1" → "Assassin Poison")
        const commaParts = category.split(',');
        if (commaParts.length === 2 && /^\d+$/.test(commaParts[1].trim())) {
          lookupCategory = commaParts[0].trim();
        } else {
          lookupCategory = category;
        }
      }
      // else: ID-based or comma-separated IDs — pass directly to API

      const cacheKey = `${lookupCategory}:${sel.selectionType}`;
      const cached = categoryOptionsCache.value[cacheKey];
      if (cached) {
        let allOpts = cached.map(o => ({ id: o.internalId, name: o.name, ...((o as any).parentName ? { parentName: (o as any).parentName } : {}), ...((o as any).shortDescription ? { shortDescription: (o as any).shortDescription } : {}) }));
        // 0.8.351 (B-HYB2): "Assassin Poison,1" names the level-1 recipes — the lookup strips the number, so cap by it.
        const levelCap = categoryLevelCap(category);
        if (levelCap !== null) {
          const keep = new Set(cached.filter(o => withinLevelCap(o as { fields?: Record<string, unknown> }, levelCap)).map(o => o.internalId));
          allOpts = allOpts.filter(o => keep.has(o.id) || o.id === store.resolvedChoices[key]);
        }
        allOpts = filterAlreadyGranted(allOpts, store.resolvedChoices[key]);
        // Apply language-specific filters
        if (sel.selectionType === 'Language') {
          allOpts = sortLanguages(filterRestrictedLanguages(allOpts));
        }
        // Bug #2: hide already-trained skills from Skill Training options
        if (sel.selectionType === 'Skill Training') {
          allOpts = filterAlreadyTrainedSkills(allOpts);
        }
        // The same idea for proficiency picks (0.8.314): White Lotus
        // Dueling Expertise offered Rod and Wand to a warlock who is already
        // proficient with both. The option rows are per-type feature entries,
        // so their own ids are not the proficiency ids filterAlreadyGranted
        // tests — the proficiency each one names is read off the row instead.
        // A required pick with an empty list is the known trap — a "!" badge
        // on the step and no UI to answer it. If every option was filtered
        // out, hand the unfiltered list back and let the player make the
        // redundant choice rather than stranding the build (0.8.314 review).
        const profFiltered = filterAlreadyProficient(allOpts, store.proficiencies ?? [], store.resolvedChoices[key]);
        allOpts = profFiltered.length > 0 || sel.optional ? profFiltered : allOpts;
        if (count > 1) allOpts = filterSiblingSelections(allOpts, sel.selectionType, sel.sourceEntryId, slotIdx, count);
        groups.push({
          key, label,
          options: allOpts,
          selectedId: store.resolvedChoices[key] || null,
          optional: sel.optional, loading: false,
        });
      } else if (!loadingCategories.value.has(cacheKey)) {
        fetchOptions(cacheKey, lookupCategory, sel.selectionType);
        groups.push({
          key, label,
          options: [], selectedId: null, optional: sel.optional, loading: true,
        });
      }
    }
    } // end slotIdx loop
  }

  // 0.8.345 (fC0MPI4bb98VNHx0rOoJ — "it says there is 'one remaining selection' but there are no further
  // selections possible"): a required pick whose option list came back EMPTY after every lookup (a category the data
  // indexes nothing under, a fetch that failed) used to hide itself (the v-show below) while the pending badge went on
  // counting it — a choice nobody could answer. It now says so in place, and the store stops counting it.
  // 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ — "Filtered to 'core', but character class features still show some
  // non-core"): the Sources filter narrows a feature choice's options like it narrows the class, power, feat and path
  // lists (utils/choiceSourceFilter.ts). A pick already made stays, labelled; "Show them" lists the rest for this visit.
  for (const g of groups) applySourceFilter(g);
  for (const g of groups) {
    if (!g.loading && g.options.length === 0 && !g.note && !g.selectedId && !g.hiddenBySources) {
      g.note = 'No options are available for this choice in the compendium data, so it does not hold up the character. If you expected a list here, the Report button sends it to us.';
      g.unanswerable = true;
    }
  }
  return groups;
});
watch(choices, (groups) => {
  for (const g of groups) store.setChoiceUnanswerable(g.key, !!g.unanswerable);
}, { immediate: true });

function applySourceFilter(g: ChoiceGroup): void {
  if (g.loading || g.noSourceFilter || g.options.length === 0) return;
  if (!SOURCE_FILTERED_SELECTION_TYPES.has(g.key.split(':')[0])) return;
  const excluded = excludedSourceSet.value;
  const exceptions = exceptionSets.value;
  if (excluded.size === 0 && exceptions.ban.size === 0) return;
  // A list whose books are not known yet (a pipe list of bare ids, a response from an older API) is looked up once;
  // until then those options stay listed (the filter fails open).
  const unknown = g.options.filter(o => choiceOptionSourceBook(o.id) === undefined).map(o => o.id);
  if (unknown.length) void ensureChoiceOptionSources(unknown);
  const part = partitionChoiceOptionsBySources(g.options, choiceOptionSourceBook, excluded, g.selectedId, showAllSources.value.has(g.key), g.optional, exceptions);
  g.allOptions = g.options;
  g.options = part.options;
  g.hiddenBySources = part.hiddenCount;
  g.allOutsideSources = part.allOutside;
}
function outsideSourcesShown(g: ChoiceGroup): number {
  return g.options.filter(o => !!o.outsideSources && o.id !== g.selectedId).length;
}


/** Resolve pipe-list DISPLAY NAMES to real entries via exact-name search.
 *  Unresolvable segments keep the name as id (previous behavior). */
async function fetchPipeNameOptions(cacheKey: string, segments: string[]) {
  loadingCategories.value.add(cacheKey);
  try {
    const resolved = await Promise.all(segments.map(async (seg) => {
      if (seg.startsWith('ID_')) return { internalId: seg, name: store.nameMap[seg] || seg };
      try {
        const params = new URLSearchParams({ q: seg, limit: '10' });
        const url = BASE ? `${BASE}/api/search?${params}` : `/api/search?${params}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          const items = ((data.items ?? []) as Array<Record<string, unknown>>).map(i => (i.entry ?? i) as { internalId?: string; name?: string; category?: string; sourceBook?: string | null });
          const hit = items.find(e =>
            e.name?.toLowerCase() === seg.toLowerCase()
            && (e.category === 'class-feature' || e.category === 'racial-trait'));
          if (hit?.internalId) {
            if (hit.sourceBook !== undefined) rememberChoiceOptionSources([{ internalId: hit.internalId, sourceBook: hit.sourceBook }]);
            return { internalId: hit.internalId, name: hit.name ?? seg };
          }
        }
      } catch { /* keep name fallback */ }
      return { internalId: seg, name: seg };
    }));
    categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: resolved };
  } finally {
    loadingCategories.value.delete(cacheKey);
  }
}

async function fetchDilettantePowers(cacheKey: string) {
  try {
    // Fetch level 1 at-will attack powers from ALL classes
    // powerType=Attack excludes Feature at-wills (e.g., Bladesinger Spellbook)
    // exactLevel=true excludes NULL-level at-wills (e.g., Aimed Shot, Clever Shot)
    // excludeSubvariants=true excludes (Augment N), (Archery Mastery), [Boon] sub-variants
    const params = new URLSearchParams({ level: '1', powerUsage: 'At-Will', powerType: 'Attack', exactLevel: 'true', excludeSubvariants: 'true', limit: '2000' });
    const url = BASE ? `${BASE}/api/builder/powers?${params}` : `/api/builder/powers?${params}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const allPowers: Array<{ internalId: string; name: string; className?: string; sourceBook?: string | null }> = data.items || data;
      rememberChoiceOptionSources(allPowers);
      // Filter out powers from the character's own class
      const className = store.className?.toLowerCase() || '';
      const otherClassPowers = allPowers.filter(p =>
        (p as any).className?.toLowerCase() !== className
      );
      // Class order (the books' presentation), then name — the chip wall
      // reads as class sections instead of one alphabetical soup.
      otherClassPowers.sort((a, b) =>
        (a.className ?? '').localeCompare(b.className ?? '') || a.name.localeCompare(b.name));
      categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: otherClassPowers };
    }
  } catch { /* silent */ }
  finally { loadingCategories.value.delete(cacheKey); }
}

async function fetchHybridClasses(cacheKey: string) {
  try {
    const url = BASE ? `${BASE}/api/builder/classes?hybrid=true&includePrereqs=true` : `/api/builder/classes?hybrid=true&includePrereqs=true`;
    const res = await fetch(url);
    if (res.ok) {
      const data: Array<HybridClassOption> = await res.json();
      // Filter to only hybrid classes
      const hybridClasses = data.filter(c => c.name.startsWith('Hybrid '));
      // 0.8.353 (T-CORE2): the halves' books, for the Sources filter (the PHB3 halves vs the Dragon 385/400 ones).
      rememberChoiceOptionSources(hybridClasses as Array<HybridClassOption & { sourceBook?: string | null }>);
      // 0.8.342 (a user's Scythe and Shroud): the hybrid halves your packs define join the official ones.
      const homebrewHalves = homebrewHybridClassOptions().filter(h => !hybridClasses.some(c => c.internalId === h.internalId));
      // 0.8.353 (B-HBW3): the pack halves' "Homebrew: <pack>" books, so the Sources switch narrows them too.
      rememberChoiceOptionSources(homebrewHalves);
      categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: [...hybridClasses, ...homebrewHalves] };
    }
  } catch { /* silent */ }
  finally { loadingCategories.value.delete(cacheKey); }
}

/** Hybrid Talent options: union of the class-feature suites keyed by each
 *  hybrid class id (e.g. Hybrid Ardent → Ardent Armor Proficiency, Mantle
 *  Power). Deduped by internal id. */
async function fetchHybridTalentOptions(cacheKey: string, hybridClassIds: string[]) {
  try {
    const seen = new Map<string, { internalId: string; name: string }>();
    for (const hid of hybridClassIds) {
      const url = BASE
        ? `${BASE}/api/interpreter/category-options/${encodeURIComponent(hid)}?type=Class%20Feature`
        : `/api/interpreter/category-options/${encodeURIComponent(hid)}?type=Class%20Feature`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      rememberChoiceOptionSources(data.options ?? []);
      for (const o of data.options ?? []) {
        if (!seen.has(o.internalId)) seen.set(o.internalId, { internalId: o.internalId, name: o.name });
      }
    }
    // Cache only real results — caching an empty list on a failed fetch
    // permanently blanked the picker until reload; leaving it uncached
    // lets the next recompute retry.
    if (seen.size > 0) {
      categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: [...seen.values()] };
    }
  } catch { /* silent */ }
  finally { loadingCategories.value.delete(cacheKey); }
}

async function fetchCategoryApi(categoryId: string, filterType?: string) {
  let url = BASE
    ? `${BASE}/api/interpreter/category-options/${encodeURIComponent(categoryId)}`
    : `/api/interpreter/category-options/${encodeURIComponent(categoryId)}`;
  if (filterType) url += `?type=${encodeURIComponent(filterType)}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return data.options as Array<{ internalId: string; name: string }>;
}

/** The weapon proficiencies filed under each of these categories, as one list by name (0.8.358). */
async function fetchWeaponCategoryOptions(cacheKey: string, categoryIds: string[]) {
  loadingCategories.value.add(cacheKey);
  try {
    const lists = await Promise.all(categoryIds.map(id => fetchCategoryApi(id, 'Proficiency')));
    const options = mergeWeaponProficiencyOptions(lists);
    rememberChoiceOptionSources(options as Array<{ internalId: string; sourceBook?: string | null }>);
    categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: options };
  } catch (e) {
    console.error('Failed to fetch weapon proficiencies:', e);
    categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: [] };
  } finally {
    loadingCategories.value.delete(cacheKey);
  }
}

async function fetchOptions(cacheKey: string, categoryId: string, filterType?: string) {
  loadingCategories.value.add(cacheKey);
  try {
    let options = await fetchCategoryApi(categoryId, filterType);

    // Comma-qualified text categories ("Eldritch Blast,Ability Choice") often
    // index their options under the FIRST segment only — retry with
    // progressively shorter comma-prefixes before the generic fallbacks
    // (the CHA/CON choice for Eldritch Blast never appeared).
    if (options.length === 0 && !categoryId.startsWith('ID_') && categoryId.includes(',')) {
      const parts = categoryId.split(',');
      for (let n = parts.length - 1; n >= 1 && options.length === 0; n--) {
        const prefix = parts.slice(0, n).join(',').trim();
        if (prefix) options = await fetchCategoryApi(prefix, filterType);
      }
    }

    // Fallback chain for text-based categories:
    // 1. Try text itself (just attempted above)
    // 2. Try sourceEntryId (parent entry's ID)
    // 3. Try ID_INTERNAL_CATEGORY_ prefix
    if (options.length === 0 && !categoryId.startsWith('ID_')) {
      // Find the source entry ID for this category
      const sel = store.pendingSelections.find(s => {
        const cat = s.category || '';
        // Match by text category or stripped text (for "Text,level" patterns)
        return cat === categoryId || cat.startsWith(categoryId + ',');
      });
      if (sel) {
        // Try sourceEntryId. Single-ID lookups return the entry ITSELF
        // regardless of the type filter — Human's Language select got
        // [Human] back here, which short-circuited the chain before the
        // ID_INTERNAL_CATEGORY_STARTING lookup that actually holds the
        // languages (secondary languages were unpickable). The
        // source entry is never a valid option for its own select, and a
        // type-filtered request must only accept type-matching results.
        options = (await fetchCategoryApi(sel.sourceEntryId, filterType))
          .filter(o => o.internalId !== sel.sourceEntryId
            && (!filterType || (o as { elementType?: string }).elementType === filterType));
        // Try ID_INTERNAL_CATEGORY_ prefix
        if (options.length === 0) {
          const normalized = categoryId.toUpperCase().replace(/\s+/g, '_');
          options = await fetchCategoryApi(`ID_INTERNAL_CATEGORY_${normalized}`, filterType);
        }
      }
    }
    // ID-based fallback: try ID_INTERNAL_CATEGORY_ prefix
    else if (options.length === 0 && categoryId.startsWith('ID_') && !categoryId.startsWith('ID_INTERNAL_CATEGORY_')) {
      const sel = store.pendingSelections.find(s => s.sourceEntryId === categoryId);
      if (sel?.category) {
        const normalized = sel.category.toUpperCase().replace(/\s+/g, '_');
        options = await fetchCategoryApi(`ID_INTERNAL_CATEGORY_${normalized}`, filterType);
      }
      // Hybrid-class category text starts with ID_ but contains a space —
      // e.g., "ID_FMP_HYBRID_CLASS_641 Defense". The space is unambiguous
      // signal that categoryId is text-as-category, not a real entry ID, so
      // normalize directly. Real entry IDs are underscore-delimited, no spaces.
      if (options.length === 0 && categoryId.includes(' ')) {
        const normalized = categoryId.toUpperCase().replace(/\s+/g, '_');
        options = await fetchCategoryApi(`ID_INTERNAL_CATEGORY_${normalized}`, filterType);
      }
    }

    // Language selects whose category resolves to NOTHING fall back to the
    // full language list. Human/Deva-style "choice of N others" selects
    // carry Category="Starting", which no language entry is indexed under —
    // the picker loaded empty and hid itself, so bonus languages were
    // simply unpickable ("How do we choose our secondary
    // Languages?"). The restricted/secret filter still applies afterwards.
    if (options.length === 0 && filterType === 'Language') {
      options = await fetchCategoryApi('Language', filterType);
    }
    // 0.8.338 (Discord): a category the server does not know may be one of the user's own pack ids — a
    // homebrew class feature's "choose one of these" — whose options are the pack's entries carrying that id as their
    // Category field. The picker had rendered empty for every such select.
    if (options.length === 0 && /^ID_/i.test(categoryId) && !categoryId.includes(' ')) {
      options = await homebrewOptionsInCategory(categoryId, filterType);
    }
    // 0.8.342: a text category ("ID_TIV_HYBRID_CLASS_100_1-1 Defense", a pack hybrid's defense pick) names its options
    // through its ID_INTERNAL_CATEGORY_ form, which is what the pack's option entries carry.
    if (options.length === 0 && /^ID_/i.test(categoryId) && categoryId.includes(' ')) {
      options = await homebrewOptionsInCategory(`ID_INTERNAL_CATEGORY_${categoryId.trim().toUpperCase().replace(/\s+/g, '_')}`, filterType);
    }

    // 0.8.351 (T-CORE): the options' source books, for the Sources filter — named by the response (0.8.351 API), else
    // looked up before the list renders so a filtered option never flashes in and out.
    rememberChoiceOptionSources(options as Array<{ internalId: string; sourceBook?: string | null }>);
    if (filterType && SOURCE_FILTERED_SELECTION_TYPES.has(filterType) && excludedSourceSet.value.size > 0) {
      await ensureChoiceOptionSources(options.filter(o => !('sourceBook' in o)).map(o => o.internalId));
    }
    categoryOptionsCache.value = { ...categoryOptionsCache.value, [cacheKey]: options };
  } catch (e) {
    console.error('Failed to fetch options:', e);
  } finally {
    loadingCategories.value.delete(cacheKey);
  }
}

// Auto-resolve default choices when they first appear
watch(choices, (groups) => {
  for (const group of groups) {
    if (group.selectedId) continue; // Already has a selection
    // Check if the underlying PendingSelection has a defaultChoice
    const sel = store.pendingSelections.find(s => {
      const key = `${s.selectionType}:${s.sourceEntryId}`;
      return key === group.key;
    });
    if (sel?.defaultChoice) {
      // Find the option matching the default, in the list before the Sources filter (0.8.353 T-CORE2)
      const defaultOpt = (group.allOptions ?? group.options).find(o =>
        o.name === sel.defaultChoice || o.id === sel.defaultChoice
      );
      if (defaultOpt) {
        selectOption(group, defaultOpt.id);
      }
    }
  }
}, { immediate: true });

// A required choice with exactly ONE option isn't a decision — resolve it
// automatically so it stops reading as an unanswered question ("Eldritch
// Blast - Ability Choice" style single-chip groups). The chip still
// renders (selected) so the user can see what they got. Guarded per key so
// clearing a choice manually doesn't re-auto-resolve in a loop.
const autoResolved = new Set<string>();
watch(choices, (list) => {
  for (const g of list) {
    // 0.8.351 (T-CORE): not when the Sources filter is hiding the alternatives — the lone option is the filter's, not
    // the rules', so the player picks it (or opens the rest) themselves.
    if (g.options.length === 1 && !g.selectedId && !g.optional && !g.loading && !g.hiddenBySources
        && !autoResolved.has(g.key)) {
      autoResolved.add(g.key);
      // Resolve WITHOUT the preview side effects of a manual click.
      if (canResolveOption(g.key, g.options[0].id)) {
        void store.resolveChoice(g.key, g.options[0].id);
      }
    }
  }
}, { immediate: true });

// A user's UX note (2026-07-28): once a hybrid class is picked, its 33-option
// grid collapses to the single chosen class so the second class list (and the
// rest of the step) is reachable without scrolling past it. "Change" expands
// the full grid again.
const expandedGroups = ref<Set<string>>(new Set());
function isCollapsed(group: ChoiceGroup): boolean {
  return group.key.startsWith('Hybrid Class:') && !!group.selectedId && !expandedGroups.value.has(group.key);
}
function expandGroup(key: string) {
  expandedGroups.value = new Set([...expandedGroups.value, key]);
}
function selectedName(group: ChoiceGroup): string {
  return group.options.find(o => o.id === group.selectedId)?.name
    ?? store.nameMap[group.selectedId ?? ''] ?? group.selectedId ?? '';
}

function canResolveOption(key: string, optionId: string): boolean {
  return !key.startsWith('Hybrid Class:') || canSelectHybridClass(
    categoryOptionsCache.value['hybrid-classes'] ?? [], store.resolvedChoices, key, optionId,
  );
}

async function selectOption(group: ChoiceGroup, optionId: string) {
  // Toggle off if already selected
  if (group.selectedId === optionId) {
    store.clearChoice(group.key);
    return;
  }

  // Recheck current state before a stale UI event can change the choice.
  if (!canResolveOption(group.key, optionId)) return;
  await store.resolveChoice(group.key, optionId);

  if (group.key.startsWith('Hybrid Class:')) {
    const next = new Set(expandedGroups.value);
    next.delete(group.key);
    expandedGroups.value = next;
  }

  // Check if this is a Build entry with specifics (no entries table page)
  const buildEntry = store.choiceBundles.find(
    (e: any) => e.internalId === optionId && e.specifics
  );
  if (buildEntry?.specifics) {
    emit('buildPreview',
      buildEntry.name,
      buildEntry.specifics['Key Abilities'] || '',
      buildEntry.specifics['Suggested'] || '',
    );
    return;
  }

  // Resolve to entry UUID for preview — following pure power-grant wrappers
  // to the actual power (empty scaffolding entries preview as nothing).
  const shown = await resolvePreview(optionId);
  if (shown && typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', shown.uuid, shown.name || optionId);
  }
}

/** Filter text per choice group — big option lists (Dilettante's 279
 *  at-wills) are unusable as a raw chip wall, especially on phones. */
const groupFilters = ref<Record<string, string>>({});

/** "Str/Cha" → "Strength Charisma" so filter text like "charisma" hits. */
const ABILITY_FULL: Record<string, string> = {
  Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity',
  Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma',
};
function expandAbilities(abbrev: string | null | undefined): string {
  if (!abbrev) return '';
  return abbrev.split('/').map(a => ABILITY_FULL[a] ?? a).join(' ');
}

function visibleOptions(group: Pick<ChoiceGroup, 'key' | 'options'>) {
  const q = groupFilters.value[group.key] ?? '';
  if (!q.trim()) return group.options;
  return group.options.filter(o => matchesSearch(q, [o.name, o.searchText]));
}

/** The entry-table UUID of an internal id, or null when it has no page (scaffolding only). */
async function entryUuidOf(internalId: string): Promise<string | null> {
  try {
    const url = BASE
      ? `${BASE}/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`
      : `/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.id === 'string' && data.id ? data.id : null;
  } catch { return null; }
}

/**
 * What the detail pane shows for a choice option. Some options are bare scaffolding wrappers whose only rule is
 * granting a power (Elementalist's Howling Zephyr / Static Charge pick): their own entry bodies are empty —
 * previewing them told the user nothing (Discord 2026-07-24) — so the pane follows the grant and shows
 * the power card.
 *
 * 0.8.354 (k2140zS26aolv6wsIP2e): the wrapper's OWN grant rule decides that, not its name. The old rule
 * ("any loaded power with the same name") showed a hybrid Invoker|Cleric the warpriest's Cleric Attack 15 for the
 * Invoker's "Manifestation of Wrath" covenant manifestation. Order: the option's grant → the option's own page →
 * (only for an option with neither) a same-named power, when exactly one is loaded.
 */
async function resolvePreview(optionId: string): Promise<{ uuid: string; name: string } | null> {
  const nameOf = (id: string) => store.nameMap[id] || store.nameMap[optionId] || '';
  if (isWrapperCandidate(optionId)) {
    let bundle = store.choiceBundles as Array<{ internalId: string; rules?: any[] }>;
    if (!bundle.some(e => e.internalId === optionId)) {
      try { bundle = await loadEntryBundle(optionId); } catch { bundle = []; }
    }
    const granted = grantedPowerOf(optionId, bundle);
    if (granted) {
      const uuid = await entryUuidOf(granted);
      if (uuid) return { uuid, name: nameOf(granted) };
    }
  }
  const own = await entryUuidOf(optionId);
  if (own) return { uuid: own, name: nameOf(optionId) };
  const named = sameNamedPower(optionId, store.nameMap);
  if (named) {
    const uuid = await entryUuidOf(named);
    if (uuid) return { uuid, name: nameOf(named) };
  }
  return null;
}

/** Preview an option's entry details via the info button. */
async function previewOption(optionId: string, optionName: string) {
  const shown = await resolvePreview(optionId);
  if (shown) emit('preview', shown.uuid, shown.name || optionName);
}
</script>

<template>
  <div v-if="choices.length > 0" class="inline-choices">
    <div v-for="group in choices" :key="group.key" class="choice-group"
         :class="{ 'choice-group--unresolved': !group.loading && !group.selectedId && !group.optional && group.options.length > 0 }"
         :data-focus-key="group.key"
         v-show="group.loading || group.options.length > 0 || group.note || group.hiddenBySources">
      <div class="choice-header">
        <span class="choice-label">{{ group.label }}</span>
        <span v-if="group.optional" class="optional-tag">optional</span>
        <span v-else-if="!group.loading && !group.selectedId && group.options.length > 0" class="needs-pick-tag">choose one</span>
      </div>

      <div v-if="group.loading" class="choice-loading">Loading options...</div>

      <div v-else-if="group.options.length === 0 && group.note" class="choice-note">{{ group.note }}</div>

      <div v-else-if="isCollapsed(group)" class="choice-buttons">
        <div class="choice-btn selected choice-btn-collapsed" role="button" tabindex="0"
             @click="expandGroup(group.key)" @keydown.enter.prevent="expandGroup(group.key)">
          <span class="choice-btn-name">{{ selectedName(group) }}</span>
        </div>
        <button type="button" class="choice-change-btn" @click="expandGroup(group.key)">Change</button>
      </div>

      <template v-else>
      <input
        v-if="group.options.length > 20"
        v-model="groupFilters[group.key]" :title="SEARCH_SYNTAX_HINT"
        type="text"
        class="choice-filter"
        :placeholder="`Filter ${group.options.length} options…`"
        :aria-label="`Filter ${group.label} options`"
      />
      <div class="choice-buttons" v-search-highlight="groupFilters[group.key]">
        <div
          v-for="option in visibleOptions(group)"
          :key="option.id"
          class="choice-btn"
          :class="{ selected: group.selectedId === option.id }"
          role="button"
          tabindex="0"
          :aria-pressed="group.selectedId === option.id"
          @click="selectOption(group, option.id)"
          @keydown.enter.prevent="selectOption(group, option.id)"
          @keydown.space.prevent="selectOption(group, option.id)"
        >
          <span class="choice-btn-name">
            {{ option.name }}
            <span v-if="option.homebrew" class="choice-btn-hb" title="Added by one of your homebrew packs">homebrew</span>
          </span>
          <span v-if="option.parentName" class="choice-btn-parent">{{ option.parentName }}</span>
          <span v-if="option.banned" class="choice-btn-src" data-testid="choice-banned"
                title="Banned for this character in the Sources filter">banned for this character</span>
          <span v-else-if="option.outsideSources" class="choice-btn-src" data-testid="choice-outside-sources"
                title="From a book your Sources filter leaves out">{{ option.outsideSources }} · outside your Sources</span>
          <span v-if="option.shortDescription" class="choice-btn-desc">{{ option.shortDescription }}</span>
          <button
            type="button"
            class="choice-info-btn"
            :aria-label="`View ${option.name} details`"
            @click.stop="previewOption(option.id, option.name)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
          </button>
        </div>
      </div>
      <!-- 0.8.351 (T-CORE): what the Sources filter is doing to this choice, and the way past it. -->
      <p v-if="group.allOutsideSources" class="choice-sources-hint" data-testid="choice-sources-all-outside">
        None of these options is in the books your Sources filter keeps, so all of them are listed.
      </p>
      <p v-else-if="group.hiddenBySources" class="choice-sources-hint" data-testid="choice-sources-hidden">
        {{ group.hiddenBySources }} more option{{ group.hiddenBySources === 1 ? '' : 's' }} from books your Sources filter leaves out.
        <button type="button" class="choice-sources-toggle" @click="toggleShowAllSources(group.key)">Show {{ group.hiddenBySources === 1 ? 'it' : 'them' }}</button>
      </p>
      <p v-else-if="showAllSources.has(group.key) && outsideSourcesShown(group) > 0" class="choice-sources-hint">
        Showing {{ outsideSourcesShown(group) }} option{{ outsideSourcesShown(group) === 1 ? '' : 's' }} from outside your Sources.
        <button type="button" class="choice-sources-toggle" @click="toggleShowAllSources(group.key)">Hide {{ outsideSourcesShown(group) === 1 ? 'it' : 'them' }}</button>
      </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.inline-choices {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4) var(--space-4);
  background: var(--bg-primary);
  border-top: 1px solid var(--border-subtle);
}

.choice-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.choice-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.choice-label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-accent);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.optional-tag {
  font-size: var(--text-3xs);
  font-weight: 500;
  color: var(--text-muted);
  padding: 0 var(--space-1);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  text-transform: lowercase;
}

/* Unresolved required group — the pick exists but hasn't been made. Without
   this the admixture power picker read as inert labels (a user missed it
   and every thunder-scoped bonus silently stayed off their cards). */
.choice-group--unresolved {
  border-left: 2px solid var(--accent-gold);
  padding-left: var(--space-2);
}
.needs-pick-tag {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--accent-gold);
  padding: 0 var(--space-1);
  border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  text-transform: lowercase;
}

.choice-loading {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.choice-note {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  padding: 4px 8px;
  background: rgba(196, 163, 90, 0.08);
  border-left: 2px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
}

.choice-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  max-height: 320px;
  overflow-y: auto;
}

.choice-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s ease;
}

.choice-btn:hover {
  border-color: var(--accent-gold);
  color: var(--text-primary);
  background: var(--bg-hover);
}

.choice-btn.selected {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196,163,90,0.1);
}

.choice-btn-desc {
  display: block;
  width: 100%;
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.35;
  margin-top: 2px;
  /* Two-line clamp keeps tall option lists scannable. */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 0.8.351 (T-CORE): an option from a book the Sources filter leaves out (a pick already made, or "Show them"). */
.choice-btn-src {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  border: 1px dashed var(--border-subtle);
  border-radius: var(--border-radius-sm);
  padding: 0 4px;
  margin-left: 4px;
  flex-shrink: 0;
}
.choice-sources-hint {
  margin: var(--space-1, 4px) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.choice-sources-toggle {
  background: none;
  border: none;
  padding: 0 2px;
  color: var(--accent-gold);
  text-decoration: underline;
  cursor: pointer;
  font-size: inherit;
}
.choice-btn-parent {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  padding: 0 4px;
  margin-left: 4px;
  flex-shrink: 0;
}

.choice-btn-name {
  white-space: nowrap;
}

/* Options a homebrew pack added to a computed pick (Hybrid Talent). */
.choice-btn-hb {
  margin-left: var(--space-1);
  padding: 0 4px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-3xs);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: lowercase;
  color: var(--text-muted);
  vertical-align: middle;
}

.choice-change-btn {
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: transparent;
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: all 0.12s ease;
}
.choice-change-btn:hover {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
}

.choice-filter {
  width: 100%;
  min-height: 40px;
  margin-bottom: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.choice-filter:focus { border-color: var(--accent-gold); outline: none; }
.choice-filter::placeholder { color: var(--text-muted); }

.choice-info-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  align-self: stretch;
  background: transparent;
  color: var(--text-muted);
  border: none;
  border-left: 1px solid var(--border-subtle);
  border-radius: 0;
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-3)) calc(-1 * var(--space-2)) 0;
  margin-left: auto;
  transition: all 0.15s ease;
}
.choice-info-btn:hover,
.choice-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.15);
  color: var(--accent-gold);
  outline: none;
}

/* Desktop: right detail pane is visible — hide info button */
@media (min-width: 1024px) {
  .choice-info-btn { display: none; }
}

</style>
