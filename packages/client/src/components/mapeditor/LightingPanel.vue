<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { OBJECT_CATEGORY_FILES } from '../../data/assetFiles.js';
import { ASSET_BASE } from '../../data/assetManifest.js';
import { artPackInstalled } from '../../data/artPack.js';
import NoArtPackNote from './NoArtPackNote.vue';

const store = useMapEditorStore();

// ── Helpers: hex color ↔ number ───────────────────────────────────────────────

function numToHex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

function hexToNum(s: string): number {
  return parseInt(s.replace('#', ''), 16);
}

// ── Ambient ──────────────────────────────────────────────────────────────────

const ambientHex = computed({
  get: () => numToHex(store.ambientColor),
  set: (v: string) => { store.ambientColor = hexToNum(v); },
});

const ambientIntensity = computed({
  get: () => store.ambientIntensity,
  set: (v: number) => { store.ambientIntensity = v; },
});

// ── Selected light ────────────────────────────────────────────────────────────

const selectedLight = computed(() =>
  store.lights.find(l => l.id === store.selectedLightId) ?? null,
);

const lightHex = computed({
  get: () => (selectedLight.value ? numToHex(selectedLight.value.color) : '#ffcc55'),
  set: (v: string) => {
    if (selectedLight.value) store.updateLight(selectedLight.value.id, { color: hexToNum(v) });
  },
});

const lightRadius = computed({
  get: () => selectedLight.value?.radius ?? 6,
  set: (v: number) => {
    if (selectedLight.value) store.updateLight(selectedLight.value.id, { radius: v });
  },
});

const lightIntensity = computed({
  get: () => selectedLight.value?.intensity ?? 0.8,
  set: (v: number) => {
    if (selectedLight.value) store.updateLight(selectedLight.value.id, { intensity: v });
  },
});

const lightAnimation = computed({
  get: () => selectedLight.value?.animation ?? 'none',
  set: (v: 'none' | 'flicker' | 'pulse') => {
    if (selectedLight.value) store.updateLight(selectedLight.value.id, { animation: v });
  },
});

// ── Presets ───────────────────────────────────────────────────────────────────

const PRESETS = [
  { name: 'Torch',     color: 0xff9933, intensity: 0.7, radius: 6,  animation: 'flicker' as const },
  { name: 'Campfire',  color: 0xff6600, intensity: 0.8, radius: 8,  animation: 'flicker' as const },
  { name: 'Magical',   color: 0x6699ff, intensity: 0.6, radius: 10, animation: 'pulse'   as const },
  { name: 'Moonlight', color: 0xaabbdd, intensity: 0.3, radius: 12, animation: 'none'    as const },
  { name: 'Sunlight',  color: 0xffffee, intensity: 1.0, radius: 20, animation: 'none'    as const },
  { name: 'Dim',       color: 0x996633, intensity: 0.3, radius: 4,  animation: 'none'    as const },
] as const;

function selectPreset(preset: typeof PRESETS[number]): void {
  // Toggle: clicking the active preset deselects it
  if (store.activeLightPreset?.color === preset.color && store.activeLightPreset?.radius === preset.radius) {
    store.activeLightPreset = null;
  } else {
    store.activeLightPreset = {
      color: preset.color,
      intensity: preset.intensity,
      radius: preset.radius,
      animation: preset.animation,
    };
  }

  // Also apply to currently selected light (if any) for quick editing
  if (selectedLight.value) {
    store.updateLight(selectedLight.value.id, {
      color: preset.color,
      intensity: preset.intensity,
      radius: preset.radius,
      animation: preset.animation,
    });
  }
}

function isPresetActive(preset: typeof PRESETS[number]): boolean {
  const p = store.activeLightPreset;
  return !!p && p.color === preset.color && p.radius === preset.radius;
}

// ── Light fixture picker ─────────────────────────────────────────────────────

const showFixtures = ref(false);
const fixtureAssets = computed(() => OBJECT_CATEGORY_FILES['lighting']?.files ?? []);

function fixtureUrl(filename: string): string {
  return `${ASSET_BASE}/objects/lighting/${filename}`;
}

function selectFixture(filename: string): void {
  store.activeLightStyle = store.activeLightStyle === filename ? null : filename;
}

function fixtureLabel(filename: string): string {
  return filename.replace('.webp', '').split('_').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
}
</script>

<template>
  <div class="lighting-panel">
    <!-- ── Ambient ──────────────────────────────────────────────────────────── -->
    <div class="panel-section">
      <div class="section-title">Ambient Light</div>

      <div class="field-row">
        <label class="field-label">Color</label>
        <input type="color" :value="ambientHex" @input="ambientHex = ($event.target as HTMLInputElement).value" class="color-input" />
      </div>

      <div class="field-row">
        <label class="field-label">
          Intensity
          <span class="field-val">{{ Math.round(ambientIntensity * 100) }}%</span>
        </label>
        <input
          type="range" min="0" max="1" step="0.05"
          :value="ambientIntensity"
          @input="ambientIntensity = Number(($event.target as HTMLInputElement).value)"
          class="range-input"
        />
      </div>

      <div class="ambient-guide">
        <span v-if="ambientIntensity < 0.1">Deep dungeon</span>
        <span v-else-if="ambientIntensity < 0.25">Dim cavern</span>
        <span v-else-if="ambientIntensity < 0.45">Night scene</span>
        <span v-else-if="ambientIntensity < 0.65">Twilight</span>
        <span v-else-if="ambientIntensity < 0.9">Overcast</span>
        <span v-else>Full daylight</span>
      </div>
    </div>

    <!-- ── Selected light ─────────────────────────────────────────────────── -->
    <div class="panel-section">
      <div class="section-title">Selected Light</div>

      <div v-if="!selectedLight" class="empty-hint">
        Click a light on the canvas to select it, or click an empty cell to place one.
      </div>

      <template v-else>
        <div class="field-row">
          <label class="field-label">Color</label>
          <input type="color" :value="lightHex" @input="lightHex = ($event.target as HTMLInputElement).value" class="color-input" />
        </div>

        <div class="field-row">
          <label class="field-label">
            Radius
            <span class="field-val">{{ lightRadius }} cells</span>
          </label>
          <input
            type="range" min="1" max="20" step="1"
            :value="lightRadius"
            @input="lightRadius = Number(($event.target as HTMLInputElement).value)"
            class="range-input"
          />
        </div>

        <div class="field-row">
          <label class="field-label">
            Intensity
            <span class="field-val">{{ Math.round(lightIntensity * 100) }}%</span>
          </label>
          <input
            type="range" min="0" max="1" step="0.05"
            :value="lightIntensity"
            @input="lightIntensity = Number(($event.target as HTMLInputElement).value)"
            class="range-input"
          />
        </div>

        <div class="field-row">
          <label class="field-label">Animation</label>
          <select :value="lightAnimation" @change="lightAnimation = ($event.target as HTMLSelectElement).value as 'none' | 'flicker' | 'pulse'" class="select-input">
            <option value="none">None</option>
            <option value="flicker">Flicker</option>
            <option value="pulse">Pulse</option>
          </select>
        </div>
      </template>
    </div>

    <!-- ── Presets ─────────────────────────────────────────────────────────── -->
    <div class="panel-section">
      <div class="section-title">Presets</div>
      <p class="preset-hint">Select a preset, then click the canvas to place lights.</p>
      <div class="preset-grid">
        <button
          v-for="p in PRESETS"
          :key="p.name"
          class="preset-btn"
          :class="{ 'preset-active': isPresetActive(p) }"
          :title="`${p.name}: radius ${p.radius}, ${Math.round(p.intensity * 100)}% intensity`"
          :style="{ borderColor: '#' + p.color.toString(16).padStart(6, '0') }"
          @click="selectPreset(p)"
        >
          {{ p.name }}
        </button>
      </div>
    </div>

    <!-- ── Light fixture picker ──────────────────────────────────────────── -->
    <div v-if="!artPackInstalled" class="panel-section fixture-picker">
      <NoArtPackNote detail="Lights still shine; fixtures need the art pack." />
    </div>
    <div v-else class="panel-section fixture-picker">
      <button class="picker-toggle" @click="showFixtures = !showFixtures">
        {{ showFixtures ? '▾' : '▸' }} Light Fixtures
        <span class="picker-count">({{ fixtureAssets.length }})</span>
      </button>
      <div v-if="store.activeLightStyle" class="active-preview">
        <img :src="fixtureUrl(store.activeLightStyle)" class="active-thumb" loading="lazy" />
        <span class="active-name">{{ fixtureLabel(store.activeLightStyle) }}</span>
        <button class="clear-btn" @click="store.activeLightStyle = null" title="Clear">✕</button>
      </div>
      <div v-if="showFixtures" class="fixture-grid">
        <button
          v-for="file in fixtureAssets"
          :key="file"
          class="fixture-thumb-btn"
          :class="{ active: store.activeLightStyle === file }"
          :title="fixtureLabel(file)"
          @click="selectFixture(file)"
        >
          <img :src="fixtureUrl(file)" class="fixture-thumb" loading="lazy" />
        </button>
      </div>
    </div>

    <!-- ── Stats ──────────────────────────────────────────────────────────── -->
    <div class="panel-footer">
      {{ store.lights.length }} light{{ store.lights.length !== 1 ? 's' : '' }} placed
    </div>
  </div>
</template>

<style scoped>
.lighting-panel {
  font-size: var(--text-xs);
  user-select: none;
  display: flex;
  flex-direction: column;
}

.panel-section {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
}

.section-title {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted, #666);
  margin-bottom: 6px;
}

.field-row {
  margin-bottom: 6px;
}

.field-label {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
  margin-bottom: 3px;
}

.field-val {
  color: var(--text-primary, #ccc);
  font-weight: 600;
}

.color-input {
  width: 100%;
  height: 24px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  background: none;
  padding: 0 2px;
}

.range-input {
  width: 100%;
}

.select-input {
  width: 100%;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #ccc);
  padding: 3px 6px;
  font-size: var(--text-2xs);
  cursor: pointer;
}

.ambient-guide {
  font-size: var(--text-3xs);
  color: var(--text-muted, #666);
  text-align: right;
  margin-top: 2px;
  font-style: italic;
}

.empty-hint {
  font-size: var(--text-2xs);
  color: var(--text-muted, #555);
  line-height: 1.4;
  padding: 4px 0;
}

.preset-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  margin-bottom: 4px;
}

.preset-btn {
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid;
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #ccc);
  padding: 4px 6px;
  font-size: var(--text-2xs);
  cursor: pointer;
  transition: background 0.1s;
  text-align: center;
}
.preset-btn:hover {
  background: var(--bg-hover, #252830);
}
.preset-btn.preset-active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
  border-width: 2px;
  font-weight: 700;
}
.preset-hint {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  margin: 0 0 6px;
  line-height: 1.3;
}

/* ── Fixture picker ─────────────────────────────────────────────────── */
.fixture-picker { padding: 0 10px; }
.picker-toggle {
  display: flex; align-items: center; gap: 4px; width: 100%;
  padding: 6px 8px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35); border-radius: var(--border-radius);
  color: var(--text-secondary, #aaa); font-size: var(--text-2xs); font-weight: 600;
  cursor: pointer; text-align: left;
}
.picker-toggle:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.picker-count { color: var(--text-muted, #666); font-weight: 400; }
.active-preview {
  display: flex; align-items: center; gap: 6px; margin-top: 4px;
  padding: 4px 6px; background: color-mix(in srgb, var(--accent, #7b5ea7) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent); border-radius: var(--border-radius);
}
.active-thumb { width: 32px; height: 32px; object-fit: contain; border-radius: var(--border-radius-sm); }
.active-name { flex: 1; font-size: var(--text-3xs); color: var(--text-secondary, #aaa); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.clear-btn { background: none; border: none; color: var(--text-muted, #666); cursor: pointer; font-size: var(--text-2xs); padding: 2px 4px; border-radius: var(--border-radius-sm); }
.clear-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.fixture-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
  gap: 2px; margin-top: 4px; max-height: 200px; overflow-y: auto;
}
.fixture-thumb-btn {
  aspect-ratio: 1; border: 2px solid transparent; border-radius: var(--border-radius-sm);
  background: var(--bg-surface, #191c22); cursor: pointer; padding: 1px;
  overflow: hidden; transition: border-color 0.12s;
}
.fixture-thumb-btn:hover { border-color: var(--text-muted, #555); }
.fixture-thumb-btn.active { border-color: var(--accent, #7b5ea7); }
.fixture-thumb { width: 100%; height: 100%; object-fit: contain; }

.panel-footer {
  padding: 6px 10px;
  font-size: var(--text-3xs);
  color: var(--text-muted, #555);
  text-align: right;
}

@media (pointer: coarse) {
  .preset-btn { min-height: 44px; }
  .picker-toggle { min-height: 44px; }
  .clear-btn { min-height: 44px; }
  .select-input, .color-input { min-height: 44px; }
}
</style>
