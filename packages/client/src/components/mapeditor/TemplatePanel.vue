<script setup lang="ts">
import { computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { TemplateType } from '../../engine/types.js';
import { placeTemplateAsZone } from '../../composables/placeTemplateZone.js';

const store = useMapEditorStore();

const TEMPLATE_TYPES: { type: TemplateType; label: string; icon: string; rule: string }[] = [
  {
    type: 'closeBurst',
    label: 'Close Burst',
    icon: '◻',
    rule: 'Square centered on you. Close Burst N = (2N+1)×(2N+1) cells. Click to pin it, drag to move it.',
  },
  {
    type: 'closeBlast',
    label: 'Close Blast',
    icon: '◥',
    rule: 'N×N square adjacent to you. Click where it comes from, then click (or drag) to aim it.',
  },
  {
    type: 'areaBurst',
    label: 'Area Burst',
    icon: '◈',
    rule: 'Square centered on a target. Area Burst N = (2N+1)×(2N+1) cells. Click to pin it, drag to move it.',
  },
  {
    type: 'wall',
    label: 'Wall',
    icon: '▬',
    rule: 'N contiguous cells. Click to place each cell. Must be adjacent.',
  },
];

const activeInfo = computed(() =>
  TEMPLATE_TYPES.find(t => t.type === store.templateState.type),
);

const sizeLabelMap: Record<TemplateType, string> = {
  closeBurst: 'Burst Size',
  closeBlast: 'Blast Size',
  areaBurst:  'Burst Size',
  wall:       'Wall Length',
};

const sizeLabel = computed(() => sizeLabelMap[store.templateState.type] ?? 'Size');

const dimensionDesc = computed(() => {
  const { type, size, creatureSize } = store.templateState;
  if (type === 'closeBurst' || type === 'areaBurst') {
    return `${2 * size + 1}×${2 * size + 1} area`;
  }
  if (type === 'closeBlast') {
    return `${size}×${size} area`;
  }
  if (type === 'wall') {
    return `Up to ${size} cells`;
  }
  return '';
  void creatureSize;
});

const CREATURE_SIZES = [
  { value: 1, label: 'Medium (1×1)' },
  { value: 2, label: 'Large (2×2)' },
  { value: 3, label: 'Huge (3×3)' },
  { value: 4, label: 'Gargantuan (4×4)' },
];

const COLOR_PRESETS = [
  { label: 'Red',    color: 0xff3333 },
  { label: 'Blue',   color: 0x3366ff },
  { label: 'Green',  color: 0x33cc66 },
  { label: 'Yellow', color: 0xffcc00 },
  { label: 'Purple', color: 0x9933cc },
  { label: 'Orange', color: 0xff8800 },
];

function numToHex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}
function hexToNum(s: string): number {
  return parseInt(s.replace('#', ''), 16);
}

function placeAsZone(): void {
  placeTemplateAsZone();
}

function resetTemplate(): void {
  store.clearTemplatePreview();
}
</script>

<template>
  <div class="template-panel">
    <!-- Type selector -->
    <div class="panel-section">
      <label class="section-label">Template Type</label>
      <div class="type-grid">
        <button
          v-for="t in TEMPLATE_TYPES"
          :key="t.type"
          class="type-btn"
          :class="{ active: store.templateState.type === t.type }"
          :title="t.rule"
          @click="store.setTemplateType(t.type)"
        >
          <span class="type-icon"><UiGlyph :glyph="t.icon" /></span>
          <span class="type-label">{{ t.label }}</span>
        </button>
      </div>
    </div>

    <!-- Size -->
    <div class="panel-section">
      <label class="section-label">{{ sizeLabel }}</label>
      <div class="size-row">
        <input
          type="number"
          class="size-input"
          min="1"
          max="10"
          :value="store.templateState.size"
          @input="store.templateState.size = Math.max(1, Math.min(10, +($event.target as HTMLInputElement).value))"
        />
        <span class="dim-desc">{{ dimensionDesc }}</span>
      </div>
    </div>

    <!-- Creature size (for close burst/blast) -->
    <div
      v-if="store.templateState.type === 'closeBurst' || store.templateState.type === 'closeBlast'"
      class="panel-section"
    >
      <label class="section-label">Creature Size</label>
      <select
        class="creature-select"
        :value="store.templateState.creatureSize"
        @change="store.templateState.creatureSize = +($event.target as HTMLSelectElement).value"
      >
        <option v-for="cs in CREATURE_SIZES" :key="cs.value" :value="cs.value">{{ cs.label }}</option>
      </select>
    </div>

    <!-- Color -->
    <div class="panel-section">
      <label class="section-label">Color</label>
      <div class="color-row">
        <input
          type="color"
          class="color-picker"
          :value="numToHex(store.templateState.color)"
          @input="store.templateState.color = hexToNum(($event.target as HTMLInputElement).value)"
        />
        <div class="color-presets">
          <button
            v-for="p in COLOR_PRESETS"
            :key="p.label"
            class="color-swatch"
            :style="{ background: numToHex(p.color) }"
            :title="p.label"
            @click="store.templateState.color = p.color"
          />
        </div>
      </div>
    </div>

    <!-- Rule description -->
    <div v-if="activeInfo" class="rule-text">{{ activeInfo.rule }}</div>

    <!-- Wall cell hint -->
    <div v-if="store.templateState.type === 'wall' && store.templateState.wallCells.length > 0" class="rule-text">
      {{ store.templateState.wallCells.length }} / {{ store.templateState.size }} cells placed. Click to add.
    </div>

    <!-- Actions -->
    <div class="panel-section actions-row">
      <button
        class="action-btn place-btn"
        :disabled="store.templateState.previewCells.length === 0"
        @click="placeAsZone"
        :title="store.templateState.previewCells.length === 0 ? 'Click the map to pin the template first' : 'Place the pinned template as a zone (Enter)'"
        data-testid="place-zone"
      >
        Place as Zone
      </button>
      <button class="action-btn reset-btn" @click="resetTemplate">Reset</button>
    </div>

    <div class="preview-hint">
      Click or tap the map to pin · drag to move it · Enter places · Esc cancels
    </div>
  </div>
</template>

<style scoped>
.template-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 8px;
}
.panel-section { display: flex; flex-direction: column; gap: 5px; }
.section-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
}

/* Type grid */
.type-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}
.type-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px 4px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  font-size: var(--text-2xs);
  transition: all 0.1s;
}
.type-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.type-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 22%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}
.type-icon { font-size: var(--text-lg2); }
.type-label { font-size: var(--text-3xs); font-weight: 600; }

/* Size */
.size-row { display: flex; align-items: center; gap: 8px; }
.size-input {
  width: 52px;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 6px;
  font-size: var(--text-base);
  text-align: center;
}
.dim-desc { font-size: var(--text-2xs); color: var(--text-muted, #888); }

/* Creature size */
.creature-select {
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 6px;
  font-size: var(--text-xs);
  width: 100%;
}

/* Color */
.color-row { display: flex; align-items: center; gap: 6px; }
.color-picker { width: 36px; height: 28px; border: none; padding: 0; cursor: pointer; background: none; }
.color-presets { display: flex; gap: 3px; flex-wrap: wrap; }
.color-swatch {
  width: var(--editor-row-control, 24px);
  height: var(--editor-row-control, 24px);
  border-radius: var(--border-radius-sm);
  border: 1px solid rgba(255,255,255,0.2);
  cursor: pointer;
  transition: transform 0.1s;
}
.color-swatch:hover { transform: scale(1.2); }

/* Rule text */
.rule-text {
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
  line-height: 1.4;
  padding: 4px 6px;
  background: var(--bg-hover, #1e2028);
  border-radius: var(--border-radius-sm);
  border-left: 2px solid var(--accent, #7b5ea7);
}

/* Actions */
.actions-row { flex-direction: row; gap: 4px; }
.action-btn {
  flex: 1;
  padding: 6px 4px;
  border-radius: var(--border-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  font-size: var(--text-2xs);
  font-weight: 600;
  transition: all 0.1s;
}
.action-btn:disabled { opacity: 0.35; cursor: default; }
.place-btn {
  background: color-mix(in srgb, #3a9f5a 18%, transparent);
  border-color: #3a9f5a;
  color: var(--accent-green);
}
.place-btn:not(:disabled):hover { background: color-mix(in srgb, #3a9f5a 30%, transparent); }
.reset-btn {
  background: color-mix(in srgb, #666 14%, transparent);
  border-color: var(--border-primary);
  color: #aaa;
}
.reset-btn:hover { background: color-mix(in srgb, #666 25%, transparent); color: #e8e8e8; }

.preview-hint {
  font-size: var(--text-3xs);
  color: var(--text-muted, #555);
  text-align: center;
}

@media (pointer: coarse) {
  .type-btn { min-height: 44px; }
  .action-btn, .place-btn, .reset-btn { min-height: 44px; }
  .size-input, .creature-select, .color-picker { min-height: 44px; }
}
</style>
