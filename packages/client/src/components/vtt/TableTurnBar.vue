<script setup lang="ts">
/**
 * 0.8.367 (lane C, UXThwgYD): whose turn it is, always in view over the campaign table's map, for every seat;
 * the DM's Next and a player's End my turn on their own turn. A row in the page's flow (never over the map), one line at
 * phone width. The model is utils/turnBar (both kinds of fight); the page does the pressing.
 */
import UiGlyph from '../ui/UiGlyph.vue';
import { turnBarWords, type TurnBarModel } from '../../utils/turnBar.js';

defineProps<{
  model: TurnBarModel;
  isDm: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{ (ev: 'next'): void; (ev: 'end-my-turn'): void }>();
</script>

<template>
  <div class="ttb" :class="{ 'ttb--mine': model.mine }" role="status" aria-live="polite" data-testid="turn-bar" :data-kind="model.kind">
    <UiGlyph :name="model.mine ? 'circle-dot' : 'hourglass'" class="ttb__icon" />
    <span class="ttb__who" data-testid="turn-bar-name" :title="turnBarWords(model)">{{ turnBarWords(model) }}</span>
    <span v-if="model.surprise" class="ttb__round">Surprise round</span>
    <span v-else-if="model.round != null" class="ttb__round" data-testid="turn-bar-round">Round {{ model.round }}</span>
    <button
      v-if="isDm" type="button" class="ttb__btn ttb__btn--next" data-testid="turn-bar-next" :disabled="busy"
      :title="model.kind === 'engine' ? `End ${model.name}'s turn: the table moves on to the next creature in the order` : 'Next: the next creature in the order is up'"
      @click="emit('next')"
    >Next <UiGlyph name="play" /></button>
    <button
      v-else-if="model.mine" type="button" class="ttb__btn ttb__btn--end" data-testid="turn-bar-end-my-turn" :disabled="busy"
      title="End your turn: the next creature in the order is up"
      @click="emit('end-my-turn')"
    >End my turn <UiGlyph name="play" /></button>
  </div>
</template>

<style scoped>
.ttb {
  display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 2px 10px;
  background: var(--bg-secondary, #1d1d24); border-bottom: 1px solid var(--border-primary, #333);
  font-size: var(--text-sm, 13px); color: var(--text-primary, #eee); flex: none;
}
.ttb--mine { background: color-mix(in srgb, var(--accent-gold, #c9a227) 18%, var(--bg-secondary, #1d1d24)); }
.ttb__icon { color: var(--accent-gold, #c9a227); }
.ttb__who { font-weight: 700; min-width: 0; flex: 1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ttb__round { color: var(--text-secondary, #aaa); font-size: var(--text-xs, 12px); white-space: nowrap; flex: none; }
.ttb__btn {
  flex: none; display: inline-flex; align-items: center; gap: 4px; min-height: 26px; padding: 2px 12px;
  border-radius: var(--border-radius-sm, 4px); border: 1px solid var(--accent-gold, #c9a227);
  background: var(--accent-gold, #c9a227); color: #1a1a1a; font-weight: 700; cursor: pointer; font-size: var(--text-xs, 12px);
}
.ttb__btn:disabled { opacity: 0.5; cursor: default; }
@media (max-width: 767px) {
  .ttb { min-height: 28px; padding: 1px 8px; gap: 6px; font-size: var(--text-xs, 12px); }
}
</style>
