<script setup lang="ts">
/**
 * Retrain wizard (PHB p.28) — a guided, validated *swap* of one feat, power,
 * or trained skill for another legal choice.
 *
 * The V3 builder is free-edit, so you can already change any pick anywhere.
 * What this adds is the thing free-edit can't: dependency protection. Before a
 * swap it checks the retraining dependency graph — you can't retrain Weapon
 * Focus out from under Improved Weapon Focus, or drop Arcana while a feat
 * needs you trained in it — and offers a "remove these too" escape hatch when
 * you insist. The graph is derived from the character's own picks + each
 * feat's printed prerequisite text (deriveRetrainNodes, unit-tested in shared).
 *
 * Two stages: choose what to swap out (with the dependency gate), then pick the
 * replacement. All writes go through the SAME store mutations the steps use
 * (setSelectedFeats / setSelectedPower / setTrainedSkills), so it can't desync.
 *
 * One-retrain-per-level is 4e guidance, surfaced as a note — not enforced,
 * matching the builder's free-edit philosophy.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { multiclassTargetNames, splitProficiencies } from '../../composables/useEligibilityParams.js';
import { useToast } from '../../composables/useToast.js';
import { sourcesReady } from '../../composables/useSourceFilter.js';
import { useBuilderSourceFilter } from '../../composables/useBuilderSourceFilter.js';
import { usePreferencesStore } from '../../stores/preferences.js';
import {
  deriveRetrainNodes,
  buildDependencyGraph,
  canRetrain,
  getCascadeRemovals,
} from '@heroic4e/shared/rules/retraining.js';
import { ALL_SKILLS, SKILL_ABILITY_MAP } from '@heroic4e/shared/rules/constants.js';
import { matchesSearch, SEARCH_SYNTAX_HINT } from '../../utils/searchQuery.js';
import { vSearchHighlight } from '../../composables/searchHighlight.js';
import { hybridHalfOf, pairingRefuses, pairingVerdictForPicks } from '../../utils/hybridPowerPairing.js';
import { isSecondUseWithoutFirst, secondUseBaseName } from '../../utils/hybridSubclassPicks.js';
import { buildCharacterCtxParams } from '../../composables/useEligibilityParams.js';
import { fetchGrantedPowerMeta, grantedCoverageIds, type GrantedPowerMeta } from './steps/grantedPowers.js';
import { isSwapSelectionKey } from '../../utils/grantedPowerSwap.js';

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'preview', entryId: string, entryName: string): void;
}>();

const store = useBuilderV3Store();
const toast = useToast();
const { excludeSourcesParam } = useBuilderSourceFilter();
const prefs = usePreferencesStore();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

type Kind = 'feat' | 'power' | 'skill';
interface Candidate { kind: Kind; id: string; name: string; entryId?: string }
interface ReplacementItem {
  id: string;
  internalId: string;
  name: string;
  subtext?: string;
  className?: string | null;
  eligible?: boolean;
  eligibilityNote?: string;
  isClassSkill?: boolean;
}

// ── Stage / selection state ──────────────────────────────────
const stage = ref<'choose' | 'replace'>('choose');
const activeKind = ref<Kind>('feat');
const target = ref<Candidate | null>(null);
const cascadeAck = ref(false);

// ── Prereq text for the character's selected feats (drives the graph) ──
const featPrereqs = ref<Record<string, string | null>>({}); // internalId → prereq text
const classSkillSet = ref<Set<string>>(new Set());
const loadingContext = ref(true);

// ── Candidate lists (what you can retrain) ───────────────────
// 0.8.363 (H7cvmyZ4): the store's answer (a feat's chosen training is not a retrainable Skills-step pick).
const autoTrainedSkills = computed(() => {
  const set = new Set<string>(store.autoTrainedSkillNames as Set<string>);
  for (const id of store.grantedIds) {
    if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const n = store.nameMap[id];
      if (n) set.add(n);
    }
  }
  return set;
});

const featCandidates = computed<Candidate[]>(() =>
  store.selectedFeatList.map(f => ({ kind: 'feat', id: f.internalId, name: f.name, entryId: f.id })),
);
const skillCandidates = computed<Candidate[]>(() =>
  store.trainedSkillNames
    .filter(n => !autoTrainedSkills.value.has(n))
    .map(n => ({ kind: 'skill', id: `skill:${n}`, name: n })),
);
// 0.8.362 (8eih2tH0): a granted power's multiclass swap ("Encounter:swap-…") is changed or undone on the Powers
// step, not retrained here — it has no slot to put a new power in.
const powerCandidates = computed<Candidate[]>(() =>
  Object.entries(store.activePowerSelections).filter(([slotKey]) => !isSwapSelectionKey(slotKey)).map(([slotKey, p]) => ({
    kind: 'power', id: slotKey, name: p.name, entryId: p.id,
  })),
);

function candidatesFor(kind: Kind): Candidate[] {
  return kind === 'feat' ? featCandidates.value
    : kind === 'skill' ? skillCandidates.value
    : powerCandidates.value;
}

// ── Dependency graph (reverse edges) ─────────────────────────
const graph = computed(() =>
  buildDependencyGraph(deriveRetrainNodes({
    feats: store.selectedFeatList.map(f => ({
      id: f.internalId, name: f.name, prereqText: featPrereqs.value[f.internalId] ?? null,
    })),
    skills: skillCandidates.value.map(s => ({ id: s.id, name: s.name })),
    powers: Object.entries(store.activePowerSelections).filter(([slotKey]) => !isSwapSelectionKey(slotKey)).map(([slotKey, p]) => ({
      id: slotKey, name: p.name, prereqText: null,
    })),
  })),
);

const nodeById = computed(() => {
  const m = new Map<string, Candidate>();
  for (const c of [...featCandidates.value, ...skillCandidates.value, ...powerCandidates.value]) m.set(c.id, c);
  return m;
});

function blockersFor(id: string): Array<{ id: string; name: string; reason: string }> {
  return canRetrain(id, graph.value).blockers;
}
function cascadeNames(id: string): string[] {
  return getCascadeRemovals(id, graph.value)
    .map(cid => nodeById.value.get(cid)?.name)
    .filter((n): n is string => !!n);
}

// ── Load context (feat prereqs + class skills) ───────────────
async function loadContext() {
  loadingContext.value = true;
  try {
    const ids = store.selectedFeatList.map(f => f.internalId).filter(Boolean);
    if (ids.length) {
      const url = BASE ? `${BASE}/api/builder/entry-summaries` : '/api/builder/entry-summaries';
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ internalIds: ids }),
      });
      if (res.ok) {
        const data = await res.json();
        const map: Record<string, string | null> = {};
        for (const e of data.entries || []) map[e.internalId] = e.printPrereqs ?? null;
        featPrereqs.value = map;
      }
    }
    // Class skills (best-effort, for badging replacements). Mirrors SkillsStep's
    // primary-selection category → skill-options lookup.
    const classSel = store.skillSelections.find((s: any) =>
      s.category?.startsWith('ID_') && !s.category?.includes(' Choice'));
    if (classSel?.category && !classSel.category.includes('|')) {
      const url = BASE
        ? `${BASE}/api/interpreter/skill-options/${encodeURIComponent(classSel.category)}`
        : `/api/interpreter/skill-options/${encodeURIComponent(classSel.category)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        classSkillSet.value = new Set((data.options || []).map((o: any) => o.name));
      }
    }
  } catch (e) {
    console.error('Retrain context load failed:', e);
  } finally {
    loadingContext.value = false;
  }
}
onMounted(loadContext);

// ── Stage transitions ────────────────────────────────────────
function pickTarget(c: Candidate) {
  target.value = c;
  cascadeAck.value = false;
}

function proceedToReplace() {
  if (!target.value) return;
  const blocked = blockersFor(target.value.id).length > 0;
  if (blocked && !cascadeAck.value) return; // must acknowledge cascade first
  stage.value = 'replace';
  loadReplacements();
}

function backToChoose() {
  stage.value = 'choose';
  replacements.value = [];
  replacementSearch.value = '';
}

// ── Replacement loading ──────────────────────────────────────
const replacements = ref<ReplacementItem[]>([]);
const loadingReplacements = ref(false);
const replacementSearch = ref('');

// Feat replacements are a SERVER-side page (limit 200 of thousands, sorted
// alphabetically) — a client-only filter over page one can never surface
// "Superior Will" (a user's retrain report). Mirror FeatsStep: send the
// query to the server, debounced.
let replacementSearchTimeout: ReturnType<typeof setTimeout>;
watch(replacementSearch, () => {
  if (stage.value !== 'replace' || target.value?.kind !== 'feat') return;
  clearTimeout(replacementSearchTimeout);
  replacementSearchTimeout = setTimeout(() => { void loadReplacements(); }, 300);
});

const filteredReplacements = computed(() => {
  if (!replacementSearch.value.trim()) return replacements.value;
  return replacements.value.filter(r => matchesSearch(replacementSearch.value, [r.name, r.subtext]));
});

async function loadReplacements() {
  if (!target.value) return;
  loadingReplacements.value = true;
  replacements.value = [];
  try {
    await sourcesReady(); // the saved Sources list is expanded once /api/sources lands (sourceAliases.ts)
    if (target.value.kind === 'feat') await loadFeatReplacements();
    else if (target.value.kind === 'power') await loadPowerReplacements();
    else loadSkillReplacements();
  } catch (e) {
    console.error('Failed to load replacements:', e);
  } finally {
    loadingReplacements.value = false;
  }
}

const currentTier = computed(() =>
  store.level >= 21 ? 'epic' : store.level >= 11 ? 'paragon' : 'heroic');

// Feat replacement query. Mirrors FeatsStep's context params (kept in sync
// deliberately — a lighter context would mark legal feats ineligible). We show
// all and grey the ineligible, exactly like the Feats step.
async function loadFeatReplacements() {
  const params = new URLSearchParams({
    level: String(store.level), tier: currentTier.value,
    limit: '200', offset: '0', slotLevel: String(store.level),
  });
  if (replacementSearch.value.trim()) params.set('search', replacementSearch.value.trim());
  if (store.className) params.set('className', store.className);
  if (store.hybridClassNames) params.set('hybridClassNames', store.hybridClassNames.join(','));
  if (store.raceName) params.set('raceName', store.raceName);
  const selNames = store.selectedFeatList
    .filter(f => f.internalId !== target.value!.id).map(f => f.name);
  if (selNames.length) params.set('selectedFeatNames', selNames.join(','));
  const grantedFeatNames = [...store.grantedIds]
    .filter(id => id.startsWith('ID_FMP_FEAT_')).map(id => store.nameMap[id]).filter(Boolean);
  if (grantedFeatNames.length) params.set('grantedFeatNames', grantedFeatNames.join(','));
  params.set('abilities', JSON.stringify(store.totalAbilities));
  const trainedAll = [...new Set([...store.trainedSkillNames, ...(store.trainedSkillSet as Set<string>)])];
  if (trainedAll.length) params.set('trainedSkills', trainedAll.join(','));
  const grantedNames = [...store.grantedNames].filter(n => n && n.length > 2);
  const conditions = store.bonusEntries
    .filter((e: any) => e.id.startsWith('condition:')).map((e: any) => e.name);
  const features = [...grantedNames, ...conditions].slice(0, 200);
  if (features.length) { params.set('classFeatureNames', features.join(',')); params.set('grantedPowerNames', features.join(',')); }
  // 0.8.349 (gPTwE3LqaW1sVqM0PUaw): shield proficiencies go with armor — the server checks "proficiency with light
  // shields" against that list (useEligibilityParams.splitProficiencies).
  const { armor: armorProfs, weapon: weaponProfs, implement: implProfs } = splitProficiencies(store.proficiencies);
  if (armorProfs.length) params.set('armorProficiencies', armorProfs.join(','));
  if (weaponProfs.length) params.set('weaponProficiencies', weaponProfs.join(','));
  if (implProfs.length) params.set('implementProficiencies', implProfs.join(','));
  const allDeityNames = [store.deityDisplayName, ...store.additionalDeityNames].filter((n): n is string => !!n);
  if (allDeityNames.length) params.set('deityName', allDeityNames.join(','));
  if (store.alignment) params.set('alignment', store.alignment);
  const powerSources = ['Arcane', 'Divine', 'Martial', 'Primal', 'Psionic', 'Shadow'];
  const roles = ['Defender', 'Striker', 'Leader', 'Controller'];
  const grantedSources = powerSources.filter(n => grantedNames.includes(n));
  const classRoles = roles.filter(n => grantedNames.includes(n));
  if (grantedSources.length) params.set('classPowerSource', grantedSources.join(','));
  if (classRoles.length) params.set('classRole', classRoles.join(','));
  // 0.8.349 (PgKT7q2vypFXucd6Ufid): the multiclass feats still held after the swap — the server folds their classes'
  // roles and power sources in (a fighter with Initiate of the Faith retrains into Spirit of Hestavar), and the
  // one-multiclass rule reads them. The feat being replaced is left out.
  const mcTargets = multiclassTargetNames(store, target.value!.id);
  if (mcTargets.length) params.set('multiclassTargets', mcTargets.join(','));
  if (store.backgroundName) params.set('backgroundName', store.backgroundName);
  if (store.themeName) params.set('themeName', store.themeName);
  const powerNames = Object.values(store.activePowerSelections).map(p => p.name);
  if (powerNames.length) params.set('selectedPowerNames', powerNames.join(','));
  if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
  if (prefs.showHomebrew) params.set('includeHomebrew', 'true');

  const baseUrl = BASE ? `${BASE}/api/builder/feats` : '/api/builder/feats';
  const qs = params.toString();
  const res = qs.length < 7000
    ? await fetch(`${baseUrl}?${qs}`)
    : await fetch(baseUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(params)) });
  if (!res.ok) return;
  const data = await res.json();
  const all = (data.items || data) as any[];
  const selectedIds = new Set(store.selectedFeatList.map(f => f.internalId));
  replacements.value = all
    .filter(f => !selectedIds.has(f.internalId) && !store.grantedIds.has(f.internalId))
    .map(f => ({
      id: f.id, internalId: f.internalId, name: f.name,
      subtext: f.printPrereqs || f.tier || '',
      eligible: f.eligible !== false, eligibilityNote: f.eligibilityNote,
    }));
}

// Power replacement query. Mirrors PowersStep.loadPowers for the target slot.
async function loadPowerReplacements() {
  const [usage, idxStr] = target.value!.id.split(':');
  const idx = parseInt(idxStr, 10);
  const slots = store.powerSlots.filter(s => s.usage === usage);
  const earned = slots[idx]?.slotLevel ?? 1;
  // S11 (E5): the class's own replacement schedule (psionic at-will swaps
  // included), the static table only where the data is silent.
  const slotLevel = Math.max(earned, store.slotEffectiveLevel(usage, idx));
  // 0.8.349 (owed since 0.8.330): the halves' QUERY names, as the Powers step asks — an Essentials half's powers are
  // filed under its parent class ("Paladin", never "Blackguard"), so a Hybrid Blackguard's or Executioner's slot
  // listed nothing to retrain into. And the character context rides along (POST, like the Powers step), so the
  // prerequisites the step enforces ("!Hybrid Blackguard" on every paladin encounter power, Dread Smite's
  // "Blackguard or Hybrid Blackguard") hold here too; a full-confidence miss is left out, as there.
  const classNames = store.hybridQueryClassNames
    || [store.powerQueryClassName].filter(Boolean) as string[];
  const trainedForUtil = [...store.trainedSkillNames, ...autoTrainedSkills.value];
  const queryNames = usage === 'Utility' ? [...classNames, ...trainedForUtil] : classNames;
  const ctx = buildCharacterCtxParams(store);

  const seen = new Set<string>();
  const out: ReplacementItem[] = [];
  const selectedInUsage = new Set(
    Object.entries(store.selectedPowerMap)
      .filter(([k]) => k.startsWith(`${usage}:`))
      .map(([, p]) => p.internalId));
  // 0.8.351 (B-HYB2): not the power being retrained away — its second use would be left without the first.
  const heldNames = Object.entries(store.selectedPowerMap).filter(([k]) => k !== target.value!.id).map(([, p]) => p?.name ?? '');
  for (const cn of queryNames) {
    if (!cn) continue;
    const params = new URLSearchParams({ className: cn, level: String(slotLevel), limit: '100' });
    if (usage === 'Utility') { params.set('powerType', 'Utility'); params.set('includeUnleveled', 'true'); }
    else { params.set('powerUsage', usage); params.set('powerType', 'Attack'); }
    params.set('excludeSubvariants', 'true');
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    for (const [k, v] of Object.entries(ctx)) params.set(k, v);
    const url = BASE ? `${BASE}/api/builder/powers` : '/api/builder/powers';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(params)),
    });
    if (!res.ok) continue;
    const data = await res.json();
    for (const p of (data.items || data) as any[]) {
      if (seen.has(p.internalId) || selectedInUsage.has(p.internalId)) continue;
      // 0.8.351 (B-HYB2): a hybrid's "(Second Use)" row is the same power selected again — any slot level.
      if (p.level != null && p.level > slotLevel && !(p.hybridSubclassPick && secondUseBaseName(String(p.name ?? '')))) continue;
      if (p.eligible === false && p.eligibilityConfidence === 'full') continue;
      if (store.grantedIds.has(p.internalId)) continue;
      if (isSecondUseWithoutFirst(String(p.name ?? ''), heldNames)) continue;
      seen.add(p.internalId);
      out.push({
        id: p.id, internalId: p.internalId, name: p.name, className: p.className,
        subtext: [p.actionType, p.keywords?.join(', ')].filter(Boolean).join(' · '),
        eligible: true,
      });
    }
  }
  replacements.value = await withHybridPairing(usage, idx, out);
}

/** PHB3 p.135 (0.8.331 — open since 0.8.330): a hybrid's retrain may not break the pairing the Powers step
 *  enforces — "if you have at least two powers in the same category, at least one of those powers must come from
 *  each of your hybrid classes." Same verdict as the Powers step (utils/hybridPowerPairing.ts), read from the
 *  other slots' picks and the granted powers; a replacement it refuses is greyed with the reason. The Customize
 *  panel's pairing override turns the refusal into a note, as on the Powers step. The granted powers come from
 *  entry-details; if they cannot be read the slot is left open, as the Powers step does while they load. */
async function withHybridPairing(usage: string, idx: number, items: ReplacementItem[]): Promise<ReplacementItem[]> {
  const halves = store.hybridClassNames;
  if (!halves || halves.length < 2) return items;
  let granted: GrantedPowerMeta[];
  try {
    const bundles = [...store.choiceBundles, ...store.classBundle, ...store.raceBundle,
      ...store.themeBundle, ...store.featBundles, ...store.paragonPathBundle, ...store.epicDestinyBundle];
    const url = BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details';
    granted = await fetchGrantedPowerMeta(url, grantedCoverageIds(store.grantedIds), bundles, store.nameMap);
  } catch (e) {
    console.error('Retrain: granted powers for the hybrid pairing rule did not load:', e);
    return items;
  }
  const slots = store.powerSlots.filter(s => s.usage === usage);
  const verdict = pairingVerdictForPicks({
    halves, queryClasses: store.hybridQueryClassNames, usage,
    slotLevels: slots.map(s => s.slotLevel),
    picks: slots.map((_, i) => store.selectedPowerMap[`${usage}:${i}`] ?? null),
    activeIndex: idx,
    granted,
  });
  if (!verdict.blockedHalf) return items;
  const titled = (s: string | null) => (s ?? '').replace(/\b\w/g, c => c.toUpperCase());
  const why = `Hybrid rule (PHB3 p.135): with two or more ${usage.toLowerCase()} powers, at least one must come from each class — this slot needs ${titled(verdict.requiredHalf)}.`;
  return items.map(r => {
    if (!pairingRefuses(verdict, hybridHalfOf(r.className, halves, store.hybridQueryClassNames))) return r;
    return store.hybridPairingOverride
      ? { ...r, eligibilityNote: `${why} Allowed (pairing override active).` }
      : { ...r, eligible: false, eligibilityNote: why };
  });
}

function loadSkillReplacements() {
  const trained = new Set(store.trainedSkillNames);
  replacements.value = ALL_SKILLS
    .filter(s => !trained.has(s) && !autoTrainedSkills.value.has(s))
    .map(s => ({
      id: `skill:${s}`, internalId: `skill:${s}`, name: s,
      subtext: SKILL_ABILITY_MAP[s] ?? '',
      isClassSkill: classSkillSet.value.has(s),
      eligible: true,
    }));
}

// ── Apply the swap ───────────────────────────────────────────
function applyCascadeRemovals(ids: string[]) {
  const feats = new Set<string>();
  const skills = new Set<string>();
  const powers = new Set<string>();
  for (const id of ids) {
    const node = nodeById.value.get(id);
    if (!node) continue;
    if (node.kind === 'feat') feats.add(node.id);
    else if (node.kind === 'skill') skills.add(node.name);
    else powers.add(node.id);
  }
  if (feats.size) void store.setSelectedFeats(store.selectedFeatList.filter(f => !feats.has(f.internalId)));
  if (skills.size) store.setTrainedSkills(store.trainedSkillNames.filter(s => !skills.has(s)));
  for (const slotKey of powers) store.setSelectedPower(slotKey, null);
}

function chooseReplacement(r: ReplacementItem) {
  if (!target.value || r.eligible === false) return;
  const t = target.value;
  const cascade = cascadeAck.value ? getCascadeRemovals(t.id, graph.value) : [];

  if (t.kind === 'feat') {
    // Remove target + any acknowledged cascade feats, then add the replacement.
    const cascadeFeatIds = new Set(cascade
      .map(id => nodeById.value.get(id))
      .filter(n => n?.kind === 'feat')
      .map(n => n!.id));
    const next = store.selectedFeatList
      .filter(f => f.internalId !== t.id && !cascadeFeatIds.has(f.internalId));
    next.push({ id: r.id, internalId: r.internalId, name: r.name });
    void store.setSelectedFeats(next);
    applyCascadeRemovals(cascade.filter(id => nodeById.value.get(id)?.kind !== 'feat'));
  } else if (t.kind === 'skill') {
    const cascadeSkillNames = new Set(cascade
      .map(id => nodeById.value.get(id))
      .filter(n => n?.kind === 'skill')
      .map(n => n!.name));
    const next = store.trainedSkillNames
      .filter(s => s !== t.name && !cascadeSkillNames.has(s));
    next.push(r.name);
    store.setTrainedSkills(next);
    applyCascadeRemovals(cascade.filter(id => nodeById.value.get(id)?.kind !== 'skill'));
  } else {
    // Power: replace in the slot; apply any cascade to dependents.
    store.setSelectedPower(t.id, { id: r.id, internalId: r.internalId, name: r.name, className: r.className ?? undefined });
    applyCascadeRemovals(cascade);
  }

  toast.success(`Retrained ${t.name} → ${r.name}`);
  if (t.kind !== 'skill') emit('preview', r.id, r.name);
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div class="rt-overlay" @click.self="emit('close')">
      <div class="rt-modal">
        <div class="rt-header">
          <div>
            <div class="rt-eyebrow">Retrain</div>
            <h3 class="rt-title">
              {{ stage === 'choose' ? 'Swap a feat, power, or skill' : `Replace ${target?.name}` }}
            </h3>
          </div>
          <button class="rt-close" aria-label="Close" @click="emit('close')">×</button>
        </div>

        <!-- ── Stage 1: choose what to swap out ── -->
        <div v-if="stage === 'choose'" class="rt-body">
          <div class="rt-tabs">
            <button
              v-for="k in (['feat','power','skill'] as const)"
              :key="k"
              class="rt-tab"
              :class="{ active: activeKind === k }"
              @click="activeKind = k; target = null"
            >
              {{ k === 'feat' ? 'Feats' : k === 'power' ? 'Powers' : 'Skills' }}
              <span class="rt-tab-count">{{ candidatesFor(k).length }}</span>
            </button>
          </div>

          <p class="rt-note">4e allows one retrain each level — swapping one feat, power, or trained skill for another. This isn't enforced here (the builder is free-edit), but the dependency check keeps you from breaking a feat chain.</p>

          <div v-if="loadingContext" class="rt-loading"><div class="rt-spinner" /></div>

          <div v-else-if="candidatesFor(activeKind).length === 0" class="rt-empty">
            Nothing to retrain here yet — pick some {{ activeKind === 'feat' ? 'feats' : activeKind === 'power' ? 'powers' : 'skills' }} first.
          </div>

          <div v-else class="rt-list">
            <div
              v-for="c in candidatesFor(activeKind)"
              :key="c.id"
              class="rt-row"
              :class="{ selected: target?.id === c.id, blocked: blockersFor(c.id).length > 0 }"
              @click="pickTarget(c)"
            >
              <div class="rt-row-main">
                <span class="rt-row-name">{{ c.name }}</span>
                <span v-if="blockersFor(c.id).length" class="rt-lock" title="Something depends on this"><UiGlyph name="lock" /></span>
              </div>
              <span class="rt-row-radio">{{ target?.id === c.id ? '●' : '○' }}</span>
            </div>
          </div>

          <!-- Dependency detail for the chosen target -->
          <div v-if="target && blockersFor(target.id).length" class="rt-blockers">
            <div class="rt-blockers-title">Can't retrain {{ target.name }} on its own — these depend on it:</div>
            <ul class="rt-blockers-list">
              <li v-for="b in blockersFor(target.id)" :key="b.id">{{ b.name }}</li>
            </ul>
            <label class="rt-cascade-toggle">
              <input type="checkbox" v-model="cascadeAck" />
              <span>Retrain anyway, also removing: {{ cascadeNames(target.id).join(', ') }}</span>
            </label>
          </div>
        </div>

        <!-- ── Stage 2: pick the replacement ── -->
        <div v-else class="rt-body">
          <input
            v-model="replacementSearch" :title="SEARCH_SYNTAX_HINT"
            class="rt-search"
            type="text"
            :placeholder="`Search replacement ${target?.kind === 'feat' ? 'feats' : target?.kind === 'power' ? 'powers' : 'skills'}...`"
          />
          <div v-if="loadingReplacements" class="rt-loading"><div class="rt-spinner" /></div>
          <div v-else-if="filteredReplacements.length === 0" class="rt-empty">No replacements found.</div>
          <div v-else class="rt-list rt-list--tall" v-search-highlight="replacementSearch">
            <div
              v-for="r in filteredReplacements"
              :key="r.id"
              class="rt-row"
              :class="{ ineligible: r.eligible === false }"
              :title="r.eligible === false ? (r.eligibilityNote || 'Prerequisites not met') : undefined"
              @click="chooseReplacement(r)"
            >
              <div class="rt-row-main">
                <span class="rt-row-name">{{ r.name }}</span>
                <span v-if="r.isClassSkill" class="rt-badge">Class</span>
                <span v-if="r.className && target?.kind === 'power'" class="rt-badge">{{ r.className }}</span>
                <span v-if="r.subtext" class="rt-row-sub">{{ r.subtext }}</span>
                <span v-if="r.eligibilityNote && target?.kind === 'power'" class="rt-row-sub">{{ r.eligibilityNote }}</span>
              </div>
              <button
                type="button"
                class="rt-take"
                :disabled="r.eligible === false"
                @click.stop="chooseReplacement(r)"
              >Swap in</button>
            </div>
          </div>
        </div>

        <!-- ── Footer ── -->
        <div class="rt-footer">
          <button v-if="stage === 'replace'" class="rt-back" @click="backToChoose">← Back</button>
          <span v-else class="rt-footer-spacer" />
          <button
            v-if="stage === 'choose'"
            class="rt-next"
            :disabled="!target || (blockersFor(target.id).length > 0 && !cascadeAck)"
            @click="proceedToReplace"
          >Choose replacement →</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.rt-overlay {
  position: fixed; inset: 0; z-index: 2000;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center;
  padding: var(--space-4);
}
.rt-modal {
  width: 100%; max-width: 560px; max-height: 88vh; overflow: hidden;
  background: var(--bg-secondary); border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-md); display: flex; flex-direction: column;
}
.rt-header {
  display: flex; align-items: flex-start; justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.rt-eyebrow {
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase;
  color: var(--accent-gold);
}
.rt-title { margin: 2px 0 0; font-size: var(--text-lg); color: var(--text-primary); }
.rt-close { background: none; border: none; color: var(--text-muted); font-size: var(--text-2xl); line-height: 1; cursor: pointer; }
.rt-close:hover { color: var(--text-primary); }

.rt-body { padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); overflow-y: auto; }

.rt-tabs { display: flex; gap: 1px; background: var(--border-subtle); border-radius: var(--border-radius); overflow: hidden; }
.rt-tab {
  flex: 1; padding: 8px; background: var(--bg-surface); border: none;
  border-bottom: 2px solid transparent; color: var(--text-secondary);
  font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  display: flex; align-items: center; justify-content: center; gap: 6px;
}
.rt-tab.active { background: var(--bg-active); color: var(--accent-gold); border-bottom-color: var(--accent-gold); }
.rt-tab-count { font-size: var(--text-xs); font-weight: 700; padding: 0 6px; background: var(--bg-active); border-radius: var(--border-radius-md); min-width: 20px; }

.rt-note { font-size: var(--text-xs); color: var(--text-muted); margin: 0; line-height: 1.4; }

.rt-list { display: flex; flex-direction: column; background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; max-height: 240px; overflow-y: auto; }
.rt-list--tall { max-height: 42vh; }
.rt-row {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: 8px 12px; background: var(--bg-surface); cursor: pointer;
  border-left: 3px solid transparent; transition: background 0.12s;
}
.rt-row:hover { background: var(--bg-hover); border-left-color: rgba(196,163,90,0.25); }
.rt-row.selected { background: rgba(196,163,90,0.1); border-left-color: var(--accent-gold); }
.rt-row.blocked .rt-row-name { color: var(--text-secondary); }
.rt-row.ineligible { opacity: 0.5; cursor: not-allowed; }
.rt-row-main { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.rt-row-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.rt-row-sub { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
.rt-lock { font-size: var(--text-xs); }
.rt-row-radio { color: var(--accent-gold); font-size: var(--text-sm); flex-shrink: 0; }
.rt-badge {
  font-size: var(--text-3xs); font-weight: 600; padding: 0 6px; border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.15); border: 1px solid rgba(196,163,90,0.4); color: var(--accent-gold);
}

.rt-take {
  min-width: 68px; min-height: 28px; padding: 2px 12px; font-size: var(--text-xs); font-weight: 600;
  color: var(--accent-gold); background: rgba(196,163,90,0.12);
  border: 1px solid rgba(196,163,90,0.35); border-radius: var(--border-radius-sm); cursor: pointer; flex-shrink: 0;
}
.rt-take:hover:not(:disabled) { background: rgba(196,163,90,0.24); border-color: var(--accent-gold); color: var(--text-primary); }
.rt-take:disabled { opacity: 0.35; cursor: not-allowed; }

.rt-blockers {
  padding: 10px 12px; border-radius: var(--border-radius);
  background: rgba(217,91,91,0.08); border: 1px solid rgba(217,91,91,0.3);
}
.rt-blockers-title { font-size: var(--text-xs); color: var(--accent-red); font-weight: 600; margin-bottom: 4px; }
.rt-blockers-list { margin: 0 0 8px; padding-left: 18px; font-size: var(--text-xs); color: var(--text-secondary); }
.rt-cascade-toggle { display: flex; align-items: flex-start; gap: 8px; font-size: var(--text-xs); color: var(--text-secondary); cursor: pointer; }
.rt-cascade-toggle input { margin-top: 2px; accent-color: var(--accent-gold); }

.rt-search {
  width: 100%; min-height: 40px; padding: 8px 12px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm);
}
.rt-search:focus { border-color: var(--accent-gold); outline: none; }

.rt-loading { display: flex; justify-content: center; padding: var(--space-6); }
.rt-spinner { width: 24px; height: 24px; border: 3px solid var(--border-primary); border-top-color: var(--accent-gold); border-radius: 50%; animation: rt-spin 0.8s linear infinite; }
@keyframes rt-spin { to { transform: rotate(360deg); } }
.rt-empty { font-size: var(--text-sm); color: var(--text-muted); font-style: italic; padding: var(--space-3) 0; text-align: center; }

.rt-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border-primary); }
.rt-footer-spacer { flex: 1; }
.rt-back { background: none; border: none; color: var(--text-secondary); font-size: var(--text-sm); cursor: pointer; }
.rt-back:hover { color: var(--text-primary); }
.rt-next {
  padding: 8px 18px; border-radius: var(--border-radius); border: 1px solid var(--accent-gold);
  background: var(--accent-gold); color: var(--accent-ink); font-weight: 700; cursor: pointer;
}
.rt-next:hover:not(:disabled) { filter: brightness(1.08); }
.rt-next:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
