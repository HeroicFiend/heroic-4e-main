<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useEquipmentRecommendations } from '../../../composables/useEquipmentRecommendations.js';
import { computeSpentGold } from '../../../composables/equipmentGold.js';
import { sumLedger, toCopper } from '../../../utils/coinLedger.js';
import { getDmg1StartingBudget } from '@heroic4e/shared/rules/constants.js';

const store = useBuilderV3Store();
const { budget } = useEquipmentRecommendations();

const showEditor = ref(false);
// Two legal presets + custom: 'standard' is the site's gentle
// curve; 'dmg1' is the book's higher-level package (DMG p.143) tracked as
// total value with the intended split shown below.
// A new character's mode is AUTO until the player picks one: the DMG
// package above level 1. Reading through the store keeps it
// following a level change; picking a preset pins it.
const customGold = ref(store.startingGold ?? 100);
const goldMode = computed<'standard' | 'dmg1' | 'custom'>({
  get: () => store.startingGold != null ? 'custom' : store.effectiveStartingGoldMode,
  set: (mode) => {
    store.startingGold = mode === 'custom' ? customGold.value : null;
    if (mode !== 'custom') store.startingGoldMode = mode;
  },
});

const dmg1 = computed(() => getDmg1StartingBudget(store.level));

const effectiveGold = computed(() =>
  goldMode.value === 'custom' ? customGold.value
    : goldMode.value === 'dmg1' ? dmg1.value.total
      : budget.value.standardGold
);

const spentGold = computed(() => computeSpentGold(store.selectedEquipmentList));

/** Coins gained or spent in PLAY (the sheet's Coins control) count toward
 *  what is left to spend — a user (jGBVebglwiJNd88tKH9h) was editing
 *  the starting budget to record loot, which fought the spent figure. */
const ledgerGold = computed(() => toCopper(sumLedger(store.coinLedger)) / 100);

const remainingGold = computed(() => effectiveGold.value - spentGold.value + ledgerGold.value);
/** Two decimals at most — silver and copper from the ledger must not print
 *  as a sixteen-digit float. */
const remainingDisplay = computed(() => Math.round(remainingGold.value * 100) / 100);

const budgetClass = computed(() => {
  const ratio = remainingGold.value / effectiveGold.value;
  if (ratio <= 0) return 'over';
  if (ratio <= 0.25) return 'low';
  return '';
});

watch(customGold, (val) => { if (goldMode.value === 'custom') store.startingGold = val; });

defineExpose({ effectiveGold, spentGold, remainingGold, ledgerGold });
</script>

<template>
  <div class="gold-bar" :class="budgetClass">
    <button class="gold-bar-main" @click="showEditor = !showEditor">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6v12M8 10h8M8 14h8" />
      </svg>
      <span class="gold-remaining">
        <strong>{{ remainingDisplay }}</strong> / {{ effectiveGold }} gp
      </span>
      <span class="gold-label">remaining</span>
    </button>

    <!-- Inline editor popover -->
    <div v-if="showEditor" class="gold-editor">
      <div class="gold-editor-row">
        <label class="gold-editor-label">Budget:</label>
        <select v-model="goldMode" class="gold-select">
          <option value="standard">Site standard ({{ budget.standardGold }} gp)</option>
          <option value="dmg1">DMG p.143 ({{ dmg1.total }} gp total)</option>
          <option value="custom">Custom</option>
        </select>
      </div>
      <p v-if="goldMode === 'dmg1'" class="gold-hint">
        The book's higher-level package: one magic item each of
        levels {{ dmg1.itemLevels.join(', ') }} ({{ dmg1.itemsValue }} gp
        combined) plus {{ dmg1.gold }} gp for everything else. The bar
        tracks the total; the split is the intent.
      </p>
      <div v-if="goldMode === 'custom'" class="gold-editor-row">
        <label class="gold-editor-label">Amount:</label>
        <input
          v-model.number="customGold"
          type="number"
          min="0"
          class="gold-input"
          aria-label="Custom gold amount"
        />
      </div>
      <div class="gold-editor-row gold-summary">
        <span>Spent: {{ spentGold }} gp</span>
        <span :class="{ 'gold-over-text': remainingGold < 0 }">Remaining: {{ remainingDisplay }} gp</span>
        <span v-if="ledgerGold !== 0" class="gold-ledger-note">includes {{ ledgerGold > 0 ? '+' : '' }}{{ ledgerGold }} gp from play (the sheet's Coins control)</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gold-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border-primary);
  flex-shrink: 0;
}

.gold-bar-main {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-4);
  background: none;
  border: none;
  color: var(--accent-gold);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: background 0.15s ease;
}
.gold-bar-main:hover { background: rgba(196,163,90,0.06); }

.gold-remaining {
  color: var(--accent-gold);
}
.gold-remaining strong {
  font-weight: 700;
  font-size: var(--text-base);
}

.gold-label {
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.gold-bar.low .gold-remaining { color: var(--accent-gold); }
.gold-bar.over .gold-remaining { color: var(--accent-red); }
.gold-bar.over { border-bottom-color: rgba(217,91,91,0.3); }

/* Editor popover */
.gold-editor {
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  background: var(--bg-surface);
}

.gold-editor-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.gold-editor-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  min-width: 55px;
  font-weight: 600;
}

.gold-select, .gold-input {
  flex: 1;
  padding: var(--space-1) var(--space-2);
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
}
.gold-select:focus, .gold-input:focus { border-color: var(--accent-gold); outline: none; }
.gold-input { width: 80px; flex: 0; }

.gold-hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.45;
}

.gold-summary {
  font-size: var(--text-xs);
  color: var(--text-muted);
  justify-content: space-between;
  padding-top: var(--space-1);
  border-top: 1px solid var(--border-subtle);
}
.gold-over-text { color: var(--accent-red); font-weight: 600; }
.gold-ledger-note { display: block; font-size: var(--text-2xs); color: var(--text-muted); }
</style>
