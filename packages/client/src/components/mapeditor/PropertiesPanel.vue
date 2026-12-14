<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { WEATHER_TYPE_LABELS, propAnimationFor } from '../../engine/weather/WeatherSystem.js';

const store = useMapEditorStore();

const selectedObject = computed(() => {
  if (store.selectedObjectIds.length !== 1) return null;
  return store.objects.find(o => o.id === store.selectedObjectIds[0]) ?? null;
});

const multipleSelected = computed(() => store.selectedObjectIds.length > 1);

// ── Interactions authoring ─────────────────────────────────────
const containerText = computed({
  get: () => (selectedObject.value?.containerItems ?? []).map(i => i.name).join('\n'),
  set: (text: string) => {
    const items = text.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
    update('containerItems', items.length > 0 ? items : undefined);
  },
});

const myMaps = ref<Array<{ id: string; name: string }>>([]);
onMounted(async () => {
  try {
    const { listEditorMaps } = await import('../../api/editorMaps.js');
    myMaps.value = (await listEditorMaps()).map(m => ({ id: m.id, name: m.name ?? 'Untitled' }));
  } catch { /* signed out — transitions unavailable */ }
});

const doorOptions = computed(() => store.doors.map((d, i) => ({
  id: d.id,
  label: 'Door ' + (i + 1) + ' (' + d.type + ', ' + d.state + ')',
})));

function update(field: string, value: unknown): void {
  if (!selectedObject.value) return;
  store.pushUndo();
  store.updateObject(selectedObject.value.id, { [field]: value });
}

function toggleFlipX(): void {
  if (!selectedObject.value) return;
  update('flipX', !selectedObject.value.flipX);
}

function toggleFlipY(): void {
  if (!selectedObject.value) return;
  update('flipY', !selectedObject.value.flipY);
}

function toggleLock(): void {
  if (!selectedObject.value) return;
  update('locked', !selectedObject.value.locked);
}

function tintToHex(tint: number): string {
  return '#' + tint.toString(16).padStart(6, '0');
}

function hexToTint(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

function toDeg(rad: number): number {
  return Math.round((rad * 180) / Math.PI);
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** "stone_coffin_example.webp" → "Stone Coffin Example" */
const assetTitle = computed(() => {
  const em = selectedObject.value?.emitter;
  if (em) return `${WEATHER_TYPE_LABELS[em.type] ?? em.type} (ambient effect)`;
  const file = selectedObject.value?.assetPath.split('/').pop() ?? '';
  return file
    .replace(/\.(webp|png|jpg|jpeg|svg)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
});

// ── Ambient-effect region controls ─────────────────────────────
const emitter = computed(() => selectedObject.value?.emitter ?? null);
function updateEmitter(field: string, value: number): void {
  if (!selectedObject.value?.emitter) return;
  store.pushUndo();
  store.updateObject(selectedObject.value.id, {
    emitter: { ...selectedObject.value.emitter, [field]: value },
  });
}
function updateEmitterLayer(value: string): void {
  if (!selectedObject.value?.emitter) return;
  store.pushUndo();
  store.updateObject(selectedObject.value.id, {
    emitter: { ...selectedObject.value.emitter, layer: value as 'above' | 'belowTokens' | 'belowObjects' },
  });
}
/** Wind matters for directional effects; fog/dust just drift. */
const windRelevant = computed(() =>
  emitter.value != null && !['fireflies', 'lightning', 'dust'].includes(emitter.value.type));

/** Placed SFX art that CAN animate (fire flipbooks, portals, wards). */
const animatableProp = computed(() =>
  !!selectedObject.value && !selectedObject.value.emitter
  && propAnimationFor(selectedObject.value.assetPath) !== null);
function toggleAnimated(): void {
  if (!selectedObject.value) return;
  update('animated', selectedObject.value.animated === true ? false : true);
}
</script>

<template>
  <div class="properties-panel">
    <div class="panel-header">Properties</div>

    <div v-if="!selectedObject && !multipleSelected" class="empty-state">
      Select an object to view properties
    </div>

    <div v-else-if="multipleSelected" class="empty-state">
      {{ store.selectedObjectIds.length }} objects selected
    </div>

    <div v-else-if="selectedObject" class="prop-fields">
      <!-- Asset name (read-only) -->
      <div class="prop-group">
        <label class="prop-label">Asset</label>
        <div class="prop-value readonly" :title="selectedObject.assetPath">{{ assetTitle }}</div>
      </div>

      <!-- Ambient-effect emitter controls -->
      <template v-if="emitter">
        <div class="prop-group">
          <label class="prop-label">Density</label>
          <div class="prop-row">
            <input
              type="range" min="0.05" max="1" step="0.05"
              :value="emitter.density"
              class="prop-slider"
              @input="updateEmitter('density', Number(($event.target as HTMLInputElement).value))"
            />
            <span class="prop-unit">{{ Math.round(emitter.density * 100) }}%</span>
          </div>
        </div>
        <div class="prop-group">
          <label class="prop-label">Particle size</label>
          <div class="prop-row">
            <input
              type="range" min="0.3" max="3" step="0.1"
              :value="emitter.particleScale"
              class="prop-slider"
              @input="updateEmitter('particleScale', Number(($event.target as HTMLInputElement).value))"
            />
            <span class="prop-unit">×{{ emitter.particleScale.toFixed(1) }}</span>
          </div>
        </div>
        <div v-if="windRelevant" class="prop-group">
          <label class="prop-label">{{ emitter.type === 'birds' ? 'Flight direction' : 'Wind' }}</label>
          <div class="prop-row">
            <input
              type="range" min="0" max="360" step="5"
              :value="emitter.windDeg"
              class="prop-slider"
              @input="updateEmitter('windDeg', Number(($event.target as HTMLInputElement).value))"
            />
            <span class="prop-unit">{{ emitter.windDeg }}°</span>
          </div>
        </div>
        <div class="prop-group">
          <label class="prop-label">Effect color</label>
          <div class="prop-row">
            <input
              type="color"
              :value="tintToHex(emitter.color)"
              class="color-input"
              @input="updateEmitter('color', hexToTint(($event.target as HTMLInputElement).value))"
            />
          </div>
        </div>
        <div class="prop-group">
          <label class="prop-label">Depth</label>
          <select
            class="prop-input"
            :value="emitter.layer ?? 'above'"
            title="Where the particles render: in front of everything, under the minis (hidden by fog of war), or under placed props for ground-hugging mist"
            @change="updateEmitterLayer(($event.target as HTMLSelectElement).value)"
          >
            <option value="above">In front of tokens</option>
            <option value="belowTokens">Behind tokens</option>
            <option value="belowObjects">Behind objects</option>
          </select>
        </div>
      </template>

      <!-- Animated prop toggle (fire flipbooks, portals, wards) -->
      <div v-if="animatableProp" class="prop-group">
        <label class="prop-label">Animation</label>
        <div class="prop-row">
          <button
            class="toggle-btn wide"
            :class="{ active: selectedObject.animated === true }"
            title="This art ships animation (flame frames / portal spin / ward pulse). Existing maps stay still unless you turn it on."
            @click="toggleAnimated"
          >{{ selectedObject.animated === true ? 'Animated' : 'Static' }}</button>
        </div>
      </div>

      <!-- Position -->
      <div class="prop-row">
        <div class="prop-group half">
          <label class="prop-label">X</label>
          <input
            type="number"
            :value="Math.round(selectedObject.x)"
            class="prop-input"
            @change="update('x', Number(($event.target as HTMLInputElement).value))"
          />
        </div>
        <div class="prop-group half">
          <label class="prop-label">Y</label>
          <input
            type="number"
            :value="Math.round(selectedObject.y)"
            class="prop-input"
            @change="update('y', Number(($event.target as HTMLInputElement).value))"
          />
        </div>
      </div>

      <!-- Size -->
      <div class="prop-row">
        <div class="prop-group half">
          <label class="prop-label">W</label>
          <input
            type="number"
            :value="Math.round(selectedObject.width)"
            min="8"
            class="prop-input"
            @change="update('width', Math.max(8, Number(($event.target as HTMLInputElement).value)))"
          />
        </div>
        <div class="prop-group half">
          <label class="prop-label">H</label>
          <input
            type="number"
            :value="Math.round(selectedObject.height)"
            min="8"
            class="prop-input"
            @change="update('height', Math.max(8, Number(($event.target as HTMLInputElement).value)))"
          />
        </div>
      </div>

      <!-- Rotation -->
      <div class="prop-group">
        <label class="prop-label">Rotation</label>
        <div class="prop-row">
          <input
            type="number"
            :value="toDeg(selectedObject.rotation)"
            step="15"
            class="prop-input"
            @change="update('rotation', toRad(Number(($event.target as HTMLInputElement).value)))"
          />
          <span class="prop-unit">°</span>
        </div>
      </div>

      <!-- Flip -->
      <div class="prop-group">
        <label class="prop-label">Flip</label>
        <div class="prop-row">
          <button
            class="toggle-btn"
            :class="{ active: selectedObject.flipX }"
            title="Flip Horizontal"
            @click="toggleFlipX"
          >H</button>
          <button
            class="toggle-btn"
            :class="{ active: selectedObject.flipY }"
            title="Flip Vertical"
            @click="toggleFlipY"
          >V</button>
        </div>
      </div>

      <!-- Tint -->
      <div class="prop-group">
        <label class="prop-label">Tint</label>
        <div class="prop-row">
          <input
            type="color"
            :value="tintToHex(selectedObject.tint)"
            class="color-input"
            @input="update('tint', hexToTint(($event.target as HTMLInputElement).value))"
          />
          <button
            v-if="selectedObject.tint !== 0xffffff"
            class="reset-btn"
            title="Reset tint"
            @click="update('tint', 0xffffff)"
          >Reset</button>
        </div>
      </div>

      <!-- Opacity -->
      <div class="prop-group">
        <label class="prop-label">Opacity</label>
        <div class="prop-row">
          <input
            type="range"
            :value="selectedObject.opacity"
            min="0" max="1" step="0.05"
            class="range-input"
            @input="update('opacity', Number(($event.target as HTMLInputElement).value))"
          />
          <span class="prop-unit">{{ Math.round(selectedObject.opacity * 100) }}%</span>
        </div>
      </div>

      <!-- Interactions (executed in the VTT) -->
      <div class="prop-group">
        <label class="prop-label">Container items <span class="prop-hint">(one per line — players loot on click)</span></label>
        <textarea
          class="prop-textarea"
          rows="3"
          placeholder="50 gp&#10;Potion of Healing&#10;Rusted key"
          :value="containerText"
          @change="containerText = ($event.target as HTMLTextAreaElement).value"
        />
      </div>
      <div class="prop-group">
        <label class="prop-label">Read-aloud text <span class="prop-hint">(DM click reveals to the table)</span></label>
        <textarea
          class="prop-textarea"
          rows="3"
          placeholder="The air grows cold as you enter…"
          :value="selectedObject.readAloud ?? ''"
          @change="update('readAloud', ($event.target as HTMLTextAreaElement).value || undefined)"
        />
      </div>
      <div class="prop-group">
        <label class="prop-label">Lever → door <span class="prop-hint">(click toggles it)</span></label>
        <select
          class="prop-select"
          :value="selectedObject.linkedDoorId ?? ''"
          @change="update('linkedDoorId', ($event.target as HTMLSelectElement).value || undefined)"
        >
          <option value="">None</option>
          <option v-for="d in doorOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
      <div class="prop-group">
        <label class="prop-label">Transition → map <span class="prop-hint">(DM click loads it)</span></label>
        <select
          class="prop-select"
          :value="selectedObject.transitionMapId ?? ''"
          @change="update('transitionMapId', ($event.target as HTMLSelectElement).value || undefined)"
        >
          <option value="">None</option>
          <option v-for="m in myMaps" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
      </div>

      <!-- Lock -->
      <div class="prop-group">
        <label class="prop-label">Lock</label>
        <button
          class="toggle-btn wide"
          :class="{ active: selectedObject.locked }"
          @click="toggleLock"
        >
          {{ selectedObject.locked ? 'Locked' : 'Unlocked' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.prop-hint { font-weight: 400; font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); text-transform: none; }
.prop-textarea, .prop-select {
  width: 100%;
  background: var(--bg-primary, #111);
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e6e1);
  font-size: var(--text-xs);
  padding: 4px 6px;
  font-family: inherit;
}
.prop-textarea:focus, .prop-select:focus { border-color: var(--accent, #c4a35a); outline: none; }

.properties-panel {
  font-size: var(--text-sm);
  /* Share the right sidebar with the layer tree: cap height and scroll
     internally instead of starving the tree to zero. */
  flex: 0 0 auto;
  max-height: 58%;
  overflow-y: auto;
}

.panel-header {
  padding: 8px 12px;
  font-weight: 600;
  font-size: var(--text-2xs);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted, #666);
  border-bottom: 1px solid var(--border-color, #2a2d35);
}

.empty-state {
  padding: 16px 12px;
  color: var(--text-muted, #666);
  font-size: var(--text-xs);
  text-align: center;
}

.prop-fields {
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.prop-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.prop-group.half { flex: 1; }

.prop-label {
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--text-muted, #666);
  text-transform: uppercase;
  letter-spacing: 0.3px;
}

.prop-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.prop-input {
  width: 100%;
  padding: 4px 6px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
  box-sizing: border-box;
}

.prop-unit {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  white-space: nowrap;
}

.prop-value.readonly {
  font-size: var(--text-2xs);
  color: var(--text-muted, #aaa);
  word-break: break-all;
}

.toggle-btn {
  padding: 4px 10px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  font-size: var(--text-xs);
  transition: all 0.12s;
}
.toggle-btn:hover { background: var(--bg-hover, #252830); }
.toggle-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}
.toggle-btn.wide { width: 100%; }

.color-input {
  width: 36px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  background: none;
}

.range-input { flex: 1; }
.prop-slider { flex: 1; min-width: 0; accent-color: var(--accent, #7b5ea7); }

.reset-btn {
  padding: 2px 8px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-muted, #666);
  cursor: pointer;
  font-size: var(--text-2xs);
}
.reset-btn:hover { color: var(--text-primary, #e8e8e8); }
</style>
