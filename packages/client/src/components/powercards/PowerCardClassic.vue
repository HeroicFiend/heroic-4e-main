<script setup lang="ts">
/**
 * Classic (PHB book-style) 4e power card.
 *
 * Self-contained styling with concrete colours (no theme vars) so the card
 * always reads as the printed book regardless of site theme, and serialises
 * cleanly to PNG. Only lines with content render, matching the books.
 */
import { computed } from 'vue';
import { cardText as kp } from '../../utils/keepParentheticals.js';
import type { PowerCard } from './types.js';
import { usageColor } from './types.js';

const props = defineProps<{ card: PowerCard }>();

const headerColor = computed(() => usageColor(props.card.usage));
const keywordLine = computed(() => (props.card.keywords || []).filter(Boolean).join(', '));
const usageWord = computed(() => props.card.usage || '');
// Character-layer rider lines (gear/feat/healing math appended on import)
// render as their own block below the book text, behind a divider — before
// this they bled into the power's rules and even pushed above Sustain/
// Special ("it all bleeds in together").
// 0.8.367 (RITQlUX3): the book's order when it is not the fixed one (card.bodyOrder from cardFromEntry):
// the body becomes a flex column and each stat row takes its place; Sustain, Special and the riders go last.
function ord(id: string): Record<string, number> | undefined {
  const o = props.card.bodyOrder;
  if (!o) return undefined;
  if (id === 'end') return { order: 9999 };
  return { order: o[id] ?? 5000 };
}
const visibleExtras = computed(() => (props.card.extraLines ?? []).filter(l => !l.hidden));
const bookExtras = computed(() => visibleExtras.value.filter(l => !l.rider));
const riderExtras = computed(() => visibleExtras.value.filter(l => l.rider));
</script>

<template>
  <div class="pc-classic" :style="{ '--pc-header': headerColor }">
    <!-- Name bar -->
    <div class="pc-header">
      <span class="pc-name">{{ card.name || 'Unnamed Power' }}</span>
      <span v-if="card.typeLine" class="pc-typeline">{{ card.typeLine }}</span>
    </div>

    <div class="pc-body" :class="{ 'pc-body--ordered': card.bodyOrder }">
      <!-- Flavour -->
      <p v-if="card.flavor" class="pc-flavor">{{ card.flavor }}</p>

      <!-- Usage + keywords line -->
      <p v-if="usageWord || keywordLine" class="pc-usage-line">
        <span v-if="usageWord" class="pc-usage-word">{{ usageWord }}</span>
        <span v-if="usageWord && keywordLine" class="pc-diamond">✦</span>
        <span v-if="keywordLine" class="pc-keywords">{{ keywordLine }}</span>
      </p>

      <!-- Action / attack-type shaded row -->
      <div v-if="card.actionType || card.attackType" class="pc-action-row">
        <span v-if="card.actionType" class="pc-action">{{ card.actionType }}</span>
        <span v-if="card.attackType" class="pc-attacktype">{{ card.attackType }}</span>
      </div>

      <!-- Stat lines -->
      <p v-if="card.prerequisite" class="pc-line"><span class="pc-label">Prerequisite:</span> {{ kp(card.prerequisite) }}</p>
      <p v-if="card.requirement" class="pc-line"><span class="pc-label">Requirement:</span> {{ kp(card.requirement) }}</p>
      <p v-if="card.trigger" class="pc-line"><span class="pc-label">Trigger:</span> {{ kp(card.trigger) }}</p>
      <p v-if="card.target" class="pc-line" :style="ord('target')"><span class="pc-label">{{ card.targetLabel || 'Target' }}:</span> {{ kp(card.target) }}</p>
      <p v-if="card.attack" class="pc-line" :style="ord('attack')"><span class="pc-label">Attack:</span> {{ kp(card.attack) }}</p>
      <p v-if="card.hit" class="pc-line" :style="ord('hit')"><span class="pc-label pc-hit">Hit:</span> {{ kp(card.hit) }}</p>
      <p v-if="card.miss" class="pc-line" :style="ord('miss')"><span class="pc-label">Miss:</span> {{ kp(card.miss) }}</p>
      <p v-if="card.effect" class="pc-line" :style="ord('effect')"><span class="pc-label">Effect:</span> {{ kp(card.effect) }}</p>
      <!-- Secondary/tertiary attacks, Aftereffect, … — lines CB's printed
           cards famously dropped. -->
      <p
        v-for="(ln, i) in bookExtras"
        :key="ln.key + i"
        class="pc-line"
        :class="{ 'pc-section-head': ln.header }"
        :style="ord('x:' + ln.key)"
      >
        <template v-if="ln.header">{{ ln.label }}</template>
        <template v-else><span class="pc-label" :class="{ 'pc-hit': ln.label === 'Hit' }">{{ kp(ln.label) }}:</span> {{ kp(ln.text) }}</template>
      </p>
      <p v-if="card.sustain" class="pc-line" :style="ord('end')"><span class="pc-label">{{ kp(card.sustainLabel || 'Sustain') }}:</span> {{ kp(card.sustain) }}</p>
      <p v-if="card.special" class="pc-line" :style="ord('end')"><span class="pc-label">Special:</span> {{ kp(card.special) }}</p>

      <!-- Your gear & feats — the character layer, visually apart from the
           book's rules text. -->
      <div v-if="riderExtras.length" class="pc-riders" :style="ord('end')">
        <p v-for="(ln, i) in riderExtras" :key="ln.key + i" class="pc-line pc-rider">
          <span class="pc-label">{{ kp(ln.label) }}:</span> {{ kp(ln.text) }}
        </p>
      </div>

      <p v-if="card.sourceBook" class="pc-source">{{ card.sourceBook }}</p>
    </div>
  </div>
</template>

<style scoped>
.pc-classic {
  width: 340px;
  /* Never wider than the container — phone board panes run ~330px
     (right edge clipped in every style). Print sheet opts out. */
  max-width: 100%;
  /* A designed light artifact (same DOM exports to PNG) — browser
     auto-darkening must never repaint it. */
  color-scheme: only light;
  background: #f5efe0;
  color: #1c1a17;
  border: 1px solid #b9ac8c;
  border-radius: 3px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  font-family: "Georgia", "Iowan Old Style", "Palatino Linotype", serif;
  font-size: 13px;
  line-height: 1.4;
  overflow: hidden;
}

.pc-header {
  background: var(--pc-header);
  color: #fff;
  padding: 5px 10px 6px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  /* subtle top sheen like the printed bars */
  background-image: linear-gradient(to bottom, rgba(255, 255, 255, 0.18), rgba(0, 0, 0, 0.08));
}
.pc-name {
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.01em;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.35);
}
.pc-typeline {
  font-size: 10.5px;
  font-style: italic;
  opacity: 0.92;
  white-space: nowrap;
  flex-shrink: 0;
}

.pc-body--ordered { display: flex; flex-direction: column; }
.pc-body { padding: 8px 11px 10px; }

.pc-flavor {
  margin: 0 0 6px;
  font-style: italic;
  color: #4a4437;
  font-size: 12px;
}

.pc-usage-line {
  margin: 0 0 5px;
  font-size: 12px;
}
.pc-usage-word {
  font-weight: 700;
  color: var(--pc-header);
  text-transform: uppercase;
  letter-spacing: 0.03em;
  font-size: 11px;
}
.pc-diamond { color: var(--pc-header); margin: 0 5px; font-size: 10px; vertical-align: middle; }
.pc-keywords { font-weight: 700; color: #2a2620; }

.pc-action-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  background: #e7dcc0;
  border-top: 1px solid #cdbf9d;
  border-bottom: 1px solid #cdbf9d;
  padding: 3px 8px;
  margin: 0 -11px 6px;
  font-size: 12px;
  font-weight: 700;
  color: #33302a;
}
.pc-attacktype { font-weight: 600; font-style: italic; }

.pc-line { margin: 0 0 4px; }
.pc-section-head {
  margin: 6px 0 3px;
  padding: 1px 6px;
  background: color-mix(in srgb, var(--pc-header) 18%, transparent);
  border-left: 3px solid var(--pc-header);
  font-weight: 700;
  color: #1c1a17;
}
.pc-label { font-weight: 700; color: #1c1a17; }
.pc-hit { color: var(--pc-header); }

/* Character-layer block: divider + bronze labels read as an annotation on
   the book text, not part of it. */
.pc-riders {
  margin-top: 7px;
  padding-top: 5px;
  border-top: 1px solid #b9ac8c;
}
.pc-rider { font-size: 12px; }
.pc-rider .pc-label { color: #7a5c1e; }

.pc-source {
  margin: 8px 0 0;
  text-align: right;
  font-size: 10px;
  font-style: italic;
  color: #8a7f68;
}
</style>
