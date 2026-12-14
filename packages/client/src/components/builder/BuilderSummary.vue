<script setup lang="ts">
/**
 * Live character summary panel — updates instantly as the interpreter runs.
 *
 * Shows key stats derived from the CharacterEvalContext:
 * HP, defenses, speed, proficiencies, power slots, feat slots.
 */
import { computed, ref, watch, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { skillTakesArmorPenalty, totalArmorCheckPenalty } from '@heroic4e/shared/rules/skills.js';
import { getSkillAbilityMod, getStackedStatBreakdown } from '@heroic4e/shared/interpreter';
import StatBreakdown from '../common/StatBreakdown.vue';
import {
  defenceBreakdown, speedBreakdown, hitPointBreakdown, bloodiedBreakdown,
  surgeCountBreakdown, surgeValueBreakdown,
} from '../../utils/statBreakdowns.js';
import LevelUpModal from './LevelUpModal.vue';
import RetrainModal from './RetrainModal.vue';
import { usePendingSelections } from '../../composables/usePendingSelections.js';

const emit = defineEmits<{
  preview: [entryId: string, entryName: string];
  /** Fired on any step navigation from the summary — the mobile overlay
   *  hosting this panel must close, or the jump is invisible (tracker
   *  VgHZWl60: "choices remaining" taps appeared to do nothing). */
  navigate: [];
  /** Power Slots rows double as bookmarks: jump to the Powers step,
   *  scrolled to this usage group. */
  gotoPowers: [usage: string];
}>();

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/** Skill internal IDs for resolve-id lookup */
const SKILL_INTERNAL_IDS: Record<string, string> = {
  Acrobatics: 'ID_FMP_SKILL_1', Arcana: 'ID_FMP_SKILL_2', Athletics: 'ID_FMP_SKILL_27',
  Bluff: 'ID_FMP_SKILL_3', Diplomacy: 'ID_FMP_SKILL_6', Dungeoneering: 'ID_FMP_SKILL_7',
  Endurance: 'ID_FMP_SKILL_8', Heal: 'ID_FMP_SKILL_9', History: 'ID_FMP_SKILL_11',
  Insight: 'ID_FMP_SKILL_13', Intimidate: 'ID_FMP_SKILL_14', Nature: 'ID_FMP_SKILL_16',
  Perception: 'ID_FMP_SKILL_17', Religion: 'ID_FMP_SKILL_18', Stealth: 'ID_FMP_SKILL_20',
  Streetwise: 'ID_FMP_SKILL_21', Thievery: 'ID_FMP_SKILL_23',
};
const skillUuidCache = ref<Record<string, string>>({});

/** Preview a skill by its name (Acrobatics, etc.) — resolves the internal ID then emits */
async function previewSkillByName(name: string) {
  if (skillUuidCache.value[name]) {
    emit('preview', skillUuidCache.value[name], name);
    return;
  }
  const internalId = SKILL_INTERNAL_IDS[name];
  if (!internalId) return;
  await previewByInternalId(internalId, name);
}

/** Resolve an internal ID to UUID before previewing */
async function previewByInternalId(internalId: string, name: string) {
  try {
    const url = BASE
      ? `${BASE}/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`
      : `/api/interpreter/resolve-id/${encodeURIComponent(internalId)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.id) {
        emit('preview', data.id, name);
        return;
      }
    }
  } catch { /* silent */ }
  // Fallback: try the internal ID directly (might work for some endpoints)
  emit('preview', internalId, name);
}

const profsExpanded = ref(false);

// The printed list, not the raw grants: a level-1 Fighter has 71 proficiency
// grants because every category also grants its own weapons.
const profChips = computed(() => {
  const s = store.proficiencySummary;
  return [...s.armor, ...s.weapons, ...s.implements];
});

// Auto-granted entries categorized by type (from class features, racial traits, etc.)
// Uses WotC internal ID prefixes which are data-driven from XML import.
// Filter out entries that are also user-selected (they show in the selected section).
const grantedByCategory = computed(() => {
  const selectedIds = new Set([
    ...Object.values(store.selectedPowerMap).map(p => p.internalId),
    ...store.selectedFeatList.map(f => f.internalId),
  ]);
  const categories = {
    powers: [] as Array<{ id: string; name: string }>,
    feats: [] as Array<{ id: string; name: string }>,
    features: [] as Array<{ id: string; name: string }>,
  };
  for (const id of store.grantedIds) {
    if (selectedIds.has(id)) continue;
    const name = store.nameMap[id];
    if (!name || name.startsWith('ID_') || name.length <= 2) continue;

    // Prefix-agnostic: community data rides ID_TIV_/ID_CDJ_ ids — the
    // FMP-only checks hid Hobgoblin Discipline and Lab Conditioning from
    // this panel while the Powers tab and sheet showed them fine (
    // tracker OZ7hDcMM). ID_INTERNAL_* stays excluded — scaffolding.
    if (id.startsWith('ID_INTERNAL_')) continue;
    if (/_POWER_/.test(id) && !/_POWER_SOURCE_/.test(id)) categories.powers.push({ id, name });
    else if (/_FEAT_/.test(id)) categories.feats.push({ id, name });
    else if (/_CLASS_FEATURE_/.test(id)) categories.features.push({ id, name });
  }

  // Also include items selected via inline choices (Dilettante, build options, etc.)
  // These are in resolvedChoices but not grantedIds or selectedPowerMap
  const addedIds = new Set([
    ...selectedIds,
    ...categories.powers.map(p => p.id),
    ...categories.feats.map(f => f.id),
    ...categories.features.map(f => f.id),
  ]);
  for (const [, id] of Object.entries(store.resolvedChoices)) {
    if (typeof id !== 'string' || addedIds.has(id)) continue;
    const name = store.nameMap[id];
    if (!name || name.startsWith('ID_') || name.length <= 2) continue;

    if (id.startsWith('ID_INTERNAL_')) continue;
    if (/_POWER_/.test(id) && !/_POWER_SOURCE_/.test(id)) {
      categories.powers.push({ id, name });
      addedIds.add(id);
    } else if (/_FEAT_/.test(id)) {
      categories.feats.push({ id, name });
      addedIds.add(id);
    } else if (/_CLASS_FEATURE_/.test(id)) {
      categories.features.push({ id, name });
      addedIds.add(id);
    }
  }

  return categories;
});
// Backward-compatible alias
const grantedPowers = computed(() => grantedByCategory.value.powers);

const editingName = ref(false);
const nameInput = ref<HTMLInputElement | null>(null);

const ABILITY_MAP: Record<string, string> = {
  strength: 'Str', str: 'Str',
  constitution: 'Con', con: 'Con',
  dexterity: 'Dex', dex: 'Dex',
  intelligence: 'Int', int: 'Int',
  wisdom: 'Wis', wis: 'Wis',
  charisma: 'Cha', cha: 'Cha',
};

/** Parse class key abilities string into abbreviations */
const keyAbilitySet = computed((): Set<string> => {
  const text = store.classKeyAbilities;
  if (!text) return new Set();
  return new Set(
    text.split(',')
      .map(s => s.trim().toLowerCase())
      .map(s => ABILITY_MAP[s])
      .filter(Boolean)
  );
});

function startEditName() {
  editingName.value = true;
  setTimeout(() => nameInput.value?.focus(), 0);
}

function finishEditName() {
  editingName.value = false;
}

const store = useBuilderV3Store();

// Bug #4b: short descriptions for granted features, used as tooltip text on
// chips so users can see mechanical effects (e.g., Sorcerer Dragon Magic
// "+Str mod to damage when bloodied") without clicking through to the detail
// panel. Lazily batch-fetched whenever the granted-features set changes.
// (Must be declared AFTER `const store = ...` because the immediate watch
// touches grantedByCategory which reaches into store.grantedIds — putting it
// before would crash with a TDZ ReferenceError.)
const summaryDescMap = ref<Record<string, string>>({});

async function loadSummaryDescriptions(internalIds: string[]) {
  const missing = internalIds.filter(id => !(id in summaryDescMap.value));
  if (missing.length === 0) return;
  try {
    const url = BASE
      ? `${BASE}/api/builder/entry-summaries`
      : `/api/builder/entry-summaries`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internalIds: missing }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const next = { ...summaryDescMap.value };
    for (const e of data.entries || []) {
      if (e.shortDescription) next[e.internalId] = e.shortDescription;
      else next[e.internalId] = '';  // negative cache so we don't re-fetch
    }
    summaryDescMap.value = next;
  } catch { /* silent */ }
}

watch(
  () => grantedByCategory.value.features.map(f => f.id),
  (ids) => { loadSummaryDescriptions(ids); },
  { immediate: true },
);

function chipTooltip(name: string, id: string): string {
  const desc = summaryDescMap.value[id];
  return desc ? `${name} — ${desc}` : `${name} (click to view details)`;
}

const conMod = computed(() => Math.floor((store.totalAbilities.Con - 10) / 2));
const halfLevel = computed(() => Math.floor(store.level / 2));

const bloodied = computed(() => Math.floor(store.hp / 2));

// Where the summary's numbers come from — the same term model and popover
// the sheet uses, so a defence reads the same on both surfaces.
const DEF_SUMMARY = { ac: 'AC', fortitude: 'Fortitude Defense', reflex: 'Reflex Defense', will: 'Will Defense' } as const;
/** Resolved when a panel opens. The summary recomputes on every builder
 *  choice; four typed-bonus pools per keystroke bought nothing. */
function defBreakdownFor(key: keyof typeof DEF_SUMMARY) {
  return defenceBreakdown(
    store.context ? getStackedStatBreakdown(store.context, DEF_SUMMARY[key]) : null,
    { level: store.level ?? null },
  );
}
const speedBd = () => speedBreakdown(
  store.context?.statBonuses?.get('Speed') as Array<{ value: number; type?: string | null; source?: string | null }> | undefined,
  0,
  store.speed,
);
/** The vitals, from the parts the builder store now publishes. `hp` and
 *  `surges` ARE the sums of these lists, so the panels cannot disagree with
 *  the numbers above them; bloodied and surge value are built from max HP the
 *  way the sheet builds them, with the rule on the card. */
const hpBd = () => hitPointBreakdown(store.hpParts, store.hp);
const bloodiedBd = () => bloodiedBreakdown(
  store.hp, bloodied.value, store.bloodiedCaption);
const surgesBd = () => surgeCountBreakdown(store.surgeParts, store.surges);
const surgeValueBd = () => surgeValueBreakdown(
  store.hp,
  store.context ? getStackedStatBreakdown(store.context, 'Healing Surge Value') : null,
  store.surgeValue,
  store.surgeValueCaption,
);

const abilityMods = computed(() => {
  const abs = store.totalAbilities;
  return {
    Str: Math.floor((abs.Str - 10) / 2),
    Con: Math.floor((abs.Con - 10) / 2),
    Dex: Math.floor((abs.Dex - 10) / 2),
    Int: Math.floor((abs.Int - 10) / 2),
    Wis: Math.floor((abs.Wis - 10) / 2),
    Cha: Math.floor((abs.Cha - 10) / 2),
  };
});

function formatMod(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}

const abilityKeys = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'] as const;

function powerChipClass(key: string): string {
  if (key.startsWith('At-Will')) return 'chip--green';
  if (key.startsWith('Encounter')) return 'chip--red';
  if (key.startsWith('Daily')) return 'chip--daily';
  return 'chip--blue'; // Utility
}

const autoTrainedSkills = computed((): string[] => {
  const skills: string[] = [];
  for (const id of store.grantedIds) {
    if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const name = store.nameMap[id];
      if (name) skills.push(name);
    }
  }
  return skills.sort();
});

// Pending-choice classification: shared with BuilderPage's tab checkmarks
// so the ✓ and this panel can never disagree again (UX audit 2026-08-22).
const { pendingItems, stepForPending } = usePendingSelections();
const pendingCount = computed(() => pendingItems.value.length);
// Required/optional split: the headline chip counting OPTIONAL picks made it
// contradict the "Ready to play" pill ("1 choice remaining" on a finished
// import). Required drives the warning; optional gets a quiet note.
const requiredPendingCount = computed(() => pendingItems.value.filter(p => !p.optional).length);
const optionalPendingCount = computed(() => pendingCount.value - requiredPendingCount.value);

// ── Pending-choices panel: what's outstanding + jump to the owning step ─────
const router = useRouter();
const showPendingPanel = ref(false);

const pendingList = computed(() =>
  pendingItems.value.map(sel => {
    const step = stepForPending(sel);
    const rawSource = store.nameMap[sel.sourceEntryId] ?? '';
    // Scaffolding/internal entries ("1", "DetailsRules", "Expansion1") aren't
    // meaningful sources to show
    const source = /^(\d+|DetailsRules|Expansion\d*)$/.test(rawSource) ? '' : rawSource;
    return {
      key: `${sel.selectionType}:${sel.sourceEntryId}:${sel.category ?? ''}`,
      label: (sel as { name?: string }).name || sel.selectionType,
      source,
      optional: sel.optional === true,
      step,
      // Scroll target on the destination step: InlineChoices groups carry
      // data-focus-key (prefix = this base), Details sections carry
      // data-focus-type (= the selection type).
      focusKey: `${sel.selectionType}:${sel.sourceEntryId}`,
      focusType: sel.selectionType,
    };
  }),
);

function goToPending(stepId: string, focusKey?: string, focusType?: string) {
  showPendingPanel.value = false;
  emit('navigate');
  // Jumping to the right step but landing at the top made the target choice
  // invisible — the page scrolls to the matching section on arrival.
  router.push({
    path: `/builder/${stepId}`,
    query: focusKey ? { focus: focusKey, focusType } : undefined,
  });
}

// Skill totals for trained skills (matches useSheetData's formula incl.
// armor check penalty — sidebar and sheet must never disagree)
const trainedSkillTotals = computed(() => {
  const skills: Array<{ name: string; total: number; auto: boolean }> = [];
  const halfLevel = Math.floor(store.level / 2);
  const acp = totalArmorCheckPenalty(store.selectedEquipmentList, store.armorFinesseTypesOf);

  const totalFor = (name: string): number => {
    const ability = SKILL_ABILITY_MAP[name];
    // Substitution-aware (Strong-Arm Tactics' Str-for-Cha Intimidate).
    const abilityMod = ability ? getSkillAbilityMod(store.context, name, ability as any) : 0;
    const misc = store.stats.get(`${name} Misc`) ?? 0;
    const armorPenalty = skillTakesArmorPenalty(name) ? acp : 0;
    return abilityMod + halfLevel + 5 + misc + armorPenalty;
  };

  for (const id of store.grantedIds) {
    if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const name = store.nameMap[id];
      if (name) skills.push({ name, total: totalFor(name), auto: true });
    }
  }
  for (const name of store.trainedSkillNames) {
    if (skills.some(s => s.name === name)) continue; // Already auto-trained
    skills.push({ name, total: totalFor(name), auto: false });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
});

const SKILL_ABILITY_MAP: Record<string, string> = {
  Acrobatics: 'Dex', Arcana: 'Int', Athletics: 'Str', Bluff: 'Cha',
  Diplomacy: 'Cha', Dungeoneering: 'Wis', Endurance: 'Con', Heal: 'Wis',
  History: 'Int', Insight: 'Wis', Intimidate: 'Cha', Nature: 'Wis',
  Perception: 'Wis', Religion: 'Int', Stealth: 'Dex', Streetwise: 'Cha',
  Thievery: 'Dex',
};

function formatSkillMod(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}

const powerSlotSummary = computed(() => {
  const slots = store.powerSlots;
  const byUsage: Record<string, number> = {};
  for (const s of slots) {
    byUsage[s.usage] = (byUsage[s.usage] || 0) + 1;
  }
  return byUsage;
});

// ── Guided level-up ─────────────────────────────────────────
const levelUpOpen = ref(false);
const levelUpGains = ref<Array<{ label: string; delta: string }>>([]);

function fmtDelta(n: number): string { return n >= 0 ? `+${n}` : `${n}`; }

async function doLevelUp() {
  if (store.level >= 30) return;
  // Snapshot the automatic stats, bump the level, then diff — the interpreter
  // recomputes synchronously in setLevel, so the "after" values are ready.
  const before = {
    hp: store.hp, surges: store.surges,
    ac: store.defenses.ac, fort: store.defenses.fortitude,
    ref: store.defenses.reflex, will: store.defenses.will,
  };
  store.setLevel(store.level + 1);
  await nextTick();
  const gains: Array<{ label: string; delta: string }> = [];
  const hpD = store.hp - before.hp;
  if (hpD) gains.push({ label: 'Hit Points', delta: fmtDelta(hpD) });
  const surgeD = store.surges - before.surges;
  if (surgeD) gains.push({ label: 'Healing Surges', delta: fmtDelta(surgeD) });
  const defs: Array<[string, number, number]> = [
    ['AC', before.ac, store.defenses.ac],
    ['Fort', before.fort, store.defenses.fortitude],
    ['Ref', before.ref, store.defenses.reflex],
    ['Will', before.will, store.defenses.will],
  ];
  for (const [label, b, a] of defs) if (a !== b) gains.push({ label, delta: fmtDelta(a - b) });
  levelUpGains.value = gains;
  levelUpOpen.value = true;
}

function goToLevelUpStep(step: string) {
  levelUpOpen.value = false;
  emit('navigate');
  router.push(`/builder/${step}`);
}

// ── Retraining ──────────────────────────────────────────────
const retrainOpen = ref(false);
const canRetrainAnything = computed(() =>
  store.selectedFeatList.length > 0 ||
  Object.keys(store.selectedPowerMap).length > 0 ||
  store.trainedSkillNames.length > 0,
);
</script>

<template>
  <div class="summary">
    <!-- Character Identity -->
    <section class="summary-section identity-section">
      <div class="char-identity">
        <div v-if="editingName" class="char-name-edit">
          <input
            ref="nameInput"
            v-model="store.characterName"
            class="name-input"
            placeholder="Character name..."
            @blur="finishEditName"
            @keydown.enter="finishEditName"
          />
        </div>
        <h3
          v-else
          class="char-name clickable"
          role="button"
          tabindex="0"
          title="Click to edit name"
          aria-label="Character name — press Enter to edit"
          @click="startEditName"
          @keydown.enter.prevent="startEditName"
          @keydown.space.prevent="startEditName"
        >
          {{ store.characterName || 'New Character' }}
          <span class="edit-icon"><UiGlyph name="pencil" /></span>
        </h3>
        <p class="char-desc">
          <span v-if="store.raceName">{{ store.raceName }}</span>
          <span v-if="store.raceName && store.className"> · </span>
          <span v-if="store.className">{{ store.classDisplayName }}</span>
          <span v-if="!store.raceName && !store.className" class="char-desc-empty">
            Select a race and class to begin
          </span>
        </p>
        <div class="level-control">
          <button class="level-btn" :disabled="store.level <= 1" @click="store.setLevel(store.level - 1)">−</button>
          <span class="level-display">Level {{ store.level }}</span>
          <button class="level-btn" :disabled="store.level >= 30" @click="store.setLevel(store.level + 1)">+</button>
        </div>
        <div class="identity-actions">
          <button
            v-if="store.className && store.level < 30"
            class="level-up-btn"
            title="Advance a level and see what's new"
            @click="doLevelUp"
          ><UiGlyph name="arrow-up" /> Level Up</button>
          <button
            v-if="store.className && canRetrainAnything"
            class="retrain-btn"
            title="Swap a feat, power, or trained skill (4e retraining)"
            @click="retrainOpen = true"
          >⇄ Retrain</button>
        </div>
        <div class="tier-badge" :class="`tier-${store.level >= 21 ? 'epic' : store.level >= 11 ? 'paragon' : 'heroic'}`">
          {{ store.level >= 21 ? 'Epic' : store.level >= 11 ? 'Paragon' : 'Heroic' }} Tier
        </div>
      </div>
    </section>

    <LevelUpModal
      v-if="levelUpOpen"
      :level="store.level"
      :auto-gains="levelUpGains"
      @close="levelUpOpen = false"
      @navigate="goToLevelUpStep"
    />

    <RetrainModal
      v-if="retrainOpen"
      @close="retrainOpen = false"
      @preview="(id, name) => emit('preview', id, name)"
    />

    <!-- Persistent rules advisories (hybrid pairing, picks beyond an earned
         slot, a stale saved stamp) AND what an equipment add had to give up —
         informational, never blocking. Same store computed drives both
         builder surfaces. -->
    <div v-if="store.builderNotices.length" class="advisory-list">
      <div v-for="a in store.builderNotices" :key="a.id" class="advisory-item" role="note">
        <UiGlyph name="triangle-alert" /> {{ a.message }}
      </div>
    </div>

    <!-- Pending Selections Warning: required drives the gold warning; when
         only optional picks remain the chip goes quiet so it can't contradict
         the "Ready to play" pill (a user's imported characters). -->
    <button
      v-if="pendingCount > 0"
      class="pending-warning pending-warning--btn"
      :class="{ 'pending-warning--optional': requiredPendingCount === 0 }"
      :aria-expanded="showPendingPanel"
      @click="showPendingPanel = !showPendingPanel"
    >
      <template v-if="requiredPendingCount > 0">
        {{ requiredPendingCount }} choice{{ requiredPendingCount !== 1 ? 's' : '' }} remaining<template v-if="optionalPendingCount > 0"> · {{ optionalPendingCount }} optional</template>
      </template>
      <template v-else>
        {{ optionalPendingCount }} optional choice{{ optionalPendingCount !== 1 ? 's' : '' }} open
      </template>
      <span class="pending-arrow">{{ showPendingPanel ? '▾' : '▸' }}</span>
    </button>
    <div v-if="showPendingPanel && pendingCount > 0" class="pending-panel">
      <button
        v-for="p in pendingList"
        :key="p.key"
        class="pending-row"
        :title="`Resolve on the ${p.step.label} step`"
        @click="goToPending(p.step.id, p.focusKey, p.focusType)"
      >
        <span class="pending-row-label">
          {{ p.label }}<span v-if="p.source" class="pending-row-src"> — {{ p.source }}</span>
          <span v-if="p.optional" class="pending-row-opt">optional</span>
        </span>
        <span class="pending-row-step">{{ p.step.label }} →</span>
      </button>
    </div>

    <!-- Vital Stats — compact label/value lines (the tile squares ate too
         much vertical room; the maintainer 2026-07-24) -->
    <section class="summary-section" v-if="store.raceName || store.className">
      <h4 class="section-title">Vitals</h4>
      <div class="stat-lines">
        <div class="stat-line"><span>HP</span><StatBreakdown :data="hpBd" label="Max HP"><b>{{ store.hp || '—' }}</b></StatBreakdown></div>
        <div class="stat-line" v-if="store.hp"><span>Bloodied</span><StatBreakdown :data="bloodiedBd" label="Bloodied"><b>{{ bloodied }}</b></StatBreakdown></div>
        <div class="stat-line"><span>Surges</span><StatBreakdown :data="surgesBd" label="Healing surges"><b>{{ store.surges || '—' }}</b></StatBreakdown></div>
        <div class="stat-line" v-if="store.surgeValue"><span>Surge Value</span><StatBreakdown :data="surgeValueBd" label="Surge value"><b>{{ store.surgeValue }}</b></StatBreakdown></div>
        <!-- Psionic augmentation classes (and their hybrids): the PP pool
             was computed all along with no display anywhere (gate catch on
             the hybrid-psionic verification). -->
        <div class="stat-line" v-if="store.powerPoints > 0"><span>Power Points</span><b>{{ store.powerPoints }}</b></div>
        <div class="stat-line"><span>Speed</span><StatBreakdown :data="speedBd" label="Speed"><b>{{ store.speed || '—' }}{{ store.raceSpeedNote ? ` (${store.raceSpeedNote})` : '' }}</b></StatBreakdown></div>
        <div class="stat-line"><span>Size</span><b>{{ store.size }}</b></div>
        <div class="stat-line" v-if="store.languages?.length"><span>Languages</span><b>{{ store.languages.join(', ') }}</b></div>
      </div>
    </section>

    <!-- Defenses -->
    <section class="summary-section" v-if="store.defenses.ac > 0">
      <h4 class="section-title">Defenses</h4>
      <div class="stat-lines">
        <div class="stat-line"><span>AC</span><StatBreakdown :data="() => defBreakdownFor('ac')" label="AC"><b>{{ store.defenses.ac }}</b></StatBreakdown></div>
        <div class="stat-line"><span>Fort</span><StatBreakdown :data="() => defBreakdownFor('fortitude')" label="Fortitude"><b>{{ store.defenses.fortitude }}</b></StatBreakdown></div>
        <div class="stat-line"><span>Ref</span><StatBreakdown :data="() => defBreakdownFor('reflex')" label="Reflex"><b>{{ store.defenses.reflex }}</b></StatBreakdown></div>
        <div class="stat-line"><span>Will</span><StatBreakdown :data="() => defBreakdownFor('will')" label="Will"><b>{{ store.defenses.will }}</b></StatBreakdown></div>
      </div>
    </section>

    <!-- Ability Scores -->
    <section class="summary-section">
      <h4 class="section-title">Abilities</h4>
      <div class="ability-row">
        <div
          v-for="key in abilityKeys"
          :key="key"
          class="ability-block"
          :class="[`ability-${key.toLowerCase()}`, { 'key-ability': keyAbilitySet.has(key) }]"
        >
          <span v-if="keyAbilitySet.has(key)" class="key-indicator">★</span>
          <span class="ability-label">{{ key }}</span>
          <span class="ability-score">{{ store.totalAbilities[key] }}</span>
          <span class="ability-mod">{{ formatMod(abilityMods[key]) }}</span>
        </div>
      </div>
    </section>

    <!-- Power Slots — each row jumps to its group on the Powers step -->
    <section class="summary-section" v-if="Object.keys(powerSlotSummary).length > 0">
      <h4 class="section-title">Power Slots</h4>
      <div class="slot-list">
        <button
          v-for="(count, usage) in powerSlotSummary" :key="usage"
          class="slot-row slot-row--jump"
          :title="`Go to ${usage} powers`"
          @click="emit('gotoPowers', String(usage)); emit('navigate')"
        >
          <span class="slot-usage" :class="`usage-${String(usage).toLowerCase().replace('-', '')}`">
            {{ usage }}
          </span>
          <span class="slot-count">{{ count }}</span>
        </button>
      </div>
    </section>

    <!-- Feat Slots -->
    <!-- Equipment -->
    <section class="summary-section" v-if="store.selectedEquipmentList.length > 0">
      <h4 class="section-title">Equipment ({{ store.selectedEquipmentList.length }})</h4>
      <div class="chip-list">
        <button v-for="item in store.selectedEquipmentList" :key="item.internalId" class="chip chip--clickable" @click="emit('preview', item.id, item.name)">{{ item.name }}</button>
      </div>
    </section>

    <!-- Class Features (granted by class — Sneak Attack, Action Surge, etc.) -->
    <section class="summary-section" v-if="grantedByCategory.features.length > 0">
      <h4 class="section-title">Class Features</h4>
      <div class="chip-list">
        <button
          v-for="gf in grantedByCategory.features"
          :key="'gcf-' + gf.id"
          class="chip chip--clickable chip--granted"
          :title="chipTooltip(gf.name, gf.id)"
          @click="previewByInternalId(gf.id, gf.name)"
        >{{ gf.name }}</button>
      </div>
    </section>

    <!-- Selected Feats + bonus feats -->
    <section class="summary-section" v-if="store.featSlotCount > 0 || store.selectedFeatList.length > 0 || grantedByCategory.feats.length > 0">
      <h4 class="section-title">Feats <span v-if="store.featSlotCount > 0" class="slot-count-inline">{{ store.selectedFeatList.length }}/{{ store.featSlotCount }}</span></h4>
      <div class="chip-list">
        <button v-for="feat in store.selectedFeatList" :key="feat.internalId" class="chip chip--clickable" @click="emit('preview', feat.id, feat.name)">{{ feat.name }}</button>
        <button
          v-for="gf in grantedByCategory.feats"
          :key="'gfeat-' + gf.id"
          class="chip chip--clickable chip--granted"
          @click="previewByInternalId(gf.id, gf.name)"
          :title="gf.name + ' (bonus)'"
        >{{ gf.name }}<span class="bonus-label">&nbsp;(bonus)</span></button>
      </div>
    </section>

    <!-- Powers (selected + auto-granted) -->
    <section class="summary-section" v-if="Object.keys(store.activePowerSelections).length > 0 || grantedPowers.length > 0">
      <h4 class="section-title">Powers</h4>
      <div class="chip-list">
        <button
          v-for="gp in grantedPowers"
          :key="'g-' + gp.id"
          class="chip chip--clickable chip--granted"
          @click="previewByInternalId(gp.id, gp.name)"
        >{{ gp.name }}</button>
        <button
          v-for="(power, key) in store.activePowerSelections"
          :key="key"
          class="chip chip--clickable"
          :class="powerChipClass(String(key))"
          @click="emit('preview', power.id, power.name)"
        >{{ power.name }}</button>
      </div>
    </section>

    <!-- Trained Skills with totals -->
    <section class="summary-section" v-if="trainedSkillTotals.length > 0">
      <h4 class="section-title">Trained Skills</h4>
      <div class="skill-summary-list">
        <button
          v-for="skill in trainedSkillTotals"
          :key="skill.name"
          class="skill-summary-row skill-summary-row--clickable"
          @click="previewSkillByName(skill.name)"
        >
          <span class="skill-summary-name" :class="{ 'auto': skill.auto }">{{ skill.name }}</span>
          <span class="skill-summary-mod">{{ formatSkillMod(skill.total) }}</span>
        </button>
      </div>
    </section>

    <!-- Psionic PP -->
    <section class="summary-section" v-if="store.isPsionic">
      <h4 class="section-title">Psionic</h4>
      <div class="slot-row">
        <span class="slot-usage">Power Points</span>
        <span class="slot-count">{{ store.powerPoints }}</span>
      </div>
    </section>

    <!-- Class Flags -->
    <section class="summary-section" v-if="store.isEssentials || store.isPsionic">
      <h4 class="section-title">Class Type</h4>
      <div class="flag-list">
        <span v-if="store.isEssentials" class="chip chip--blue">Essentials</span>
        <span v-if="store.isPsionic" class="chip chip--purple">Psionic</span>
      </div>
    </section>

    <!-- Proficiencies (collapsible) -->
    <section class="summary-section" v-if="profChips.length > 0">
      <button class="section-toggle" @click="profsExpanded = !profsExpanded">
        <h4 class="section-title">Proficiencies ({{ profChips.length }})</h4>
        <span class="toggle-arrow" :class="{ expanded: profsExpanded }">›</span>
      </button>
      <div v-if="profsExpanded" class="prof-list">
        <span v-for="prof in profChips" :key="prof" class="chip">
          {{ prof }}
        </span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  overflow-x: hidden;
}

.summary-section {
  padding: var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
  position: relative;
}

.summary-section:last-child {
  border-bottom: none;
}

.section-title {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  /* Gold kicker treatment (design pass 2026-08-22) — the sidebar headers
   * read as plain gray text lost between stat rows. */
  letter-spacing: 0.14em;
  color: var(--accent-gold, #c9a227);
  opacity: 0.85;
  margin-bottom: var(--space-3);
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.section-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, var(--border-subtle), transparent);
}

/* ── Identity ─────────────────────────────────────────────── */
.char-identity {
  text-align: center;
  padding: var(--space-2) 0;
}

.char-name {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
}

.char-name.clickable {
  cursor: pointer;
  position: relative;
  display: inline-block;
}

.char-name.clickable:hover {
  color: var(--accent-gold);
}

.edit-icon {
  position: absolute;
  right: -18px;
  top: 50%;
  transform: translateY(-50%);
  font-size: var(--text-xs);
  color: var(--accent-gold);
  opacity: 0.4;
  transition: opacity 0.15s;
}

.char-name.clickable:hover .edit-icon {
  opacity: 1;
}

.char-name-edit {
  margin-bottom: var(--space-1);
}

.name-input {
  width: 100%;
  text-align: center;
  padding: var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-lg);
  font-weight: 700;
 
}

.char-desc {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin-top: var(--space-1);
}

.char-desc-empty {
  font-style: italic;
  color: var(--text-muted);
}

/* ── Level Control ─────────────────────────────────────────── */
.level-control {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.level-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-primary);
  background: var(--bg-surface);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-lg);
  cursor: pointer;
  transition: all 0.12s ease;
}

.level-btn:hover:not(:disabled) {
  border-color: var(--accent-gold);
  background: var(--bg-hover);
}

.level-btn:disabled {
  opacity: 0.25;
  cursor: not-allowed;
}

/* Primary control on phones — 28px was a miss-prone tap target. */
@media (pointer: coarse) {
  .level-btn { width: 38px; height: 38px; }
}

.level-display {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--accent-gold);
  min-width: 60px;
  text-align: center;
}

.identity-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
  flex-wrap: wrap;
}
.level-up-btn {
  padding: 5px 14px;
  border: 1px solid var(--accent-gold);
  background: rgba(196, 163, 90, 0.12);
  color: var(--accent-gold);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 700;
  cursor: pointer;
  transition: all 0.12s ease;
}
.level-up-btn:hover { background: var(--accent-gold); color: var(--accent-ink); }

.retrain-btn {
  padding: 5px 14px;
  border: 1px solid var(--border-primary);
  background: var(--bg-surface);
  color: var(--text-secondary);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}
.retrain-btn:hover { border-color: var(--accent-gold); color: var(--accent-gold); background: var(--bg-hover); }

.tier-badge {
  display: inline-block;
  /* Breathing room above (separates it from Level Up / Retrain), snug
   * below — the old symmetric space-3 read as dead air before the
   * choices pill (the maintainer, 2026-07-24). */
  margin: var(--space-3) 0 0;
  padding: 2px var(--space-3);
  border-radius: var(--border-radius-lg);
  font-size: var(--text-xs);
  font-weight: 600;
}

.tier-heroic {
  background: rgba(91,189,114,0.15);
  color: var(--tier-heroic);
}

.tier-paragon {
  background: rgba(91,141,217,0.15);
  color: var(--tier-paragon);
}

.tier-epic {
  background: rgba(155,109,217,0.15);
  color: var(--tier-epic);
}

/* ── Vital Stats ──────────────────────────────────────────── */
.stat-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}

.stat-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: var(--space-2);
  background: var(--bg-surface);
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-subtle);
  transition: border-color 0.15s ease;
}

.stat-block:hover {
  border-color: var(--border-primary);
}

.stat-hp {
  border-color: rgba(217,91,91,0.3);
}

.stat-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.stat-value {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
  line-height: 1.2;
}

.stat-value-text {
  font-size: var(--text-sm);
  font-weight: 500;
}

.stat-sub {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

/* ── Compact stat lines (Vitals / Defenses) ───────────────── */
.stat-lines {
  display: flex;
  flex-direction: column;
}
.stat-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 3px 2px;
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--border-subtle);
}
.stat-line:last-child { border-bottom: none; }
.stat-line span { color: var(--text-muted); }
.stat-line b {
  color: var(--text-primary);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* ── Abilities ────────────────────────────────────────────── */
.ability-row {
  display: grid;
  /* minmax(0, 1fr): plain 1fr floors at min-content, which overflows the
     ~185px sidebar and clips the CHA chip at laptop widths. */
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-1);
}

.ability-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: var(--space-2) var(--space-1);
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}

.key-indicator {
  font-size: var(--text-3xs);
  color: var(--accent-gold);
  line-height: 1;
  margin-bottom: -2px;
}

.ability-block.key-ability {
  box-shadow: 0 0 0 1px rgba(196,163,90,0.3);
}

/* Tinted tiles (label carries the ability color) — the old top-border-only
   coloring read as unfinished. */
.ability-str { --ab-color: var(--ability-str); }
.ability-con { --ab-color: var(--ability-con); }
.ability-dex { --ab-color: var(--ability-dex); }
.ability-int { --ab-color: var(--ability-int); }
.ability-wis { --ab-color: var(--ability-wis); }
.ability-cha { --ab-color: var(--ability-cha); }
.ability-block {
  background: color-mix(in srgb, var(--ab-color, var(--text-muted)) 8%, var(--bg-surface));
  border-color: color-mix(in srgb, var(--ab-color, var(--text-muted)) 22%, transparent);
}

.ability-label {
  font-size: var(--text-3xs);
  font-weight: 700;
  /* Ink-mixed for legibility over the tile's same-hue tint. */
  color: color-mix(in srgb, var(--ab-color, var(--text-muted)) 60%, var(--chip-ink, #fff));
  text-transform: uppercase;
}

.ability-score {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
  line-height: 1.2;
}

.ability-mod {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

/* ── Slots ────────────────────────────────────────────────── */
.slot-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.slot-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
}
.slot-row--jump {
  width: 100%; border: 1px solid transparent; cursor: pointer; font-family: inherit; text-align: left;
}
.slot-row--jump:hover { border-color: var(--accent-gold); }

.slot-usage {
  font-size: var(--text-sm);
  font-weight: 500;
}

.usage-atwill { color: var(--power-at-will); }
.usage-encounter { color: var(--power-encounter); }
.usage-daily { color: var(--power-daily); }
.usage-utility { color: var(--accent-blue); }

.slot-count {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-primary);
  background: var(--bg-active);
  padding: 1px var(--space-2);
  border-radius: var(--border-radius-md);
  min-width: 24px;
  text-align: center;
}

/* ── Flags ─────────────────────────────────────────────────── */
.flag-list {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

/* ── Collapsible Toggle ───────────────────────────────────── */
.section-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
  margin-bottom: var(--space-2);
}

.section-toggle .section-title {
  margin-bottom: 0;
}

.toggle-arrow {
  font-size: var(--text-sm);
  color: var(--text-muted);
  transition: transform 0.15s ease;
  transform: rotate(0deg);
}

.toggle-arrow.expanded {
  transform: rotate(90deg);
}

/* ── Proficiencies ────────────────────────────────────────── */
.prof-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.prof-list .chip {
  font-size: var(--text-3xs);
  word-break: break-word;
  max-width: 100%;
}

.chip-list {
  display: flex;
  gap: var(--space-1);
  flex-wrap: wrap;
}

.chip-list .chip {
  font-size: var(--text-3xs);
}

.chip--clickable {
  cursor: pointer;
  border: none;
  font: inherit;
}
.chip--clickable:hover { filter: brightness(1.3); }
.chip--granted { border: 1px dashed var(--border-primary); opacity: 0.8; }
.bonus-label { font-size: 0.75em; opacity: 0.65; }

.pending-warning {
  padding: var(--space-2) var(--space-3);
  background: rgba(196,163,90,0.15);
  border: 1px solid rgba(196,163,90,0.4);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  text-align: center;
}
.pending-warning--btn { cursor: pointer; width: 100%; transition: background 0.15s; }
.pending-warning--btn:hover { background: rgba(196,163,90,0.25); }
/* Only optional picks left: quiet neutral chip, not a gold warning */
.pending-warning--optional {
  background: transparent;
  border-color: var(--border-primary);
  color: var(--text-muted);
  font-weight: 500;
}
.pending-warning--optional:hover { background: var(--bg-secondary); }
.pending-arrow { margin-left: 4px; }
.pending-panel {
  display: flex; flex-direction: column; gap: 2px;
  margin-top: 4px; padding: 4px;
  background: var(--bg-primary);
  border: 1px solid rgba(196,163,90,0.4);
  border-radius: var(--border-radius-sm);
}
.pending-row {
  display: flex; justify-content: space-between; align-items: center; gap: var(--space-2);
  padding: 4px 8px; border: none; border-radius: var(--border-radius-sm);
  background: transparent; color: var(--text-secondary);
  font-size: var(--text-xs); text-align: left; cursor: pointer;
}
.pending-row:hover { background: var(--bg-hover); color: var(--text-primary); }
.pending-row-src { color: var(--text-muted); }
.pending-row-opt {
  margin-left: 6px; padding: 0 5px; border-radius: var(--border-radius-md);
  font-size: var(--text-3xs); color: var(--text-muted); border: 1px solid var(--border-subtle);
}
.pending-row-step { color: var(--accent-gold); white-space: nowrap; font-weight: 600; }

.skill-summary-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.skill-summary-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 1px var(--space-2);
  font-size: var(--text-xs);
  background: none;
  border: none;
  text-align: left;
  width: 100%;
  font: inherit;
}
.skill-summary-row--clickable { cursor: pointer; }
.skill-summary-row--clickable:hover { background: var(--bg-hover); }

.skill-summary-name {
  color: var(--text-secondary);
}

.skill-summary-name.auto {
  color: var(--accent-blue);
}

.skill-summary-mod {
  font-weight: 700;
  color: var(--text-primary);
  min-width: 24px;
  text-align: right;
}

/* Persistent rules advisories */
.advisory-list { display: flex; flex-direction: column; gap: 4px; }
.advisory-item {
  padding: 6px 10px;
  border: 1px solid rgba(196,163,90,0.45);
  border-radius: var(--border-radius);
  background: rgba(196,163,90,0.08);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  line-height: 1.45;
}
</style>
