<script setup lang="ts">
import { ref, computed } from 'vue';
import { useLiveState } from '../../composables/useLiveState.js';

/** Encounter-recharge power ids from the sheet page's hydrated power groups
 *  (chosen + feature-granted + encounter-recharge utilities). Previously read
 *  from the V2 builder store, which was empty on V3-loaded sheets — used
 *  encounter powers silently never reset on a short rest. */
const props = defineProps<{ encounterPowerIds?: string[] }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const live = useLiveState();
const surgesSpent = ref(0);

const state = computed(() => live.liveState.value);
const surgesRemaining = computed(() => live.surgesRemaining.value);
const surgeValue = computed(() => live.surgeValue.value);
const healAmount = computed(() => surgesSpent.value * surgeValue.value);
const newHp = computed(() => {
  if (!state.value) return 0;
  return Math.min(state.value.maxHp, state.value.currentHp + healAmount.value);
});

// Encounter powers to reset: used powers that recharge on a short rest.
const encounterPowerIds = computed(() => {
  if (!state.value) return [];
  const encounter = new Set(props.encounterPowerIds ?? []);
  // 0.8.351: a card with uses left but some spent (`powerUsesSpent`) resets too.
  const touched = new Set([...Object.keys(state.value.powersUsed), ...Object.keys(state.value.powerUsesSpent ?? {})]);
  return [...touched].filter(id => encounter.has(id));
});

async function doShortRest() {
  await live.shortRest(surgesSpent.value);
  if (encounterPowerIds.value.length > 0) {
    await live.clearEncounterPowers(encounterPowerIds.value);
  }
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay" @click.self="emit('close')">
      <div class="modal">
        <div class="modal-header">
          <h3>Short Rest</h3>
          <button class="modal-close" @click="emit('close')">×</button>
        </div>
        <div class="modal-body" v-if="state">
          <p class="modal-desc">Spend healing surges to recover HP. Encounter powers reset.</p>

          <div class="sr-stats">
            <div class="sr-stat">
              <span class="sr-stat-label">Current HP</span>
              <span class="sr-stat-value">{{ state.currentHp }} / {{ state.maxHp }}</span>
            </div>
            <div class="sr-stat">
              <span class="sr-stat-label">Surge Value</span>
              <span class="sr-stat-value">{{ surgeValue }}</span>
            </div>
            <div class="sr-stat">
              <span class="sr-stat-label">Surges Left</span>
              <span class="sr-stat-value">{{ surgesRemaining }}</span>
            </div>
          </div>

          <div class="sr-surge-picker">
            <label class="sr-label">Surges to spend:</label>
            <div class="sr-stepper">
              <button class="sr-step-btn" @click="surgesSpent = Math.max(0, surgesSpent - 1)">−</button>
              <span class="sr-surge-count">{{ surgesSpent }}</span>
              <button class="sr-step-btn" @click="surgesSpent = Math.min(surgesRemaining, surgesSpent + 1)">+</button>
            </div>
          </div>

          <div class="sr-preview">
            <span>New HP: <strong>{{ newHp }}</strong></span>
            <span v-if="encounterPowerIds.length > 0" class="sr-reset-note">
              {{ encounterPowerIds.length }} encounter power(s) will reset
            </span>
          </div>
        </div>
        <div class="modal-footer">
          <button class="modal-btn modal-btn--cancel" @click="emit('close')">Cancel</button>
          <button class="modal-btn modal-btn--confirm" @click="doShortRest">Take Short Rest</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  z-index: 1000; display: flex; align-items: center; justify-content: center;
}
.modal {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); width: 360px; max-width: 95vw;
  display: flex; flex-direction: column;
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-subtle);
}
.modal-header h3 { margin: 0; font-size: var(--text-base); }
.modal-close { background: none; border: none; font-size: var(--text-xl); color: var(--text-muted); cursor: pointer; }
.modal-body { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.modal-desc { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; }
.modal-footer {
  display: flex; gap: var(--space-2); justify-content: flex-end;
  padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border-subtle);
}
.modal-btn {
  padding: 6px 16px; border-radius: var(--border-radius); font-size: var(--text-sm); font-weight: 600;
  cursor: pointer; border: 1px solid;
}
.modal-btn--cancel { border-color: var(--border-primary); color: var(--text-secondary); background: transparent; }
.modal-btn--cancel:hover { background: var(--bg-hover); }
.modal-btn--confirm { border-color: var(--power-at-will); color: var(--power-at-will); background: transparent; }
.modal-btn--confirm:hover { background: rgba(91,189,114,0.12); }

.sr-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-2); }
.sr-stat { text-align: center; background: var(--bg-primary); border-radius: var(--border-radius); padding: var(--space-2); }
.sr-stat-label { display: block; font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; }
.sr-stat-value { display: block; font-size: var(--text-base); font-weight: 700; }

.sr-surge-picker { display: flex; align-items: center; gap: var(--space-3); }
.sr-label { font-size: var(--text-sm); color: var(--text-secondary); }
.sr-stepper { display: flex; align-items: center; gap: var(--space-2); }
.sr-step-btn {
  width: 28px; height: 28px; border-radius: 50%; font-size: var(--text-lg); font-weight: 700;
  border: 1px solid var(--border-primary); color: var(--text-primary);
  background: var(--bg-primary); cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.sr-step-btn:hover { background: var(--bg-hover); }
.sr-surge-count { font-size: var(--text-lg); font-weight: 700; min-width: 24px; text-align: center; }

.sr-preview {
  display: flex; justify-content: space-between; align-items: center;
  font-size: var(--text-sm); color: var(--text-secondary);
}
.sr-reset-note { font-size: var(--text-xs); color: var(--power-encounter); }
</style>
