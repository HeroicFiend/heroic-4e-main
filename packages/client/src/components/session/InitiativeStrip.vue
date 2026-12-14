<script setup lang="ts">
/**
 * Initiative strip — session mode's compact "who's up" view of the campaign's
 * live encounter (the same doc the VTT initiative tracker runs). Read-only for
 * players: the DM/co-DM advance turns from the VTT; this keeps table players
 * oriented without the map open. Renders nothing when no encounter is active.
 */
import { computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { useSessionInitiative } from '../../composables/useSessionInitiative.js';

const store = useBuilderV3Store();
const charId = computed(() => store.charId);
const { active, round, order, myTurn } = useSessionInitiative(charId);
</script>

<template>
  <div v-if="active" class="init-strip" :class="{ 'init-strip--mine': myTurn }">
    <div class="init-head">
      <span class="init-title">Initiative</span>
      <span class="init-round">Round {{ round }}</span>
      <span v-if="myTurn" class="init-your-turn">Your turn!</span>
    </div>
    <div class="init-order">
      <span
        v-for="c in order"
        :key="c.id"
        class="init-chip"
        :class="{
          active: c.isActive,
          me: c.isMe,
          monster: c.type === 'monster' || c.type === 'npc',
          waiting: c.isDelayed || c.isReadied,
        }"
        :title="`${c.name} — initiative ${c.initiative}${c.isDelayed ? ' (delaying)' : c.isReadied ? ' (readied)' : ''}`"
      >
        <span v-if="c.isActive" class="init-now"><UiGlyph name="play" /></span>
        {{ c.name }}<span class="init-val">{{ c.initiative }}</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.init-strip {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 12px; border-radius: var(--border-radius);
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
}
.init-strip--mine { border-color: var(--accent-gold); box-shadow: 0 0 0 1px rgba(196,163,90,0.3); }
.init-head { display: flex; align-items: center; gap: 10px; }
.init-title {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted);
}
.init-round { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); }
.init-your-turn {
  font-size: var(--text-xs); font-weight: 700; color: var(--accent-gold);
  animation: init-pulse 1.6s ease-in-out infinite;
}
@keyframes init-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
.init-order { display: flex; flex-wrap: wrap; gap: 4px; }
.init-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: var(--border-radius-md); font-size: var(--text-xs);
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
  color: var(--text-secondary); white-space: nowrap;
}
.init-chip.monster { color: var(--power-encounter); border-color: rgba(217,91,91,0.3); }
.init-chip.me { color: var(--accent-blue); border-color: rgba(91,141,217,0.45); font-weight: 600; }
.init-chip.active {
  background: rgba(196,163,90,0.15); border-color: var(--accent-gold);
  color: var(--text-primary); font-weight: 700;
}
.init-chip.waiting { opacity: 0.55; font-style: italic; }
.init-now { color: var(--accent-gold); font-size: var(--text-3xs); }
.init-val { opacity: 0.6; font-size: var(--text-3xs); }
</style>
