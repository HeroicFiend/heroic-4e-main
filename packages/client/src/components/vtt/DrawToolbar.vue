<script setup lang="ts">
/**
 * Update 2 (B1): the drawing tools, across the top of the map while the Draw tool is in hand — what to draw, in
 * which colour and how thick, an undo, the clears, and (for a DM) who may draw. Everything has a word or a name;
 * the colours are named for a screen reader and include a picker for any colour ("a color wheel").
 */
import { computed, type Component } from 'vue';
import { Pencil, Slash, MoveUpRight, Square, Circle, Type, Eraser, Undo2, Trash2, Check, Users, Lock } from 'lucide-vue-next';
import UiMenu, { type UiMenuEntry } from '../ui/UiMenu.vue';
import { DRAW_COLORS, type DrawTool, type DrawWidth } from '../../utils/drawings.js';

const props = defineProps<{
  tool: DrawTool;
  color: string;
  width: DrawWidth;
  isDm: boolean;
  /** This seat may draw (a player at a table set to DMs only may not — the bar says so). */
  canDraw: boolean;
  /** 'dm' = only DMs draw. */
  policy: string | null | undefined;
  mineCount: number;
  totalCount: number;
}>();

const emit = defineEmits<{
  (e: 'update:tool', t: DrawTool): void;
  (e: 'update:color', c: string): void;
  (e: 'update:width', w: DrawWidth): void;
  (e: 'undo'): void;
  (e: 'clear-mine'): void;
  (e: 'clear-all'): void;
  (e: 'set-policy', p: 'everyone' | 'dm'): void;
  (e: 'done'): void;
}>();

const TOOLS: Array<{ id: DrawTool; word: string; hint: string; icon: Component }> = [
  { id: 'freehand', word: 'Pen', hint: 'Draw freehand', icon: Pencil },
  { id: 'line', word: 'Line', hint: 'A straight line', icon: Slash },
  { id: 'arrow', word: 'Arrow', hint: 'An arrow', icon: MoveUpRight },
  { id: 'rectangle', word: 'Box', hint: 'A rectangle', icon: Square },
  { id: 'circle', word: 'Circle', hint: 'A circle: press at its centre and drag out', icon: Circle },
  { id: 'text', word: 'Text', hint: 'Write a few words: press where they start', icon: Type },
  { id: 'eraser', word: 'Eraser', hint: 'Rub out your own marks (a DM: anyone’s)', icon: Eraser },
];
const WIDTHS: Array<{ id: DrawWidth; name: string; px: number }> = [
  { id: 1, name: 'Thin', px: 3 }, { id: 2, name: 'Medium', px: 6 }, { id: 3, name: 'Thick', px: 10 },
];
const isPreset = computed(() => DRAW_COLORS.some(c => c.value === props.color.toLowerCase()));

const clearEntries = computed<UiMenuEntry[]>(() => [
  { id: 'mine', label: 'Clear my drawings', icon: Trash2, hint: `${props.mineCount} of mine on this floor`, disabled: props.mineCount === 0 },
  ...(props.isDm ? [{ id: 'all', label: 'Clear everyone’s drawings', icon: Trash2, hint: `${props.totalCount} on this floor`, danger: true, disabled: props.totalCount === 0 } as UiMenuEntry] : []),
]);
function onClear(id: string): void { if (id === 'mine') emit('clear-mine'); else if (id === 'all') emit('clear-all'); }
</script>

<template>
  <div class="drawbar" role="toolbar" aria-label="Drawing tools" data-testid="draw-toolbar">
    <p v-if="!canDraw" class="drawbar__locked" role="status"><Lock :size="14" :stroke-width="2" aria-hidden="true" /> The DM has drawing set to DMs only at this table. You can still look.</p>
    <template v-else>
      <div class="drawbar__group" role="radiogroup" aria-label="What to draw">
        <button
          v-for="t in TOOLS" :key="t.id" type="button" class="drawbar__tool" role="radio"
          :class="{ 'drawbar__tool--on': tool === t.id }" :aria-checked="tool === t.id" :title="t.hint" :aria-label="t.word"
          :data-testid="`draw-${t.id}`" @click="emit('update:tool', t.id)"
        ><component :is="t.icon" :size="16" :stroke-width="2" aria-hidden="true" /><span class="drawbar__word">{{ t.word }}</span></button>
      </div>

      <div class="drawbar__sep" aria-hidden="true"></div>

      <div class="drawbar__group" role="radiogroup" aria-label="Colour">
        <button
          v-for="c in DRAW_COLORS" :key="c.value" type="button" class="drawbar__swatch" role="radio"
          :class="{ 'drawbar__swatch--on': color.toLowerCase() === c.value }" :aria-checked="color.toLowerCase() === c.value"
          :aria-label="c.name" :title="c.name" :style="{ background: c.value }" @click="emit('update:color', c.value)"
        ></button>
        <label class="drawbar__picker" :class="{ 'drawbar__picker--on': !isPreset }" title="Any colour">
          <span class="sr-only">Any colour</span>
          <input type="color" :value="color" data-testid="draw-color" @input="emit('update:color', ($event.target as HTMLInputElement).value)" />
        </label>
      </div>

      <div class="drawbar__sep" aria-hidden="true"></div>

      <div class="drawbar__group" role="radiogroup" aria-label="Thickness">
        <button
          v-for="w in WIDTHS" :key="w.id" type="button" class="drawbar__width" role="radio"
          :class="{ 'drawbar__width--on': width === w.id }" :aria-checked="width === w.id" :aria-label="w.name" :title="w.name"
          @click="emit('update:width', w.id)"
        ><span class="drawbar__dot" :style="{ width: `${w.px + 2}px`, height: `${w.px + 2}px`, background: color }"></span></button>
      </div>

      <div class="drawbar__sep" aria-hidden="true"></div>

      <div class="drawbar__group">
        <button type="button" class="drawbar__tool" title="Take back my last mark" aria-label="Undo" :disabled="mineCount === 0" data-testid="draw-undo" @click="emit('undo')">
          <Undo2 :size="16" :stroke-width="2" aria-hidden="true" /><span class="drawbar__word drawbar__word--late">Undo</span>
        </button>
        <UiMenu label="Clear" :icon="Trash2" :entries="clearEntries" trigger-class="drawbar__tool" title="Clear drawings" testid="draw-clear" @select="onClear" />
        <button
          v-if="isDm" type="button" class="drawbar__tool" :class="{ 'drawbar__tool--set': policy !== 'dm' }" :aria-pressed="policy !== 'dm'"
          :title="policy === 'dm' ? 'Only DMs can draw. Press to let the players draw too.' : 'Players can draw. Press to keep drawing to DMs.'"
          data-testid="draw-policy" @click="emit('set-policy', policy === 'dm' ? 'everyone' : 'dm')"
        ><component :is="policy === 'dm' ? Lock : Users" :size="16" :stroke-width="2" aria-hidden="true" /><span class="drawbar__word drawbar__word--late">{{ policy === 'dm' ? 'DMs only' : 'Players can draw' }}</span></button>
      </div>
    </template>

    <span class="drawbar__grow"></span>
    <button type="button" class="drawbar__done" title="Put the drawing tools away" data-testid="draw-done" @click="emit('done')">
      <Check :size="16" :stroke-width="2.25" aria-hidden="true" /> Done
    </button>
  </div>
</template>

<style>
/* Not scoped: the Clear button is rendered by UiMenu and wears the bar's classes. */
.drawbar {
  flex: none; display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 4px 10px;
  background: var(--bg-secondary); border-bottom: 1px solid var(--border-primary);
  overflow-x: auto; scrollbar-width: none;
}
.drawbar::-webkit-scrollbar { display: none; }
.drawbar__group { flex: none; display: flex; align-items: center; gap: 3px; }
.drawbar__sep { flex: none; width: 1px; height: 22px; margin: 0 4px; background: var(--border-primary); }
.drawbar__grow { flex: 1; min-width: 6px; }
.drawbar__locked { margin: 0; display: inline-flex; align-items: center; gap: 8px; font-size: var(--text-sm); color: var(--text-secondary); }
.drawbar__tool {
  flex: none; display: inline-flex; align-items: center; gap: 6px; height: 32px; min-width: 32px; padding: 0 9px;
  background: none; border: 1px solid transparent; border-radius: var(--border-radius); cursor: pointer;
  font-family: inherit; font-size: var(--text-xs); font-weight: 600; white-space: nowrap; color: var(--text-secondary);
  transition: background var(--motion-base), color var(--motion-base), border-color var(--motion-base), transform var(--motion-fast) var(--ease-out);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.drawbar__tool:hover:not(:disabled) { background: var(--bg-hover); border-color: var(--border-primary); color: var(--text-primary); }
.drawbar__tool:active:not(:disabled) { transform: translateY(1px) scale(0.985); }
.drawbar__tool:focus-visible, .drawbar__swatch:focus-visible, .drawbar__width:focus-visible, .drawbar__done:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.drawbar__tool:disabled { opacity: 0.4; cursor: not-allowed; }
.drawbar__tool--on, .drawbar__tool--on:hover:not(:disabled) { background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink); }
.drawbar__tool--set { color: var(--accent-gold); border-color: var(--accent-gold); }
.drawbar__swatch {
  flex: none; width: 22px; height: 22px; padding: 0; border-radius: 50%; cursor: pointer;
  border: 2px solid var(--bg-secondary); box-shadow: 0 0 0 1px var(--border-primary);
}
.drawbar__swatch--on { box-shadow: 0 0 0 2px var(--accent-gold); }
.drawbar__picker {
  flex: none; position: relative; width: 24px; height: 24px; border-radius: 50%; overflow: hidden; cursor: pointer;
  background: conic-gradient(var(--accent-red), #e5c84a, var(--accent-green), #4fb7c9, var(--accent-blue), #a56de0, var(--accent-red)); box-shadow: 0 0 0 1px var(--border-primary);
}
.drawbar__picker--on { box-shadow: 0 0 0 2px var(--accent-gold); }
.drawbar__picker input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.drawbar__picker:focus-within { box-shadow: var(--focus-ring); }
.drawbar__width {
  flex: none; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center;
  background: none; border: 1px solid transparent; border-radius: var(--border-radius); cursor: pointer;
}
.drawbar__width:hover { background: var(--bg-hover); }
.drawbar__width--on { border-color: var(--accent-gold); background: rgba(196, 163, 90, 0.12); }
.drawbar__dot { display: block; border-radius: 50%; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); }
.drawbar__done {
  flex: none; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px;
  background: var(--bg-active); color: var(--text-primary); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-xs); font-weight: 600; cursor: pointer;
}
.drawbar__done:hover { background: var(--bg-hover); border-color: var(--accent-gold); }
/* Done stays in reach when the bar is wider than the window and scrolls. */
.drawbar__done { position: sticky; right: 0; box-shadow: -10px 0 10px -4px var(--bg-secondary); }
.drawbar .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (max-width: 1499px) { .drawbar__word--late { display: none; } .drawbar .ui-menu__trigger-label { display: none; } }
@media (max-width: 1199px) { .drawbar__word { display: none; } }
@media (pointer: coarse) {
  .drawbar { min-height: 52px; }
  .drawbar__tool, .drawbar__done { height: 44px; min-width: 44px; }
  .drawbar__swatch { width: 30px; height: 30px; }
  .drawbar__picker { width: 32px; height: 32px; }
  .drawbar__width { width: 44px; height: 44px; }
}
@media (prefers-reduced-motion: reduce) { .drawbar__tool { transition: none; } .drawbar__tool:active:not(:disabled) { transform: none; } }
</style>
