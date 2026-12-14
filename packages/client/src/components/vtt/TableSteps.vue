<script setup lang="ts">
/**
 * Update 2 (W1-STEPS): the three steps of a new table, across the top of the DM's map until they are done or hidden —
 * Map → Creatures → Start a fight. Each step shows whether it is done; the next one is the gold button. It is the
 * answer to the most common thing people asked in the feedback channel ("how do I…", "where is…"): the order of work
 * is on the screen. Which step is next: utils/startFight.ts.
 */
import { computed } from 'vue';
import { Check, Map as MapIcon, Users, Swords, X } from 'lucide-vue-next';
import UiButton from '../ui/UiButton.vue';
import { creaturesHint, tableSteps, type TableStepsFacts } from '../../utils/startFight.js';

const props = defineProps<TableStepsFacts & { mapName?: string | null }>();
const emit = defineEmits<{ (e: 'maps'): void; (e: 'add'): void; (e: 'start'): void; (e: 'hide'): void }>();

const steps = computed(() => tableSteps(props));
const hint = computed(() => creaturesHint(props));
</script>

<template>
  <nav class="tsteps" aria-label="Setting up the table" data-testid="table-steps">
    <ol class="tsteps__list">
      <li class="tsteps__step" :class="{ 'tsteps__step--done': steps.done.map, 'tsteps__step--next': steps.next === 'map' }">
        <span class="tsteps__mark" aria-hidden="true"><Check v-if="steps.done.map" :size="14" :stroke-width="2.5" /><template v-else>1</template></span>
        <span class="tsteps__text">
          <span class="tsteps__name">Map</span>
          <span class="tsteps__sub">{{ steps.done.map ? (mapName || 'Loaded') : 'Pick one below' }}</span>
        </span>
        <UiButton v-if="steps.done.map" variant="quiet" size="sm" :icon="MapIcon" data-testid="tsteps-maps" @click="emit('maps')">Change</UiButton>
      </li>
      <li class="tsteps__step" :class="{ 'tsteps__step--done': steps.done.creatures, 'tsteps__step--next': steps.next === 'creatures' }">
        <span class="tsteps__mark" aria-hidden="true"><Check v-if="steps.done.creatures" :size="14" :stroke-width="2.5" /><template v-else>2</template></span>
        <span class="tsteps__text">
          <span class="tsteps__name">Creatures</span>
          <span class="tsteps__sub">{{ hint }}</span>
        </span>
        <UiButton
          :variant="steps.next === 'creatures' ? 'primary' : 'quiet'" size="sm" :icon="Users" :disabled="!steps.done.map"
          data-testid="tsteps-add" @click="emit('add')"
        >Add to the map</UiButton>
      </li>
      <li class="tsteps__step" :class="{ 'tsteps__step--done': steps.done.start, 'tsteps__step--next': steps.next === 'start' }">
        <span class="tsteps__mark" aria-hidden="true"><Check v-if="steps.done.start" :size="14" :stroke-width="2.5" /><template v-else>3</template></span>
        <span class="tsteps__text">
          <span class="tsteps__name">Fight</span>
          <span class="tsteps__sub">{{ steps.done.start ? 'Running' : 'The table can run the rules' }}</span>
        </span>
        <UiButton
          v-if="!steps.done.start" :variant="steps.next === 'start' ? 'primary' : 'quiet'" size="sm" :icon="Swords" :disabled="!steps.done.map"
          data-testid="tsteps-start" @click="emit('start')"
        >Start a fight</UiButton>
      </li>
    </ol>
    <button type="button" class="tsteps__hide" title="Hide these steps on this table" aria-label="Hide these steps on this table" data-testid="tsteps-hide" @click="emit('hide')">
      <X :size="16" :stroke-width="2" aria-hidden="true" />
    </button>
  </nav>
</template>

<style scoped>
.tsteps {
  flex: none; display: flex; align-items: stretch; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary); border-bottom: 1px solid var(--border-primary);
}
.tsteps__list { flex: 1; min-width: 0; list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
.tsteps__step { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
.tsteps__mark {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; border-radius: 50%;
  font-size: var(--text-xs); font-weight: 700;
  background: var(--bg-active); color: var(--text-secondary); border: 1px solid var(--border-primary);
}
.tsteps__step--next .tsteps__mark { border-color: var(--accent-gold); color: var(--accent-gold); }
.tsteps__step--done .tsteps__mark { background: var(--accent-green); border-color: var(--accent-green); color: #111; }
.tsteps__text { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
.tsteps__name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.tsteps__sub { font-size: var(--text-xs); color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 32ch; }
.tsteps__hide {
  flex: none; align-self: center; display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; border-radius: var(--border-radius);
  background: none; border: none; color: var(--text-muted); cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.tsteps__hide:hover { background: var(--bg-hover); color: var(--text-primary); }
.tsteps__hide:focus-visible { outline: none; box-shadow: var(--focus-ring); }
@media (pointer: coarse) { .tsteps__hide { width: 44px; height: 44px; } }
/* A phone has room for one line above the map: the step that is next, and nothing else. */
@media (max-width: 767px) {
  .tsteps { padding: var(--space-1) var(--space-2); }
  .tsteps__list { flex-direction: column; gap: var(--space-2); }
  .tsteps__step { justify-content: space-between; }
  .tsteps__step:not(.tsteps__step--next) { display: none; }
  .tsteps__text { flex: 1; }
  .tsteps__sub { max-width: none; white-space: normal; }
  .tsteps__hide { align-self: center; }
}
</style>
