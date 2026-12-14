<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLiveState } from '../../composables/useLiveState.js';

const emit = defineEmits<{ (e: 'close'): void }>();

const live = useLiveState();
const state = computed(() => live.liveState.value);

// Diseases don't clear on a rest — the rest is WHEN the Endurance check
// happens (DMG p.49). The player rolls at the table and picks the outcome;
// stage changes apply together with the rest on confirm.
const activeDiseases = computed(() => (state.value?.diseases ?? []).filter(d => d.stage > 0));
const diseaseOutcomes = ref<Record<string, -1 | 0 | 1>>({});

function setOutcome(id: string, delta: -1 | 0 | 1): void {
  diseaseOutcomes.value = { ...diseaseOutcomes.value, [id]: delta };
}

async function doExtendedRest() {
  for (const d of activeDiseases.value) {
    const delta = diseaseOutcomes.value[d.id] ?? 0;
    if (delta !== 0) await live.setDiseaseStage(d.id, d.stage + delta);
  }
  await live.extendedRest();
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay" @click.self="emit('close')">
      <div class="modal">
        <div class="modal-header">
          <h3>Extended Rest</h3>
          <button class="modal-close" @click="emit('close')">×</button>
        </div>
        <div class="modal-body" v-if="state">
          <p class="modal-desc">Take an extended rest. This resets everything.</p>

          <div class="er-summary">
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>HP restored to <strong>{{ state.maxHp }}</strong></span>
            </div>
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>All surges restored ({{ state.maxSurges }} total)</span>
            </div>
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>All encounter &amp; daily powers reset</span>
            </div>
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>All item daily powers reset</span>
            </div>
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>Action points reset to 1</span>
            </div>
            <div class="er-item er-item--good">
              <span class="er-icon">✓</span>
              <span>All conditions cleared</span>
            </div>
            <div class="er-item er-item--neutral">
              <span class="er-icon">·</span>
              <span>Temporary HP removed</span>
            </div>
            <div class="er-item er-item--neutral">
              <span class="er-icon">·</span>
              <span>Ongoing damage cleared</span>
            </div>
          </div>

          <!-- Disease progression (DMG p.49): Endurance check at the end of
               each extended rest — the player rolls and picks the outcome. -->
          <div v-if="activeDiseases.length" class="er-diseases">
            <div class="er-disease-title">Diseases — make an Endurance check for each:</div>
            <div v-for="d in activeDiseases" :key="d.id" class="er-disease">
              <div class="er-disease-head">
                <span class="er-disease-name">{{ d.name }}</span>
                <span class="er-disease-stage">stage {{ d.stage }}/{{ d.maxStage }}</span>
              </div>
              <div v-if="d.checkText" class="er-disease-check">{{ d.checkText }}</div>
              <div class="er-disease-buttons">
                <button
                  class="er-outcome er-outcome--improve"
                  :class="{ active: (diseaseOutcomes[d.id] ?? 0) === -1 }"
                  @click="setOutcome(d.id, -1)"
                >{{ d.stage === 1 ? 'Improve — cured' : 'Improve (−1)' }}</button>
                <button
                  class="er-outcome"
                  :class="{ active: (diseaseOutcomes[d.id] ?? 0) === 0 }"
                  @click="setOutcome(d.id, 0)"
                >No change</button>
                <button
                  class="er-outcome er-outcome--worsen"
                  :class="{ active: (diseaseOutcomes[d.id] ?? 0) === 1 }"
                  :disabled="d.stage >= d.maxStage"
                  @click="setOutcome(d.id, 1)"
                >Worsen (+1)</button>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="modal-btn modal-btn--cancel" @click="emit('close')">Cancel</button>
          <button class="modal-btn modal-btn--confirm" @click="doExtendedRest">Take Extended Rest</button>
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
.modal-body { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); max-height: 75vh; overflow-y: auto; }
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
.modal-btn--confirm { border-color: var(--accent-purple); color: var(--accent-purple); background: transparent; }
.modal-btn--confirm:hover { background: rgba(155,109,217,0.12); }

.er-summary { display: flex; flex-direction: column; gap: var(--space-2); }
.er-item { display: flex; align-items: flex-start; gap: var(--space-2); font-size: var(--text-sm); }
.er-icon { font-size: var(--text-sm); width: 16px; text-align: center; flex-shrink: 0; margin-top: 1px; }
.er-item--good .er-icon { color: var(--power-at-will); }
.er-item--neutral .er-icon { color: var(--text-muted); }

.er-diseases {
  display: flex; flex-direction: column; gap: var(--space-2);
  border-top: 1px solid var(--border-subtle); padding-top: var(--space-3);
}
.er-disease-title { font-size: var(--text-sm); font-weight: 600; color: var(--accent-gold); }
.er-disease {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px; border: 1px solid var(--border-subtle); border-radius: var(--border-radius);
}
.er-disease-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2); }
.er-disease-name { font-size: var(--text-sm); font-weight: 600; }
.er-disease-stage { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }
.er-disease-check { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.4; }
.er-disease-buttons { display: flex; gap: 6px; flex-wrap: wrap; }
.er-outcome {
  flex: 1; min-width: 0; padding: 4px 6px; border-radius: var(--border-radius);
  border: 1px solid var(--border-primary); background: transparent;
  color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
  white-space: nowrap;
}
.er-outcome:hover:not(:disabled) { background: var(--bg-hover); }
.er-outcome:disabled { opacity: 0.35; cursor: default; }
.er-outcome.active { border-color: var(--accent-purple); color: var(--accent-purple); background: rgba(155,109,217,0.10); }
.er-outcome--improve.active { border-color: var(--power-at-will); color: var(--power-at-will); background: rgba(80,160,80,0.10); }
.er-outcome--worsen.active { border-color: var(--power-encounter); color: var(--power-encounter); background: rgba(200,60,60,0.10); }
</style>
