<script setup lang="ts">
/**
 * Abilities step — set base ability scores via point buy, standard array, or manual entry.
 * Also handles racial ability bonus choices.
 *
 * The interpreter context updates in real-time as scores change,
 * so the summary panel reflects HP, surges, defenses instantly.
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import {
  calculatePointBuyCost, pointBuyRemaining, modifier,
} from '@heroic4e/shared/rules/abilities.js';
import {
  POINT_BUY_BUDGET, PB_COST_LOW, PB_COST_NORMAL,
  STANDARD_ARRAY, ABILITY_KEYS,
} from '@heroic4e/shared/rules/constants.js';
import type { AbilityKey, AbilityScores } from '@heroic4e/shared/rules/types.js';

const emit = defineEmits<{ next: [] }>();
const store = useBuilderV3Store();

type ScoringMethod = 'point-buy' | 'standard-array' | 'manual';

const scoringMethod = ref<ScoringMethod>('point-buy');
const customBudget = ref<number | null>(null); // null = standard 22
const effectiveBudget = computed(() => customBudget.value ?? POINT_BUY_BUDGET);
const lowScoreKey = ref<AbilityKey>('Cha'); // The one ability that can go down to 8

// Working scores (before racial bonuses)
const baseScores = ref<AbilityScores>({ ...store.baseAbilities });

// Standard array assignment: which score goes to which ability
const arrayAssignment = ref<Record<number, AbilityKey | null>>({});

// Racial ability bonus choices from interpreter
const racialBonusSelections = computed(() =>
  store.pendingSelections.filter(s => s.selectionType === 'Race Ability Bonus')
);

// All racial/level/feat ability bonuses — derived from the difference between
// total abilities (from interpreter context) and base abilities.
const allAbilityBonuses = computed((): Partial<AbilityScores> => {
  const bonuses: Partial<AbilityScores> = {};
  const total = store.totalAbilities;
  const base = store.baseAbilities;
  for (const key of ABILITY_KEYS) {
    const diff = total[key] - base[key];
    if (diff !== 0) bonuses[key] = diff;
  }
  return bonuses;
});

// Racial choice bonus — synced with store.resolvedChoices so
// InlineChoices (Race step) and AbilitiesStep stay connected.
const racialChoiceKey = computed({
  get(): AbilityKey | null {
    // Find the resolved choice for Race Ability Bonus
    for (const [key, value] of Object.entries(store.resolvedChoices)) {
      if (key.startsWith('Race Ability Bonus:') && ABILITY_KEYS.includes(value as AbilityKey)) {
        return value as AbilityKey;
      }
    }
    return null;
  },
  set(val: AbilityKey | null) {
    // Find the selection key for Race Ability Bonus
    const sel = racialBonusSelections.value[0];
    if (!sel) return;
    const selKey = `Race Ability Bonus:${sel.sourceEntryId}`;
    if (val) {
      store.resolveChoice(selKey, val);
    } else {
      store.clearChoice(selKey);
    }
  },
});

const racialChoiceOptions = computed((): AbilityKey[] => {
  if (racialBonusSelections.value.length === 0) return [];
  const sel = racialBonusSelections.value[0];
  if (!sel.category) {
    // No category restriction — any ability (Human)
    return [...ABILITY_KEYS];
  }
  // Parse pipe-separated: "Strength|Wisdom"
  return sel.category.split('|').filter(s =>
    ABILITY_KEYS.includes(s as AbilityKey)
  ) as AbilityKey[];
});

// Final scores: base + all bonuses from the interpreter context
const totalScores = computed((): AbilityScores => ({ ...store.totalAbilities }));

// Point buy calculations
const pbCost = computed(() => calculatePointBuyCost(baseScores.value, lowScoreKey.value));
const pbRemaining = computed(() => {
  const cost = pbCost.value;
  return effectiveBudget.value - cost;
});
const pbValid = computed(() => pbRemaining.value >= 0);

// Push BASE scores to store — racial bonuses are applied by the store in recompute().
// Called explicitly on change, NOT via watch
// (watch on totalScores → setAbilities → recompute → context change = infinite loop)
function syncAbilities() {
  store.setAbilities(baseScores.value);
}

function getMinScore(key: AbilityKey): number {
  if (scoringMethod.value === 'manual') return 3;
  return key === lowScoreKey.value ? 8 : 10;
}

function getMaxScore(_key: AbilityKey): number {
  if (scoringMethod.value === 'manual') return 20;
  return 18;
}

function adjustScore(key: AbilityKey, delta: number) {
  // Standard array doesn't allow +/- — only swapping
  if (scoringMethod.value === 'standard-array') return;
  const current = baseScores.value[key];
  const next = current + delta;
  if (next < getMinScore(key) || next > getMaxScore(key)) return;
  // Point buy is the by-the-book method: a raise the budget can't afford is
  // refused outright (buying at 1 point left could overdraw to −1). Manual
  // mode stays the no-limits escape hatch.
  if (scoringMethod.value === 'point-buy' && delta > 0) {
    const nextCost = calculatePointBuyCost({ ...baseScores.value, [key]: next }, lowScoreKey.value);
    if (nextCost > effectiveBudget.value) return;
  }
  baseScores.value = { ...baseScores.value, [key]: next };
  syncAbilities();
}

function setLowScore(key: AbilityKey) {
  if (lowScoreKey.value !== key) {
    const old = lowScoreKey.value;
    const next = { ...baseScores.value };
    if (next[old] < 10) next[old] = 10;
    // The designated low score starts at 8 (PHB): moving the designation
    // moves the 8, keeping an untouched budget at 22/22.
    if (next[key] === 10) next[key] = 8;
    baseScores.value = next;
    lowScoreKey.value = key;
    syncAbilities();
  }
}

// ── Standard Array Assignment ──
// Each ability starts unassigned (0). Player picks a score from the pool,
// then clicks an ability to assign it. Clear and intuitive for all players.
const arrayAssignments = ref<Record<AbilityKey, number | null>>({
  Str: null, Con: null, Dex: null, Int: null, Wis: null, Cha: null,
});
const selectedArrayScore = ref<number | null>(null);

const sortedArray = computed(() => [...STANDARD_ARRAY].sort((a, b) => b - a));

const availableArrayScores = computed(() => {
  const used = Object.values(arrayAssignments.value).filter(v => v !== null) as number[];
  // Track how many of each value are available vs used
  const pool: number[] = [...sortedArray.value];
  for (const u of used) {
    const idx = pool.indexOf(u);
    if (idx >= 0) pool.splice(idx, 1);
  }
  return pool;
});

function selectArrayScore(score: number) {
  selectedArrayScore.value = selectedArrayScore.value === score ? null : score;
}

function assignArrayScore(key: AbilityKey) {
  if (scoringMethod.value !== 'standard-array') return;

  // If clicking an already-assigned ability, unassign it
  if (arrayAssignments.value[key] !== null) {
    arrayAssignments.value = { ...arrayAssignments.value, [key]: null };
    syncArrayToBase();
    return;
  }

  // Assign the selected score
  if (selectedArrayScore.value === null) return;
  arrayAssignments.value = { ...arrayAssignments.value, [key]: selectedArrayScore.value };
  selectedArrayScore.value = null; // Clear selection after assignment
  syncArrayToBase();
}

// ── Drag & Drop for Standard Array ──
const draggedScore = ref<number | null>(null);
const dragOverAbility = ref<AbilityKey | null>(null);

function onScoreDragStart(e: DragEvent, score: number) {
  draggedScore.value = score;
  selectedArrayScore.value = null; // Clear click-based selection
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(score));
  }
}

function onScoreDragEnd() {
  draggedScore.value = null;
  dragOverAbility.value = null;
}

function onAbilityDragOver(e: DragEvent, key: AbilityKey) {
  if (scoringMethod.value !== 'standard-array') return;
  if (draggedScore.value === null && !draggedFromAbility.value) return;
  e.preventDefault(); // Allow drop
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverAbility.value = key;
}

function onAbilityDragLeave() {
  dragOverAbility.value = null;
}

function onAbilityDrop(e: DragEvent, key: AbilityKey) {
  e.preventDefault();
  dragOverAbility.value = null;

  // Handle drag from ability card to ability card (swap)
  if (draggedFromAbility.value) {
    const fromKey = draggedFromAbility.value;
    draggedFromAbility.value = null;
    if (fromKey === key) return;
    const fromVal = arrayAssignments.value[fromKey];
    const toVal = arrayAssignments.value[key];
    arrayAssignments.value = { ...arrayAssignments.value, [key]: fromVal, [fromKey]: toVal };
    syncArrayToBase();
    return;
  }

  // Handle drag from score pool to ability card
  if (draggedScore.value === null) return;
  const score = draggedScore.value;
  draggedScore.value = null;

  // If this ability already has a score, return it to the pool first
  arrayAssignments.value = { ...arrayAssignments.value, [key]: score };
  syncArrayToBase();
}

// ── Drag from assigned ability cards (swap / unassign) ──
const draggedFromAbility = ref<AbilityKey | null>(null);

function onAbilityDragStart(e: DragEvent, key: AbilityKey) {
  if (scoringMethod.value !== 'standard-array') return;
  if (arrayAssignments.value[key] === null) { e.preventDefault(); return; }
  draggedFromAbility.value = key;
  draggedScore.value = null;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', key);
  }
}

function onAbilityDragEndCard() {
  draggedFromAbility.value = null;
  dragOverAbility.value = null;
}

function onPoolDragOver(e: DragEvent) {
  if (!draggedFromAbility.value) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
}

function onPoolDrop(e: DragEvent) {
  e.preventDefault();
  if (!draggedFromAbility.value) return;
  const key = draggedFromAbility.value;
  draggedFromAbility.value = null;
  arrayAssignments.value = { ...arrayAssignments.value, [key]: null };
  syncArrayToBase();
}

function syncArrayToBase() {
  const scores: AbilityScores = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  for (const [key, val] of Object.entries(arrayAssignments.value)) {
    if (val !== null) scores[key as AbilityKey] = val;
  }
  baseScores.value = scores;
  syncAbilities();
}

const arrayComplete = computed(() =>
  Object.values(arrayAssignments.value).every(v => v !== null)
);

function resetScores() {
  if (scoringMethod.value === 'standard-array') {
    arrayAssignments.value = { Str: null, Con: null, Dex: null, Int: null, Wis: null, Cha: null };
    selectedArrayScore.value = null;
    baseScores.value = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    syncAbilities();
  }
  // Point buy and manual preserve existing scores
}

// ── Level-Up Ability Increases ──
// At levels 4, 8, 14, 18, 24, 28: choose 2 abilities to get +1 each.
// At levels 11, 21: all abilities get +1 automatically (handled by Level entry statadd).
const abilityIncreaseSelections = computed(() =>
  store.pendingSelections.filter(s => s.selectionType.startsWith('Ability Increase'))
);

// A companion earns two +1s of its own at 4th, 8th, 14th, 18th, 24th and
// 28th (Martial Power p.39). Those are NOT in pendingSelections — nothing
// emits them — and the filter above excludes them by name anyway, which is
// why a level-14 Ranger's wolf never got them. The store lists the earned
// ones per live companion, in the same {selectionType, sourceEntryId, count}
// shape, so the slot-index picker below drives both.
const companionIncreaseSelections = computed(() => store.companionAbilityIncreaseSelections);

/** Get the abilities chosen for a specific ability increase selection.
 *  Returns a sparse array indexed by slot — slots may have undefined gaps. */
function getBoostSlotMap(sel: { selectionType: string; sourceEntryId: string; count: number }): (string | undefined)[] {
  const slots: (string | undefined)[] = new Array(sel.count);
  for (let i = 0; i < sel.count; i++) {
    const key = `${sel.selectionType}:${sel.sourceEntryId}:${i}`;
    slots[i] = store.resolvedChoices[key];
  }
  return slots;
}

/** Get just the chosen ability names (no gaps). */
function getBoostChoices(sel: { selectionType: string; sourceEntryId: string; count: number }): string[] {
  return getBoostSlotMap(sel).filter((v): v is string => !!v);
}

function isBoostSelected(sel: { selectionType: string; sourceEntryId: string; count: number }, ability: string): boolean {
  return getBoostChoices(sel).includes(ability);
}

function toggleBoost(sel: { selectionType: string; sourceEntryId: string; count: number }, ability: string) {
  const slots = getBoostSlotMap(sel);
  // If already selected, find its slot and clear it
  const existingSlot = slots.indexOf(ability);
  if (existingSlot >= 0) {
    const key = `${sel.selectionType}:${sel.sourceEntryId}:${existingSlot}`;
    store.clearChoice(key);
    return;
  }
  // Otherwise, find the first EMPTY slot (handles gaps after deselect)
  const emptySlot = slots.findIndex(v => !v);
  if (emptySlot < 0) return; // All slots full
  const key = `${sel.selectionType}:${sel.sourceEntryId}:${emptySlot}`;
  store.resolveChoice(key, ability);
}

function boostCountForSel(sel: { selectionType: string; sourceEntryId: string; count: number }): number {
  return getBoostChoices(sel).length;
}

/** Extract the level number from selection type for display: "Ability Increase (Level 4)" → "Level 4" */
function boostLevelLabel(selType: string): string {
  const match = selType.match(/\((.+)\)/);
  return match ? match[1] : selType;
}

const abilityColors: Record<AbilityKey, string> = {
  Str: 'var(--ability-str)',
  Con: 'var(--ability-con)',
  Dex: 'var(--ability-dex)',
  Int: 'var(--ability-int)',
  Wis: 'var(--ability-wis)',
  Cha: 'var(--ability-cha)',
};

// ── Presets ──────────────────────────────────────────────────
interface Preset {
  label: string;
  description: string;
  scores: AbilityScores;
}

const presets = computed<Preset[]>(() => {
  const ka = (store.classKeyAbilities || store.classBaseKeyAbilities || '').toLowerCase();
  const results: Preset[] = [];

  // Parse primary and secondary abilities from class key abilities string
  // Format: "Strength, Constitution, Dexterity" or "Intelligence, Dexterity"
  const parts = ka.split(',').map(s => s.trim()).filter(Boolean);
  const primary = parts[0] || '';
  const secondary = parts[1] || '';

  const abilityMap: Record<string, AbilityKey> = {
    strength: 'Str', constitution: 'Con', dexterity: 'Dex',
    intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
  };

  const pKey = abilityMap[primary];
  const sKey = abilityMap[secondary];

  if (pKey) {
    // 18 primary preset
    const scores18: AbilityScores = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    scores18[pKey] = 18;
    if (sKey) scores18[sKey] = 14;
    // Distribute remaining points to non-primary/secondary abilities
    const remaining = ABILITY_KEYS.filter(k => k !== pKey && k !== sKey);
    let pts = [11, 10, 10]; // leftover allocation
    remaining.forEach((k, i) => { if (pts[i]) scores18[k] = pts[i]; });
    results.push({
      label: `18 ${pKey}`,
      description: `Maximize ${pKey}${sKey ? `, balanced ${sKey}` : ''}`,
      scores: scores18,
    });

    // 16/16 dual preset
    if (sKey) {
      const scores16: AbilityScores = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
      scores16[pKey] = 16;
      scores16[sKey] = 16;
      const remaining2 = ABILITY_KEYS.filter(k => k !== pKey && k !== sKey);
      let pts2 = [12, 11, 10, 10];
      remaining2.forEach((k, i) => { if (pts2[i]) scores16[k] = pts2[i]; });
      results.push({
        label: `16 ${pKey} / 16 ${sKey}`,
        description: `Balanced primary and secondary`,
        scores: scores16,
      });
    }

    // 16 primary balanced
    const scores16b: AbilityScores = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    scores16b[pKey] = 16;
    if (sKey) scores16b[sKey] = 14;
    const remaining3 = ABILITY_KEYS.filter(k => k !== pKey && (k !== sKey || !sKey));
    let pts3 = sKey ? [13, 12, 10] : [14, 13, 12, 11];
    remaining3.forEach((k, i) => { if (pts3[i]) scores16b[k] = pts3[i]; });
    results.push({
      label: 'Balanced',
      description: `Well-rounded with ${pKey} focus`,
      scores: scores16b,
    });
  }

  return results;
});

function applyPreset(preset: Preset) {
  scoringMethod.value = 'manual';
  baseScores.value = { ...preset.scores };
  syncAbilities();
}

// The "Allow 8 here" slot is UI state, not part of the saved scores — on
// restore it silently reset to Cha, flagging a legitimately-bought 8 in any
// other ability as an invalid point buy. Re-derive it
// from the scores themselves: any sub-10 base score must BE the low slot.
function deriveLowScoreKey(): void {
  const low = ABILITY_KEYS.find(k => baseScores.value[k] < 10);
  if (low && lowScoreKey.value !== low) lowScoreKey.value = low;
}

// 0.8.292 (Discord): an imported sheet (or any restored one) whose base scores are not a legal
// point buy — every score 10 or more with 18 among them, more than one score under 10, a score outside
// 8..18, or a total over the budget — opened on Point Buy with the "8 ability" radio parked on an 18 and the
// budget in the red. Such scores are Manual; the method follows what the numbers say.
function methodFromScores(): void {
  if (scoringMethod.value !== 'point-buy') return;
  const b = baseScores.value;
  const values = ABILITY_KEYS.map(k => b[k]);
  if (values.every(v => v === 10)) return;
  const lows = values.filter(v => v < 10).length;
  const outside = values.some(v => v < 8 || v > 18);
  const over = calculatePointBuyCost(b, lowScoreKey.value) > effectiveBudget.value;
  if (lows > 1 || outside || over) scoringMethod.value = 'manual';
}

// Loads complete asynchronously — the step may already be mounted when the
// saved scores land. Display-state only; never writes back to the store.
watch(() => store.baseAbilities, () => {
  baseScores.value = { ...store.baseAbilities };
  deriveLowScoreKey();
  methodFromScores();
});

onMounted(() => {
  // Initialize with current store values
  baseScores.value = { ...store.baseAbilities };
  deriveLowScoreKey();
  methodFromScores();
  // PHB point buy starts 8 + five 10s with all 22 points available. A
  // pristine all-10s character would open showing 20/22 (the low ability's
  // 10 costs 2) — users read that as points vanishing (bug report
  // 2026-04-01). Start the low score at 8 instead. Restored characters
  // (any non-10 base score) are left untouched.
  if (
    scoringMethod.value === 'point-buy' &&
    ABILITY_KEYS.every(k => baseScores.value[k] === 10)
  ) {
    baseScores.value = { ...baseScores.value, [lowScoreKey.value]: 8 };
    syncAbilities();
  }
});
</script>

<template>
  <div class="abilities-step">
    <!-- Method selector -->
    <div class="method-bar">
      <button
        v-for="method in (['point-buy', 'standard-array', 'manual'] as ScoringMethod[])"
        :key="method"
        class="method-btn"
        :class="{ active: scoringMethod === method }"
        @click="scoringMethod = method; resetScores()"
      >
        {{ method === 'point-buy' ? 'Point Buy' : method === 'standard-array' ? 'Standard Array' : 'Manual' }}
      </button>
    </div>

    <!-- Quick presets -->
    <div v-if="presets.length > 0" class="presets-bar">
      <span class="presets-label">Quick:</span>
      <button
        v-for="preset in presets"
        :key="preset.label"
        class="preset-btn"
        :title="preset.description"
        @click="applyPreset(preset)"
      >{{ preset.label }}</button>
    </div>

    <!-- Point buy budget -->
    <div v-if="scoringMethod === 'point-buy'" class="pb-budget">
      <div class="pb-budget-row">
        <span class="pb-label">Points Remaining</span>
        <span class="pb-value" :class="{ over: pbRemaining < 0, zero: pbRemaining === 0 }">
          {{ pbRemaining }} / {{ effectiveBudget }}
        </span>
        <label class="pb-custom-label">
          Budget:
          <select class="pb-custom-select" :value="customBudget ?? POINT_BUY_BUDGET" @change="customBudget = Number(($event.target as HTMLSelectElement).value) === POINT_BUY_BUDGET ? null : Number(($event.target as HTMLSelectElement).value)">
            <option :value="POINT_BUY_BUDGET">Standard ({{ POINT_BUY_BUDGET }})</option>
            <option :value="20">20 (Low)</option>
            <option :value="25">25 (High)</option>
            <option :value="28">28 (Very High)</option>
            <option :value="32">32 (Epic)</option>
          </select>
        </label>
      </div>
      <!-- Cost table as a real score→points strip, not an arrow soup -->
      <div class="pb-cost-ref" title="What each final score costs from your point budget">
        <span class="pb-cost-title">Score costs</span>
        <span v-for="c in [['8','−2'],['9','−1'],['10','0'],['11','1'],['12','2'],['13','3'],['14','5'],['15','7'],['16','9'],['17','12'],['18','16']]" :key="c[0]" class="pb-cost-chip">
          <b>{{ c[0] }}</b><i>{{ c[1] }}</i>
        </span>
      </div>
      <!-- The pre-picked 8 looked like the page changed a score on its
           own with no explanation (UX audit 2026-08-22). -->
      <p v-if="lowScoreKey" class="pb-low-hint">
        Point buy lets exactly one ability start at 8 — we pre-picked
        <b>{{ lowScoreKey.toUpperCase() }}</b> since your class leans on it least.
        Move the 8 to any ability with the radio buttons below.
      </p>
    </div>

    <!-- Standard Array score pool -->
    <div
      v-if="scoringMethod === 'standard-array'"
      class="array-pool"
      @dragover="onPoolDragOver"
      @drop="onPoolDrop"
    >
      <div class="array-pool-header">
        <span class="array-pool-label">
          {{ availableArrayScores.length > 0 ? 'Drag a score to an ability, or click to assign' : 'All scores assigned!' }}
        </span>
        <button v-if="arrayComplete" class="array-reset-btn" @click="resetScores()">Reset</button>
      </div>
      <div class="array-scores">
        <button
          v-for="(score, idx) in availableArrayScores"
          :key="idx"
          class="array-score-btn"
          :class="{ selected: selectedArrayScore === score, dragging: draggedScore === score }"
          draggable="true"
          @click="selectArrayScore(score)"
          @dragstart="onScoreDragStart($event, score)"
          @dragend="onScoreDragEnd"
        >{{ score }}</button>
      </div>
    </div>

    <!-- Ability score grid -->
    <div class="ability-grid">
      <div
        v-for="key in ABILITY_KEYS"
        :key="key"
        class="ability-card"
        :class="{
          'array-target': scoringMethod === 'standard-array',
          'array-assigned': scoringMethod === 'standard-array' && arrayAssignments[key as AbilityKey] !== null,
          'array-highlight': scoringMethod === 'standard-array' && selectedArrayScore !== null && arrayAssignments[key as AbilityKey] === null,
          'drag-over': dragOverAbility === key,
          'drag-source': draggedFromAbility === key,
        }"
        :style="{ '--ability-color': abilityColors[key as AbilityKey] }"
        :draggable="scoringMethod === 'standard-array' && arrayAssignments[key as AbilityKey] !== null"
        @click="scoringMethod === 'standard-array' ? assignArrayScore(key as AbilityKey) : undefined"
        @dragover="onAbilityDragOver($event, key as AbilityKey)"
        @dragleave="onAbilityDragLeave"
        @drop="onAbilityDrop($event, key as AbilityKey)"
        @dragstart="onAbilityDragStart($event, key as AbilityKey)"
        @dragend="onAbilityDragEndCard"
      >
        <div class="ability-header">
          <span class="ability-name">{{ key }}</span>
          <span class="ability-mod">{{ modifier(totalScores[key as AbilityKey]) >= 0 ? '+' : '' }}{{ modifier(totalScores[key as AbilityKey]) }}</span>
        </div>

        <div class="ability-score-row">
          <button
            class="score-btn"
            :disabled="scoringMethod === 'standard-array' || baseScores[key as AbilityKey] <= getMinScore(key as AbilityKey)"
            @click="adjustScore(key as AbilityKey, -1)"
          >−</button>

          <div class="score-display">
            <span class="score-base">{{ baseScores[key as AbilityKey] }}</span>
            <!-- Breakdown only when a bonus actually applies — "10 = 10"
                 read as a glitch (the maintainer, 2026-07-23). -->
            <template v-if="allAbilityBonuses[key as AbilityKey]">
              <span class="score-racial">+{{ allAbilityBonuses[key as AbilityKey] }}</span>
              <span class="score-total">= {{ totalScores[key as AbilityKey] }}</span>
            </template>
          </div>

          <button
            class="score-btn"
            :disabled="scoringMethod === 'standard-array' || baseScores[key as AbilityKey] >= getMaxScore(key as AbilityKey) || (scoringMethod === 'point-buy' && pbRemaining <= 0)"
            @click="adjustScore(key as AbilityKey, 1)"
          >+</button>
        </div>

        <!-- Point buy: one ability may drop to 8 -->
        <div v-if="scoringMethod === 'point-buy'" class="low-score-row">
          <label class="low-score-label" title="Point buy lets exactly one ability start at 8 — pick which one here">
            <input
              type="radio"
              name="lowScore"
              :checked="lowScoreKey === key"
              @change="setLowScore(key as AbilityKey)"
            />
            <span>{{ lowScoreKey === key ? 'This is the 8 ability' : 'Allow 8 here' }}</span>
          </label>
        </div>
      </div>
    </div>

    <!-- Racial ability bonus is selected on the Race tab via InlineChoices.
         The choice syncs to this step via store.resolvedChoices.
         The applied bonus is shown in the "Bonuses" section below. -->

    <!-- Level-up ability increases (levels 4, 8, 14, 18, 24, 28) -->
    <div v-if="abilityIncreaseSelections.length > 0" class="level-boosts">
      <div v-for="sel in abilityIncreaseSelections" :key="sel.selectionType" class="level-boost-card">
        <div class="boost-header">
          <span class="boost-title">{{ boostLevelLabel(sel.selectionType) }}</span>
          <span class="boost-count">{{ boostCountForSel(sel) }}/{{ sel.count }}</span>
        </div>
        <div class="boost-buttons">
          <button
            v-for="ab in ABILITY_KEYS"
            :key="ab"
            class="boost-btn"
            :class="{ selected: isBoostSelected(sel, ab) }"
            :style="{ '--ability-color': abilityColors[ab] }"
            :disabled="boostCountForSel(sel) >= sel.count && !isBoostSelected(sel, ab)"
            @click="toggleBoost(sel, ab)"
          >
            <span class="boost-ability">{{ ab }}</span>
            <span class="boost-value">{{ totalScores[ab] }}</span>
            <span v-if="isBoostSelected(sel, ab)" class="boost-arrow">+1</span>
          </button>
        </div>
      </div>
    </div>

    <!-- The companion's own increases (Martial Power p.39: two +1s at 4th,
         8th, 14th, 18th, 24th and 28th). Same picker, same key shape the
         companion reader expects — they were unreachable before. -->
    <div v-if="companionIncreaseSelections.length > 0" class="level-boosts">
      <div
        v-for="sel in companionIncreaseSelections"
        :key="sel.selectionType + ':' + sel.sourceEntryId"
        class="level-boost-card"
      >
        <div class="boost-header">
          <span class="boost-title">{{ sel.companionName }} · {{ boostLevelLabel(sel.selectionType) }}</span>
          <span class="boost-count">{{ boostCountForSel(sel) }}/{{ sel.count }}</span>
        </div>
        <div class="boost-buttons">
          <button
            v-for="ab in ABILITY_KEYS"
            :key="ab"
            class="boost-btn"
            :class="{ selected: isBoostSelected(sel, ab) }"
            :style="{ '--ability-color': abilityColors[ab] }"
            :disabled="boostCountForSel(sel) >= sel.count && !isBoostSelected(sel, ab)"
            @click="toggleBoost(sel, ab)"
          >
            <span class="boost-ability">{{ ab }}</span>
            <span v-if="isBoostSelected(sel, ab)" class="boost-arrow">+1</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Ability bonuses display (racial, level, etc.) -->
    <div v-if="Object.keys(allAbilityBonuses).length > 0" class="racial-fixed">
      <span class="racial-fixed-label">Bonuses:</span>
      <span
        v-for="(val, key) in allAbilityBonuses"
        :key="key"
        class="racial-fixed-chip"
        :style="{ color: abilityColors[key as AbilityKey] }"
      >+{{ val }} {{ key }}</span>
    </div>

  </div>
</template>

<style scoped>
.abilities-step {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 700px;
}

/* ── Method Selector ──────────────────────────────────────── */
.presets-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.presets-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 600;
}

.preset-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: var(--space-2) var(--space-4);
  background: rgba(196,163,90,0.1);
  border: 1px solid rgba(196,163,90,0.3);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.preset-btn:hover { background: rgba(196,163,90,0.2); }

.method-bar {
  display: flex;
  gap: 1px;
  background: var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.method-btn {
  flex: 1;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}

.method-btn:hover { background: var(--bg-hover); }
.method-btn.active {
  background: var(--bg-active);
  color: var(--accent-gold);
}

/* ── Point Buy Budget ─────────────────────────────────────── */
.pb-budget {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}

.pb-budget-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.pb-custom-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.pb-custom-select {
  font-size: var(--text-sm);
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
}

.pb-cost-ref {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  font-size: var(--text-3xs);
  color: var(--text-muted);
}

.pb-low-hint {
  margin: var(--space-2) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.5;
}
.pb-low-hint b { color: var(--text-secondary); }

.pb-cost-title {
  font-weight: 700;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  align-self: center;
  margin-right: var(--space-1);
}
.pb-cost-chip {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  min-width: 26px;
  padding: 2px 4px;
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  line-height: 1.3;
}
.pb-cost-chip b { font-size: var(--text-2xs); color: var(--text-primary); }
.pb-cost-chip i { font-style: normal; font-size: var(--text-3xs); color: var(--accent-gold); font-variant-numeric: tabular-nums; }

.pb-label {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.pb-value {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--accent-green);
}

.pb-value.zero { color: var(--accent-gold); }
.pb-value.over { color: var(--accent-red); }

/* ── Ability Grid ─────────────────────────────────────────── */
/* Use auto-fit + minmax so the grid drops to 2 columns when each card would
 * be too narrow to hold the score row (44px button + 80px score display + 44px
 * button + gaps = ~184px minimum). Without this, at the laptop breakpoint
 * (1024px viewport with 210+300px sidebars) the 3-column grid produced
 * ~134px-wide cards that visually overlapped the right detail panel — Bug #5. */
.ability-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--space-3);
}

.ability-card {
  display: flex;
  flex-direction: column;
  padding: var(--space-3);
  /* Full ability tint instead of the top-border-only stripe. */
  background: color-mix(in srgb, var(--ability-color) 7%, var(--bg-surface));
  border: 1px solid color-mix(in srgb, var(--ability-color) 28%, transparent);
  border-radius: var(--border-radius);
}

.ability-card.array-target { cursor: pointer; transition: all 0.15s ease; }
.ability-card.array-highlight { border-color: var(--accent-gold); box-shadow: 0 0 0 1px var(--accent-gold); }
.ability-card.array-assigned { border-color: var(--accent-green); }
.ability-card.array-target:hover { background: var(--bg-hover); }

/* ── Standard Array Pool ────────────────────────────────── */
.array-pool {
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}

.array-pool-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-3);
}

.array-pool-label {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.array-reset-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: var(--space-2) var(--space-4);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: all 0.15s ease;
}
.array-reset-btn:hover { color: var(--text-primary); border-color: var(--text-muted); }
.array-reset-btn:hover { color: var(--text-primary); background: var(--bg-hover); }

.array-scores {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.array-score-btn {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-surface);
  border: 2px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-lg);
  font-weight: 700;
  cursor: pointer;
  transition: all 0.12s ease;
}

.array-score-btn:hover { border-color: var(--accent-gold); background: var(--bg-hover); }
.array-score-btn.selected {
  border-color: var(--accent-gold);
  background: rgba(196,163,90,0.15);
  color: var(--accent-gold);
  box-shadow: 0 0 0 1px var(--accent-gold);
}
.array-score-btn.dragging { opacity: 0.4; }
.array-score-btn[draggable="true"] { cursor: grab; }
.array-score-btn[draggable="true"]:active { cursor: grabbing; }

/* Drag-and-drop visual feedback on ability cards */
.ability-card.drag-over {
  border-color: var(--accent-gold) !important;
  box-shadow: 0 0 0 2px rgba(196,163,90,0.3), inset 0 0 12px rgba(196,163,90,0.08);
}
.ability-card.drag-source { opacity: 0.5; }
.ability-card[draggable="true"] { cursor: grab; }
.ability-card[draggable="true"]:active { cursor: grabbing; }

.ability-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--space-2);
}

.ability-name {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--ability-color);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.ability-mod {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
}

.ability-score-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  justify-content: center;
}

.score-btn {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xl);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
  flex-shrink: 0;
}

.score-btn:hover:not(:disabled) {
  border-color: var(--accent-gold);
  background: var(--bg-hover);
}

.score-btn:disabled {
  opacity: 0.25;
  cursor: not-allowed;
}

.score-display {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 80px;
  justify-content: center;
}

.score-base {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
}

.score-racial {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--accent-green);
}

.score-total {
  font-size: var(--text-sm);
  color: var(--text-muted);
}

/* ── Low Score Toggle ─────────────────────────────────────── */
.low-score-row {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-subtle);
}

.low-score-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
  cursor: pointer;
}

.low-score-label input {
  accent-color: var(--accent-gold);
}

/* ── Racial Bonus Choice ──────────────────────────────────── */
.racial-choice {
  padding: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}

.racial-choice-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-accent);
  margin-bottom: var(--space-3);
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.racial-choice-desc {
  font-weight: 400;
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.racial-options {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.racial-option {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  transition: all 0.12s ease;
  color: var(--text-primary);
}

.racial-option:hover {
  border-color: var(--ability-color);
}

.racial-option.selected {
  border-color: var(--ability-color);
  background: rgba(196,163,90,0.08);
  box-shadow: inset 2px 0 0 var(--ability-color);
}

.racial-option-name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.racial-option-bonus {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--accent-green);
}

/* ── Level-Up Ability Boosts ──────────────────────────────── */
.level-boosts {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.level-boost-card {
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}

.boost-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--space-2);
}

.boost-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-accent);
}

.boost-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.boost-buttons {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: var(--space-2);
}

.boost-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 56px;
  padding: var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  cursor: pointer;
  transition: all 0.12s ease;
  font: inherit;
}

.boost-btn:hover:not(:disabled) {
  border-color: var(--ability-color, var(--accent-gold));
  background: var(--bg-hover);
}

.boost-btn.selected {
  border-color: var(--accent-green);
  background: rgba(91, 189, 114, 0.1);
  box-shadow: 0 0 0 1px var(--accent-green);
}

.boost-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.boost-ability {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--ability-color, var(--text-accent));
}

.boost-value {
  font-size: var(--text-sm);
  font-weight: 600;
}

.boost-arrow {
  font-size: var(--text-xs);
  color: var(--accent-green);
  font-weight: 600;
}


/* ── Fixed Racial Bonuses ─────────────────────────────────── */
.racial-fixed {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  font-size: var(--text-sm);
}

.racial-fixed-label {
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.racial-fixed-chip {
  font-weight: 600;
  font-size: var(--text-sm);
}

/* ── Footer ───────────────────────────────────────────────── */
.step-footer {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

.btn-continue {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: var(--space-2) var(--space-5);
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-weight: 600;
  font-size: var(--text-base);
  cursor: pointer;
  transition: filter 0.15s ease;
}

.btn-continue:hover { filter: brightness(1.1); }
.btn-continue:disabled { opacity: 0.4; cursor: not-allowed; }

/* ── Mobile ───────────────────────────────────────────────── */
@media (max-width: 767px) {
  .boost-buttons { grid-template-columns: repeat(3, 1fr); }

  .ability-grid {
    grid-template-columns: repeat(2, 1fr);
    gap: var(--space-1);
  }
  .ability-card {
    padding: var(--space-1);
  }
  .ability-name {
    font-size: var(--text-xs);
  }
  .score-display {
    min-width: 50px;
  }
  .score-btn {
    width: 36px;
    height: 36px;
    font-size: var(--text-lg);
  }
  .pb-budget-row {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .pb-custom-label {
    margin-left: 0;
  }
  .pb-cost-ref {
    font-size: var(--text-xs);
  }

  .step-footer {
    justify-content: center;
  }

  .btn-continue {
    width: 100%;
  }
}
</style>
