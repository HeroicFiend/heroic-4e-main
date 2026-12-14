<script setup lang="ts">
/**
 * Update 2 (W1-MAP): what a table with no map shows. For the DM, three ways to a map where "No map loaded" used to
 * be: a blank grid, a generated dungeon (the Proving Grounds' generator, nothing living in it), or a file. For a
 * player, a plain "waiting for the DM". The table page does the work; this only asks.
 */
import { nextTick, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Grid3x3, DoorOpen, Upload, Hourglass, ListOrdered, Map as MapIcon } from 'lucide-vue-next';
import UiChoiceCard from '../ui/UiChoiceCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import { GENERATED_PLACES, GENERATED_SIZES, type GeneratedPlace } from '../../proving/tableGeneratedMap.js';
import type { DungeonSize } from '@heroic4e/shared/proving/dungeonGen.js';

defineProps<{
  isDm: boolean;
  /** Which of the two makers is running, if any — its button says so and nothing else can be pressed. */
  busy: '' | 'blank' | 'generated';
  /** The DM has maps already (in the campaign or in My Maps): offer the Maps menu too. */
  hasMaps: boolean;
}>();

const emit = defineEmits<{
  (e: 'blank', v: { width: number; height: number }): void;
  (e: 'generate', v: { place: GeneratedPlace; size: DungeonSize }): void;
  (e: 'import'): void;
  (e: 'open-maps'): void;
}>();

const GRID_SIZES = [
  { id: 'small', label: 'Small', width: 20, height: 15 },
  { id: 'medium', label: 'Medium', width: 30, height: 20 },
  { id: 'large', label: 'Large', width: 40, height: 30 },
] as const;

const choice = ref<'' | 'blank' | 'generated'>('');
// The questions open under the cards; on a short screen that is below the fold, so they are brought into view.
const options = ref<HTMLElement | null>(null);
watch(choice, async () => {
  await nextTick();
  options.value?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
});
const gridSize = ref<(typeof GRID_SIZES)[number]['id']>('medium');
const place = ref<GeneratedPlace>('crypt');
const dungeonSize = ref<DungeonSize>('small');

function makeBlank(): void {
  const g = GRID_SIZES.find(s => s.id === gridSize.value) ?? GRID_SIZES[1];
  emit('blank', { width: g.width, height: g.height });
}
</script>

<template>
  <div v-if="!isDm" class="table-start" data-testid="table-start-player">
    <UiEmptyState
      :icon="Hourglass"
      title="Waiting for the DM to load a map"
      text="It will appear here the moment it is on the table. Your character sheet, dice and chat already work."
    />
  </div>

  <div v-else class="table-start" data-testid="table-start">
    <div class="table-start__inner">
      <h2 class="table-start__title">Start with a map</h2>
      <p class="table-start__lead">Pick one. You can add more, or swap, from <strong>Maps</strong> at any time.</p>

      <div class="table-start__choices">
        <UiChoiceCard
          :icon="Grid3x3"
          title="Blank grid"
          text="An empty battle grid, ready for tokens. Everyone sees all of it."
          :selected="choice === 'blank'"
          :disabled="!!busy"
          data-testid="table-start-blank"
          @choose="choice = 'blank'"
        />
        <UiChoiceCard
          :icon="DoorOpen"
          title="Generated dungeon"
          text="Rooms, corridors and doors from the Proving Grounds generator. Nothing lives in it until you add it."
          :selected="choice === 'generated'"
          :disabled="!!busy"
          data-testid="table-start-generated"
          @choose="choice = 'generated'"
        />
        <UiChoiceCard
          :icon="Upload"
          title="Import a file"
          text="An image, a Universal VTT file, a Roll20 export or a Heroic 4e map. Dropping a file on the table works too."
          :disabled="!!busy"
          data-testid="table-start-import"
          @choose="emit('import')"
        />
      </div>

      <div v-if="choice === 'blank'" ref="options" class="table-start__options" data-testid="table-start-blank-options">
        <div class="table-start__row">
          <div class="table-start__field">
            <span id="ts-grid-size" class="table-start__label">Size</span>
            <div class="seg" role="radiogroup" aria-labelledby="ts-grid-size">
              <button
                v-for="g in GRID_SIZES" :key="g.id" type="button" class="seg__opt" role="radio"
                :aria-checked="gridSize === g.id" :class="{ 'seg__opt--on': gridSize === g.id }"
                @click="gridSize = g.id"
              >{{ g.label }} <span class="seg__sub">{{ g.width }} × {{ g.height }}</span></button>
            </div>
          </div>
          <UiButton class="table-start__go" variant="primary" :icon="Grid3x3" :busy="busy === 'blank'" busy-label="Laying the grid…" data-testid="table-start-blank-go" @click="makeBlank">
            Create the grid
          </UiButton>
        </div>
      </div>

      <div v-if="choice === 'generated'" ref="options" class="table-start__options" data-testid="table-start-generated-options">
        <div class="table-start__row">
          <div class="table-start__field">
            <span id="ts-place" class="table-start__label">Place</span>
            <div class="seg seg--wrap" role="radiogroup" aria-labelledby="ts-place">
              <button
                v-for="p in GENERATED_PLACES" :key="p.id" type="button" class="seg__opt" role="radio"
                :aria-checked="place === p.id" :class="{ 'seg__opt--on': place === p.id }" :title="p.blurb"
                @click="place = p.id"
              >{{ p.label }}</button>
            </div>
          </div>
          <div class="table-start__field">
            <span id="ts-dsize" class="table-start__label">Size</span>
            <div class="seg" role="radiogroup" aria-labelledby="ts-dsize">
              <button
                v-for="s in GENERATED_SIZES" :key="s.id" type="button" class="seg__opt" role="radio"
                :aria-checked="dungeonSize === s.id" :class="{ 'seg__opt--on': dungeonSize === s.id }"
                @click="dungeonSize = s.id"
              >{{ s.label }}</button>
            </div>
          </div>
          <UiButton class="table-start__go" variant="primary" :icon="DoorOpen" :busy="busy === 'generated'" busy-label="Laying the dungeon…" data-testid="table-start-generated-go" @click="emit('generate', { place, size: dungeonSize })">
            Generate the dungeon
          </UiButton>
        </div>
        <p class="table-start__note">
          {{ GENERATED_PLACES.find(p => p.id === place)?.blurb }}. Players will see only what their characters see, so put the party in first — or press Reveal All on the toolbar to show them everything.
        </p>
      </div>

      <div class="table-start__more">
        <UiButton v-if="hasMaps" variant="quiet" :icon="MapIcon" :disabled="!!busy" data-testid="table-start-maps" @click="emit('open-maps')">
          Open a map you already have
        </UiButton>
        <RouterLink class="btn btn--ghost" to="/dm-tools/encounter-tracker" target="_blank" data-testid="table-start-tracker">
          <ListOrdered :size="16" :stroke-width="2" aria-hidden="true" />
          <span class="btn__label">No map needed? Run the fight on the Encounter Tracker</span>
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.table-start {
  height: 100%; overflow-y: auto;
  display: flex; align-items: center; justify-content: center;
  padding: var(--space-5) var(--space-4);
}
.table-start__inner { width: 100%; max-width: 860px; margin: auto; }
.table-start__title { margin: 0; font-family: var(--font-display); font-size: var(--text-2xl); font-weight: 600; color: var(--text-primary); text-align: center; }
.table-start__lead { margin: var(--space-2) 0 var(--space-4); text-align: center; color: var(--text-secondary); font-size: var(--text-base); }
.table-start__lead strong { color: var(--text-primary); font-weight: 600; }
.table-start__choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.table-start__options {
  margin-top: var(--space-3); padding: var(--space-3) var(--space-4);
  display: flex; flex-direction: column; gap: var(--space-3); align-items: stretch;
  background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  animation: table-start-in var(--motion-base) var(--ease-out);
}
@keyframes table-start-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.table-start__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3) var(--space-5); }
.table-start__go { margin-left: auto; }
.table-start__field { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.table-start__label { font-size: var(--text-sm); font-weight: 600; color: var(--text-secondary); }
.table-start__note { margin: 0; max-width: 62ch; font-size: var(--text-sm); line-height: 1.5; color: var(--text-secondary); }
.table-start__more { margin-top: var(--space-4); display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: center; }
/* A short laptop screen (the audit's 1280x554 has about 380 px for all of this): the heading gives way first. */
@media (max-height: 620px) and (min-width: 768px) {
  .table-start { padding-top: var(--space-3); padding-bottom: var(--space-3); }
  .table-start__title { font-size: var(--text-xl); }
  .table-start__lead { margin: 2px 0 var(--space-3); font-size: var(--text-sm); }
  .table-start__more { margin-top: var(--space-3); }
}

/* A small segmented choice: one of a few, all visible. */
.seg { display: inline-flex; border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; background: var(--bg-surface); }
.seg--wrap { flex-wrap: wrap; }
.seg__opt {
  min-height: 36px; padding: 0 var(--space-4);
  font-family: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  background: none; color: var(--text-secondary); border: none; border-right: 1px solid var(--border-primary);
  transition: background var(--motion-base), color var(--motion-base);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.seg__opt:last-child { border-right: none; }
.seg__opt:hover { background: var(--bg-hover); color: var(--text-primary); }
.seg__opt:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--accent-gold); }
.seg__opt--on, .seg__opt--on:hover { background: var(--accent-gold); color: var(--accent-ink); }
.seg__sub { font-weight: 400; opacity: 0.8; margin-left: 4px; }

@media (pointer: coarse) { .seg__opt { min-height: 44px; } }
@media (max-width: 767px) {
  .table-start { align-items: flex-start; padding: var(--space-4) var(--space-4); }
  .table-start__choices { grid-template-columns: 1fr; }
  .table-start__title { font-size: var(--text-xl); }
  .seg { display: flex; width: 100%; }
  .seg__opt { flex: 1 1 auto; padding: 0 var(--space-2); }
  .table-start__field { width: 100%; flex-direction: column; align-items: flex-start; }
  .table-start__go { margin-left: 0; width: 100%; min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .table-start__options { animation: none; }
  .seg__opt { transition: none; }
}
</style>
