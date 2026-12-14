<script setup lang="ts">
/**
 * 0.8.351 (O-CONJ-A): the conjuration square pick as a pane, not a toast — the card, what to tap, how many squares
 * (Guardian Archons' "square 2 of 3"), the squares picked so far, Take back a square and Cancel. It docks where the
 * route pane does (`ProvingRoutePanel`), just above the bottom bar; the map lights the squares the engine accepts
 * (`placePick.ts`).
 */
import { computed, ref } from 'vue';
import { placePickBanner, type AugmentPickerModel, type PlacePick } from './engineUi';

// 0.8.351 (O-CONJ-B — Void Shard's Augment 1): an augmentable card's tiers are picked here, before its square.
// 0.8.351 (O-CONJ-C): `choices` — the lit squares as buttons (`placeFallbackChoices`), behind "Pick from a list", for a
// seat whose map tap is unavailable; a pressed one is a tap on that square (`pick-square`).
const props = defineProps<{ pick: PlacePick; augment?: AugmentPickerModel | null; choices?: Array<{ key: string; label: string; cell: { x: number; y: number } }> }>();
const emit = defineEmits<{ (e: 'undo'): void; (e: 'cancel'): void; (e: 'pick-augment', cost: number): void; (e: 'pick-square', cell: { x: number; y: number }): void }>();
const banner = computed(() => placePickBanner(props.pick));
const picked = computed(() => props.pick.picked ?? []);
const listOpen = ref(false);
</script>

<template>
  <div class="ppp" role="region" :aria-label="banner.title" data-testid="place-panel">
    <div class="ppp-title">{{ banner.title }}</div>
    <div class="ppp-sub">{{ banner.sub }}</div>
    <div v-if="picked.length" class="ppp-picked" data-testid="place-picked">
      Placed: <span v-for="(c, i) in picked" :key="`${c.x},${c.y}`" class="ppp-chip">{{ i + 1 }} — {{ c.x }},{{ c.y }}</span>
    </div>
    <div v-if="augment && augment.tiers.length > 1" class="ppp-aug" data-testid="place-augment">
      <span class="ppp-dim">{{ augment.poolLabel }} {{ augment.have }}:</span>
      <button
        v-for="t in augment.tiers" :key="`${t.cost}:${t.from ?? ''}`" type="button" class="ppp-btn"
        :class="{ 'ppp-btn--on': t.chosen }" :disabled="!t.enabled" :title="t.why ?? ''"
        @click="emit('pick-augment', t.cost)"
      >{{ t.label }}</button>
    </div>
    <div v-if="listOpen && choices && choices.length" class="ppp-list" data-testid="place-choices">
      <button
        v-for="c in choices" :key="c.key" type="button" class="ppp-btn ppp-choice" :data-cell="c.key"
        @click="emit('pick-square', c.cell)"
      >{{ c.label }}</button>
    </div>
    <div class="ppp-actions">
      <button v-if="choices && choices.length" type="button" class="ppp-btn" data-testid="place-list-toggle" :aria-expanded="listOpen" @click="listOpen = !listOpen">{{ listOpen ? 'Hide the list' : 'Pick from a list' }}</button>
      <button v-if="picked.length" type="button" class="ppp-btn" @click="emit('undo')">Take back a square</button>
      <button type="button" class="ppp-btn" data-testid="place-cancel" @click="emit('cancel')">Cancel</button>
    </div>
  </div>
</template>

<style scoped>
.ppp {
  position: fixed;
  left: 50%;
  bottom: 96px;
  transform: translateX(-50%);
  z-index: 90;
  width: min(460px, calc(100vw - 32px));
  padding: 8px 12px;
  border-radius: var(--border-radius-md);
  background: rgba(16, 18, 24, 0.94);
  border: 1px solid rgba(143, 199, 255, 0.45);
  color: #e8e6df;
  font-size: var(--text-xs);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}
.ppp-title { font-weight: 700; font-size: var(--text-sm); }
.ppp-sub { margin-top: 2px; opacity: 0.85; }
.ppp-picked { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.ppp-chip { padding: 1px 6px; border-radius: var(--border-radius-sm); background: rgba(143, 199, 255, 0.18); }
.ppp-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.ppp-list { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; max-height: 34vh; overflow-y: auto; }
.ppp-choice { text-align: left; }
.ppp-aug { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
.ppp-dim { opacity: 0.8; }
.ppp-btn--on { border-color: rgba(143, 199, 255, 0.9); background: rgba(143, 199, 255, 0.22); }
.ppp-btn {
  min-height: 32px;
  padding: 4px 10px;
  border-radius: var(--border-radius);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
@media (max-width: 767px) {
  .ppp { bottom: 168px; }
}
</style>
