<script setup lang="ts">
/**
 * DungeonForgeDialog — the front door to the Dungeon Forge. A dumb
 * form: collects options, emits 'forge'; MapEditorPage owns the actual
 * build (it has the engine, the store, and the rebuild pipeline).
 */
import { ref } from 'vue';
import { THEMES } from '../../data/themes.js';
import type { DungeonSize, DungeonStyle } from '../../engine/dungeonGen.js';
import type { FurnishLevel } from '../../data/themes.js';

defineProps<{
  modelValue: boolean;
  busy: boolean;
  progress: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void;
  (e: 'forge', opts: {
    themeId: string; style: DungeonStyle; size: DungeonSize;
    furnish: FurnishLevel; partyLevel: number; partySize: number;
    difficulty: 'easy' | 'standard' | 'hard'; seed: number;
  }): void;
}>();

const themeId = ref('crypt');
const style = ref<DungeonStyle>('built');
const size = ref<DungeonSize>('medium');
const furnish = ref<FurnishLevel>('full');
const partyLevel = ref(3);
const partySize = ref(5);
const difficulty = ref<'easy' | 'standard' | 'hard'>('standard');
const seed = ref(Math.floor(Math.random() * 1_000_000));

function reroll(): void { seed.value = Math.floor(Math.random() * 1_000_000); }

function onForge(): void {
  emit('forge', {
    themeId: themeId.value, style: style.value, size: size.value,
    furnish: furnish.value,
    partyLevel: Math.max(1, Math.min(30, partyLevel.value || 1)),
    partySize: Math.max(1, Math.min(8, partySize.value || 5)),
    difficulty: difficulty.value, seed: seed.value >>> 0,
  });
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="df-backdrop" @click.self="!busy && emit('update:modelValue', false)">
      <div class="df-modal" role="dialog" aria-label="Forge a dungeon">
        <div class="df-header">
          <h3><UiGlyph name="hammer" /> Dungeon Forge</h3>
          <button class="df-close" aria-label="Close" :disabled="busy" @click="emit('update:modelValue', false)">✕</button>
        </div>
        <div class="df-body">
          <p class="df-lede">
            One click, one dungeon: rooms, corridors, walls and doors, themed furnishings,
            lights, a budgeted encounter in every keyed room, traps, and a treasure chest —
            ready to save and run. Replaces the map on the canvas (undo brings it back).
          </p>

          <div class="df-grid">
            <label class="df-field">
              <span>Theme</span>
              <select id="df-theme" name="df-theme" v-model="themeId" :disabled="busy">
                <option v-for="t in THEMES" :key="t.id" :value="t.id">{{ t.label }}</option>
              </select>
            </label>
            <label class="df-field">
              <span>Architecture</span>
              <select id="df-style" name="df-style" v-model="style" :disabled="busy">
                <option value="built">Built (rooms &amp; doors)</option>
                <option value="cavern">Cavern (organic, open mouths)</option>
              </select>
            </label>
            <label class="df-field">
              <span>Size</span>
              <select id="df-size" name="df-size" v-model="size" :disabled="busy">
                <option value="small">Small (~6 rooms)</option>
                <option value="medium">Medium (~9 rooms)</option>
                <option value="large">Large (~14 rooms)</option>
              </select>
            </label>
            <label class="df-field">
              <span>Furnishing</span>
              <select id="df-furnish" name="df-furnish" v-model="furnish" :disabled="busy">
                <option value="full">Full</option>
                <option value="sparse">Sparse</option>
                <option value="empty">Bare stone</option>
              </select>
            </label>
            <label class="df-field">
              <span>Party level</span>
              <input id="df-level" name="df-level" v-model.number="partyLevel" type="number" min="1" max="30" :disabled="busy" />
            </label>
            <label class="df-field">
              <span>Party size</span>
              <input id="df-party" name="df-party" v-model.number="partySize" type="number" min="1" max="8" :disabled="busy" />
            </label>
            <label class="df-field">
              <span>Difficulty</span>
              <select id="df-difficulty" name="df-difficulty" v-model="difficulty" :disabled="busy">
                <option value="easy">Easy</option>
                <option value="standard">Standard</option>
                <option value="hard">Hard</option>
              </select>
            </label>
            <label class="df-field">
              <span>Seed</span>
              <span class="df-seed">
                <input id="df-seed" name="df-seed" v-model.number="seed" type="number" :disabled="busy" />
                <button class="df-reroll" title="New seed" :disabled="busy" @click="reroll"><UiGlyph name="dices" /></button>
              </span>
            </label>
          </div>

          <div class="df-actions">
            <button class="df-btn" :disabled="busy" @click="emit('update:modelValue', false)">Cancel</button>
            <button class="df-btn df-btn--primary" :disabled="busy" @click="onForge">
              {{ busy ? 'Forging…' : 'Forge dungeon' }}
            </button>
          </div>
          <p v-if="progress" class="df-progress">{{ progress }}</p>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.df-backdrop {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); z-index: 1200;
  display: flex; align-items: center; justify-content: center; padding: var(--space-4);
}
.df-modal {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); width: min(520px, 100%);
  max-height: min(85vh, 720px); display: flex; flex-direction: column;
}
.df-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-primary);
}
.df-header h3 { margin: 0; font-size: var(--text-base); color: var(--text-accent); }
.df-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-base); }
.df-body { padding: var(--space-4); overflow-y: auto; display: flex; flex-direction: column; gap: var(--space-3); }
.df-lede { margin: 0; color: var(--text-muted); font-size: var(--text-sm); line-height: 1.5; }
.df-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.df-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-xs); color: var(--text-muted); }
.df-field select, .df-field input {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-2); font-size: var(--text-sm); width: 100%;
}
.df-seed { display: flex; gap: 4px; }
.df-reroll {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); cursor: pointer; padding: 0 8px;
}
.df-actions { display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-2); }
.df-btn {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-3); cursor: pointer; font-size: var(--text-sm);
}
.df-btn--primary { background: var(--accent-gold); color: var(--accent-ink); border-color: var(--accent-gold); font-weight: 600; }
.df-btn:disabled { opacity: 0.5; cursor: default; }
.df-progress { margin: 0; color: var(--text-muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
</style>
