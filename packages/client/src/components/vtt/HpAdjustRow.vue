<script setup lang="ts">
/**
 * HpAdjustRow — one number box with Damage, Heal and temporary hit point buttons beside it.
 *
 * 0.8.365 (NG0ojI7L: "There's no real reason to have three boxes to input numbers into on the Vitals panel …
 * as-is I put numbers in the wrong box about 1/3 of the time"; the user's mock-up: [-Dmg] [number box] [+HP] [+THP]). The
 * number always goes in the one box and the button pressed decides what happens. The buttons wait while the box is
 * empty; after a press the box clears and keeps the focus for the next number. Enter alone does nothing: there is no
 * default action, so a stray Enter cannot damage or heal anyone.
 *
 * Used wherever the table has this control: the hero's Vitals (HpTracker) and the DM's card for one creature
 * (TokenEffectsPanel). Temporary hit points accept 0 (taking them away); damage and healing need at least 1.
 */
import { computed, ref } from 'vue';

const props = withDefaults(defineProps<{
  /** Who the row is for, in the box's accessible name ("Amount for Kobold"). */
  forName?: string | null;
  testid?: string;
}>(), { forName: null, testid: undefined });

const emit = defineEmits<{ (e: 'apply', kind: 'damage' | 'heal' | 'temp', amount: number): void }>();

const box = ref<HTMLInputElement | null>(null);
// v-model on a number input hands back a number once one is typed (Vue casts it), '' while empty.
const raw = ref<string | number>('');
/** The whole number in the box, or null while it is empty or not a number. */
const value = computed<number | null>(() => {
  const t = String(raw.value ?? '').trim();
  if (!t) return null;
  const n = Math.floor(Number(t));
  return Number.isFinite(n) && n >= 0 ? n : null;
});
const canHurtOrHeal = computed(() => (value.value ?? 0) > 0);

function press(kind: 'damage' | 'heal' | 'temp'): void {
  const n = value.value;
  if (n == null || (kind !== 'temp' && n <= 0)) return;
  emit('apply', kind, n);
  raw.value = '';
  box.value?.focus();
}
</script>

<template>
  <div class="hp-adjust" :data-testid="testid">
    <button type="button" class="hp-adjust-btn hp-adjust-btn--damage" :disabled="!canHurtOrHeal" title="Take this much damage (temporary hit points go first)" data-testid="hp-adjust-damage" @click="press('damage')">−Dmg</button>
    <input
      ref="box"
      v-model="raw"
      type="number"
      inputmode="numeric"
      min="0"
      class="hp-adjust-box"
      placeholder="0"
      :aria-label="forName ? `Amount for ${forName}` : 'Amount'"
      data-testid="hp-adjust-box"
      @keydown.enter.prevent
    />
    <button type="button" class="hp-adjust-btn hp-adjust-btn--heal" :disabled="!canHurtOrHeal" title="Regain this many hit points" data-testid="hp-adjust-heal" @click="press('heal')">+HP</button>
    <button type="button" class="hp-adjust-btn hp-adjust-btn--temp" :disabled="value == null" title="Set temporary hit points to this (they do not stack: the higher stays; 0 takes them away)" data-testid="hp-adjust-temp" @click="press('temp')">+THP</button>
  </div>
</template>

<style scoped>
.hp-adjust { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; gap: 4px; align-items: stretch; min-width: 0; }
.hp-adjust-box {
  width: 100%; min-width: 0; padding: 4px 6px; background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm); text-align: center;
}
.hp-adjust-box:focus { border-color: var(--accent, #7b5ea7); outline: none; }
.hp-adjust-btn {
  padding: 4px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-xs); font-weight: 700; cursor: pointer; border: 1px solid;
  white-space: nowrap; min-height: 32px;
}
.hp-adjust-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.hp-adjust-btn--damage { background: rgba(200, 50, 50, 0.1); border-color: rgba(200, 50, 50, 0.3); color: var(--accent-red); }
.hp-adjust-btn--heal { background: rgba(91, 189, 114, 0.1); border-color: rgba(91, 189, 114, 0.3); color: var(--accent-green); }
.hp-adjust-btn--temp { background: rgba(91, 141, 217, 0.1); border-color: rgba(91, 141, 217, 0.3); color: var(--accent-blue); }
@media (max-width: 767px) { .hp-adjust-btn, .hp-adjust-box { min-height: 44px; } }
</style>
