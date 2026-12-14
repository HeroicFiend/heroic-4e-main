<script setup lang="ts">
/**
 * Modern power card — clean, flat, sans-serif alternative to the book look.
 * Self-contained concrete colours so it exports to PNG cleanly.
 */
import { computed } from 'vue';
import { cardText as kp } from '../../utils/keepParentheticals.js';
import type { PowerCard } from './types.js';
import { modernUsageColor } from './types.js';

const props = defineProps<{ card: PowerCard }>();
const accent = computed(() => modernUsageColor(props.card.usage));
const keywordLine = computed(() => (props.card.keywords || []).filter(Boolean).join(' · '));
// Character-layer rider lines render below a divider, after Sustain/Special
// (see PowerCardClassic — "it all bleeds in together").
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
  <div class="pm" :style="{ '--pm-accent': accent }">
    <div class="pm-bar" />
    <div class="pm-head">
      <div class="pm-name">{{ card.name || 'Unnamed Power' }}</div>
      <div class="pm-tags">
        <span v-if="card.usage" class="pm-usage">{{ card.usage }}</span>
        <span v-if="card.typeLine" class="pm-type">{{ card.typeLine }}</span>
      </div>
    </div>
    <div class="pm-body" :class="{ 'pm-body--ordered': card.bodyOrder }">
      <p v-if="card.flavor" class="pm-flavor">{{ card.flavor }}</p>
      <p v-if="keywordLine" class="pm-keywords">{{ keywordLine }}</p>
      <div v-if="card.actionType || card.attackType" class="pm-meta">
        <span v-if="card.actionType">{{ card.actionType }}</span>
        <span v-if="card.attackType">{{ card.attackType }}</span>
      </div>
      <p v-if="card.prerequisite" class="pm-line"><b>Prerequisite</b> {{ kp(card.prerequisite) }}</p>
      <p v-if="card.requirement" class="pm-line"><b>Requirement</b> {{ kp(card.requirement) }}</p>
      <p v-if="card.trigger" class="pm-line"><b>Trigger</b> {{ kp(card.trigger) }}</p>
      <p v-if="card.target" class="pm-line" :style="ord('target')"><b>{{ card.targetLabel || 'Target' }}</b> {{ kp(card.target) }}</p>
      <p v-if="card.attack" class="pm-line" :style="ord('attack')"><b>Attack</b> {{ kp(card.attack) }}</p>
      <p v-if="card.hit" class="pm-line pm-hit" :style="ord('hit')"><b>Hit</b> {{ kp(card.hit) }}</p>
      <p v-if="card.miss" class="pm-line" :style="ord('miss')"><b>Miss</b> {{ kp(card.miss) }}</p>
      <p v-if="card.effect" class="pm-line" :style="ord('effect')"><b>Effect</b> {{ kp(card.effect) }}</p>
      <p
        v-for="(ln, i) in bookExtras"
        :key="ln.key + i"
        class="pm-line"
        :class="{ 'pm-hit': ln.label === 'Hit', 'pm-section-head': ln.header }"
        :style="ord('x:' + ln.key)"
      >
        <template v-if="ln.header">{{ ln.label }}</template>
        <template v-else><b>{{ kp(ln.label) }}</b> {{ kp(ln.text) }}</template>
      </p>
      <p v-if="card.sustain" class="pm-line" :style="ord('end')"><b>{{ kp(card.sustainLabel || 'Sustain') }}</b> {{ kp(card.sustain) }}</p>
      <p v-if="card.special" class="pm-line" :style="ord('end')"><b>Special</b> {{ kp(card.special) }}</p>
      <div v-if="riderExtras.length" class="pm-riders" :style="ord('end')">
        <p v-for="(ln, i) in riderExtras" :key="ln.key + i" class="pm-line pm-rider">
          <b>{{ kp(ln.label) }}</b> {{ kp(ln.text) }}
        </p>
      </div>
      <p v-if="card.sourceBook" class="pm-source">{{ card.sourceBook }}</p>
    </div>
  </div>
</template>

<style scoped>
.pm {
  width: 340px;
  /* Never wider than the container — phone board panes run ~330px
     (right edge clipped in every style). Print sheet opts out. */
  max-width: 100%;
  /* A designed light artifact (same DOM exports to PNG) — browser
     auto-darkening must never repaint it (Chrome's auto dark
     inverted the white card and erased the Daily black bar/pill). */
  color-scheme: only light;
  background: #ffffff;
  color: #1e2024;
  border: 1px solid #e2e4e8;
  border-radius: 10px;
  overflow: hidden;
  font-family: -apple-system, "Segoe UI", system-ui, Roboto, sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}
.pm-bar { height: 6px; background: var(--pm-accent); }
.pm-head { padding: 10px 12px 6px; }
.pm-name { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
.pm-tags { display: flex; align-items: center; gap: 8px; margin-top: 3px; }
.pm-usage {
  font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: #fff; background: var(--pm-accent); padding: 1px 7px; border-radius: 999px;
}
.pm-type { font-size: 11px; color: #7a808a; }
.pm-body--ordered { display: flex; flex-direction: column; }
.pm-body { padding: 0 12px 12px; }
.pm-flavor { margin: 6px 0; font-style: italic; color: #5c626c; font-size: 12px; }
.pm-keywords { margin: 6px 0; font-weight: 600; color: #3a3f47; font-size: 11.5px; }
.pm-meta {
  display: flex; justify-content: space-between; gap: 10px;
  background: #f4f5f7; border-radius: 6px; padding: 4px 9px; margin: 6px 0;
  font-size: 11.5px; font-weight: 600; color: #454b54;
}
.pm-line { margin: 3px 0; }
.pm-section-head {
  margin-top: 6px;
  padding: 1px 6px;
  border-left: 3px solid currentColor;
  font-weight: 700;
  opacity: 0.95;
}
.pm-line b { color: var(--pm-accent); font-weight: 700; margin-right: 5px; }
.pm-hit b { color: var(--pm-accent); }

/* Character-layer block: divider + bronze labels — your gear/feat math,
   visually apart from the power's own rules. */
.pm-riders {
  margin-top: 7px;
  padding-top: 5px;
  border-top: 1px solid #e2e4e8;
}
.pm-rider { font-size: 12px; }
.pm-rider b { color: #8a6d1e; }
.pm-source { margin-top: 8px; text-align: right; font-size: 10px; color: #9aa0a8; }
</style>
