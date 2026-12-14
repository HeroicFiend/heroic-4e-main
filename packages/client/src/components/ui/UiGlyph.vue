<script setup lang="ts">
/**
 * Update 2 (D6): one small icon — a Lucide glyph by name, or the glyph that stands for a pictograph the older
 * screens keep as data (`glyph="⚔"`, see ui/glyphs.ts). It sits in a line of text like a letter: the text's colour,
 * a size that follows the font, decoration only (the words beside it are the label).
 *
 *   <UiGlyph name="swords" /> Attack
 *   <UiGlyph :glyph="item.icon" />            an icon kept as data; an unknown key is drawn as its own text
 */
import { computed } from 'vue';
import { glyphFor } from './glyphs.js';

const props = withDefaults(defineProps<{
  /** A glyph's name (Lucide's): "swords", "map-pin". */
  name?: string;
  /** A key from data: a glyph's name or a pictograph. */
  glyph?: string | null;
  /** Pixels; without it the icon is 1.15em of the text around it. */
  size?: number | null;
  strokeWidth?: number;
}>(), { name: '', glyph: null, size: null, strokeWidth: 2 });

const icon = computed(() => glyphFor(props.name || props.glyph));
const dim = computed(() => (props.size ? `${props.size}px` : '1.15em'));
</script>

<template>
  <component
    :is="icon" v-if="icon" class="ui-glyph" :size="dim" :stroke-width="strokeWidth" aria-hidden="true"
  /><span v-else-if="glyph || name" class="ui-glyph ui-glyph--text" aria-hidden="true">{{ glyph || name }}</span>
</template>

<style>
.ui-glyph { display: inline-block; flex: none; vertical-align: -0.2em; }
.ui-glyph--text { vertical-align: baseline; }
</style>
