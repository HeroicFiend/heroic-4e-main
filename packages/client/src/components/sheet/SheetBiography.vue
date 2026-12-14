<script setup lang="ts">
/**
 * The Biography block on every sheet view and in print (qfGa8GHw): age, gender, size, height, weight,
 * personality traits, mannerisms and appearance, companions and allies, the backstory, and the chosen background
 * elements. Reads useSheetData's `biography`; renders nothing while the character has none of it.
 * `variant="print"` uses ink colours and no card chrome.
 */
import { computed } from 'vue';
import { biographyIsEmpty, type Biography } from '../../utils/biography.js';

const props = defineProps<{
  bio: Biography & { size: string | null; backgroundElements: Array<{ label: string; value: string }> };
  variant?: 'screen' | 'print';
  /** The heading's tag (sheets differ: h2 on the digital sheet, h3 inside a column). */
  headingTag?: 'h2' | 'h3' | 'h4';
  /** The host prints its own box title. */
  hideTitle?: boolean;
}>();

const facts = computed(() => [
  { label: 'Age', value: props.bio.age },
  { label: 'Gender', value: props.bio.gender },
  { label: 'Size', value: props.bio.size ?? '' },
  { label: 'Height', value: props.bio.height },
  { label: 'Weight', value: props.bio.weight },
].filter(f => f.value && f.value.trim()));

const blocks = computed(() => [
  { label: 'Personality traits', value: props.bio.traits },
  { label: 'Mannerisms and appearance', value: props.bio.appearance },
  { label: 'Companions and allies', value: props.bio.companions },
  { label: 'Backstory', value: props.bio.backstory },
].filter(b => b.value && b.value.trim()));

const shown = computed(() => !biographyIsEmpty(props.bio) || props.bio.backgroundElements.length > 0);
</script>

<template>
  <section v-if="shown" class="sbio" :class="`sbio--${variant ?? 'screen'}`" data-testid="sheet-biography">
    <component :is="headingTag ?? 'h2'" v-if="!hideTitle" class="sbio-title">Biography</component>
    <dl v-if="facts.length" class="sbio-facts">
      <div v-for="f in facts" :key="f.label" class="sbio-fact"><dt>{{ f.label }}</dt><dd>{{ f.value }}</dd></div>
    </dl>
    <div v-for="b in blocks" :key="b.label" class="sbio-block">
      <div class="sbio-label">{{ b.label }}</div>
      <p class="sbio-text">{{ b.value }}</p>
    </div>
    <div v-if="bio.backgroundElements.length" class="sbio-block">
      <div class="sbio-label">Background elements</div>
      <ul class="sbio-elements">
        <li v-for="(e, i) in bio.backgroundElements" :key="i"><span class="sbio-el-label">{{ e.label }}:</span> {{ e.value }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.sbio { display: flex; flex-direction: column; gap: var(--space-2); }
.sbio-title { margin: 0; font-size: var(--text-base); font-weight: 700; color: var(--text-primary); }
.sbio-facts { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin: 0; }
.sbio-fact { display: flex; gap: 6px; align-items: baseline; }
.sbio-fact dt { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
.sbio-fact dd { margin: 0; font-size: var(--text-sm); color: var(--text-primary); font-weight: 600; }
.sbio-label { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); font-weight: 700; }
.sbio-text { margin: 2px 0 0; font-size: var(--text-sm); color: var(--text-primary); white-space: pre-wrap; line-height: 1.55; overflow-wrap: anywhere; }
.sbio-elements { margin: 2px 0 0; padding-left: var(--space-4); font-size: var(--text-sm); color: var(--text-primary); line-height: 1.5; }
.sbio-el-label { color: var(--text-muted); }

/* Print: ink on paper, no app colours. */
.sbio--print { gap: 4px; color: #000; break-inside: auto; }
.sbio--print .sbio-title { font-size: 11pt; color: #000; border-bottom: 1px solid #000; padding-bottom: 2px; }
.sbio--print .sbio-fact dt, .sbio--print .sbio-label, .sbio--print .sbio-el-label { color: #444; font-size: 7.5pt; }
.sbio--print .sbio-fact dd, .sbio--print .sbio-text, .sbio--print .sbio-elements { color: #000; font-size: 9pt; }
.sbio--print .sbio-block { break-inside: avoid-page; }
</style>
