<script setup lang="ts">
/**
 * Entry detail drawer — shows full information about a race, class, feat, etc.
 *
 * Slides in from the right, overlaying the summary panel.
 * Fetches the full entry detail from the API when opened.
 */
import { skillAbilityUsed, type SkillAbilityKey } from '../../utils/skillAbilityUsed.js';
import { ref, watch, computed } from 'vue';
import PowerCardV3, { type PowerCardData } from './PowerCardV3.vue';
import { collectExtraLines, bookOrderSlots, withStoredOrder } from '../powercards/types.js';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { associatedPowerVerdict, characterPowerNames } from '../../utils/featAssociatedPowers.js';
import { choicePrereqName, featsNamingChoice, type FeatPrereqRow, type FeatPrereqSource } from '../../utils/featsNamingChoice.js';
import { SKILL_ABILITY_MAP } from '@heroic4e/shared/rules/constants.js';
import {
  buildLinkIndex, linkDescription, isPlainTextDescription, type TextSegment,
} from '../../utils/entryTextLinks.js';
import { fixRunOnText } from '../../utils/textFix.js';
import { grantedByFor } from '../../utils/grantedBy.js';
import { safeHtml } from '../../utils/safeHtml.js';
import { powersWithKeyedLine, type KeyedPowerRow, type KeyedPowerSource } from '../../utils/keyedPowerLines.js';
import { exceptionOf, type SourceExceptionKind } from '../../utils/sourceExceptions.js';
import { useBuilderSourceFilter } from '../../composables/useBuilderSourceFilter.js';

const store = useBuilderV3Store();

const props = defineProps<{
  entryId: string | null;
  entryName?: string;
  /** If true, renders inline (no overlay/teleport) for the right panel. */
  inline?: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

interface EntryDetail {
  id: string;
  internalId?: string | null;
  name: string;
  category: string;
  sourceBook: string;
  flavor: string | null;
  description: string;
  fields: Record<string, string>;
  rulesText: string | null;
}

const detail = ref<EntryDetail | null>(null);
/** 0.8.363 (t408qZfh): allow or ban this one entry for this character, whatever its book's switch says
 *  (store `sourceExceptions`; listed with a remove button in the Sources filter). */
const { isSourceBookExcluded, campaignVerdictOf, campaignRuleNames } = useBuilderSourceFilter();
/** 0.8.365: what the character's campaign rules on this entry (the DM's campaign settings), said in the preview. */
const campaignRule = computed(() => (detail.value
  ? campaignVerdictOf({ id: detail.value.id, internalId: detail.value.internalId ?? null, sourceBook: detail.value.sourceBook ?? null })
  : null));
const canSetException = computed(() => !!detail.value && !String(detail.value.id).startsWith('homebrew:'));
const sourceException = computed(() => (detail.value
  ? exceptionOf(store.sourceExceptions, { id: detail.value.id, internalId: detail.value.internalId ?? null })
  : null));
const bookOff = computed(() => !!detail.value && isSourceBookExcluded(detail.value.sourceBook));
function toggleSourceException(kind: SourceExceptionKind): void {
  const d = detail.value;
  if (!d) return;
  store.setSourceException(
    { id: d.id, internalId: d.internalId ?? null, name: d.name, category: d.category, sourceBook: d.sourceBook ?? null },
    sourceException.value === kind ? null : kind,
  );
}
/** (QmCJr3ng): a feat's "Associated Powers" with the ones this character has marked. */
const associatedVerdict = computed(() => (detail.value?.category === 'feat' && detail.value.fields?.['Associated Powers']
  ? associatedPowerVerdict(detail.value.fields['Associated Powers'],
    characterPowerNames({ selectedPowerMap: store.selectedPowerMap, grantedNames: store.grantedNames }))
  : null));
const loading = ref(false);
const error = ref<string | null>(null);
const relatedPowerCards = ref<PowerCardData[]>([]);
const relatedPowerList = ref<Array<{ id: string; name: string; level: number | null; usage: string | null; display: string | null }>>([]);

// A class preview dumping 100+ power rows overwhelmed "what does this
// class feel like" browsing (UX audit 2026-08-22) — cap the list with a
// count-honest expander.
const RELATED_LIST_CAP = 16;
const relatedListExpanded = ref(false);
const visibleRelatedList = computed(() =>
  relatedListExpanded.value ? relatedPowerList.value : relatedPowerList.value.slice(0, RELATED_LIST_CAP));

async function openRelatedPower(p: { id: string; name: string }) {
  featureNav.value = props.entryId;
  await loadEntry(p.id);
}

// 0.8.360 (GYJHeDpAdKHoY6CS4Dlp): the powers a class choice changes. A power prints such a line under the
// choice's own name ("Covenant of Wrath: You also push the target …"); the list is the character's class powers
// that carry one (utils/keyedPowerLines). A row opens that power's card here, with ← Back to the choice.
const keyedLines = ref<{ label: string; className: string; rows: KeyedPowerRow[] } | null>(null);
const keyedLinesExpanded = ref(false);
const KEYED_LIST_CAP = 12;
const visibleKeyedRows = computed(() => (keyedLinesExpanded.value ? keyedLines.value?.rows ?? [] : (keyedLines.value?.rows ?? []).slice(0, KEYED_LIST_CAP)));
const classPowersForLines = new Map<string, Promise<KeyedPowerSource[]>>();
function loadClassPowersForLines(className: string): Promise<KeyedPowerSource[]> {
  let p = classPowersForLines.get(className);
  if (!p) {
    p = fetch(`${BASE}/api/builder/powers?className=${encodeURIComponent(className)}&level=30&limit=600`)
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: KeyedPowerSource[] }) => d.items ?? []);
    p.catch(() => classPowersForLines.delete(className));
    classPowersForLines.set(className, p);
  }
  return p;
}
/** Asked after the entry is shown; an answer for an entry the reader has left is dropped. */
async function loadKeyedLines(entryId: string, featureName: string): Promise<void> {
  const classes = (store.hybridQueryClassNames ?? [store.powerQueryClassName]).filter((c): c is string => !!c);
  for (const className of classes) {
    try {
      const found = powersWithKeyedLine(featureName, await loadClassPowersForLines(className));
      if (detail.value?.id !== entryId) return;
      if (found.label && found.rows.length) { keyedLines.value = { label: found.label, className, rows: found.rows }; return; }
    } catch { /* offline: the choice's own text is still shown */ }
  }
}
// (GYJHeDpA, reopened): the feats whose prerequisite names the choice being read ("Harrying Step" needs the
// persistent harrier power). The feat picker's existing `search` matches prerequisite text, so no new endpoint: ask it
// for the choice's name and keep the rows whose printed prerequisite names it (utils/featsNamingChoice).
const prereqFeats = ref<FeatPrereqRow[]>([]);
const prereqFeatsExpanded = ref(false);
const visiblePrereqFeats = computed(() => (prereqFeatsExpanded.value ? prereqFeats.value : prereqFeats.value.slice(0, KEYED_LIST_CAP)));
async function loadPrereqFeats(entryId: string, featureName: string): Promise<void> {
  const q = choicePrereqName(featureName);
  if (q.length < 3) return;
  try {
    const params = new URLSearchParams({ search: q, tier: 'epic', level: '30', limit: '600' });
    const res = await fetch(`${BASE}/api/builder/feats?${params.toString()}`);
    if (!res.ok) return;
    const data = await res.json() as { items?: FeatPrereqSource[] };
    if (detail.value?.id !== entryId) return;
    prereqFeats.value = featsNamingChoice(featureName, data.items ?? []);
  } catch { /* offline: the choice's own text is still shown */ }
}
const relatedFeatureTexts = ref<Array<{ name: string; text: string; paras?: TextSegment[][] | null; stats?: { line1: string; line2: string; line3: string; line4: string } | null; level?: number }>>([]);

// When the previewed entry is a class, also fetch the class-features list so
// the right pane can show a real feature breakdown (name + short description)
// instead of just the intro paragraph from the class's own description.
interface ClassFeatureSummary {
  name: string;
  level: number | null;
  shortDescription: string | null;
  internalId: string;
}
const classFeatureList = ref<ClassFeatureSummary[]>([]);

const powerCardFromDetail = computed<PowerCardData | null>(() => {
  const d = detail.value;
  if (!d || d.category !== 'power') return null;
  const f: Record<string, string> = (d as any).fields || {};
  if (!f['Attack'] && !f['Hit'] && !f['Effect'] && !f['Target'] && !f['Targets'] && !f['Primary Attack']) return null;
  // Multi-attack powers label the first attack 'Primary Attack'/'Primary
  // Target'; the rest of their sections flow through extraLines so nothing
  // is dropped from the preview (Thundering Armor).
  const attackKey = f['Attack'] ? 'Attack' : 'Primary Attack';
  const targetKey = f['Target'] ? 'Target' : f['Targets'] ? 'Targets' : 'Primary Target';
  const consumed = new Set<string>(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', attackKey, targetKey]);
  const extraLines = collectExtraLines(f, consumed);
  return {
    name: d.name,
    flavor: d.flavor ?? undefined,
    usage: f['Power Usage'] || (d as any).power_usage,
    type: f['Power Type'] || (d as any).power_type,
    level: (d as any).level,
    actionType: f['Action Type'] || (d as any).action_type,
    attackType: f['Attack Type'],
    attack: f[attackKey] ?? null,
    target: f[targetKey] ?? null,
    hit: f['Hit'],
    miss: f['Miss'],
    effect: f['Effect'],
    special: f['Special'],
    trigger: f['Trigger'],
    extraLines,
    // 0.8.367 (RITQlUX3): the book's order (Thundering Armor's Effect before its attack).
    ...bookOrderSlots(withStoredOrder(f, (d as any).fieldOrder), { target: targetKey, attack: attackKey }, extraLines),
    keywords: (d as any).keywords || (f['Keywords'] ? f['Keywords'].split(', ') : []),
    className: (d as any).class_name,
    display: f['Display'],
    sourceBook: d.sourceBook,
  };
});

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/** Clean internal IDs from rules text for display */
function cleanRulesText(text: string | null): string | null {
  if (!text) return null;
  // Remove lines that are just internal ID references
  const cleaned = text
    .split(/[;.]/)
    .map(s => s.trim())
    .filter(s => !s.match(/^Grant:\s*ID_/) && !s.match(/^ID_INTERNAL/) && !s.match(/^ID_FMP/) && s.length > 0)
    // Statadd fragments ("+10 Pet Hit Points", "+ABILITYMOD(con) HALF-CON")
    // are math for the engine, not prose — hide them.
    .filter(s => !s.match(/^[+-]/) && !s.match(/ABILITYMOD|HALF-[A-Z]{2,3}\b/) && !s.match(/^(Pet )?Hit Points( BEAST)?$/))
    .join('. ');
  return cleaned || null;
}

// Display field order — show the most important game info first
const PRIORITY_FIELDS = [
  'Ability Scores',
  'Speed', 'Size', 'Vision', 'Languages',
  'Skill Bonuses',
  'Role', 'Power Source', 'Key Abilities',
  'Hit Points at 1st Level', 'Hit Points per Level Gained', 'Healing Surges',
  'Bonus to Defense',
  'Armor Proficiencies', 'Weapon Proficiencies', 'Implements',
  'Trained Skills', 'Class Skills', 'Class Features',
  'Build Options',
  'Racial Traits',
];

// Fields to hide from the detail view (internal/system fields)
const HIDDEN_FIELDS = new Set([
  '_PARSED_CLASS_FEATURE', '_ParentClass', '_PowerSourceElement',
  '_RoleElement', '_SecondaryPowerSourceElement', 'Trait Package',
  'Hybrid Talent Options', 'Short Description', 'Power Name',
  'Supplemental', 'Creating', 'Powers', 'Secondary Abilities', '_Template Source',
]);

/** Clean internal IDs from field values. The declared type of entry.fields
 *  is Record<string, string> but in practice the server sometimes hands us
 *  numbers, arrays, or nulls (cb_xml field coercion is loose), so we coerce
 *  before any string-method call. Without this guard, a single non-string
 *  field in the entry being previewed crashes the entire render path. */
function cleanFieldValue(_key: string, value: unknown): string {
  if (value == null) return '';
  const str = typeof value === 'string' ? value : String(value);
  // S11 (E8, a user's Dragon Touched): a field that is a LIST OF ELEMENT IDS
  // ("Racial Traits: ID_LAD_RACIAL_TRAIT_406, ID_LAD_RACIAL_TRAIT_721, …" —
  // any id prefix, homebrew packs included) resolves to the elements' names
  // through the name map, the homebrew cache and a summaries fetch; until the
  // names land (or for an id nothing knows) the raw ids are not printed.
  if (isIdList(str)) {
    const names = idTokens(str).map(id => idNames.value.get(id)).filter((n): n is string => !!n);
    return names.join(', ');
  }
  if (str.match(/^ID_(FMP|INTERNAL)_/)) return '';
  return str;
}

const ID_LIST_RE = /^\s*(?:ID_[A-Z0-9_]+|homebrew:[^\s,]+)(?:\s*,\s*(?:ID_[A-Z0-9_]+|homebrew:[^\s,]+))*\s*,?\s*$/;
function isIdList(v: string): boolean { return ID_LIST_RE.test(v); }
function idTokens(v: string): string[] { return v.split(',').map(s => s.trim()).filter(Boolean); }

/** Element id → name, filled as the detail loads (reactive so the rows re-render). */
const idNames = ref(new Map<string, string>());
const idNamesInFlight = new Set<string>();

async function resolveIdNames(fields: Record<string, unknown> | null | undefined): Promise<void> {
  if (!fields) return;
  const wanted = new Set<string>();
  for (const v of Object.values(fields)) {
    if (typeof v === 'string' && isIdList(v)) for (const id of idTokens(v)) wanted.add(id);
  }
  const next = new Map(idNames.value);
  const unknown: string[] = [];
  for (const id of wanted) {
    if (next.has(id) || idNamesInFlight.has(id)) continue;
    // The official name map first (published homebrew elements are in it too).
    const known = store.nameMap[id];
    if (known) { next.set(id, known); continue; }
    if (id.startsWith('homebrew:')) {
      // A pack entry (or a synthesized trait "homebrew:pack:entry#trait0") from the homebrew cache.
      const { getCachedHomebrewEntries } = await import('../../utils/homebrewResolve.js');
      const hit = getCachedHomebrewEntries([id]).find(e => e.internalId === id);
      if (hit) { next.set(id, hit.name); continue; }
    } else {
      // A .part-imported element carrying its CBLoader id — the user's own packs know it by source id.
      const { useBuilderHomebrew } = await import('../../composables/useBuilderHomebrew.js');
      const fromPack = useBuilderHomebrew().findBySourceInternalId(id);
      if (fromPack?.name) { next.set(id, fromPack.name); continue; }
    }
    unknown.push(id);
  }
  idNames.value = next;
  const officialUnknown = unknown.filter(id => !id.startsWith('homebrew:'));
  if (officialUnknown.length === 0) return;
  for (const id of officialUnknown) idNamesInFlight.add(id);
  try {
    const res = await fetch(`${BASE}/api/builder/entry-summaries`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internalIds: officialUnknown.slice(0, 200) }),
    });
    if (res.ok) {
      const data = await res.json() as { entries?: Array<{ internalId: string; name: string }> };
      const merged = new Map(idNames.value);
      for (const e of data.entries ?? []) if (e.internalId && e.name) merged.set(e.internalId, e.name);
      idNames.value = merged;
    }
  } catch { /* offline — the ids stay unprinted rather than raw */ }
  finally { for (const id of officialUnknown) idNamesInFlight.delete(id); }
}

watch(detail, (d) => { void resolveIdNames(d?.fields); }, { immediate: true });

/** Compute the skill breakdown for the current character if the entry is a skill. */
const skillBreakdown = computed(() => {
  if (!detail.value || detail.value.category !== 'skill') return null;
  const name = detail.value.name;
  const ability = (SKILL_ABILITY_MAP as Record<string, string>)[name];
  if (!ability) return null;
  // 0.8.366 (75i0U1VC): a "use X instead" swap (Cincture of the Dragon Spirit, Strong-Arm Tactics) — the sheet's
  // own reading (utils/skillAbilityUsed).
  const used = skillAbilityUsed(store.context as never, name, ability as SkillAbilityKey);
  const abilityMod = used.mod;
  const halfLevel = Math.floor(store.level / 2);
  // 0.8.363 (H7cvmyZ4): the store's one answer (a feat's chosen training included).
  const isTrained = (store.trainedSkillSet as Set<string>).has(name) || store.trainedSkillNames.includes(name) ||
    [...store.grantedIds].some(id => id === `ID_INTERNAL_SKILL_TRAINING_${name.toUpperCase()}`);
  const trainedBonus = isTrained ? 5 : 0;
  const misc = store.stats.get(`${name} Misc`) ?? 0;
  const total = abilityMod + halfLevel + trainedBonus + misc;
  return {
    name,
    ability: used.ability,
    abilityMod,
    halfLevel,
    isTrained,
    trainedBonus,
    misc,
    total,
  };
});

/** Get description with fallback to _PARSED_CLASS_FEATURE or rulesText.
 *  Class features store their text in _PARSED_CLASS_FEATURE (from XML),
 *  while the description column is often empty for them. */
function getDescription(d: EntryDetail | null): string | null {
  if (!d) return null;
  return d.description || d.fields?.['_PARSED_CLASS_FEATURE'] || null;
}

function getSortedFields(fields: Record<string, unknown> | null | undefined): Array<[string, string]> {
  if (!fields) return [];
  const entries = Object.entries(fields)
    .filter(([key]) => !HIDDEN_FIELDS.has(key))
    .map(([key, val]) => [key, cleanFieldValue(key, val)] as [string, string])
    .filter(([, val]) => val.length > 0);

  return entries.sort((a, b) => {
    const aIdx = PRIORITY_FIELDS.indexOf(a[0]);
    const bIdx = PRIORITY_FIELDS.indexOf(b[0]);
    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
    if (aIdx !== -1) return -1;
    if (bIdx !== -1) return 1;
    return a[0].localeCompare(b[0]);
  });
}

/** Build compact stat-block lines from companion-shaped entry fields. */
function statsFromFields(f: Record<string, string>) {
  if (!f['Armor Class'] && !f['Hit Points at 1st Level']) return null;
  return {
    line1: [
      f['Size'] && `Size ${f['Size']}`, f['Speed'] && `Speed ${f['Speed']}`,
      f['Hit Points at 1st Level'] && `HP ${f['Hit Points at 1st Level']} (+${f['Hit Points per Level Gained'] ?? '?'} per level)`,
    ].filter(Boolean).join(' · '),
    line2: [
      f['Armor Class'] && `AC ${f['Armor Class']}`, f['Fortitude Defense'] && `Fort ${f['Fortitude Defense']}`,
      f['Reflex Defense'] && `Ref ${f['Reflex Defense']}`, f['Will Defense'] && `Will ${f['Will Defense']}`,
    ].filter(Boolean).join(' · '),
    line3: ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma']
      .filter(a => f[a]).map(a => `${a.slice(0, 3)} ${f[a]}`).join(' · '),
    line4: f['Attack']
      ? `Attack: ${f['Attack']}${f['Attack Bonus'] ? ` (+${f['Attack Bonus']} + level vs. AC)` : ''}${f['Damage'] ? `, ${f['Damage']} damage` : ''}`
      : '',
  };
}

// Drawer-internal navigation: clicking a class feature in the list loads
// that feature's full entry in place (full text + granted powers/stat
// blocks — e.g. Sentinel's Animal Companion → Bear/Wolf stats). The prop
// entryId stays untouched; "Back" reloads it.
const featureNav = ref<string | null>(null);

/** The open entry's own relationships — the fence the in-text linker uses. */
const detailRelationships = ref<Array<{ relationship?: string; direction?: string; entry: { id: string; name: string; category: string; internalId?: string | null } }>>([]);

/** "Granted by …" for a previewed power — the compendium page and modal said it; the builder's own preview (a
 *  Granted chip on the Powers step, the summary's granted powers) showed a pact spell or racial power as a bare
 *  level-less card that reads like a pick (utils/grantedBy). */
const grantedBy = computed(() => grantedByFor(detail.value?.category, detailRelationships.value
  .map(r => ({ relationship: r.relationship ?? '', direction: r.direction ?? '', entry: r.entry })), detail.value?.name));

/**
 * One entry's rules text as linked paragraphs, or null when it is stored
 * markup (that path keeps v-html). The index is built ONLY from the entry's
 * own relationships — see utils/entryTextLinks for why a corpus-wide name
 * scan is not on the table.
 */
function linkedParas(
  body: string,
  rels: Array<{ entry: { id: string; name: string; category: string } }>,
  selfId: string,
  selfName: string,
): TextSegment[][] | null {
  if (!body || !isPlainTextDescription(body)) return null;
  const index = buildLinkIndex(rels.map(r => r.entry).filter(Boolean), selfId, selfName);
  const paras = linkDescription(body, index);
  return paras.length > 0 ? paras : null;
}

/** The open entry's own description, linked. `fixRunOnText` first for the
 *  same reason GrantedContent does it: the export separates paragraphs with a
 *  bare CR that HTML collapses to a space, and some fields arrive with the
 *  boundaries fused outright. */
const linkedDetailParas = computed(() => {
  const d = detail.value;
  if (!d) return null;
  return linkedParas(fixRunOnText(getDescription(d)), detailRelationships.value, d.id, d.name);
});

/** Follow an in-text link without leaving the builder: the drawer loads that
 *  entry in place and "← Back" returns to the one you were reading. */
function openLinkedEntry(id: string): void {
  if (!id) return;
  if (!featureNav.value) featureNav.value = props.entryId;
  void loadEntry(id);
}

async function openFeature(cf: ClassFeatureSummary) {
  try {
    const url = BASE
      ? `${BASE}/api/interpreter/resolve-id/${encodeURIComponent(cf.internalId)}`
      : `/api/interpreter/resolve-id/${encodeURIComponent(cf.internalId)}`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    if (!data.id) return;
    featureNav.value = props.entryId;
    await loadEntry(data.id);
  } catch { /* leave the class view up */ }
}

function backFromFeature() {
  const rootId = featureNav.value;
  featureNav.value = null;
  void loadEntry(rootId ?? props.entryId);
}

async function loadEntry(id: string | null) {
  if (!id) {
    detail.value = null;
    return;
  }

  loading.value = true;
  error.value = null;
  classFeatureList.value = [];
  keyedLines.value = null;
  keyedLinesExpanded.value = false;
  prereqFeats.value = [];
  prereqFeatsExpanded.value = false;

  try {
    let data: any;
    if (id.startsWith('homebrew:')) {
      const { getHomebrewEntryDetail } = await import('../../utils/homebrewResolve.js');
      data = await getHomebrewEntryDetail(id);
    } else {
      const url = BASE ? `${BASE}/api/entries/${id}` : `/api/entries/${id}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to load entry: ${res.status}`);
      data = await res.json();
    }
    // API wraps the entry in { entry, relationships, enrichments }
    detail.value = data.entry ?? data;
    detailRelationships.value = data.relationships ?? [];
    if (detail.value?.category === 'class-feature' && !id.startsWith('homebrew:')) void loadKeyedLines(detail.value.id, detail.value.name);
    if (detail.value?.category === 'class-feature' && !id.startsWith('homebrew:')) void loadPrereqFeats(detail.value.id, detail.value.name);

    // For class previews: read the server-resolved coreClassFeatures field
    // from the same /api/entries/{id} response. No extra HTTP call — the
    // server walks the class -> ID_INTERNAL_GRANTS_<CLASS> -> Class Feature
    // grants chain and returns only the CORE features (variant-class
    // features that share belongs_to=parentClass are filtered out server-
    // side). Then filter by character level so the preview only shows what
    // the character would actually have at their current level.
    if (detail.value?.category === 'class' && Array.isArray(data.coreClassFeatures)) {
      const charLevel = store.level;
      classFeatureList.value = data.coreClassFeatures
        .filter((cf: any) => cf.level == null || cf.level <= charLevel)
        .map((cf: any) => ({
          name: cf.name,
          level: cf.level ?? null,
          shortDescription: cf.shortDescription ?? null,
          internalId: cf.internalId,
        }))
        .sort((a: ClassFeatureSummary, b: ClassFeatureSummary) => {
          const al = a.level ?? 0;
          const bl = b.level ?? 0;
          if (al !== bl) return al - bl;
          return a.name.localeCompare(b.name);
        });
    }

    // Build power cards for related powers (shown inline for class/race/feature entries)
    relatedPowerCards.value = [];
    const rels = data.relationships ?? [];
    const powerRels = rels.filter((r: any) => r.entry?.category === 'power');

    // Compact named list for entries with MORE related powers than the
    // full-card cap below renders — themes/races with many powers showed
    // NOTHING, so you couldn't see names or levels before picking
    // (tracker report). Dedupe by name; click drills in.
    relatedPowerList.value = [];
    {
      const seenNames = new Set<string>();
      relatedPowerList.value = powerRels
        .filter((rel: any) => {
          const n = rel.entry?.name ?? '';
          if (!n || seenNames.has(n)) return false;
          seenNames.add(n);
          return true;
        })
        .map((rel: any) => ({
          id: rel.entry.id,
          name: rel.entry.name,
          level: rel.entry.level ?? null,
          usage: rel.entry.powerUsage ?? null,
          display: rel.entry.displayText ?? null,
        }));
    }
    if (powerRels.length > 0 && powerRels.length <= 5 && detail.value?.category !== 'power') {
      const results = await Promise.all(
        powerRels.map(async (rel: any) => {
          try {
            const pUrl = BASE ? `${BASE}/api/entries/${rel.entry.id}` : `/api/entries/${rel.entry.id}`;
            const pRes = await fetch(pUrl);
            if (!pRes.ok) return null;
            const pData = await pRes.json();
            const pe = pData.entry ?? pData;
            if (!pe?.fields) return null;
            const f = pe.fields;
            if (!(f.Attack || f.Hit || f.Effect || f.Target || f['Primary Attack'])) return null;
            const rAttackKey = f['Attack'] ? 'Attack' : 'Primary Attack';
            const rTargetKey = f['Target'] ? 'Target' : f['Targets'] ? 'Targets' : 'Primary Target';
            return {
              name: pe.name,
              flavor: pe.flavor,
              usage: f['Power Usage'] || pe.power_usage,
              type: f['Power Type'] || pe.power_type,
              level: pe.level,
              actionType: f['Action Type'] || pe.action_type,
              attackType: f['Attack Type'],
              attack: f[rAttackKey] ?? null, target: f[rTargetKey] ?? null, hit: f.Hit,
              miss: f.Miss, effect: f.Effect, special: f.Special,
              trigger: f.Trigger,
              extraLines: collectExtraLines(f, new Set(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', rAttackKey, rTargetKey])),
              ...bookOrderSlots(withStoredOrder(f, pe.fieldOrder), { target: rTargetKey, attack: rAttackKey },
                collectExtraLines(f, new Set(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', rAttackKey, rTargetKey]))),
              keywords: pe.keywords || [],
              className: pe.class_name,
              sourceBook: pe.source_book,
            } as PowerCardData;
          } catch { return null; }
        })
      );
      const cards = results.filter((c): c is PowerCardData => c !== null);
      const seen = new Set<string>();
      relatedPowerCards.value = cards.filter(c => {
        if (seen.has(c.name)) return false;
        seen.add(c.name);
        return true;
      });
    }

    // Granted FEATURES inline — choice wrappers like Blackguard's Vices are
    // empty shells granting a class feature that holds the real text.
    // Without this the preview showed a bare name (round 2).
    relatedFeatureTexts.value = [];
    // Dedupe by name — races often carry each trait relationship twice
    // (Revenant: 8 rels, 4 unique), which blew past the old ≤4 cap and the
    // whole section vanished ("features on the sheet but not in the
    // selection portion").
    const seenRelNames = new Set<string>();
    const featRels = rels.filter((r: any) => {
      if (!['class-feature', 'racial-trait'].includes(r.entry?.category)) return false;
      const n = r.entry?.name;
      if (!n || seenRelNames.has(n)) return false;
      seenRelNames.add(n);
      return true;
    });
    if (featRels.length > 0) {
      // Cap the preview fetch, never skip it entirely: hexblade pacts grant
      // 12 features (6 base + 6 legendary) and the old <=8 gate rendered
      // the whole Granted Features section blank (pact benefits
      // empty on Class Select). 20 covers every known package; anything
      // larger is a full-class entry whose home is the hub/compendium.
      const capped = featRels.slice(0, 20);
      const out = await Promise.all(capped.map(async (rel: any) => {
        try {
          const fUrl = BASE ? `${BASE}/api/entries/${rel.entry.id}` : `/api/entries/${rel.entry.id}`;
          const fRes = await fetch(fUrl);
          if (!fRes.ok) return null;
          const fData = await fRes.json();
          const fe = fData.entry ?? {};
          const text = fe.description || fe.fields?.['_PARSED_CLASS_FEATURE'] || fe.shortDescription || '';
          // Companion-shaped entries carry a stat block in fields — show the
          // numbers up front. Sentinel's "Bear/Wolf Companion"
          // features are text-only shells; the actual stats live on a
          // separate Companion element ("Bear", "Wolf") reachable via search.
          let stats = statsFromFields(fe.fields ?? {});
          if (!stats) {
            const beast = /^(.{2,30}?) Companion$/.exec(fe.name ?? '');
            if (beast) {
              try {
                const sUrl = BASE
                  ? `${BASE}/api/search?q=${encodeURIComponent(beast[1])}&category=companion&limit=3`
                  : `/api/search?q=${encodeURIComponent(beast[1])}&category=companion&limit=3`;
                const sRes = await fetch(sUrl);
                if (sRes.ok) {
                  const hits = (await sRes.json()).items ?? [];
                  const hit = hits.find((h: any) => h.entry?.name?.toLowerCase() === beast[1].toLowerCase());
                  if (hit) {
                    const cUrl = BASE ? `${BASE}/api/entries/${hit.entry.id}` : `/api/entries/${hit.entry.id}`;
                    const cRes = await fetch(cUrl);
                    if (cRes.ok) stats = statsFromFields(((await cRes.json()).entry ?? {}).fields ?? {});
                  }
                }
              } catch { /* stat block is a bonus — text still shows */ }
            }
          }
          // Feature entries carry their gain level in fields (paragon
          // paths: 11/12/16/20) — surface it for build planning and sort
          // by it ("features not labeled by the level at
          // which they're gained... huge problem for build-crafting").
          const lvlField = parseInt(String(fe.fields?.['Level'] ?? ''), 10);
          const level = Number.isFinite(lvlField) && lvlField > 0
            ? lvlField
            : parseInt((fe.name as string)?.match(/Level (\d+)/)?.[1] ?? '0', 10);
          // Same repair the entry page and the Features & Powers cards do:
          // the export separates paragraphs with a bare CR (HTML eats it)
          // and some fields arrive with the boundaries fused outright.
          const shown = fixRunOnText(String(text)).slice(0, 1500);
          return (text || stats)
            ? {
              name: fe.name as string, text: shown,
              // The four Fey Beast Tamer creatures are named in this
              // block's text and were not links. The per-feature fetch above
              // already carries THAT feature's own relationships, so the
              // index costs nothing extra — and it has to be the feature's,
              // not the theme's: the theme does not relate to the creatures.
              paras: linkedParas(shown, fData.relationships ?? [], fe.id, fe.name),
              stats, level: level || 0,
            }
            : null;
        } catch { return null; }
      }));
      relatedFeatureTexts.value = out
        .filter((f): f is { name: string; text: string; stats: { line1: string; line2: string; line3: string; line4: string } | null; level: number } => !!f)
        .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    }
  } catch (e: any) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

watch(() => props.entryId, (id) => {
  featureNav.value = null;
  void loadEntry(id);
}, { immediate: true });
</script>

<template>
  <!--
    One body, two chromes. `inline` is the builder's right-hand panel;
    otherwise this is the mobile/tablet overlay, teleported to <body>.
    They used to be hand-kept copies of the same markup and had drifted —
    the overlay (what ClassChoices' ℹ previews open) carried no "Granted
    Features" section at all, so a theme or a choice wrapper previewed there
    showed a name and no rules. Teleport's `disabled` lets one subtree serve
    both, so nothing can drift again.
  -->
  <Teleport to="body" :disabled="!!inline">
    <Transition name="drawer" :css="!inline">
      <div
        v-if="entryId"
        :class="inline ? 'drawer-inline' : 'drawer-overlay'"
        @click.self="!inline && emit('close')"
      >
        <!-- display:contents inline, so the panel div does not sit between
             .drawer-inline's flex column and the header/body it lays out. -->
        <div :class="inline ? 'drawer-inline-panel' : 'drawer-panel'">
          <header class="drawer-header">
            <div>
              <button v-if="featureNav" class="feature-back" @click="backFromFeature">← Back</button>
              <h2 class="drawer-title">{{ detail?.name || entryName || 'Loading...' }}</h2>
              <p v-if="detail" class="drawer-source">{{ detail.sourceBook }}</p>
              <div v-if="canSetException" class="drawer-exception" data-testid="source-exception">
                <span class="drawer-exception-label">For this character:</span>
                <button type="button" class="drawer-exception-btn" :class="{ 'is-on': sourceException === 'allow' }"
                        :aria-pressed="sourceException === 'allow'" data-testid="source-exception-allow"
                        title="List this in the builder even when its book is switched off in Sources"
                        @click="toggleSourceException('allow')"><UiGlyph name="check" /> Allow</button>
                <button type="button" class="drawer-exception-btn drawer-exception-btn--ban" :class="{ 'is-on': sourceException === 'ban' }"
                        :aria-pressed="sourceException === 'ban'" data-testid="source-exception-ban"
                        title="Leave this out of the builder's lists even when its book is on"
                        @click="toggleSourceException('ban')"><UiGlyph name="ban" /> Ban</button>
                <span v-if="campaignRule === 'ban'" class="drawer-exception-note drawer-exception-note--campaign" data-testid="campaign-rule-note">Banned by the campaign ({{ campaignRuleNames }}): the DM's rule, so it is not offered.</span>
                <span v-else-if="campaignRule === 'allow'" class="drawer-exception-note drawer-exception-note--campaign" data-testid="campaign-rule-note">Allowed by the campaign ({{ campaignRuleNames }}){{ sourceException === 'ban' ? ', but you banned it for this character' : '' }}.</span>
                <span v-else-if="campaignRule === 'book-off' && sourceException !== 'ban'" class="drawer-exception-note drawer-exception-note--campaign" data-testid="campaign-rule-note">Its book is off for the campaign ({{ campaignRuleNames }}): the DM's rule, so it is not offered.</span>
                <span v-else-if="sourceException === 'allow'" class="drawer-exception-note">Allowed{{ bookOff ? ' though its book is off' : '' }}.</span>
                <span v-else-if="sourceException === 'ban'" class="drawer-exception-note">Banned: left out of the builder lists.</span>
                <span v-else-if="bookOff" class="drawer-exception-note">Its book is off in your Sources.</span>
              </div>
            </div>
            <button v-if="!inline" class="drawer-close" aria-label="Close" @click="emit('close')">×</button>
          </header>

          <div v-if="loading" class="drawer-loading">
            <div class="loading-spinner" />
          </div>
          <div v-else-if="error" class="drawer-error"><p>{{ error }}</p></div>
          <div v-else-if="detail" class="drawer-body">
            <!-- Power card for power entries (fields already fetched — no extra request) -->
            <div v-if="powerCardFromDetail" class="detail-power-card">
              <PowerCardV3 :power="powerCardFromDetail" />
            </div>
            <!-- A granted power is not a pick: name what hands it out (Echoing Dirge → Gloom Pact Boon). -->
            <p v-if="grantedBy" class="detail-granted-by">
              Granted by
              <template v-for="(f, i) in grantedBy.features" :key="f.id">
                <span v-if="i > 0">{{ i === grantedBy.features.length - 1 ? ' and ' : ', ' }}</span>
                <button type="button" class="text-entry-link" :title="f.name" @click="openLinkedEntry(f.id)">{{ f.name }}</button>
              </template>
              <template v-if="grantedBy.owner"> — {{ grantedBy.owner }} {{ grantedBy.noun }}.</template>
              <template v-else> — {{ grantedBy.features.length > 1 ? '' : 'a ' }}{{ grantedBy.noun }}.</template>
            </p>
            <p v-if="detail.flavor" class="detail-flavor">{{ detail.flavor }}</p>
            <div v-if="linkedDetailParas" class="detail-description">
              <p v-for="(para, pi) in linkedDetailParas" :key="'dp' + pi" class="detail-linked-para">
                <template v-for="(seg, si) in para" :key="'s' + pi + '-' + si"><button
                      v-if="seg.target"
                      type="button"
                      class="text-entry-link"
                      :title="seg.target.name"
                      @click="openLinkedEntry(seg.target.id)"
                    >{{ seg.text }}</button><template v-else>{{ seg.text }}</template></template>
              </p>
            </div>
            <div v-else-if="getDescription(detail)" class="detail-description" v-html="safeHtml(getDescription(detail))" />

            <!-- Skill breakdown -->
            <div v-if="skillBreakdown" class="skill-breakdown">
              <h4 class="rules-heading">Your Total: {{ skillBreakdown.total >= 0 ? '+' : '' }}{{ skillBreakdown.total }}</h4>
              <div class="skill-breakdown-rows">
                <div class="skill-breakdown-row">
                  <span>{{ skillBreakdown.ability }} modifier</span>
                  <span>{{ skillBreakdown.abilityMod >= 0 ? '+' : '' }}{{ skillBreakdown.abilityMod }}</span>
                </div>
                <div class="skill-breakdown-row">
                  <span>Half level</span>
                  <span>+{{ skillBreakdown.halfLevel }}</span>
                </div>
                <div class="skill-breakdown-row" v-if="skillBreakdown.isTrained">
                  <span>Trained</span>
                  <span>+{{ skillBreakdown.trainedBonus }}</span>
                </div>
                <div class="skill-breakdown-row" v-if="skillBreakdown.misc">
                  <span>Misc bonus</span>
                  <span>{{ skillBreakdown.misc >= 0 ? '+' : '' }}{{ skillBreakdown.misc }}</span>
                </div>
                <div class="skill-breakdown-row" v-if="!skillBreakdown.isTrained">
                  <span class="muted">Not trained</span>
                  <span></span>
                </div>
              </div>
            </div>

            <div class="detail-fields">
              <div v-for="[key, value] in getSortedFields(detail.fields)" :key="key" class="field-row">
                <dt class="field-label">{{ key }}</dt>
                <!-- (QmCJr3ng): a feat's associated powers, the ones the character has marked -->
                <dd v-if="key === 'Associated Powers' && associatedVerdict" class="field-value" data-testid="detail-assoc">
                  <span v-for="(p, i) in associatedVerdict.powers" :key="p.name"><span :class="{ 'assoc-known': p.known }" :title="p.known ? 'You have this power' : undefined">{{ p.known ? '✓ ' : '' }}{{ p.name }}</span>{{ i < associatedVerdict.powers.length - 1 ? ', ' : '' }}</span>
                  <span class="assoc-note" :class="{ 'assoc-note--known': associatedVerdict.knownCount > 0 }">{{ associatedVerdict.summary }}.</span>
                </dd>
                <dd v-else class="field-value">{{ value }}</dd>
              </div>
            </div>
            <div v-if="cleanRulesText(detail.rulesText)" class="detail-rules">
              <h4 class="rules-heading">Rules Summary</h4>
              <p class="rules-text">{{ cleanRulesText(detail.rulesText) }}</p>
            </div>

            <!-- Related power cards (for class features, racial traits) -->
            <div v-if="relatedPowerCards.length > 0" class="detail-related-powers">
              <h4 class="rules-heading">Associated Powers</h4>
              <div class="related-power-list">
                <PowerCardV3 v-for="(card, i) in relatedPowerCards" :key="i" :power="card" />
              </div>
            </div>

            <!-- Compact related-power list (when there are too many for cards) -->
            <div v-if="relatedPowerCards.length === 0 && relatedPowerList.length > 0" class="detail-related-powers">
              <h4 class="rules-heading">Associated Powers <span class="rp-count">({{ relatedPowerList.length }})</span></h4>
              <ul class="related-power-rows">
                <li v-for="p in visibleRelatedList" :key="p.id" class="related-power-row"
                    role="button" tabindex="0"
                    @click="openRelatedPower(p)" @keydown.enter="openRelatedPower(p)">
                  <span class="rp-name">{{ p.name }}</span>
                  <span class="rp-meta">{{ p.display || [p.level != null ? 'Level ' + p.level : null, p.usage].filter(Boolean).join(' · ') }}</span>
                </li>
              </ul>
              <button
                v-if="relatedPowerList.length > RELATED_LIST_CAP"
                class="rp-expand" type="button"
                @click="relatedListExpanded = !relatedListExpanded"
              >{{ relatedListExpanded ? 'Show fewer' : `Show all ${relatedPowerList.length}` }}</button>
            </div>

            <!-- 0.8.360: the class's powers that print a line for this choice -->
            <div v-if="keyedLines" class="detail-related-powers keyed-lines">
              <h4 class="rules-heading">Powers this changes <span class="rp-count">({{ keyedLines.rows.length }})</span></h4>
              <p class="keyed-note">{{ keyedLines.className }} powers that print a <strong>{{ keyedLines.label }}</strong> line. Select one to read its card.</p>
              <ul class="related-power-rows">
                <li v-for="p in visibleKeyedRows" :key="p.id" class="related-power-row keyed-row"
                    role="button" tabindex="0"
                    @click="openRelatedPower(p)" @keydown.enter="openRelatedPower(p)">
                  <span class="keyed-head">
                    <span class="rp-name">{{ p.name }}</span>
                    <span class="rp-meta">{{ p.display || [p.level != null ? 'Level ' + p.level : null, p.usage].filter(Boolean).join(' · ') }}</span>
                  </span>
                  <span class="keyed-text">{{ p.text }}</span>
                </li>
              </ul>
              <button
                v-if="keyedLines.rows.length > KEYED_LIST_CAP"
                class="rp-expand" type="button"
                @click="keyedLinesExpanded = !keyedLinesExpanded"
              >{{ keyedLinesExpanded ? 'Show fewer' : `Show all ${keyedLines.rows.length}` }}</button>
            </div>

            <!-- (GYJHeDpA): the feats whose prerequisite names this choice -->
            <div v-if="prereqFeats.length" class="detail-related-powers keyed-lines" data-testid="prereq-feats">
              <h4 class="rules-heading">Feats that need it <span class="rp-count">({{ prereqFeats.length }})</span></h4>
              <p class="keyed-note">Feats whose prerequisite names <strong>{{ detail.name }}</strong>. Select one to read it.</p>
              <ul class="related-power-rows">
                <li v-for="f in visiblePrereqFeats" :key="f.id" class="related-power-row keyed-row"
                    role="button" tabindex="0"
                    @click="openRelatedPower(f)" @keydown.enter="openRelatedPower(f)">
                  <span class="keyed-head">
                    <span class="rp-name">{{ f.name }}</span>
                    <span class="rp-meta">{{ f.tier ? f.tier.charAt(0).toUpperCase() + f.tier.slice(1) : '' }}</span>
                  </span>
                  <span class="keyed-text">Prerequisite: {{ f.prereqs }}</span>
                </li>
              </ul>
              <button
                v-if="prereqFeats.length > KEYED_LIST_CAP"
                class="rp-expand" type="button"
                @click="prereqFeatsExpanded = !prereqFeatsExpanded"
              >{{ prereqFeatsExpanded ? 'Show fewer' : `Show all ${prereqFeats.length}` }}</button>
            </div>

            <!-- Granted feature text inline (choice wrappers with empty bodies) -->
            <div v-if="relatedFeatureTexts.length > 0" class="detail-related-powers">
              <h4 class="rules-heading">Granted Features</h4>
              <div v-for="f in relatedFeatureTexts" :key="f.name" class="granted-feature">
                <h5 class="gf-name">{{ f.name }}<span v-if="f.level" class="gf-level">Level {{ f.level }}</span></h5>
                <template v-if="f.paras">
                  <p v-for="(para, pi) in f.paras" :key="'gp' + pi" class="gf-text gf-para">
                    <template v-for="(seg, si) in para" :key="'s' + pi + '-' + si"><button
                      v-if="seg.target"
                      type="button"
                      class="text-entry-link"
                      :title="seg.target.name"
                      @click="openLinkedEntry(seg.target.id)"
                    >{{ seg.text }}</button><template v-else>{{ seg.text }}</template></template>
                  </p>
                </template>
                <p v-else-if="f.text" class="gf-text">{{ f.text }}</p>
                <div v-if="f.stats" class="gf-statblock">
                  <p v-if="f.stats.line1" class="gf-stat-line">{{ f.stats.line1 }}</p>
                  <p v-if="f.stats.line2" class="gf-stat-line gf-stat-defenses">{{ f.stats.line2 }}</p>
                  <p v-if="f.stats.line3" class="gf-stat-line">{{ f.stats.line3 }}</p>
                  <p v-if="f.stats.line4" class="gf-stat-line">{{ f.stats.line4 }}</p>
                </div>
              </div>
            </div>

            <!-- Class features list (only for class previews). Shows each feature's
                 name + short description so the user can see what they get without
                 clicking through. -->
            <div v-if="classFeatureList.length > 0" class="detail-class-features">
              <h4 class="rules-heading">Class Features</h4>
              <ul class="class-feature-list">
                <li v-for="cf in classFeatureList" :key="cf.internalId" class="class-feature-item class-feature-clickable"
                    role="button" tabindex="0"
                    @click="openFeature(cf)" @keydown.enter="openFeature(cf)">
                  <div class="class-feature-name">
                    {{ cf.name }}
                    <span v-if="cf.level && cf.level > 1" class="class-feature-level">Lvl {{ cf.level }}</span>
                    <span class="class-feature-chevron" aria-hidden="true">›</span>
                  </div>
                  <p v-if="cf.shortDescription" class="class-feature-desc">{{ cf.shortDescription }}</p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.related-power-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rp-count { color: var(--text-muted); font-weight: 400; }
.rp-expand {
  margin-top: 6px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  padding: 4px 12px;
  cursor: pointer;
}
.rp-expand:hover { border-color: var(--accent-gold); }

.related-power-row {
  display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
  padding: 5px 8px; border: 1px solid var(--border-subtle, rgba(255,255,255,0.07));
  border-radius: var(--border-radius); cursor: pointer; font-size: var(--text-sm);
}
.related-power-row:hover { border-color: var(--accent-gold, #c9a227); }
.rp-name { color: var(--text-primary); font-weight: 600; }
/* 0.8.360: a row of "Powers this changes" — the power's name and level on one line, the printed line under it. */
.keyed-note { margin: 0 0 var(--space-2); color: var(--text-secondary); font-size: var(--text-xs); line-height: 1.5; }
.keyed-row { flex-direction: column; align-items: stretch; gap: 2px; }
.keyed-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.keyed-text { color: var(--text-secondary); font-size: var(--text-xs); line-height: 1.5; }
.rp-meta { color: var(--text-muted, #888); font-size: var(--text-2xs); text-align: right; flex-shrink: 0; }

/* ── Inline Mode ──────────────────────────────────────────── */
/* The panel wrapper the overlay needs must not exist inline, where
   .drawer-inline lays out the header and body itself. */
.drawer-inline-panel { display: contents; }

.drawer-inline {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.drawer-inline .drawer-header {
  border-bottom: 1px solid var(--border-primary);
}

.drawer-inline .drawer-body {
  flex: 1;
  overflow-y: visible;
}

/* ── Overlay Mode ─────────────────────────────────────────── */
.drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: flex-end;
}

.drawer-panel {
  width: min(560px, 90vw);
  height: 100%;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border-primary);
  display: flex;
  flex-direction: column;
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.4);
}

.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border-primary);
  flex-shrink: 0;
}

.drawer-title {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
}

.drawer-source {
  font-size: var(--text-sm);
  color: var(--text-muted);
  margin-top: 2px;
}

.drawer-exception {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px;
  font-size: var(--text-xs); color: var(--text-muted);
}
.drawer-exception-btn {
  display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 2px 8px;
  background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
}
@media (pointer: coarse) { .drawer-exception-btn { min-height: 40px; padding: 4px 12px; } }
.drawer-exception-btn:hover { color: var(--text-primary); border-color: var(--accent-blue); }
.drawer-exception-btn.is-on { color: var(--accent-green); border-color: var(--accent-green); }
.drawer-exception-btn--ban.is-on { color: var(--accent-red); border-color: var(--accent-red); }
.drawer-exception-note { color: var(--text-secondary); }
.drawer-exception-note--campaign { flex-basis: 100%; color: var(--text-primary); }

.drawer-close {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-primary);
  background: var(--bg-surface);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-2xl);
  cursor: pointer;
  flex-shrink: 0;
}

.drawer-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-5);
}

.drawer-loading,
.drawer-error {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-8);
  color: var(--text-muted);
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

/* ── Content Sections ─────────────────────────────────────── */
.detail-power-card { margin-bottom: var(--space-4); }
.detail-granted-by {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: calc(-1 * var(--space-2)) 0 var(--space-4);
}

.detail-flavor {
  font-style: italic;
  color: var(--text-secondary);
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
  line-height: 1.5;
}

.detail-description {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.6;
  margin-bottom: var(--space-4);
}

.detail-description :deep(p) {
  margin-bottom: var(--space-3);
}

/* ── Fields ───────────────────────────────────────────────── */
.detail-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border-subtle);
}

.field-row:last-child {
  border-bottom: none;
}

.field-label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
  padding-top: 2px;
}

.field-value {
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}
.assoc-known { color: var(--accent-gold); font-weight: 600; }
.assoc-note { display: block; margin-top: 2px; font-size: var(--text-xs); color: var(--text-muted); }
.assoc-note--known { color: var(--accent-gold); }

/* ── Skill Breakdown ──────────────────────────────────────── */
.skill-breakdown {
  margin-top: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.skill-breakdown .rules-heading {
  margin: 0 0 var(--space-2);
  color: var(--accent-gold);
}
.skill-breakdown-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.skill-breakdown-row {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.skill-breakdown-row .muted { opacity: 0.6; font-style: italic; }

/* ── Rules ─────────────────────────────────────────────────── */
.detail-rules {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}

.detail-related-powers {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}

.related-power-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

/* Class features list (right pane class previews) */
.detail-class-features {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}

.class-feature-list {
  list-style: none;
  padding: 0;
  margin: var(--space-2) 0 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.class-feature-item {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
}

.class-feature-clickable {
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.class-feature-clickable:hover,
.class-feature-clickable:focus-visible {
  background: var(--bg-hover);
  border-color: var(--accent-gold);
  outline: none;
}

.class-feature-chevron {
  margin-left: auto;
  color: var(--text-muted);
  font-size: var(--text-base);
  line-height: 1;
}

.feature-back {
  background: none;
  border: none;
  padding: 0 0 var(--space-1) 0;
  cursor: pointer;
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
}

.feature-back:hover {
  text-decoration: underline;
}

.class-feature-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.class-feature-level {
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--text-muted);
  text-transform: none;
  letter-spacing: 0;
}

.class-feature-desc {
  margin: var(--space-1) 0 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  line-height: 1.4;
}

.rules-heading {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  margin-bottom: var(--space-2);
}

.rules-text {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-line;
}

/* ── Transitions ──────────────────────────────────────────── */
.drawer-enter-active {
  transition: opacity 0.2s ease;
}

.drawer-enter-active .drawer-panel {
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.drawer-leave-active {
  transition: opacity 0.15s ease;
}

.drawer-leave-active .drawer-panel {
  transition: transform 0.15s ease-in;
}

.drawer-enter-from {
  opacity: 0;
}

.drawer-enter-from .drawer-panel {
  transform: translateX(100%);
}

.drawer-leave-to {
  opacity: 0;
}

.drawer-leave-to .drawer-panel {
  transform: translateX(100%);
}

/* ── Mobile ───────────────────────────────────────────────── */
@media (max-width: 767px) {
  .drawer-panel {
    width: 100%;
  }

  .field-row {
    grid-template-columns: 1fr;
    gap: var(--space-1);
  }
}

/* Granted feature text blocks (choice-wrapper previews) */
.granted-feature { margin-bottom: var(--space-3); }
.gf-name {
  margin: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-primary);
}
.gf-level {
  margin-left: var(--space-2);
  padding: 1px 6px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-gold, #c9a227);
  vertical-align: 1px;
}
.gf-text {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--text-secondary);
  white-space: pre-line;
}

/* Linked rules text: the paragraphs are already split, so pre-line would
   double every gap the CR separators left behind. */
.gf-para, .detail-linked-para { white-space: normal; margin: 0 0 var(--space-2); }
.detail-linked-para:last-child, .gf-para:last-of-type { margin-bottom: 0; }
.text-entry-link {
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  cursor: pointer;
  color: var(--accent-gold);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
}
.text-entry-link:hover { text-decoration-style: solid; }

/* Companion stat block inside Granted Features */
.gf-statblock {
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-green, #5bbd72);
  border-radius: var(--border-radius-sm);
}
.gf-stat-line {
  margin: 0 0 2px;
  font-size: var(--text-xs);
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
.gf-stat-defenses { color: var(--text-secondary); }
</style>
