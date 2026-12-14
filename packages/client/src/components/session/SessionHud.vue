<script setup lang="ts">
/**
 * SessionHud — sticky one-thumb combat strip for session mode on phones.
 *
 * The full SessionControls panel lives at the top of the sheet; mid-fight
 * you're scrolled deep into your powers and taking damage means scrolling
 * all the way back up. This pins the essentials to the bottom: HP with
 * ±1/±5 steppers, surge spend, and the last dice roll from a power card.
 */
import { computed } from 'vue';
import { useLiveState } from '../../composables/useLiveState.js';
import type { RollResult } from '../../composables/useDice.js';
import { hpStripStyle } from '../../utils/hpStripStyle.js';

const props = defineProps<{ lastRoll?: RollResult | null }>();

const live = useLiveState();
const state = computed(() => live.liveState.value);

function hpStyle() {
  return hpStripStyle(live.hpColor.value, live.hpPercent.value);   // 0.8.353: a fallback where color-mix is missing
}
</script>

<template>
  <div v-if="state" class="shud" :style="hpStyle()">
    <!-- Surge leads the strip: the far-right slot sits under the browser's
         own floating menu button on some phones (Samsung Internet's circle
         burger landed exactly on it). Interactive controls
         cluster left; only the passive roll readout lives near the corner. -->
    <button
      class="shud-surge"
      :disabled="live.surgesRemaining.value <= 0"
      :title="`Spend a healing surge (+${live.surgeValue.value} HP)`"
      @click="live.spendHealingSurge()"
    >
      <UiGlyph name="heart-pulse" /> {{ live.surgesRemaining.value }}
    </button>

    <div class="shud-hp">
      <button class="shud-btn shud-btn--dmg" aria-label="Take 5 damage" @click="live.applyDamage(5)">−5</button>
      <button class="shud-btn shud-btn--dmg" aria-label="Take 1 damage" @click="live.applyDamage(1)">−1</button>
      <div class="shud-hp-num" :class="{ 'shud-bloodied': live.isBloodied.value, 'shud-dying': live.isDying.value }">
        <span class="shud-hp-val">{{ state.currentHp }}</span>
        <span class="shud-hp-max">/{{ state.maxHp }}</span>
        <span v-if="(state.tempHp ?? 0) > 0" class="shud-thp" title="Temporary HP">+{{ state.tempHp }}</span>
      </div>
      <button class="shud-btn shud-btn--heal" aria-label="Heal 1" @click="live.applyHealing(1)">+1</button>
      <button class="shud-btn shud-btn--heal" aria-label="Heal 5" @click="live.applyHealing(5)">+5</button>
    </div>

    <div v-if="props.lastRoll" class="shud-roll" :class="{ 'shud-roll--crit': props.lastRoll.isCritical, 'shud-roll--fumble': props.lastRoll.isFumble }">
      <span class="shud-roll-label">{{ props.lastRoll.label ?? 'Roll' }}</span>
      <span class="shud-roll-total">{{ props.lastRoll.total }}</span>
    </div>
  </div>
</template>

<style scoped>
.shud { display: none; }

@media (max-width: 767px) {
  .shud {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 6px var(--space-2) calc(6px + env(safe-area-inset-bottom, 0px));
    background-color: var(--bg-secondary);
    border-top: 1px solid var(--border-primary);
    box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.4);
  }
}

.shud-hp { display: flex; align-items: center; gap: 4px; }

.shud-btn {
  min-width: 42px;
  min-height: 42px;
  border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  font-weight: 700;
  font-size: var(--text-sm);
  cursor: pointer;
}
.shud-btn--dmg { color: var(--accent-red, #d95b5b); }
.shud-btn--heal { color: var(--accent-green, #5bbd72); }

.shud-hp-num {
  min-width: 64px;
  text-align: center;
  font-weight: 700;
  font-size: var(--text-base);
  color: var(--text-primary);
  line-height: 1.1;
}
.shud-hp-max { font-weight: 400; color: var(--text-muted); font-size: var(--text-xs); }
.shud-thp { display: block; font-size: var(--text-3xs); color: var(--accent-blue, #5b8dd9); }
.shud-bloodied .shud-hp-val { color: var(--accent-red, #d95b5b); }
.shud-dying .shud-hp-val { color: var(--accent-red, #d95b5b); animation: shud-pulse 1s infinite; }
@keyframes shud-pulse { 50% { opacity: 0.4; } }

.shud-surge {
  min-height: 42px;
  padding: 0 12px;
  border-radius: var(--border-radius-md);
  border: 1px solid color-mix(in srgb, var(--accent-green, #5bbd72) 45%, transparent);
  background: none;
  color: var(--accent-green, #5bbd72);
  font-weight: 700;
  cursor: pointer;
}
.shud-surge:disabled { opacity: 0.4; }

.shud-roll {
  margin-left: auto;
  /* Keep the roll total readable left of the browser's corner button. */
  margin-right: 40px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 0;
}
.shud-roll-label {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.shud-roll-total { font-size: var(--text-lg); font-weight: 800; color: var(--text-primary); line-height: 1; }
.shud-roll--crit .shud-roll-total { color: var(--accent-gold); }
.shud-roll--fumble .shud-roll-total { color: var(--accent-red, #d95b5b); }
</style>
