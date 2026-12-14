<script setup lang="ts">
/**
 * Ghost character template card (Dragon 420 p.30 — "Unfinished Business").
 * Renders only when the optional Ghost template is active on the build:
 * the full trait list, the ghost powers of the character's level or lower,
 * and the chosen Cause of Death feature. Pure display — all mechanical
 * effects (HP, surges, Stealth, resist) are already in the computed stats.
 */
import { computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { ghostPowersFor, useCharacterTemplates, type GhostPowerBlock } from '../../data/characterTemplates.js';
import { siteContentNotice } from '../../data/siteContent.js';

const store = useBuilderV3Store();

// 0.8.369: the ghost template's text is site content, loaded from the server. While it loads the card shows a
// one-line placeholder (no error flash); if this site does not have it, the card says so and the sheet carries on.
const { data: content, state } = useCharacterTemplates();
const notice = computed(() => siteContentNotice(state.value, "The ghost template's traits and powers", true));

const active = computed(() => store.isGhost);
const cause = computed(() =>
  content.value?.causesOfDeath.find(c => c.id === store.characterTemplate?.causeOfDeath) ?? null);
const powers = computed<GhostPowerBlock[]>(() =>
  content.value ? ghostPowersFor(content.value, store.characterTemplate?.causeOfDeath, store.level) : []);

const USAGE_CLASS: Record<string, string> = {
  'At-Will': 'ghost-usage--atwill',
  'Encounter': 'ghost-usage--encounter',
};
</script>

<template>
  <section v-if="active" class="ghost-card">
    <header class="ghost-head">
      <h3 class="ghost-title"><UiGlyph name="ghost" /> Ghost</h3>
      <span v-if="content" class="ghost-src">{{ content.meta.source }}</span>
    </header>

    <p v-if="!content" class="ghost-cause" data-testid="ghost-notice">{{ notice }}</p>
    <template v-else>
    <details class="ghost-traits">
      <summary class="ghost-summary">Ghost Traits ({{ content.traits.length }})</summary>
      <div v-for="t in content.traits" :key="t.name" class="ghost-trait">
        <b>{{ t.name }}:</b> {{ t.text }}
      </div>
    </details>

    <div v-if="cause" class="ghost-cause">
      <b>Cause of Death — {{ cause.name }}:</b> {{ cause.benefit }}
    </div>
    <div v-else class="ghost-cause ghost-cause--missing">
      Choose a Cause of Death feature in the builder's Customize panel.
    </div>

    <div class="ghost-powers">
      <article v-for="p in powers" :key="p.name" class="ghost-power">
        <div class="ghost-power-band" :class="USAGE_CLASS[p.usage] ?? ''">
          <span class="ghost-power-name">{{ p.name }}</span>
          <span class="ghost-power-usage">{{ p.usage }} · Ghost {{ p.level > 1 ? `L${p.level}` : '' }}</span>
        </div>
        <div class="ghost-power-flavor">{{ p.flavor }}</div>
        <div class="ghost-power-meta">
          {{ p.action }} · {{ p.range }}<template v-if="p.keywords.length"> · {{ p.keywords.join(', ') }}</template>
        </div>
        <div v-for="(line, i) in p.lines" :key="i" class="ghost-power-line">{{ line }}</div>
      </article>
    </div>
    </template>
  </section>
</template>

<style scoped>
.ghost-card {
  border: 1px solid var(--border-primary);
  border-left: 3px solid #8a7fd0;
  border-radius: var(--border-radius-md);
  padding: var(--space-3);
  display: flex; flex-direction: column; gap: var(--space-2);
  background: var(--bg-secondary);
}
.ghost-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; }
.ghost-title { margin: 0; font-size: var(--text-base); }
.ghost-src { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.ghost-summary { cursor: pointer; font-size: var(--text-sm); font-weight: 600; color: var(--text-secondary); }
.ghost-trait { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.5; margin-top: 4px; }
.ghost-cause { font-size: var(--text-sm); line-height: 1.5; }
.ghost-cause--missing { color: var(--accent-gold); font-style: italic; }
.ghost-powers { display: flex; flex-direction: column; gap: var(--space-2); }
.ghost-power {
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius); overflow: hidden;
}
.ghost-power-band {
  display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2);
  padding: 4px 10px; color: #fff; background: #6a6a6a;
}
.ghost-usage--atwill { background: var(--power-at-will, #4a8040); }
.ghost-usage--encounter { background: var(--power-encounter, #a03030); }
.ghost-power-name { font-weight: 700; font-size: var(--text-sm); }
.ghost-power-usage { font-size: var(--text-xs); white-space: nowrap; }
.ghost-power-flavor { font-size: var(--text-xs); font-style: italic; color: var(--text-muted); padding: 4px 10px 0; }
.ghost-power-meta { font-size: var(--text-xs); color: var(--text-secondary); padding: 2px 10px; }
.ghost-power-line { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.5; padding: 2px 10px; }
.ghost-power-line:last-child { padding-bottom: 8px; }
</style>
