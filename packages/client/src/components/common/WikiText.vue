<script setup lang="ts">
/**
 * Renders wiki text (see utils/wikiText.ts) as real Vue nodes — the site's
 * [[linked notes]] surface. Links are BUTTONS styled by what they resolve
 * to; the host decides what a click means via the `open` emit (open a
 * journal entry, a compendium modal, create a stub page…).
 */
import { computed } from 'vue';
import {
  parseWikiText, applyAutoLinks, stubResolver,
  type WikiResolver, type WikiInline, type WikiLinkResolution, type AutoLinkRule,
} from '../../utils/wikiText.js';

const props = defineProps<{
  text: string;
  /** name → resolution. Defaults to everything-is-a-stub (compendium-only
   *  surfaces look links up at click time). */
  resolver?: WikiResolver;
  /** Plain-text mentions of these names become links too (wiki names +
   *  save-time compendium detections). */
  autoRules?: AutoLinkRule[];
}>();
const emit = defineEmits<{
  open: [target: string, resolution: WikiLinkResolution];
}>();

const blocks = computed(() =>
  applyAutoLinks(parseWikiText(props.text), props.autoRules ?? []));
const resolve = (seg: { target: string; fixed?: WikiLinkResolution }) =>
  seg.fixed ?? (props.resolver ?? stubResolver)(seg.target);

function onLink(seg: { target: string; fixed?: WikiLinkResolution }) {
  emit('open', seg.target, resolve(seg));
}
function linkClass(seg: { target: string; fixed?: WikiLinkResolution }): string {
  return `wt-link wt-link--${resolve(seg).kind}`;
}
function inlineKey(seg: WikiInline, i: number): string {
  return `${i}-${seg.type}`;
}
</script>

<template>
  <div class="wt">
    <template v-for="(block, bi) in blocks" :key="bi">
      <component
        :is="block.type === 'heading' ? (block.level === 1 ? 'h3' : 'h4') : 'p'"
        v-if="block.type !== 'bullets'"
        class="wt-block"
        :class="block.type === 'heading' ? 'wt-heading' : 'wt-para'"
      >
        <template v-for="(seg, i) in block.inline" :key="inlineKey(seg, i)">
          <strong v-if="seg.type === 'bold'">{{ seg.text }}</strong>
          <em v-else-if="seg.type === 'italic'">{{ seg.text }}</em>
          <button
            v-else-if="seg.type === 'link'"
            type="button"
            :class="linkClass(seg)"
            @click.stop="onLink(seg)"
          >{{ seg.label }}</button>
          <template v-else>{{ seg.text }}</template>
        </template>
      </component>
      <ul v-else class="wt-block wt-bullets">
        <li v-for="(item, li) in block.items" :key="li">
          <template v-for="(seg, i) in item" :key="inlineKey(seg, i)">
            <strong v-if="seg.type === 'bold'">{{ seg.text }}</strong>
            <em v-else-if="seg.type === 'italic'">{{ seg.text }}</em>
            <button
              v-else-if="seg.type === 'link'"
              type="button"
              :class="linkClass(seg)"
              @click.stop="onLink(seg)"
            >{{ seg.label }}</button>
            <template v-else>{{ seg.text }}</template>
          </template>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.wt { font-size: var(--text-sm); color: var(--text-secondary); line-height: 1.55; }
.wt-block { margin: 0 0 4px; }
.wt-heading { color: var(--text-primary); font-weight: 700; margin-top: var(--space-2); }
h3.wt-heading { font-size: var(--text-base); }
h4.wt-heading { font-size: var(--text-sm); }
.wt-bullets { padding-left: 1.2em; }

.wt-link {
  display: inline;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  cursor: pointer;
  color: var(--accent-blue);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--accent-blue) 45%, transparent);
  text-underline-offset: 2px;
}
.wt-link:hover { text-decoration-color: var(--accent-blue); }
.wt-link--compendium { color: var(--accent-gold); text-decoration-color: color-mix(in srgb, var(--accent-gold) 45%, transparent); }
.wt-link--compendium:hover { text-decoration-color: var(--accent-gold); }
.wt-link--homebrew { color: var(--accent-purple, #9b6dd9); text-decoration-color: color-mix(in srgb, var(--accent-purple, #9b6dd9) 45%, transparent); }
.wt-link--homebrew:hover { text-decoration-color: var(--accent-purple, #9b6dd9); }
/* Unresolved: the Obsidian red-link loop — click creates the page (DM). */
.wt-link--stub { color: var(--accent-red, #d95b5b); text-decoration-style: dashed; }
</style>
