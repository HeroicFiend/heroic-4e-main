<script setup lang="ts">
import { ref, onMounted } from 'vue';
import type { TerrainMarkerType } from '../../engine/types.js';
import {
  activeTerrainMarkerType,
  setActiveTerrainMarkerType,
} from '../../engine/tools/TerrainMarkerTool.js';

const active = ref<TerrainMarkerType>(activeTerrainMarkerType);

function select(type: TerrainMarkerType): void {
  active.value = type;
  setActiveTerrainMarkerType(type);
}

const TERRAIN_TYPES: {
  type: TerrainMarkerType;
  label: string;
  color: string;
  rule: string;
  patternId: string;
}[] = [
  {
    type: 'difficult',
    label: 'Difficult',
    color: '#e67e22',
    rule: 'Costs 1 extra square of movement to enter. Diagonal movement in difficult terrain still costs only 1.',
    patternId: 'pat-difficult',
  },
  {
    type: 'blocking',
    label: 'Blocking',
    color: '#e74c3c',
    rule: 'Cannot be entered. Totally impassable — treats as solid obstacle for movement and LoS.',
    patternId: 'pat-blocking',
  },
  {
    type: 'hindering',
    label: 'Hindering',
    color: '#2ecc71',
    rule: 'Entering this terrain causes an effect (e.g. poison, fire). Costs no extra movement unless also difficult.',
    patternId: 'pat-hindering',
  },
  {
    type: 'challenging',
    label: 'Challenging',
    color: '#3498db',
    rule: 'Requires an Athletics or Acrobatics check to enter without falling prone.',
    patternId: 'pat-challenging',
  },
  {
    type: 'cover',
    label: 'Cover',
    color: '#8e6f3e',
    rule: 'Low walls, rubble, furniture: attacks against a creature standing here take -2 (auto-applied in attack resolution).',
    patternId: 'pat-cover',
  },
  {
    type: 'concealment',
    label: 'Concealment',
    color: '#9b8ec4',
    rule: 'Fog, dim light, foliage: attacks against a creature standing here take -2 (auto-applied in attack resolution).',
    patternId: 'pat-concealment',
  },
  {
    type: 'squeeze',
    label: 'Squeeze',
    color: '#d8b866',
    rule: 'A crack or crawlway tighter than 5 ft: only Tiny or Small creatures (or phasing tokens) can pass, and it slows them like difficult terrain. Blocks everyone else.',
    patternId: 'pat-squeeze',
  },
];

// Draw pattern preview into canvas elements on mount
onMounted(() => {
  for (const t of TERRAIN_TYPES) {
    const canvas = document.getElementById(`canvas-${t.type}`) as HTMLCanvasElement | null;
    if (!canvas) continue;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    const S = 28;
    ctx.clearRect(0, 0, S, S);
    ctx.fillStyle = t.color + '22';
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 1.5;

    if (t.type === 'difficult') {
      // Diagonal hatching
      ctx.beginPath();
      for (let i = -S; i < S * 2; i += 6) {
        ctx.moveTo(i, 0);
        ctx.lineTo(i + S, S);
      }
      ctx.stroke();
    } else if (t.type === 'blocking') {
      // X cross
      ctx.beginPath();
      ctx.moveTo(4, 4); ctx.lineTo(S - 4, S - 4);
      ctx.moveTo(S - 4, 4); ctx.lineTo(4, S - 4);
      ctx.stroke();
    } else if (t.type === 'hindering') {
      // Wavy horizontal lines
      for (let y = 6; y < S; y += 8) {
        ctx.beginPath();
        for (let x = 0; x <= S; x += 4) {
          const wy = y + Math.sin((x / S) * Math.PI * 2) * 2;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
    } else if (t.type === 'challenging') {
      // Diamond outline
      ctx.beginPath();
      ctx.moveTo(S / 2, 3);
      ctx.lineTo(S - 3, S / 2);
      ctx.lineTo(S / 2, S - 3);
      ctx.lineTo(3, S / 2);
      ctx.closePath();
      ctx.stroke();
    } else if (t.type === 'squeeze') {
      // Pinching jaws — matches the map glyph
      ctx.beginPath();
      ctx.moveTo(4, 4); ctx.lineTo(S * 0.42, S / 2); ctx.lineTo(4, S - 4);
      ctx.moveTo(S - 4, 4); ctx.lineTo(S * 0.58, S / 2); ctx.lineTo(S - 4, S - 4);
      ctx.stroke();
    }

    // Border
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, S - 1, S - 1);
  }
});
</script>

<template>
  <div class="terrain-panel">
    <div class="panel-section">
      <label class="section-label">Terrain Type</label>
      <div class="type-list">
        <button
          v-for="t in TERRAIN_TYPES"
          :key="t.type"
          class="type-row"
          :class="{ active: active === t.type }"
          @click="select(t.type)"
        >
          <canvas :id="`canvas-${t.type}`" width="28" height="28" class="type-canvas" />
          <span class="type-name" :style="{ color: active === t.type ? t.color : '' }">
            {{ t.label }}
          </span>
        </button>
      </div>
    </div>

    <!-- Rule description -->
    <div v-if="TERRAIN_TYPES.find(t => t.type === active)" class="rule-text">
      {{ TERRAIN_TYPES.find(t => t.type === active)!.rule }}
    </div>

    <div class="preview-hint">
      Click/drag cells to paint · Re-click same type to erase
    </div>
  </div>
</template>

<style scoped>
.terrain-panel {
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

.type-list { display: flex; flex-direction: column; gap: 3px; }
.type-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: transparent;
  cursor: pointer;
  transition: all 0.1s;
  text-align: left;
}
.type-row:hover { background: var(--bg-hover, #252830); }
.type-row.active {
  background: var(--bg-hover, #1e2028);
  border-color: var(--accent, #7b5ea7);
}

.type-canvas {
  border-radius: var(--border-radius-sm);
  flex-shrink: 0;
  display: block;
}
.type-name {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-secondary, #aaa);
}
.type-row.active .type-name { color: var(--text-primary, #e8e8e8); }

.rule-text {
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
  line-height: 1.4;
  padding: 4px 6px;
  background: var(--bg-hover, #1e2028);
  border-radius: var(--border-radius-sm);
  border-left: 2px solid var(--accent, #7b5ea7);
}

.preview-hint {
  font-size: var(--text-3xs);
  color: var(--text-muted, #555);
  text-align: center;
}
</style>
