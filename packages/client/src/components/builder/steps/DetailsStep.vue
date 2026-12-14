<script setup lang="ts">
/**
 * Details step — character name, background, deity, alignment.
 * Simple form fields, no complex game logic.
 */
import { ref, computed, onMounted, watch, type WritableComputedRef } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { sourcesReady } from '../../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../../stores/preferences.js';
import InlineChoices from '../InlineChoices.vue';
import { THEME_CHOICE_TYPES, BACKGROUND_CHOICE_TYPES } from '../../../utils/choiceTypes.js';
import { useBuilderHomebrew } from '../../../composables/useBuilderHomebrew.js';
import { homebrewLoadVersion } from '../../../composables/useBuilderHomebrew.js';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../../utils/searchQuery.js';
import { vSearchHighlight } from '../../../composables/searchHighlight.js';
import { CAMPAIGN_SETTINGS, SETTING_LABEL, settingOf, fitsSettings, type CampaignSetting } from '@heroic4e/shared/rules/campaignSetting.js';
import { buildThemeRequestBody, themeEligibilityKey, themeOfferable, type ThemeVerdictFields } from '../../../composables/themeEligibility.js';
import { stampHomebrewPrereqs } from '../../../composables/useHomebrewPrereqs.js';
import { BACKGROUND_BENEFIT_KEY, BACKGROUND_BENEFIT_CATEGORY, ownBenefitOption, readBenefitOption, type BenefitOption } from '@heroic4e/shared/interpreter';
import { loadCategoryOptions } from '../../../api/interpreter.js';
import BiographyCard from '../BiographyCard.vue';
import { useRaceBiography } from '../../../composables/useRaceBiography.js';
import { raceGivesNames, randomRaceName, namesBySex } from '../../../utils/raceBiography.js';
import { sexOfGender } from '../../../utils/biography.js';
const { mergeHomebrew } = useBuilderHomebrew();

const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
}>();
const store = useBuilderV3Store();
const { isPinned } = usePins();
const { excludeSourcesParam, settingBooks } = useBuilderSourceFilter();
const prefs = usePreferencesStore();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

interface ListItem {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  /** The world it belongs to (server-stamped, 0.8.326). */
  setting?: CampaignSetting;
}

const backgrounds = ref<Array<ListItem & { benefit?: string; campaign?: string }>>([]);
const deities = ref<ListItem[]>([]);
const themes = ref<Array<ListItem & ThemeVerdictFields>>([]);
const loadingBg = ref(true);
const loadingDeity = ref(true);
const loadingTheme = ref(true);

// Synced with store — backgrounds and themes now load entry bundles for interpreter evaluation
const selectedBackground = computed({
  get: () => store.backgroundName,
  set: (val: string) => { store.setBackground(val || null); },
});
const selectedDeity = computed({
  get: () => store.deityName,
  set: (val: string) => { store.setDeity(val || null); },
});
const selectedAlignment = computed({
  get: () => store.alignment,
  set: (val: string) => { store.alignment = val; },
});

const alignments = ['Lawful Good', 'Good', 'Unaligned', 'Evil', 'Chaotic Evil'];
// Custom free-text alignment (houserule frameworks — allegiance
// systems, ninefold grids, whatever the table runs). Stored in the same
// field; a saved value outside the 4e five shows as custom on load.
const customAlignment = ref(!!(store.alignment && !alignments.includes(store.alignment)));

const bgSearch = ref('');
const deitySearch = ref('');

// ── Compact picker states: once something is chosen the long list
// collapses to a selected chip + "Change" — the triple stack of scroll
// boxes was the step's "dumping ground" feel. ──
const deityExpanded = ref(false);
const bgExpanded = ref(false);
const themeExpanded = ref(false);

const selectedDeityName = computed(() =>
  deities.value.find(d => d.internalId === selectedDeity.value)?.name ?? null);
const selectedBackgroundName = computed(() =>
  backgrounds.value.find(b => b.internalId === selectedBackground.value)?.name ?? null);
const selectedThemeName = computed(() =>
  themes.value.find(t => t.internalId === selectedTheme.value)?.name ?? null);

// 0.8.363 (qfGa8GHw): a random name from the race entry's own example names, by the Biography's
// gender when the entry lists names by sex (utils/raceBiography.ts). No button when the race gives none.
const { data: raceBio } = useRaceBiography();
const raceNames = computed(() => raceBio.value?.names ?? null);
const canRandomName = computed(() => !!raceNames.value && raceGivesNames(raceNames.value));
const randomNameTitle = computed(() => {
  const lists = raceNames.value;
  if (!lists) return '';
  const sex = sexOfGender(store.biography.gender);
  const which = namesBySex(lists) && sex ? `${sex} names` : 'example names';
  return `A random name from the ${store.raceName ?? 'race'} entry's ${which}`;
});
function rollName(): void {
  if (!raceNames.value) return;
  const name = randomRaceName(raceNames.value, sexOfGender(store.biography.gender));
  if (name) store.characterName = name;
}
/** The chosen background elements the Biography lists ("a list of chosen Background items"). */
const bioBackgroundElements = computed(() => [
  ...(selectedBackgroundName.value ? [{ label: 'Background', value: selectedBackgroundName.value }] : []),
  ...store.additionalBackgroundNames.map(n => ({ label: 'Background', value: n })),
  ...(selectedThemeName.value ? [{ label: 'Theme', value: selectedThemeName.value }] : []),
]);

async function loadBackgrounds() {
  loadingBg.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    const params = new URLSearchParams({ limit: '500' });
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    const url = BASE ? `${BASE}/api/builder/backgrounds?${params}` : `/api/builder/backgrounds?${params}`;
    const res = await fetch(url);
    if (res.ok) backgrounds.value = mergeHomebrew(await res.json(), 'backgrounds') as typeof backgrounds.value;
  } catch (e) { console.error(e); }
  finally { loadingBg.value = false; }
}

async function loadDeities() {
  loadingDeity.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    const params = new URLSearchParams({ limit: '500' });
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    const url = BASE ? `${BASE}/api/builder/deities?${params}` : `/api/builder/deities?${params}`;
    const res = await fetch(url);
    if (res.ok) deities.value = await res.json();
  } catch (e) { console.error(e); }
  finally { loadingDeity.value = false; }
}

// Theme — loads entry bundle for interpreter evaluation (grants features/powers)
const selectedTheme = computed({
  get: () => store.themeName ?? '',
  set: (val: string) => { store.setTheme(val || null); },
});
const themeSearch = ref('');

async function loadThemes() {
  loadingTheme.value = true;
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    // 0.8.353 (B-RULES4): POST with the build context — the server judges each theme's prerequisite (Melee-Magthere
    // Champion's "Drow, any martial class or defender role" was never judged: the list had no context).
    const url = BASE ? `${BASE}/api/builder/themes` : '/api/builder/themes';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildThemeRequestBody(store, excludeSourcesParam.value || undefined)),
    });
    if (res.ok) {
      themes.value = stampHomebrewPrereqs(
        mergeHomebrew(await res.json(), 'themes') as Array<ListItem & ThemeVerdictFields & { isHomebrew?: boolean }>, store,
      ) as typeof themes.value;
    }
  } catch (e) { console.error(e); }
  finally { loadingTheme.value = false; }
}

// ── Campaign setting (cBOm1MGLDPOHpLsToO6l, 0.8.326) ────────
// The server stamps each theme and background with its world; a row from an
// older cached response (or homebrew) falls back to the same classifier on
// what the row itself carries. "Show all" is per list and per visit.
const showAllThemes = ref(false);
const showAllBackgrounds = ref(false);
function rowSetting(r: { setting?: CampaignSetting; sourceBook?: string; campaign?: string }): CampaignSetting {
  return r.setting ?? settingOf({ sourceBook: r.sourceBook, campaign: r.campaign });
}
const settingThemes = computed(() => (showAllThemes.value ? themes.value
  : themes.value.filter(t => fitsSettings(rowSetting(t), store.campaignWorlds))));
const hiddenThemes = computed(() => themes.value.length - settingThemes.value.length);

const filteredThemes = computed(() => {
  // 0.8.353 (B-RULES4): themes this build meets first, then the rest (greyed, with the reason) — each group keeps the
  // server's alphabetical order.
  const byOffer = (rows: typeof themes.value) => [...rows].sort((a, b) => Number(!themeOfferable(a)) - Number(!themeOfferable(b)));
  if (!themeSearch.value.trim()) return hoistPinnedEntries(byOffer(settingThemes.value), isPinned);
  return hoistPinnedEntries(byOffer(settingThemes.value.filter(t => matchesSearch(themeSearch.value, [t.name]))), isPinned);
});
/** The picked theme's verdict, when this build does not meet its prerequisite. */
const selectedThemeMiss = computed(() => {
  const t = themes.value.find(r => r.internalId === selectedTheme.value);
  return t && !themeOfferable(t) ? (t.eligibilityNote || 'Prerequisite not met') : null;
});

// Selected background benefit text
const selectedBgBenefit = computed(() => {
  if (!selectedBackground.value) return null;
  const bg = backgrounds.value.find(b => b.internalId === selectedBackground.value);
  return (bg as any)?.benefit ?? null;
});

// Associated skills/languages derived from interpreter grants (data-driven
// from XML): backgrounds grant ID_INTERNAL_BACKGROUND_ASSOCIATION_* entries.
// The 41 association names in the data split cleanly: 17 are the fixed 4e
// skill list, 'All' is CB's "any one skill" idiom, and the other 23 are
// LANGUAGES (Draconic, Deep Speech, "The language of the mind"…). The old
// UI ran every one through the same +2/class-skill radio pair, which reads
// as nonsense for a language (tracker FxMGSvm2).
const SKILL_NAMES = new Set([
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
  'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
  'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery',
]);
const bgAssociations = computed(() => {
  const skills: string[] = [];
  const languages: Array<{ id: string; name: string }> = [];
  let anySkill = false;
  for (const id of store.grantedIds) {
    if (!id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_')) continue;
    const name = store.nameMap[id];
    if (!name) continue;
    if (name === 'All') anySkill = true;
    else if (SKILL_NAMES.has(name)) skills.push(name);
    else languages.push({ id, name });
  }
  return { skills, languages, anySkill };
});

/** The background's own rule asks for a pick of its own (not the one-benefit picker below): a language, or —
 *  0.8.358 — a printed benefit's weapon or skill, or the race of "Birth - Among Another Race". */
const bgAsksLanguage = computed(() => {
  const ids = new Set(((store.backgroundBundle ?? []) as Array<{ internalId: string }>).map(e => e.internalId));
  return (store.pendingSelections as Array<{ selectionType: string; sourceEntryId: string }>)
    .some(s => BACKGROUND_CHOICE_TYPES.includes(s.selectionType) && ids.has(s.sourceEntryId));
});

// ONE benefit per background (PHB: "select one of the following background
// benefits" — a user's photo of the page, tracker VM12jW1I). Skill picks
// stay in the legacy "Background Skill:{skill}" keys; a language pick lives
// in "Language (Background)" (the sheet's languages list resolves it via
// the name map). store.setBackgroundBenefit clears siblings on every write.
const LANG_KEY = 'Language (Background)';

// 0.8.358 (7hTjsLRhOf0zEe8O6MVZ): a background with a printed benefit of its OWN beside its associated
// skills (Adventurer's Scion's reroll, six more from the same article, Urban Shaman) — the book's rule is one
// benefit, and the printed one is an option like the others. It is an element of the Background Benefit select
// ("Adventurer's Scion Benefit"); the select's options are asked once, when a background that has picks is chosen.
const benefitOptions = ref<BenefitOption[]>([]);
const bgHasPicks = computed(() => bgAssociations.value.skills.length > 0 || bgAssociations.value.languages.length > 0 || bgAssociations.value.anySkill);
watch(() => [selectedBackground.value, bgHasPicks.value] as const, async ([bg, picks]) => {
  if (!bg || !picks || benefitOptions.value.length) return;
  try { benefitOptions.value = await loadCategoryOptions(BACKGROUND_BENEFIT_CATEGORY); } catch { /* offline: the skills are offered alone, as before */ }
}, { immediate: true });
const selectedBgName = computed(() => backgrounds.value.find(b => b.internalId === selectedBackground.value)?.name ?? '');
/** The selected background's own benefit as a pick: its element and its printed words. */
const ownBenefit = computed((): { id: string; text: string } | null => {
  if (!bgHasPicks.value) return null;
  const opt = ownBenefitOption(selectedBgName.value, benefitOptions.value);
  return opt ? { id: opt.internalId, text: selectedBgBenefit.value ?? '' } : null;
});
/** A pick recorded as an ELEMENT of the select (the printed benefit, or a Character Builder save's "+2 to Arcana")
 *  read back as the picker's own kinds, so it shows as the chosen row. */
const elementBenefit = computed((): { kind: string; target: string } | null => {
  const id = store.resolvedChoices[BACKGROUND_BENEFIT_KEY];
  if (!id) return null;
  if (ownBenefit.value?.id === id) return { kind: 'own', target: id };
  const name = benefitOptions.value.find(o => o.internalId === id)?.name ?? store.nameMap[id] ?? '';
  const read = readBenefitOption(name);
  if (!read || read.kind === 'own') return { kind: 'own', target: id };
  if (read.kind === 'lang') {
    const lang = bgAssociations.value.languages.find(l => l.name.toLowerCase() === read.target.toLowerCase());
    return { kind: 'lang', target: lang?.id ?? id };
  }
  return read;
});
const currentBgBenefit = computed((): { kind: string; target: string } | null => {
  const lang = store.resolvedChoices[LANG_KEY];
  if (lang) return { kind: 'lang', target: lang };
  for (const [key, val] of Object.entries(store.resolvedChoices)) {
    if (key.startsWith('Background Skill:') && (val === 'bonus' || val === 'class')) {
      return { kind: val, target: key.slice('Background Skill:'.length) };
    }
  }
  return elementBenefit.value;
});
// Older saves could stack picks — advisory, never a block.
const bgBenefitCount = computed(() => {
  let n = store.resolvedChoices[LANG_KEY] ? 1 : 0;
  for (const [key, val] of Object.entries(store.resolvedChoices)) {
    if (key.startsWith('Background Skill:') && (val === 'bonus' || val === 'class')) n++;
  }
  if (store.resolvedChoices[BACKGROUND_BENEFIT_KEY]) n++;
  return n;
});
const isOwnPicked = computed(() => currentBgBenefit.value?.kind === 'own' && bgBenefitCount.value === 1);
function pickOwnBenefit() {
  if (ownBenefit.value) void store.setBackgroundBenefit('own', ownBenefit.value.id);
}
function isBgPicked(kind: string, target: string): boolean {
  const cur = currentBgBenefit.value;
  return !!cur && cur.kind === kind && cur.target === target && bgBenefitCount.value === 1;
}
function pickBgBenefit(kind: 'bonus' | 'class', skill: string) {
  store.setBackgroundBenefit(kind, skill);
}
// Language row: one radio + a dropdown of the background's languages.
const langPick = ref('');
const isLangPicked = computed(() =>
  currentBgBenefit.value?.kind === 'lang' && bgBenefitCount.value === 1);
function pickBgLanguage() {
  const id = langPick.value || bgAssociations.value.languages[0]?.id || '';
  if (id) { langPick.value = id; store.setBackgroundBenefit('lang', id); }
}
function onLangDropdownChange() {
  if (isLangPicked.value) pickBgLanguage();
}
// "Any one skill" (the 'All' association): dropdown + the same two kinds.
const ALL_SKILLS = [...SKILL_NAMES];
const anySkillPick = ref('');
const isAnyPicked = (kind: string) => {
  const cur = currentBgBenefit.value;
  return !!cur && cur.kind === kind && bgBenefitCount.value === 1
    && !bgAssociations.value.skills.includes(cur.target) && cur.kind !== 'lang';
};
function pickAnySkill(kind: 'bonus' | 'class') {
  const skill = anySkillPick.value || 'Acrobatics';
  anySkillPick.value = skill;
  store.setBackgroundBenefit(kind, skill);
}
function onAnySkillDropdownChange() {
  const cur = currentBgBenefit.value;
  if (cur && isAnyPicked(cur.kind)) pickAnySkill(cur.kind as 'bonus' | 'class');
}
// Keep the dropdowns mirroring an externally-loaded pick (saved character).
watch(currentBgBenefit, (cur) => {
  if (!cur || cur.kind === 'own') return;
  if (cur.kind === 'lang') langPick.value = cur.target;
  else if (!bgAssociations.value.skills.includes(cur.target)) anySkillPick.value = cur.target;
}, { immediate: true });
function clearBgBenefit() {
  store.setBackgroundBenefit(null);
}
function addExtraBackground(name: string) {
  if (name && !store.additionalBackgroundNames.includes(name)) {
    store.toggleAdditionalBackground(name);
  }
}

const settingBackgrounds = computed(() => (showAllBackgrounds.value ? backgrounds.value
  : backgrounds.value.filter(b => fitsSettings(rowSetting(b), store.campaignWorlds))));
const hiddenBackgrounds = computed(() => backgrounds.value.length - settingBackgrounds.value.length);

const filteredBackgrounds = computed(() => {
  if (!bgSearch.value.trim()) return hoistPinnedEntries(settingBackgrounds.value, isPinned);
  return hoistPinnedEntries(settingBackgrounds.value.filter(b =>
    matchesSearch(bgSearch.value, [b.name, (b as any).benefit])
  ), isPinned);
});

const filteredDeities = computed(() => {
  if (!deitySearch.value.trim()) return hoistPinnedEntries(deities.value, isPinned);
  return hoistPinnedEntries(deities.value.filter(d => matchesSearch(deitySearch.value, [d.name])), isPinned);
});

function previewEntry(internalId: string, list: { id: string; internalId: string; name: string }[]) {
  const entry = list.find(e => e.internalId === internalId || e.name === internalId);
  // Desktop pane only — on touch this would pop the fullscreen detail
  // drawer every time a deity/background/theme is picked. The explicit
  // (i) buttons still open details on any screen size.
  if (entry && typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', entry.id, entry.name);
  }
}

/**
 * Bug 3 MVP: deity click handler.
 *  - If clicking the currently-primary deity → clear it.
 *  - If no primary set → make this the primary.
 *  - Otherwise → toggle as an "also worships" entry.
 * The primary still drives bundle loading + domain/channel-divinity grants;
 * additional deities are for "Worshipper of X" feat prereqs and RP.
 */
function onDeityClick(internalId: string) {
  if (selectedDeity.value === internalId) {
    selectedDeity.value = '';
  } else if (!selectedDeity.value) {
    selectedDeity.value = internalId;
  } else {
    store.toggleAdditionalDeity(internalId);
  }
}

watch(selectedBackground, (val) => { if (val) previewEntry(val, backgrounds.value); });
watch(selectedDeity, (val) => { if (val) previewEntry(val, deities.value); });
watch(selectedTheme, (val) => { if (val) previewEntry(val, themes.value); });

onMounted(() => {
  loadBackgrounds();
  loadDeities();
  loadThemes();
});

watch([excludeSourcesParam, homebrewLoadVersion], () => { loadBackgrounds(); loadDeities(); loadThemes(); });
// 0.8.353 (B-RULES4): the theme verdicts follow the build (race, class, role, skills, multiclass, subrace).
let themeReloadTimer: ReturnType<typeof setTimeout> | null = null;
watch(() => themeEligibilityKey(store), () => {
  if (themeReloadTimer) clearTimeout(themeReloadTimer);
  themeReloadTimer = setTimeout(() => { themeReloadTimer = null; loadThemes(); }, 400);
});
</script>

<template>
  <div class="details-step">
    <!-- Identity card: name + alignment + live summary -->
    <section class="details-card details-card--identity" data-focus-type="Alignment">
      <h3 class="details-card-title">Identity</h3>
      <div class="form-group">
        <label class="form-label">Character Name</label>
        <div class="name-row">
          <input
            v-model="store.characterName"
            type="text"
            class="form-input name-input"
            placeholder="Enter your character's name..."
            aria-label="Character name"
          />
          <button v-if="canRandomName" type="button" class="btn btn--sm name-roll" :title="randomNameTitle"
                  data-testid="random-name" @click="rollName"><UiGlyph name="dices" /> Random</button>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Alignment</label>
        <div class="alignment-options">
          <button
            v-for="a in alignments"
            :key="a"
            class="alignment-btn"
            :class="{ selected: selectedAlignment === a }"
            @click="customAlignment = false; selectedAlignment = a"
          >{{ a }}</button>
          <button
            class="alignment-btn"
            :class="{ selected: customAlignment }"
            title="Houserule frameworks welcome — type any alignment or code you like"
            @click="customAlignment = true"
          >Custom…</button>
        </div>
        <input
          v-if="customAlignment"
          v-model="selectedAlignment"
          class="form-input"
          maxlength="60"
          placeholder="Your own alignment (e.g. Neutral Good, an allegiance, a creed…)"
        />
      </div>

      <!-- The world this character is played in (cBOm1MGLDPOHpLsToO6l): the theme and background
           lists narrow to it and to the general entries; each list keeps a "show all". -->
      <!-- 2026-11: more than one world may be ticked, and an optional switch hides the
           other worlds' books in every builder list (useBuilderSourceFilter). -->
      <fieldset class="form-group setting-fieldset" data-testid="campaign-settings">
        <legend class="form-label">Campaign setting <span class="optional">(optional — tick more than one to mix worlds)</span></legend>
        <div class="setting-worlds">
          <label v-for="c in CAMPAIGN_SETTINGS" :key="c.id" class="setting-world">
            <input type="checkbox" :checked="store.campaignWorlds.includes(c.id)" @change="store.toggleCampaignWorld(c.id as CampaignSetting)" />
            {{ c.label }}
          </label>
        </div>
        <p v-if="!store.campaignWorlds.length" class="form-hint">None ticked: any setting, nothing hidden.</p>
        <p v-else-if="store.campaignWorlds.length === 1 && store.campaignWorlds[0] === 'nentir'" class="form-hint">
          Themes and backgrounds tied to another world (Forgotten Realms, Eberron, Dark Sun…) are hidden; the general ones show.
        </p>
        <p v-else class="form-hint">
          Themes and backgrounds show {{ store.campaignWorlds.map(w => SETTING_LABEL[w]).join(', ') }} and the ones for any world.
        </p>
        <label v-if="store.campaignWorlds.length" class="setting-showall" data-testid="setting-filter">
          <input type="checkbox" :checked="store.settingFilter" @change="store.setSettingFilter(($event.target as HTMLInputElement).checked)" />
          Only show material for {{ store.campaignWorlds.length > 1 ? 'these settings' : 'this setting' }} in every list (races, classes, feats, powers, paths, destinies, items)
        </label>
        <p v-if="store.campaignWorlds.length && store.settingFilter" class="form-hint">
          Hidden: books that belong wholly to another world
          <template v-if="settingBooks.length">({{ settingBooks.join(', ') }})</template>.
          Material from general books and from Dragon issues always shows, even when an article was written for one world.
        </p>
      </fieldset>

      <p v-if="store.raceName && store.className" class="identity-summary">
        Level {{ store.level }} {{ store.raceName }} {{ store.classDisplayName }}<template v-if="selectedAlignment"> · {{ selectedAlignment }}</template>
      </p>
    </section>

    <!-- Deity (primary + "also worships") -->
    <section class="details-card" data-focus-type="Deity">
    <h3 class="details-card-title">Faith</h3>
    <div class="form-group">
      <label class="form-label">
        Deity <span class="optional">(optional)</span>
        <span v-if="!selectedDeity || deityExpanded" class="deity-hint">— click your primary first; click others to also worship them (for feat prereqs)</span>
      </label>

      <!-- Collapsed: chosen deity as a chip -->
      <div v-if="selectedDeity && !deityExpanded" class="picked-row">
        <span class="picked-name">{{ selectedDeityName || 'Chosen' }}</span>
        <span v-if="store.additionalDeityIds.length" class="picked-extra">+ {{ store.additionalDeityIds.length }} also worshipped</span>
        <button class="btn btn--sm" @click="deityExpanded = true">Change</button>
        <!-- S11 (E7, qvFrqQnr): with a primary chosen, a click on another deity only ADDED it as "also
             worships", so the primary read as stuck. Clear here, or "Make primary" on any row below. -->
        <button class="btn btn--sm btn--ghost" @click="selectedDeity = ''">Clear</button>
      </div>

      <template v-if="!selectedDeity || deityExpanded">
      <input v-model="deitySearch" :title="SEARCH_SYNTAX_HINT" type="text" class="form-input" placeholder="Search deities..." aria-label="Search deities" />
      <div class="pick-list" v-if="!loadingDeity" v-search-highlight="deitySearch">
        <div
          v-for="d in filteredDeities" :key="d.id"
          class="pick-item"
          :class="{
            selected: selectedDeity === d.internalId,
            'selected-additional': store.additionalDeityIds.includes(d.internalId),
          }"
          @click="onDeityClick(d.internalId)"
        >
          <span class="pick-check" v-if="selectedDeity === d.internalId">&#x2713;</span>
          <span class="pick-check additional" v-else-if="store.additionalDeityIds.includes(d.internalId)">+</span>
          <span class="pick-name">{{ d.name }}</span>
          <span v-if="selectedDeity === d.internalId" class="deity-badge primary">Primary</span>
          <span v-else-if="store.additionalDeityIds.includes(d.internalId)" class="deity-badge additional">Also worships</span>
          <!-- S11 (E7, qvFrqQnr): a way to CHANGE the primary without clearing it first — the row click
               keeps its "also worships" meaning once a primary is set. -->
          <button
            v-if="selectedDeity && selectedDeity !== d.internalId"
            type="button" class="btn btn--sm btn--ghost deity-make-primary"
            :aria-label="`Make ${d.name} your primary deity`"
            @click.stop="selectedDeity = d.internalId"
          >Make primary</button>
          <button type="button" class="pick-info-btn" :aria-label="`View ${d.name} details`" @click.stop="emit('preview', d.id, d.name)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
          </button>
        </div>
      </div>
      <button v-if="selectedDeity && deityExpanded" class="btn btn--sm picker-done" @click="deityExpanded = false">Done</button>
      </template>
    </div>
    </section>

    <!-- Background -->
    <section class="details-card" data-focus-type="Background">
    <h3 class="details-card-title">Story</h3>
    <div class="form-group">
      <label class="form-label">Background <span class="optional">(optional)</span></label>

      <div v-if="selectedBackground && !bgExpanded" class="picked-row">
        <span class="picked-name">{{ selectedBackgroundName || 'Chosen' }}</span>
        <button class="btn btn--sm" @click="bgExpanded = true">Change</button>
        <button class="btn btn--sm btn--ghost" @click="selectedBackground = ''">Clear</button>
      </div>

      <!-- Extra backgrounds, CB-style: pure story — the one benefit above
           stays with the primary (tracker SHbCMy63). -->
      <div v-if="selectedBackground" class="bg-additional">
        <span
          v-for="n in store.additionalBackgroundNames" :key="n"
          class="bg-additional-chip"
        >
          {{ n }}
          <button type="button" class="bg-additional-x" :aria-label="`Remove ${n}`" @click="store.toggleAdditionalBackground(n)">✕</button>
        </span>
        <select
          class="form-input bg-additional-add"
          aria-label="Add another background (story only)"
          :value="''"
          @change="addExtraBackground(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"
        >
          <option value="" disabled>+ Add background (story only)…</option>
          <option
            v-for="b in backgrounds.filter(b => b.internalId !== selectedBackground && !store.additionalBackgroundNames.includes(b.name))"
            :key="b.id" :value="b.name"
          >{{ b.name }}</option>
        </select>
      </div>

      <template v-if="!selectedBackground || bgExpanded">
      <input v-model="bgSearch" :title="SEARCH_SYNTAX_HINT" type="text" class="form-input" placeholder="Search backgrounds by name or benefit..." aria-label="Search backgrounds" />
      <label v-if="store.campaignSetting && (hiddenBackgrounds > 0 || showAllBackgrounds)" class="setting-showall">
        <input v-model="showAllBackgrounds" type="checkbox" />
        Show all backgrounds<template v-if="!showAllBackgrounds"> ({{ hiddenBackgrounds }} from other worlds hidden)</template>
      </label>
      <div class="pick-list" v-if="!loadingBg" v-search-highlight="bgSearch">
        <div
          v-for="b in filteredBackgrounds" :key="b.id"
          class="pick-item" :class="{ selected: selectedBackground === b.internalId }"
          @click="selectedBackground = selectedBackground === b.internalId ? '' : b.internalId; bgExpanded = false"
        >
          <span class="pick-check" v-if="selectedBackground === b.internalId">&#x2713;</span>
          <span class="pick-name">{{ b.name }}</span>
          <span v-if="rowSetting(b) !== 'any'" class="pick-setting">{{ SETTING_LABEL[rowSetting(b)] }}</span>
          <span v-if="(b as any).benefit" class="pick-detail">{{ (b as any).benefit }}</span>
          <button type="button" class="pick-info-btn" :aria-label="`View ${b.name} details`" @click.stop="emit('preview', b.id, b.name)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
          </button>
        </div>
      </div>
      </template>
      <!-- A printed benefit that is one of the picks below is said there, as a pick; said here it read as
           something the character already has. -->
      <p v-if="selectedBgBenefit && !ownBenefit" class="form-hint benefit-text">{{ selectedBgBenefit }}</p>
      <!-- Some backgrounds (Born Under a Bad Sign) carry a pure-text benefit
           with no skill choice — say so, or the benefit prompt reads like a
           broken picker (Reddit launch thread). -->
      <p v-if="selectedBackground && bgAssociations.skills.length === 0 && bgAssociations.languages.length === 0 && !bgAssociations.anySkill && !bgAsksLanguage" class="form-hint bg-no-choice">
        This background's benefit applies as written — there's no extra pick to make.
      </p>
      <!-- 0.8.354 (WVnUP6qJ, found beside it): a background whose rule is "one language of your choice"
           (Dragon Coast, Luruar, Explorer/Guide and six more) asked for it on no tab at all. -->
      <InlineChoices
        v-if="selectedBackground"
        :selection-types="BACKGROUND_CHOICE_TYPES"
        source-bundle="background"
        @preview="(id, name) => emit('preview', id, name)"
      />
      <!-- ONE background benefit (PHB p.178: "select one of the following").
           The old per-skill radio grid handed out every benefit at once,
           offered no de-select, and ran languages through skill options
           (a user's tracker trio, 2026-08-26). -->
      <div v-if="bgHasPicks" class="bg-skill-choices">
        <div class="bg-benefit-head">
          <p class="form-hint">Background benefit — choose one:</p>
          <button v-if="currentBgBenefit" type="button" class="btn btn--sm btn--ghost" @click="clearBgBenefit">Clear</button>
        </div>
        <label v-if="ownBenefit" class="bg-own-row" data-testid="bg-own-benefit">
          <input type="radio" name="bg-benefit" :checked="isOwnPicked" @change="pickOwnBenefit" />
          <span class="bg-own-text"><strong>{{ selectedBgName }}'s own benefit</strong><template v-if="ownBenefit.text"> — {{ ownBenefit.text }}</template></span>
        </label>
        <p v-if="bgBenefitCount > 1" class="form-hint bg-benefit-advisory">
          This character has {{ bgBenefitCount }} background benefits picked (from an older save —
          the book allows one). Picking below keeps just your pick; leaving it alone keeps them all,
          if that's your table's house rule.
        </p>
        <div v-for="skill in bgAssociations.skills" :key="skill" class="bg-skill-row">
          <span class="bg-skill-name">{{ skill }}</span>
          <label class="bg-skill-option">
            <input type="radio" name="bg-benefit" :checked="isBgPicked('bonus', skill)" @change="pickBgBenefit('bonus', skill)" />
            +2 bonus
          </label>
          <label class="bg-skill-option">
            <input type="radio" name="bg-benefit" :checked="isBgPicked('class', skill)" @change="pickBgBenefit('class', skill)" />
            Add to class skills
          </label>
        </div>
        <div v-if="bgAssociations.anySkill" class="bg-skill-row">
          <select v-model="anySkillPick" class="form-input bg-benefit-select" aria-label="Choose a skill" @change="onAnySkillDropdownChange">
            <option value="" disabled>Any skill…</option>
            <option v-for="s in ALL_SKILLS" :key="s" :value="s">{{ s }}</option>
          </select>
          <label class="bg-skill-option">
            <input type="radio" name="bg-benefit" :checked="isAnyPicked('bonus')" @change="pickAnySkill('bonus')" />
            +2 bonus
          </label>
          <label class="bg-skill-option">
            <input type="radio" name="bg-benefit" :checked="isAnyPicked('class')" @change="pickAnySkill('class')" />
            Add to class skills
          </label>
        </div>
        <div v-if="bgAssociations.languages.length > 0" class="bg-skill-row">
          <label class="bg-skill-option bg-lang-option">
            <input type="radio" name="bg-benefit" :checked="isLangPicked" @change="pickBgLanguage" />
            Learn a language:
          </label>
          <select v-model="langPick" class="form-input bg-benefit-select" aria-label="Choose a language" @change="onLangDropdownChange">
            <option value="" disabled>Pick one…</option>
            <option v-for="l in bgAssociations.languages" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select>
        </div>
      </div>
    </div>
    </section>

    <!-- Theme -->
    <section class="details-card" data-focus-type="Theme">
    <h3 class="details-card-title">Theme</h3>
    <div class="form-group">
      <label class="form-label">Theme <span class="optional">(optional)</span></label>

      <div v-if="selectedTheme && !themeExpanded" class="picked-row">
        <span class="picked-name">{{ selectedThemeName || 'Chosen' }}</span>
        <span v-if="selectedThemeMiss" class="pick-miss" data-testid="theme-picked-miss">{{ selectedThemeMiss }}</span>
        <button class="btn btn--sm" @click="themeExpanded = true">Change</button>
        <button class="btn btn--sm btn--ghost" @click="selectedTheme = ''">Clear</button>
      </div>

      <template v-if="!selectedTheme || themeExpanded">
      <input v-model="themeSearch" :title="SEARCH_SYNTAX_HINT" type="text" class="form-input" placeholder="Search themes..." aria-label="Search themes" />
      <label v-if="store.campaignSetting && (hiddenThemes > 0 || showAllThemes)" class="setting-showall">
        <input v-model="showAllThemes" type="checkbox" />
        Show all themes<template v-if="!showAllThemes"> ({{ hiddenThemes }} from other worlds hidden)</template>
      </label>
      <div class="pick-list" v-if="!loadingTheme" v-search-highlight="themeSearch">
        <div
          v-for="t in filteredThemes" :key="t.id"
          class="pick-item" :class="{ selected: selectedTheme === t.internalId, ineligible: !themeOfferable(t) }"
          :title="t.eligibilityNote || undefined"
          :data-theme-eligible="t.eligible === false ? 'no' : 'yes'"
          @click="selectedTheme = selectedTheme === t.internalId ? '' : t.internalId; themeExpanded = false"
        >
          <span class="pick-check" v-if="selectedTheme === t.internalId">&#x2713;</span>
          <span class="pick-name">{{ t.name }}</span>
          <span v-if="!themeOfferable(t) && t.eligibilityNote" class="pick-miss">{{ t.eligibilityNote }}</span>
          <span v-if="rowSetting(t) !== 'any'" class="pick-setting">{{ SETTING_LABEL[rowSetting(t)] }}</span>
          <button type="button" class="pick-info-btn" :aria-label="`View ${t.name} details`" @click.stop="emit('preview', t.id, t.name)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
          </button>
        </div>
      </div>
      </template>
      <!-- Theme feature choices (companion type, power selection, etc.) -->
      <InlineChoices
        v-if="selectedTheme"
        :selection-types="THEME_CHOICE_TYPES"
        source-bundle="theme"
        @preview="(id, name) => emit('preview', id, name)"
      />
    </div>
    </section>

    <BiographyCard :background-elements="bioBackgroundElements" />
  </div>
</template>

<style scoped>
/* Two-column card grid — the old single 500px stack read as a dumping
 * ground ("everything just stacked in there", the maintainer 2026-07-23). */
.details-step {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: var(--space-4);
  align-items: start;
  max-width: 1000px;
}

.details-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}

.details-card-title {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--accent-gold);
}

.identity-summary {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--space-3);
}

/* Collapsed picker: the chosen thing as a chip row */
.picked-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid rgba(196, 163, 90, 0.3);
  border-radius: var(--border-radius);
}
.picked-name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  color: var(--accent-gold);
  font-size: var(--text-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.picked-extra { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }
.picker-done { align-self: flex-end; }

.form-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.form-label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-accent);
}

.optional {
  font-weight: 400;
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.form-input {
  padding: var(--space-3) var(--space-4);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-base);
 
}

.form-input:focus { border-color: var(--accent-gold); }
.form-input::placeholder { color: var(--text-muted); }

.name-row { display: flex; gap: var(--space-2); align-items: stretch; }
.name-row .name-input { flex: 1; min-width: 0; }
.name-roll { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; min-height: 0; }
.name-input {
  font-size: var(--text-lg);
  font-weight: 600;
}

.form-select {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
  max-height: 200px;
}

.form-select:focus { border-color: var(--accent-gold); }

.form-select option {
  background: var(--bg-surface);
  color: var(--text-primary);
}

/* ── Alignment ────────────────────────────────────────────── */
.alignment-options {
  display: flex;
  gap: 1px;
  background: var(--border-subtle);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.alignment-btn {
  flex: 1;
  padding: var(--space-2) var(--space-2);
  background: var(--bg-surface);
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s ease;
  white-space: nowrap;
}

.alignment-btn:hover { background: var(--bg-hover); }
/* 0.8.357 (P3): six choices do not fit one row of a phone — "Custom…" was cut off by the edge of the screen, out
   of reach. Three to a row there, each a full thumb high. */
@media (max-width: 520px) {
  .alignment-options { flex-wrap: wrap; }
  .alignment-btn { flex: 1 1 30%; min-height: 40px; }
}
.alignment-btn.selected {
  background: var(--bg-active);
  color: var(--accent-gold);
}

/* ── Summary ──────────────────────────────────────────────── */
.details-summary {
  padding: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  text-align: center;
}

.summary-title {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
}

.summary-desc {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin-top: var(--space-1);
}

.summary-detail {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-top: var(--space-1);
}

.pick-list {
  max-height: 200px;
  overflow-y: auto;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  margin-top: var(--space-1);
  display: flex;
  flex-direction: column;
}

.pick-item {
  display: grid;
  grid-template-columns: auto 1fr 44px;
  gap: 6px;
  align-items: center;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: none;
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
  text-align: left;
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.pick-item > .pick-name,
.pick-item > .pick-detail {
  grid-column: 2;
}
/* Pin the two lines to explicit rows and visually tie the grey benefit
   line to ITS OWN row — with implicit placement + tight row borders the
   benefit read as belonging to the row BELOW (tracker iWsNgASB:
   "offset by one, follows search order"). */
.pick-item > .pick-name { grid-row: 1; }
.pick-item > .pick-detail {
  grid-row: 2;
  padding-left: 14px;
  position: relative;
}
.pick-item > .pick-detail::before {
  content: '\21B3'; /* ↳ — points back up at the name it belongs to */
  position: absolute;
  left: 0;
  opacity: 0.6;
}
/* The grid-row pin above controls ORDER, not HEIGHT. .pick-list is a flex
   column, and .pick-item's explicit min-height:44px (not auto) disables
   flexbox's automatic content-based minimum — so flex-shrink (default 1)
   squashes EVERY row to exactly 44px. One-line rows fit; a two-line row's
   benefit text overflows its own box and paints inside the NEXT row's box,
   reading as "belongs to the row below" (tracker
   iWsNgASB, round 2 — the grid-row fix solved ordering, not sizing). */
.pick-item:has(.pick-detail) {
  flex-shrink: 0;
}
.pick-item > .pick-info-btn {
  grid-column: 3;
  grid-row: 1 / -1;
}
.pick-item:last-child { border-bottom: none; }
/* 0.8.353 (B-RULES4): a theme this build does not meet — still pickable (house rules), greyed with its reason. */
.pick-item.ineligible > .pick-name { color: var(--text-muted); opacity: 0.6; }
.pick-miss { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.pick-item:hover { background: var(--bg-hover); }
.pick-item.selected {
  background: rgba(196,163,90,0.08);
  box-shadow: inset 3px 0 0 var(--accent-gold);
}
.pick-item.selected-additional {
  background: rgba(196,163,90,0.04);
  box-shadow: inset 3px 0 0 rgba(196,163,90,0.45);
}
.pick-check {
  color: var(--accent-gold);
  font-weight: 700;
  grid-row: 1;
  grid-column: 1;
}
.pick-check.additional {
  color: rgba(196,163,90,0.75);
  font-size: 1.1em;
}
.deity-hint {
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--text-muted);
  margin-left: 6px;
}
.deity-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 2px 6px;
  border-radius: var(--border-radius-sm);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-left: 6px;
}
.deity-badge.primary {
  color: var(--accent-gold);
  background: rgba(196,163,90,0.15);
}
.deity-badge.additional {
  color: var(--text-secondary);
  background: rgba(255,255,255,0.05);
}

.pick-name { font-weight: 500; }
/* The world a theme or background belongs to (0.8.326). */
.pick-setting {
  font-size: var(--text-3xs); font-weight: 600; padding: 0 6px; border-radius: 999px; flex-shrink: 0;
  color: var(--accent-gold); border: 1px solid rgba(196, 163, 90, 0.4); background: rgba(196, 163, 90, 0.08);
}
.setting-showall { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: var(--text-xs); color: var(--text-secondary); cursor: pointer; }
.setting-fieldset { border: none; padding: 0; margin: 0 0 var(--space-3); min-width: 0; }
.setting-worlds { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 4px 0; }
.setting-world { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--text-primary); cursor: pointer; }
.pick-detail {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pick-info-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  background: transparent;
  color: var(--text-muted);
  border: none;
  border-left: 1px solid var(--border-subtle);
  border-radius: 0;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
  padding: 0;
}

.pick-info-btn:hover,
.pick-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.1);
  color: var(--accent-gold);
  outline: none;
}

.bg-no-choice { color: var(--text-muted); font-style: italic; }
.benefit-text {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  margin: var(--space-1) 0 0;
  font-style: italic;
  line-height: 1.4;
}

/* ── Background Associated Skill Choices ──────────────────── */
.bg-skill-choices {
  padding: var(--space-3);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  margin-top: var(--space-2);
}

.bg-skill-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-1) 0;
}

.bg-skill-name {
  font-weight: 600;
  font-size: var(--text-sm);
  color: var(--text-accent);
  min-width: 100px;
}

.bg-skill-option {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  cursor: pointer;
}

.bg-skill-option input { cursor: pointer; }
/* The background's printed benefit as one of the picks: its words run to two or three lines. */
.bg-own-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-1) 0 var(--space-2);
  margin-bottom: var(--space-1);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.4;
  cursor: pointer;
}
.bg-own-row input { margin-top: 3px; cursor: pointer; flex: none; }
.bg-own-text strong { color: var(--text-accent); font-weight: 600; }
.bg-benefit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.bg-benefit-advisory {
  color: var(--accent-gold, #c4a35a);
  font-style: italic;
}
.bg-benefit-select {
  min-width: 0;
  max-width: 220px;
  min-height: 34px;
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
}
.bg-lang-option { flex: none; }
.bg-additional {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  margin-top: var(--space-2);
}
.bg-additional-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}
.bg-additional-x {
  background: none; border: none; color: var(--text-muted);
  cursor: pointer; padding: 0 2px; font-size: var(--text-2xs);
}
.bg-additional-add {
  max-width: 240px;
  min-height: 34px;
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-xs);
}
</style>
