<script setup lang="ts">
import { ref, watch } from 'vue';

const emit = defineEmits<{
  configChange: [config: {
    minScale: number;
    maxScale: number;
    density: number;
    minSpacing: number;
    randomRotation: boolean;
    randomFlip: boolean;
  }];
}>();

const minScale       = ref(0.5);
const maxScale       = ref(1.5);
const density        = ref(2);
const minSpacing     = ref(16);
const randomRotation = ref(true);
const randomFlip     = ref(true);

watch(
  [minScale, maxScale, density, minSpacing, randomRotation, randomFlip],
  () => {
    emit('configChange', {
      minScale:       minScale.value,
      maxScale:       maxScale.value,
      density:        density.value,
      minSpacing:     minSpacing.value,
      randomRotation: randomRotation.value,
      randomFlip:     randomFlip.value,
    });
  },
);
</script>

<template>
  <div class="scatter-panel">
    <h4 class="panel-header">Scatter Settings</h4>

    <div class="setting">
      <label class="setting-label">Scale Range</label>
      <div class="range-row">
        <input v-model.number="minScale" type="number" min="0.1" max="5" step="0.1" class="num-input" />
        <span class="sep">–</span>
        <input v-model.number="maxScale" type="number" min="0.1" max="5" step="0.1" class="num-input" />
        <span class="unit">×</span>
      </div>
    </div>

    <div class="setting">
      <label class="setting-label">Density <span class="val">{{ density }}</span></label>
      <input v-model.number="density" type="range" min="1" max="10" step="1" class="slider" />
    </div>

    <div class="setting">
      <label class="setting-label">Min Spacing <span class="val">{{ minSpacing }}px</span></label>
      <input v-model.number="minSpacing" type="range" min="4" max="64" step="4" class="slider" />
    </div>

    <div class="setting checkbox">
      <label>
        <input v-model="randomRotation" type="checkbox" />
        <span>Random Rotation</span>
      </label>
    </div>

    <div class="setting checkbox">
      <label>
        <input v-model="randomFlip" type="checkbox" />
        <span>Random Flip</span>
      </label>
    </div>

    <p class="hint">Select assets in the Object Browser, then click and drag to scatter.</p>
  </div>
</template>

<style scoped>
.scatter-panel {
  padding: 8px 10px;
  font-size: var(--text-xs);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.panel-header {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted, #666);
  margin: 0 0 4px;
}

.setting { display: flex; flex-direction: column; gap: 3px; }

.setting-label {
  font-size: var(--text-2xs);
  color: var(--text-muted, #aaa);
  display: flex;
  align-items: center;
  gap: 6px;
}

.val {
  color: var(--text-secondary, #ccc);
  font-weight: 600;
}

.range-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.num-input {
  width: 54px;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  padding: 3px 5px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
}

.sep, .unit {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
}

.slider { width: 100%; }

.checkbox label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: var(--text-secondary, #ccc);
  font-size: var(--text-xs);
}

.hint {
  font-size: var(--text-3xs);
  color: var(--text-muted, #555);
  font-style: italic;
  line-height: 1.5;
  margin: 4px 0 0;
}
</style>
