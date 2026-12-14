<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { MapToken, CreatureSize, StatusEffect } from '../../engine/types.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const store = useMapEditorStore();

// ── New token form ────────────────────────────────────────────────────────────

const newName      = ref('');
const newSize      = ref<CreatureSize>('medium');
const newColor     = ref('#4466ff');
const newImageUrl  = ref('');
const newMaxHp     = ref<number | undefined>(undefined);
const newIsPlayer  = ref(false);
const newHidden    = ref(false);
const newVision    = ref(6);

const SIZES: { value: CreatureSize; label: string }[] = [
  { value: 'tiny',        label: 'Tiny (1×1)'       },
  { value: 'small',       label: 'Small (1×1)'      },
  { value: 'medium',      label: 'Medium (1×1)'     },
  { value: 'large',       label: 'Large (2×2)'      },
  { value: 'huge',        label: 'Huge (3×3)'       },
  { value: 'gargantuan',  label: 'Gargantuan (4×4)' },
];

const COLOR_PRESETS = [
  '#4466ff', '#e74c3c', '#2ecc71', '#f1c40f',
  '#9b59b6', '#e67e22', '#1abc9c', '#ecf0f1',
];

function hexToNum(s: string): number {
  return parseInt(s.replace('#', ''), 16);
}
function numToHex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

function initials(name: string): string {
  return name.trim().split(/\s+/).map(w => w[0]?.toUpperCase() ?? '').slice(0, 2).join('');
}

function placeToken(): void {
  if (!newName.value.trim()) return;
  const token: MapToken = {
    id: crypto.randomUUID(),
    name: newName.value.trim(),
    x: 0,
    y: 0,
    size: newSize.value,
    color: hexToNum(newColor.value),
    initials: initials(newName.value),
    imageUrl: newImageUrl.value.trim() || undefined,
    currentHp: newMaxHp.value,
    maxHp: newMaxHp.value,
    statusEffects: [],
    elevation: 0,
    hidden: newHidden.value,
    isPlayerControlled: newIsPlayer.value,
    ownerId: '', // Editor-placed tokens are unowned (same default as useTokenSync)
    visionRange: newVision.value,
  };
  store.pushUndo();
  store.addToken(token);
  // Reset form
  newName.value = '';
  newImageUrl.value = '';
  newMaxHp.value = undefined;
}

// ── Token list ────────────────────────────────────────────────────────────────

const tokens = computed(() => store.tokens);
const selectedId = computed(() => store.selectedTokenId);

const STATUS_ICONS: Partial<Record<StatusEffect, string>> = {
  bloodied:    '🩸',
  dazed:       '💫',
  dominated:   '🔮',
  dying:       '💀',
  immobilized: '⚓',
  marked:      '◎',
  prone:       '↓',
  slowed:      '🐌',
  stunned:     '★',
  surprised:   '!',
};

function hpPercent(token: MapToken): number {
  if (!token.maxHp || !token.currentHp) return 100;
  return Math.max(0, Math.min(100, (token.currentHp / token.maxHp) * 100));
}

function hpColor(token: MapToken): string {
  const pct = hpPercent(token);
  if (pct > 50) return '#2ecc71';
  if (pct > 25) return '#f39c12';
  return '#e74c3c';
}

function adjustHp(token: MapToken, delta: number): void {
  if (token.currentHp == null || token.maxHp == null) return;
  const next = Math.max(0, Math.min(token.maxHp, token.currentHp + delta));
  store.updateToken(token.id, { currentHp: next });
}

function removeToken(id: string): void {
  store.pushUndo();
  store.removeToken(id);
}

function toggleStatus(token: MapToken, status: StatusEffect): void {
  const effects = token.statusEffects.includes(status)
    ? token.statusEffects.filter(s => s !== status)
    : [...token.statusEffects, status];
  store.updateToken(token.id, { statusEffects: effects });
}

// Key status effects to show as quick-toggle buttons
const QUICK_STATUSES: StatusEffect[] = ['bloodied', 'dazed', 'prone', 'stunned', 'marked', 'dying'];
</script>

<template>
  <div class="token-panel">

    <!-- Add token form -->
    <div class="panel-section">
      <label class="section-label">Add Token</label>

      <input
        v-model="newName"
        class="text-input"
        placeholder="Token name"
        @keydown.enter="placeToken"
      />

      <select class="select-input" v-model="newSize">
        <option v-for="s in SIZES" :key="s.value" :value="s.value">{{ s.label }}</option>
      </select>

      <div class="color-row">
        <input
          type="color"
          class="color-picker"
          v-model="newColor"
        />
        <div class="color-presets">
          <button
            v-for="c in COLOR_PRESETS"
            :key="c"
            class="color-swatch"
            :style="{ background: c }"
            :title="c"
            @click="newColor = c"
          />
        </div>
      </div>

      <input
        v-model="newImageUrl"
        class="text-input"
        placeholder="Image URL (optional)"
      />

      <div class="inline-row">
        <label class="inline-label">
          Max HP
          <input type="number" class="small-input" v-model.number="newMaxHp" min="1" placeholder="—" />
        </label>
        <label class="inline-label">
          Vision
          <input type="number" class="small-input" v-model.number="newVision" min="0" max="20" />
        </label>
      </div>

      <div class="checkbox-row">
        <label class="cb-label">
          <input type="checkbox" v-model="newIsPlayer" />
          Player controlled
        </label>
        <label class="cb-label">
          <input type="checkbox" v-model="newHidden" />
          Hidden from players
        </label>
      </div>

      <button
        class="place-btn"
        :disabled="!newName.trim()"
        @click="placeToken"
        title="Add token at (0, 0) — drag to reposition"
      >
        + Add Token
      </button>
    </div>

    <div class="panel-sep" />

    <!-- Token list -->
    <div class="panel-section">
      <label class="section-label">Tokens ({{ tokens.length }})</label>

      <div v-if="tokens.length === 0" class="empty-hint">
        No tokens placed yet.
      </div>

      <div v-else class="token-list">
        <div
          v-for="token in tokens"
          :key="token.id"
          class="token-item"
          :class="{ 'token-selected': selectedId === token.id, 'token-hidden': token.hidden }"
          @click="store.selectToken(token.id)"
        >
          <!-- Avatar -->
          <div
            class="token-avatar"
            :style="{ background: numToHex(token.color) }"
          >
            <img v-if="token.imageUrl" :src="safeImageUrl(token.imageUrl) ?? undefined" class="token-img" :alt="token.name" />
            <span v-else class="token-initials">{{ token.initials }}</span>
          </div>

          <!-- Info -->
          <div class="token-info">
            <div class="token-name-row">
              <span class="token-name">{{ token.name }}</span>
              <span class="token-pos">({{ token.x }},{{ token.y }})</span>
            </div>

            <!-- HP bar -->
            <div v-if="token.maxHp" class="hp-row">
              <button class="hp-btn" @click.stop="adjustHp(token, -1)">−</button>
              <div class="hp-bar-track">
                <div
                  class="hp-bar-fill"
                  :style="{ width: hpPercent(token) + '%', background: hpColor(token) }"
                />
              </div>
              <span class="hp-text">{{ token.currentHp }}/{{ token.maxHp }}</span>
              <button class="hp-btn" @click.stop="adjustHp(token, 1)">+</button>
            </div>

            <!-- Status effects -->
            <div class="status-row">
              <button
                v-for="status in QUICK_STATUSES"
                :key="status"
                class="status-btn"
                :class="{ 'status-active': token.statusEffects.includes(status) }"
                :title="status"
                @click.stop="toggleStatus(token, status)"
              >
                {{ STATUS_ICONS[status] ?? status[0].toUpperCase() }}
              </button>
            </div>
          </div>

          <!-- Remove -->
          <button
            class="remove-btn"
            title="Remove token"
            @click.stop="removeToken(token.id)"
          >✕</button>
        </div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.token-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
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
.panel-sep { height: 1px; background: var(--border-color, #2a2d35); margin: 2px 0; }

.text-input, .select-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 4px 7px;
  font-size: var(--text-xs);
}
.select-input { padding: 3px 6px; }

.color-row { display: flex; align-items: center; gap: 6px; }
.color-picker { width: 34px; height: 26px; border: none; padding: 0; cursor: pointer; background: none; }
.color-presets { display: flex; gap: 3px; flex-wrap: wrap; }
.color-swatch {
  width: 16px; height: 16px;
  border-radius: var(--border-radius-sm);
  border: 1px solid rgba(255,255,255,0.2);
  cursor: pointer;
  transition: transform 0.1s;
}
.color-swatch:hover { transform: scale(1.2); }

.inline-row { display: flex; gap: 8px; }
.inline-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
}
.small-input {
  width: 44px;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 2px 4px;
  font-size: var(--text-xs);
  text-align: center;
}

.checkbox-row { display: flex; flex-direction: column; gap: 3px; }
.cb-label {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
  cursor: pointer;
}

.place-btn {
  padding: 6px;
  border-radius: var(--border-radius-sm);
  border: 1px solid #3a9f5a;
  background: color-mix(in srgb, #3a9f5a 18%, transparent);
  color: var(--accent-green);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.1s;
}
.place-btn:hover:not(:disabled) { background: color-mix(in srgb, #3a9f5a 30%, transparent); }
.place-btn:disabled { opacity: 0.35; cursor: default; }

.empty-hint {
  font-size: var(--text-2xs);
  color: var(--text-muted, #555);
  text-align: center;
  padding: 8px 4px;
}

.token-list { display: flex; flex-direction: column; gap: 4px; }

.token-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 5px 6px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: var(--bg-surface, #181b22);
  cursor: pointer;
  transition: all 0.1s;
}
.token-item:hover { border-color: var(--accent, #7b5ea7); }
.token-item.token-selected {
  border-color: var(--accent, #7b5ea7);
  background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent);
}
.token-item.token-hidden { opacity: 0.45; }

.token-avatar {
  width: 30px; height: 30px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  font-size: var(--text-3xs);
  font-weight: 700;
  color: rgba(255,255,255,0.9);
}
.token-img { width: 100%; height: 100%; object-fit: cover; }
.token-initials { line-height: 1; }

.token-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }

.token-name-row { display: flex; align-items: baseline; gap: 4px; }
.token-name {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary, #e8e8e8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.token-pos { font-size: var(--text-3xs); color: var(--text-muted, #666); flex-shrink: 0; }

.hp-row { display: flex; align-items: center; gap: 3px; }
.hp-btn {
  width: 16px; height: 16px;
  border: 1px solid var(--border-color, #333);
  border-radius: 2px;
  background: transparent;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-xs);
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
  line-height: 1;
}
.hp-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.hp-bar-track {
  flex: 1;
  height: 5px;
  background: var(--border-color, #333);
  border-radius: var(--border-radius-sm);
  overflow: hidden;
}
.hp-bar-fill {
  height: 100%;
  border-radius: var(--border-radius-sm);
  transition: width 0.2s, background 0.2s;
}
.hp-text { font-size: var(--text-3xs); color: var(--text-muted, #888); white-space: nowrap; }

.status-row { display: flex; gap: 2px; flex-wrap: wrap; }
.status-btn {
  width: 18px; height: 18px;
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-sm);
  background: transparent;
  cursor: pointer;
  font-size: var(--text-3xs);
  display: flex; align-items: center; justify-content: center;
  transition: all 0.1s;
  opacity: 0.4;
}
.status-btn:hover { opacity: 0.8; background: var(--bg-hover, #252830); }
.status-btn.status-active {
  opacity: 1;
  background: color-mix(in srgb, var(--accent-red) 20%, transparent);
  border-color: var(--accent-red);
}

.remove-btn {
  width: 18px; height: 18px;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--text-muted, #555);
  font-size: var(--text-3xs);
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
  transition: all 0.1s;
}
.remove-btn:hover {
  border-color: #c0392b;
  color: var(--accent-red);
  background: color-mix(in srgb, #c0392b 15%, transparent);
}

@media (pointer: coarse) {
  .place-btn, .remove-btn, .hp-btn, .status-btn { min-height: 44px; }
  .text-input, .select-input, .small-input { min-height: 44px; }
}
</style>
