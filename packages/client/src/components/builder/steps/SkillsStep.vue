<script setup lang="ts">
/**
 * Skills step — select trained skills from class skill list.
 *
 * The interpreter tells us:
 * - How many skill training choices (from select Skill Training nodes)
 * - Which skills are auto-trained (from grant Skill Training nodes)
 * - Racial/feat skill bonuses (from statadd "{Skill} Misc" nodes)
 *
 * Trained skill selections persist in the store (survives tab switches, saves to Firestore).
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { modifier } from '@heroic4e/shared/rules/abilities.js';
import { skillAbilityUsed } from '../../../utils/skillAbilityUsed.js';
import { SKILL_ABILITY_MAP, ALL_SKILLS, SKILL_TRAINING_BONUS } from '@heroic4e/shared/rules/constants.js';
import type { AbilityKey } from '@heroic4e/shared/rules/types.js';
import { homebrewSkillTrainingIdsInCategory, parseClassSkillIds } from '../../../utils/homebrewResolve.js';
import { splitAnsweredSkillPicks, classIdsOfSkillCategory, primarySkillSelect } from '../../../utils/featSkillPicks.js';

const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
}>();
const store = useBuilderV3Store();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// Available class skills from API
const classSkillNames = ref<string[]>([]);
const loadingSkills = ref(true);

// User's selected trained skills — synced with store
const trainedSkills = computed({
  get: () => new Set(store.trainedSkillNames),
  set: (val: Set<string>) => store.setTrainedSkills([...val]),
});

// Skills auto-trained by class (granted directly, not chosen)
// 0.8.363 (H7cvmyZ4): the store's answer, the one the sheet and the stamp read (stores/builder-v3 autoTrainedSkillNames).
const autoTrainedSkills = computed((): Set<string> => {
  const auto = new Set<string>(store.autoTrainedSkillNames as Set<string>);
  // 0.8.362 (H7cvmyZ4): a feat's skill pick answered where the feat was taken (Binding Initiate's
  // binder skill on the Feats step) is trained, not an open choice here (utils/featSkillPicks.ts).
  for (const name of answeredSplit.value.answeredSkills) auto.add(name);
  return auto;
});

// Skill training selections from interpreter
const allSkillSelections = computed(() =>
  store.pendingSelections.filter(s => s.selectionType === 'Skill Training')
);
const answeredSplit = computed(() => splitAnsweredSkillPicks(allSkillSelections.value, primarySkillSelection.value,
  store.resolvedChoices as Record<string, unknown>, id => store.nameMap[id]));
// What is still open: every select, less the answers already saved for a feat's (or a race's) own pick.
const skillSelections = computed(() => answeredSplit.value.open);

// Count of free (any skill) choices — selections with no category
// restriction (e.g., Eladrin Education)
const freeSkillChoices = computed(() =>
  skillSelections.value.filter(s => !s.category || s.category === '').reduce((sum, s) => sum + s.count, 0)
);

// Total number of choices available (excluding auto-trained)
const totalChoices = computed(() =>
  skillSelections.value.reduce((sum, s) => sum + s.count, 0)
);

// Picks that actually CONSUME a choice: canonical skill names only (a
// CBLoader-flavored .dnd4e import can carry custom "Skill Training"
// tallies whose names match no skill row — a user's invisible 6th pick),
// and never a skill the class auto-grants (imports list the auto skill
// too, so Arcana counted as a pick AND as auto — one visible checkbox,
// two ticks on the counter).
const pickedTrained = computed(() =>
  [...trainedSkills.value].filter(n =>
    (ALL_SKILLS as readonly string[]).includes(n) && !autoTrainedSkills.value.has(n)));

// Remaining choices
const remainingChoices = computed(() =>
  totalChoices.value - pickedTrained.value.length
);

/** The race's Bonus Skill rows (a Human's): which picked skill fills it. A choice only with two or more picks. */
const raceBonusSkillRows = computed(() => pickedTrained.value.length >= 2 ? store.raceBonusPicks.skills : []);
/** A Bonus Skill comes from the class list: the picked class skills, plus the current answer so it shows. */
function raceBonusSkillOptions(current: string | null): string[] {
  const opts = pickedTrained.value.filter(n => isClassSkill(n));
  return current && !opts.includes(current) ? [current, ...opts] : opts;
}

// Skill internal IDs (canonical 17) — used for previews AND for resolving
// explicit-list selects locally. Declared BEFORE the scoped watcher below:
// that watcher is immediate and its callback runs synchronously at setup,
// so anything it touches must already exist (the studio TDZ lesson).
const SKILL_INTERNAL_IDS: Record<string, string> = {
  Acrobatics: 'ID_FMP_SKILL_1', Arcana: 'ID_FMP_SKILL_2', Athletics: 'ID_FMP_SKILL_27',
  Bluff: 'ID_FMP_SKILL_3', Diplomacy: 'ID_FMP_SKILL_6', Dungeoneering: 'ID_FMP_SKILL_7',
  Endurance: 'ID_FMP_SKILL_8', Heal: 'ID_FMP_SKILL_9', History: 'ID_FMP_SKILL_11',
  Insight: 'ID_FMP_SKILL_13', Intimidate: 'ID_FMP_SKILL_14', Nature: 'ID_FMP_SKILL_16',
  Perception: 'ID_FMP_SKILL_17', Religion: 'ID_FMP_SKILL_18', Stealth: 'ID_FMP_SKILL_20',
  Streetwise: 'ID_FMP_SKILL_21', Thievery: 'ID_FMP_SKILL_23',
};
const SKILL_NAME_BY_ID: Record<string, string> = Object.fromEntries(
  Object.entries(SKILL_INTERNAL_IDS).map(([name, id]) => [id, name]));
/** Resolve one pipe-list token to a skill name (compendium skill ids via the
 *  map; homebrew scaffolding ids by prefix-strip). Unknown → null, dropped. */
function skillNameFromId(id: string): string | null {
  if (SKILL_NAME_BY_ID[id]) return SKILL_NAME_BY_ID[id];
  if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
    const raw = id.slice('ID_INTERNAL_SKILL_TRAINING_'.length).replace(/_/g, ' ').toLowerCase();
    return raw.replace(/\b\w/g, c => c.toUpperCase());
  }
  return null;
}

/** 0.8.342: a pack hybrid half's class skills — by its original id (the alias its bundle grants) through the pack's
 *  append overlays, else its own "Class Skills" line. */
function homebrewHalfSkillNames(halfId: string): string[] {
  const root = store.choiceBundles.find(e => e.internalId === halfId);
  const alias = root?.rules?.find(r => r.tag === 'grant' && r.attrs?.type === 'Alias')?.attrs?.name;
  if (typeof alias === 'string' && alias) {
    const viaOverlays = homebrewSkillTrainingIdsInCategory(alias)
      .map(id => store.nameMap[id] ?? skillNameFromId(id)).filter((n): n is string => !!n);
    if (viaOverlays.length) return [...new Set(viaOverlays)];
  }
  const text = root?.specifics?.['Class Skills'];
  return text ? [...new Set(parseClassSkillIds(text).map(id => store.nameMap[id] ?? skillNameFromId(id)).filter((n): n is string => !!n))] : [];
}

/** 0.8.342: the class skills of a homebrew class whose skill pick names a category the server does not know — the
 *  pack's append overlays first (a CBLoader class adds its id to each official skill it lists), else the class's own
 *  "Class Skills" line ("Acrobatics (Dex), Athletics (Str), …"). Empty when neither says anything. */
function homebrewClassSkillNames(category: string): string[] {
  const fromOverlays = homebrewSkillTrainingIdsInCategory(category)
    .map(id => store.nameMap[id] ?? skillNameFromId(id))
    .filter((n): n is string => !!n);
  if (fromOverlays.length > 0) return [...new Set(fromOverlays)].sort();
  const classRoot = store.classBundle.find(e => e.internalId === store.classInternalId);
  const text = classRoot?.specifics?.['Class Skills'];
  if (!text) return [];
  return [...new Set(parseClassSkillIds(text)
    .map(id => store.nameMap[id] ?? skillNameFromId(id))
    .filter((n): n is string => !!n))].sort();
}

// Primary class skill selection (highest count, has ID_ category without "Choice" suffix)
// Also handles $$HYBRID for hybrid classes
// (utils/featSkillPicks.primarySkillSelect; the Builder page's tab tick reads the same rule)
const primarySkillSelection = computed(() => primarySkillSelect(allSkillSelections.value));

// Class-scoped skill picks from multiclass feats: Category "bard class",
// "ranger class", … restrict the pick to THAT class's skill list. These
// used to degrade into an unconstrained +1 on the counter (
// "extra skill choice, but it isn't limited to those appropriate for the
// feat"). Keyed by category; each carries its allowed names + quota.
const scopedSkillSelections = computed(() =>
  skillSelections.value.filter(s => /^[a-z][\w' -]* class$/i.test(s.category ?? ''))
);
// Explicit-list picks (Learned Spellcaster: "training in Arcana, Nature,
// or Religion"): Category is a PIPE of skill ids — the same shape family
// as class lists, so the highest-count select stays the class list and
// every other id-pipe select is a restricted extra. These were counted in
// totalChoices but rendered NOWHERE — "1 choice remains, but only class
// skills are offered". Resolved locally, no fetch.
const idListSkillSelections = computed(() =>
  skillSelections.value.filter(s =>
    s !== primarySkillSelection.value
    // Pipe of ids, or a single id (a fixed-skill "choice"). Non-skill ids
    // (a stray class-id category) resolve to no names below and fall back
    // to the old class-list gating — fail open.
    && /^ID_[^|]+(\|ID_[^|]+)*$/.test(s.category ?? '')));
const scopedLists = ref<Record<string, { label: string; names: string[]; count: number }>>({});

/** Either-or class requirement (Ranger's "Dungeoneering or Nature"). */
const mandatoryPair = ref<[string, string] | null>(null);
const mandatoryPairMet = computed(() =>
  !mandatoryPair.value || mandatoryPair.value.some(s => isTrained(s)));

async function loadScopedSkillLists() {
  const classSels = scopedSkillSelections.value;
  const idSels = idListSkillSelections.value;
  if (classSels.length === 0 && idSels.length === 0) { scopedLists.value = {}; return; }
  const next: Record<string, { label: string; names: string[]; count: number }> = {};
  // Explicit id-list picks resolve locally — they must land even when the
  // class-list fetches below fail (offline / server hiccup).
  for (const s of idSels) {
    const names = (s.category ?? '').split('|')
      .map(id => skillNameFromId(id.trim()))
      .filter((n): n is string => !!n);
    if (names.length > 0) {
      next[s.category!] = { label: s.sourceEntryName || 'Feat', names, count: s.count };
    }
  }
  try {
    // 0.8.362 (H7cvmyZ4): a class id as the category — Binding Initiate's "one skill from the binder
    // warlock's class skills list" (ID_FMP_CLASS_821), Battle Berserker's barbarian — is that class's skill list.
    for (const s of idSels) {
      if (next[s.category!]) continue;
      const classIds = classIdsOfSkillCategory(s.category);
      if (!classIds.length) continue;
      const names = new Set<string>();
      for (const cid of classIds) {
        const optRes = await fetch(BASE ? `${BASE}/api/interpreter/skill-options/${encodeURIComponent(cid)}` : `/api/interpreter/skill-options/${encodeURIComponent(cid)}`);
        if (!optRes.ok) continue;
        const data = await optRes.json();
        for (const o of (data.options ?? []) as Array<{ name: string }>) if (o?.name) names.add(o.name);
      }
      if (names.size) next[s.category!] = { label: s.sourceEntryName || 'Feat', names: [...names].sort(), count: s.count };
    }
    if (classSels.length > 0) {
      const listUrl = BASE ? `${BASE}/api/builder/classes` : '/api/builder/classes';
      const res = await fetch(listUrl);
      if (res.ok) {
        const allClasses: Array<{ internalId: string; name: string }> = await res.json();
        for (const s of classSels) {
          const clsName = (s.category ?? '').replace(/ class$/i, '').trim();
          const cls = allClasses.find(c => c.name.toLowerCase() === clsName.toLowerCase());
          if (!cls) continue;
          const optUrl = BASE
            ? `${BASE}/api/interpreter/skill-options/${encodeURIComponent(cls.internalId)}`
            : `/api/interpreter/skill-options/${encodeURIComponent(cls.internalId)}`;
          const optRes = await fetch(optUrl);
          if (!optRes.ok) continue;
          const data = await optRes.json();
          next[s.category!] = {
            label: cls.name,
            names: (data.options ?? []).map((o: { name: string }) => o.name),
            count: s.count,
          };
        }
      }
    }
  } catch { /* offline — class-scoped picks fall back to class-list gating */ }
  scopedLists.value = next;
}
watch([scopedSkillSelections, idListSkillSelections], loadScopedSkillLists, { immediate: true });

/** Scope label for a skill trainable only via a multiclass pick ("Bard"). */
function scopeLabelFor(name: string): string | null {
  if (isClassSkill(name)) return null;
  for (const sc of Object.values(scopedLists.value)) {
    if (sc.names.includes(name)) return sc.label;
  }
  return null;
}
function isScopedSkill(name: string): boolean {
  return !isClassSkill(name) && Object.values(scopedLists.value).some(sc => sc.names.includes(name));
}

/** 0.8.342: the class asks for skill picks but no list came back (a homebrew class missing its Class Skills). */
const classSkillListMissing = computed(() =>
  !!primarySkillSelection.value && classSkillNames.value.length === 0 && !store.skillTrainingOverride);

// Load class skills (handles hybrid by merging both component classes)
async function loadClassSkills() {
  loadingSkills.value = true;
  try {
    const classSel = primarySkillSelection.value;
    if (!classSel?.category) return;

    // Hybrid class: merge skills from both halves. Each HYBRID half entry
    // carries its own skill list, and it can differ from the base class:
    // Executioner trains Stealth for free so Stealth is not on its pick
    // list, but Hybrid Executioner gets no free skill and lists Stealth as
    // a class skill (Dragon 400). Ask the half first, and fall back
    // to the base class by name only when the half has no list of its own.
    if (classSel.category === '$$HYBRID' && store.hybridClassNames) {
      const allSkills = new Set<string>();
      const skillOptionsFor = async (internalId: string): Promise<string[]> => {
        const url = BASE
          ? `${BASE}/api/interpreter/skill-options/${encodeURIComponent(internalId)}`
          : `/api/interpreter/skill-options/${encodeURIComponent(internalId)}`;
        const res = await fetch(url);
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.options) ? data.options.map((o: any) => String(o.name)) : [];
      };
      const halfIds = Object.keys(store.resolvedChoices)
        .filter(k => k.startsWith('Hybrid Class:'))
        .sort()
        .map(k => store.resolvedChoices[k])
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
      const missingHalves: string[] = [...store.hybridClassNames];
      for (let i = 0; i < halfIds.length; i++) {
        let names = await skillOptionsFor(halfIds[i]);
        // 0.8.342 (a user's Scythe and Shroud): a pack's hybrid half has no server list — its pack names its skills.
        if (names.length === 0 && halfIds[i].startsWith('homebrew:')) names = homebrewHalfSkillNames(halfIds[i]);
        if (names.length === 0) continue;
        names.forEach(n => allSkills.add(n));
        const halfName = store.hybridClassNames[i];
        if (halfName) {
          const at = missingHalves.indexOf(halfName);
          if (at >= 0) missingHalves.splice(at, 1);
        }
      }
      if (missingHalves.length) {
        // Look up base class IDs from the class list
        const classListUrl = BASE ? `${BASE}/api/builder/classes` : '/api/builder/classes';
        const classListRes = await fetch(classListUrl);
        if (classListRes.ok) {
          const allClasses: Array<{ internalId: string; name: string }> = await classListRes.json();
          for (const cn of missingHalves) {
            const cls = allClasses.find(c => c.name === cn);
            if (cls) (await skillOptionsFor(cls.internalId)).forEach(n => allSkills.add(n));
          }
        }
      }
      classSkillNames.value = [...allSkills].sort();
    } else if (classSel.category.includes('|')) {
      // Homebrew classes carry the skill list inline as a pipe of scaffolding
      // skill-training ids (ID_INTERNAL_SKILL_TRAINING_*) — resolve names
      // locally, no server lookup exists for them.
      classSkillNames.value = classSel.category.split('|')
        .map(id => store.nameMap[id])
        .filter((n): n is string => !!n)
        .sort();
    } else {
      // Standard single-class flow
      const url = BASE
        ? `${BASE}/api/interpreter/skill-options/${encodeURIComponent(classSel.category)}`
        : `/api/interpreter/skill-options/${encodeURIComponent(classSel.category)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        classSkillNames.value = data.options.map((o: any) => o.name);
        // 0.8.342 (Discord #homebrew — imported Soulknife and Scythe and Shroud classes listed no skills): a homebrew
        // class's pick names its OWN class id as the category, which only the pack defines — through append overlays
        // on the official skills, or the class's own "Class Skills" line.
        if (classSkillNames.value.length === 0) classSkillNames.value = homebrewClassSkillNames(classSel.category);
        // Ranger-family either-or ("Dungeoneering or Nature (your choice)"):
        // the class emits a data-less "<ID> Choice" select for it that used
        // to degrade into an unlabeled extra pick (quality-sweep W3).
        // Advisory, not a block — free-edit philosophy.
        mandatoryPair.value = Array.isArray(data.mandatoryPair) && data.mandatoryPair.length === 2
          ? [String(data.mandatoryPair[0]), String(data.mandatoryPair[1])]
          : null;
      }
    }
  } catch (e) {
    console.error('Failed to load class skills:', e);
  } finally {
    loadingSkills.value = false;
  }
}

onMounted(loadClassSkills);
watch(() => store.classInternalId, () => {
  // Clear skill selections when class changes (different class skill list)
  store.setTrainedSkills([]);
  loadClassSkills();
});

/** Skills a background benefit adds to the CLASS list ("Background Skill:
 *  Perception" resolved as 'class' on the Details step). They weren't
 *  reaching this step — backgrounds silently failed to widen the class
 *  list. */
const backgroundClassSkills = computed(() => {
  const out: string[] = [];
  for (const [k, v] of Object.entries(store.resolvedChoices)) {
    if (k.startsWith('Background Skill:') && v === 'class') {
      out.push(k.slice('Background Skill:'.length).trim());
    }
  }
  return out;
});

function isClassSkill(name: string): boolean {
  return classSkillNames.value.includes(name)
    || backgroundClassSkills.value.includes(name)
    // Racial-trait class-skill adds (Sly Words, Under-dweller)
    || store.universalClassSkills.has(name);
}

// The Human's Bonus Skill ($$CLASS) default prefers a pick on the class list — hand the store the same list
// isClassSkill reads, so the default the store records (utils/raceBonusPicks.ts defaultBonusSkill) is the one
// this step shows. Empty while the list loads: no preference.
watch([classSkillNames, backgroundClassSkills, () => store.universalClassSkills], () => {
  const list = classSkillNames.value.length
    ? [...new Set([...classSkillNames.value, ...backgroundClassSkills.value, ...store.universalClassSkills])]
    : null;
  store.setBonusSkillClassList(list);
}, { immediate: true });

function isAutoTrained(name: string): boolean {
  return autoTrainedSkills.value.has(name);
}

function isTrained(name: string): boolean {
  return isAutoTrained(name) || trainedSkills.value.has(name);
}

/** Whether this skill can be newly trained right now. Non-class skills
 *  only while unclaimed FREE choices remain (e.g. Eladrin Education grants
 *  exactly one any-skill pick — it must not let every remaining class pick
 *  go off-list). */
function canTrain(name: string): boolean {
  if (store.skillTrainingOverride) return true;
  if (remainingChoices.value <= 0) return false;
  if (isClassSkill(name)) return true;
  // Multiclass-scoped picks: a skill on the scoped class's list trains
  // while that scope still has quota.
  for (const sc of Object.values(scopedLists.value)) {
    if (!sc.names.includes(name)) continue;
    const used = [...trainedSkills.value].filter(s => !isClassSkill(s) && sc.names.includes(s)).length;
    if (used < sc.count) return true;
  }
  // Free (any-skill) choices — scoped-attributed picks don't consume them.
  const nonClassTrained = [...trainedSkills.value].filter(s => !isClassSkill(s) && !isScopedSkill(s)).length;
  return nonClassTrained < freeSkillChoices.value;
}

function toggleSkill(name: string) {
  if (isAutoTrained(name)) return;
  const next = new Set(trainedSkills.value);
  if (next.has(name)) {
    next.delete(name);
  } else {
    if (!canTrain(name)) return;
    next.add(name);
  }
  trainedSkills.value = next;
}

// Cache resolved UUIDs
const skillUuids = ref<Record<string, string>>({});

async function previewSkill(name: string) {
  // Check cache
  if (skillUuids.value[name]) {
    emit('preview', skillUuids.value[name], name);
    return;
  }
  const internalId = SKILL_INTERNAL_IDS[name];
  if (!internalId) return;
  try {
    const url = BASE
      ? `${BASE}/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`
      : `/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.id) {
        skillUuids.value[name] = data.id;
        emit('preview', data.id, name);
      }
    }
  } catch { /* ignore */ }
}

/** Auto-preview on desktop only — mobile/tablet uses the (i) button. */
function desktopPreview(name: string) {
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    previewSkill(name);
  }
}

/** Get misc bonus for a skill from interpreter stats (e.g., racial "+2 History") */
function skillMiscBonus(name: string): number {
  return store.stats.get(`${name} Misc`) ?? 0;
}

function skillTotal(name: string): number {
  const ability = SKILL_ABILITY_MAP[name] as AbilityKey;
  // Substitution-aware (Strong-Arm Tactics' Str-for-Cha Intimidate).
  const abilityMod = skillAbilityUsed(store.context, name, ability).mod;
  const hl = Math.floor(store.level / 2);
  const trained = isTrained(name) ? SKILL_TRAINING_BONUS : 0;
  const misc = skillMiscBonus(name);
  return abilityMod + hl + trained + misc;
}

function formatMod(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}
</script>

<template>
  <div class="skills-step">
    <!-- Header -->
    <div class="skills-header">
      <div class="skills-info">
        <span class="choices-label">Trained Skills</span>
        <span class="choices-count" :class="{ done: remainingChoices === 0, over: remainingChoices < 0 }">
          {{ pickedTrained.length + autoTrainedSkills.size }} / {{ totalChoices + autoTrainedSkills.size }}
        </span>
      </div>
      <span v-if="store.skillTrainingOverride" class="choices-override">Override active</span>
      <span v-else-if="remainingChoices > 0" class="choices-remaining">
        {{ remainingChoices }} choice{{ remainingChoices !== 1 ? 's' : '' }} remaining
      </span>
      <span v-else-if="remainingChoices === 0" class="choices-done">All skills chosen</span>
      <span v-else-if="remainingChoices < 0" class="choices-over">Too many skills! Deselect {{ Math.abs(remainingChoices) }}</span>
    </div>

    <!-- Which picked class skill is the race's Bonus Skill (a Human's) —
         recorded (utils/raceBonusPicks.ts); the .dnd4e export writes it under
         the trait. Only a real choice (two or more picks) shows. -->
    <label v-for="b in raceBonusSkillRows" :key="b.key" class="race-bonus-pick"
      title="Which of your trained skills is the one your race's Bonus Skill gave you (from your class list)">
      <span class="race-bonus-label">{{ b.label }}<template v-if="store.raceName"> ({{ store.raceName }})</template></span>
      <select :value="b.value ?? ''" @change="store.setRaceBonusPick(b.key, ($event.target as HTMLSelectElement).value)">
        <option v-for="s in raceBonusSkillOptions(b.value)" :key="s" :value="s">{{ s }}</option>
      </select>
    </label>

    <!-- Either-or class requirement (advisory, never a block) -->
    <div v-if="mandatoryPair && !mandatoryPairMet" class="override-note mandatory-note">
      Your class requires training in {{ mandatoryPair[0] }} or {{ mandatoryPair[1] }} (your choice) —
      one of your picks should be one of those two.
    </div>

    <!-- Skill override notice -->
    <div v-if="store.skillTrainingOverride" class="override-note">
      Skill training override is on — every skill is selectable, ignoring your
      class list and skill count. This character may not be legal by strict
      rules. Turn it off in the Customize panel (gear icon).
    </div>

    <!-- 0.8.342: a class that asks for skill picks but has no list says so. -->
    <div v-if="!loadingSkills && classSkillListMissing" class="override-note" data-testid="class-skills-missing">
      This class asks for {{ primarySkillSelection?.count }} trained skills, but no class skill list was found for it.
      For a homebrew class, list them in its Class Skills field, for example "Acrobatics (Dex), Stealth (Dex)".
    </div>

    <!-- Loading -->
    <div v-if="loadingSkills" class="loading-state">
      <div class="loading-spinner" />
    </div>

    <!-- Skill list -->
    <div v-else class="skill-list">
      <div
        v-for="skill in ALL_SKILLS"
        :key="skill"
        class="skill-row"
        :class="{
          trained: isTrained(skill),
          'auto-trained': isAutoTrained(skill),
          'class-skill': isClassSkill(skill),
          disabled: !isTrained(skill) && !isAutoTrained(skill) && !canTrain(skill),
        }"
        @click="toggleSkill(skill); desktopPreview(skill)"
      >
        <div class="skill-check">
          <span v-if="isTrained(skill)" class="check-icon">&#x2713;</span>
        </div>
        <div class="skill-name-wrap">
          <span class="skill-name">{{ skill }}</span>
          <span class="skill-ability" :style="{ '--ab-color': `var(--ability-${SKILL_ABILITY_MAP[skill].toLowerCase()})` }">
            {{ skillAbilityUsed(store.context, skill, SKILL_ABILITY_MAP[skill] as AbilityKey).ability }}
          </span>
          <span class="skill-badges">
            <span v-if="isClassSkill(skill)" class="class-badge">Class</span>
            <span v-else-if="scopeLabelFor(skill)" class="class-badge scope-badge" :title="`From your ${scopeLabelFor(skill)} multiclass feat`">{{ scopeLabelFor(skill) }}</span>
            <span v-if="isAutoTrained(skill)" class="auto-badge">Auto</span>
            <span v-if="skillMiscBonus(skill)" class="misc-badge">+{{ skillMiscBonus(skill) }}</span>
          </span>
        </div>
        <span class="skill-total">{{ formatMod(skillTotal(skill)) }}</span>
        <button
          type="button"
          class="row-info-btn"
          :aria-label="`View ${skill} details`"
          @click.stop="previewSkill(skill)"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Natural height — the step area is the single scroll context. An inner
 * scrollbar here caused scroll chaining (list scrolls, THEN the page title
 * scrolls away) and clipped rows mid-height. */
.skills-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  max-width: 640px;
}
.race-bonus-pick {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  font-size: var(--text-xs); color: var(--text-secondary);
}
.race-bonus-label { font-weight: 600; }
.race-bonus-pick select {
  min-height: 32px; max-width: 100%;
  background: var(--bg-surface); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  font-size: var(--text-xs); padding: 2px var(--space-2);
}

.skills-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  flex-shrink: 0;
}

.skills-info {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.choices-label {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.choices-count {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
}

.choices-count.done { color: var(--accent-green); }
.choices-count.over { color: var(--accent-red); }

.choices-remaining {
  font-size: var(--text-sm);
  color: var(--accent-gold);
}

.choices-done {
  font-size: var(--text-sm);
  color: var(--accent-green);
}

.choices-override {
  font-size: var(--text-sm);
  color: var(--accent-gold);
  font-weight: 600;
}

.override-note {
  margin-bottom: var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: color-mix(in srgb, var(--accent-gold) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent-gold) 35%, transparent);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.5;
}

.choices-over {
  font-size: var(--text-sm);
  color: var(--power-encounter);
  font-weight: 600;
}

/* ── Skill List ───────────────────────────────────────────── */
/* Same list language as the class/race lists: one surface, hairline row
 * separators — not the gap-background hack this list used to have. */
.skill-list {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

/* Fixed columns so every row's total and info button align vertically.
 * (Auto columns sized per-row — chips and totals drifted left/right.) */
.skill-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 48px 44px;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  background: transparent;
  border: none;
  cursor: pointer;
  text-align: left;
  border-left: 3px solid transparent;
  transition: background 0.15s ease, border-color 0.15s ease;
  min-height: 44px;
}
/* Centered fading rule — same separator as every builder list. */
.skill-row { position: relative; }
.skill-row:not(:last-child)::after {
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

.skill-row:hover:not(:disabled) { background: var(--bg-hover); border-left-color: rgba(196,163,90,0.25); }

.skill-row.trained {
  background: rgba(91,189,114,0.06);
}

.skill-row.auto-trained {
  background: rgba(91,141,217,0.06);
  cursor: default;
}

/* Dim the CONTENT, not the row — row-level opacity also dimmed the ::after
 * separator, making the rules flicker bright/dark down the list. */
.skill-row.disabled:not(.trained) { cursor: not-allowed; }
.skill-row.disabled:not(.trained) > * { opacity: 0.5; }

/* Off-list skills read muted even when a free pick could still train
 * them — the tiny "Class" chip alone didn't separate the 7 trainable
 * skills from the other 10 at a glance (UX audit 2026-08-22). */
.skill-row:not(.class-skill):not(.trained):not(.auto-trained) .skill-name {
  color: var(--text-muted);
}
.skill-row.class-skill:not(.trained) {
  border-left-color: rgba(196, 163, 90, 0.35);
}

.skill-check {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1.5px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  flex-shrink: 0;
}

.skill-row.trained .skill-check {
  border-color: var(--accent-green);
  background: rgba(91,189,114,0.15);
}

.skill-row.auto-trained .skill-check {
  border-color: var(--accent-blue);
  background: rgba(91,141,217,0.15);
}

.check-icon {
  font-size: var(--text-xs);
  font-weight: 700;
}

.skill-row.trained .check-icon { color: var(--accent-green); }
.skill-row.auto-trained .check-icon { color: var(--accent-blue); }

/* Name + ability chip + badges flow left together — everything reads as one
 * line, and the fixed total/info columns stay aligned on the right. */
.skill-name-wrap {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.skill-name {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.skill-row.trained .skill-name { font-weight: 600; }

.skill-badges {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* Tinted ability chip — same language as the class/race ability chips. */
.skill-ability {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  /* Same legibility treatment as AbilityChip: ink-mixed text + hue border. */
  color: color-mix(in srgb, var(--ab-color) 60%, var(--chip-ink, #fff));
  background: color-mix(in srgb, var(--ab-color) 13%, transparent);
  border: 1px solid color-mix(in srgb, var(--ab-color) 35%, transparent);
  padding: 1px 7px;
  border-radius: var(--border-radius-sm);
  line-height: 1.5;
  flex-shrink: 0;
}

.class-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--accent-gold);
  padding: 0 var(--space-1);
  border: 1px solid rgba(196,163,90,0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(196,163,90,0.08);
}

/* Multiclass-scoped pick (skill only trainable via that feat's class list) */
.scope-badge {
  color: var(--accent-blue);
  border-color: rgba(91,141,217,0.35);
  background: rgba(91,141,217,0.08);
}

.auto-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--accent-blue);
  padding: 0 var(--space-1);
  border: 1px solid rgba(91,141,217,0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(91,141,217,0.08);
}

.misc-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--accent-green);
  padding: 0 var(--space-1);
  border: 1px solid rgba(91,189,114,0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(91,189,114,0.08);
}

.skill-total {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-secondary);
  min-width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.skill-row.trained .skill-total,
.skill-row.auto-trained .skill-total { color: var(--accent-green); }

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
  margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-4)) calc(-1 * var(--space-2)) 0;
  padding: 0;
}

.row-info-btn:hover,
.row-info-btn:focus-visible {
  background: rgba(196, 163, 90, 0.1);
  color: var(--accent-gold);
  border-color: rgba(196, 163, 90, 0.3);
  outline: none;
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

/* ── Mobile ──────────────────────────────────────────────── */
@media (max-width: 767px) {
  .skill-badges { display: none; }
}
</style>
