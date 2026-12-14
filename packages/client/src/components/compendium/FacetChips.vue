<script setup lang="ts">
/**
 * Tri-state facet chip groups for the compendium.
 *
 * Each chip cycles: off → include (gold) → exclude (red) → off. Includes
 * within a group are OR'd; excludes drop matches. Counts come from the
 * facets API and reflect every OTHER active filter (selecting a chip never
 * blanks its siblings). The legend keeps the mechanic discoverable —
 * 5e.tools's tri-state pills are powerful but folklore; ours are labeled.
 */
import { ref } from 'vue';

export interface FacetOption { value: string; count: number }
export interface FacetGroup { key: string; label: string; options: FacetOption[] }

const props = defineProps<{
  groups: FacetGroup[];
  includes: Record<string, string[]>;
  excludes: Record<string, string[]>;
  loading?: boolean;
}>();

const emit = defineEmits<{ cycle: [key: string, value: string] }>();

/** Long-tail groups (keywords, sources) collapse to the head. */
const COLLAPSED_COUNT = 10;
const expanded = ref(new Set<string>());
function toggleExpand(key: string) {
  const next = new Set(expanded.value);
  if (next.has(key)) next.delete(key); else next.add(key);
  expanded.value = next;
}

function visibleOptions(g: FacetGroup): FacetOption[] {
  if (expanded.value.has(g.key)) return g.options;
  // Selected chips always stay visible even when the group is collapsed —
  // a hidden active filter is how "where did my results go" happens.
  const head = g.options.slice(0, COLLAPSED_COUNT);
  const activeTail = g.options.slice(COLLAPSED_COUNT)
    .filter(o => stateOf(g.key, o.value) !== 'off');
  return [...head, ...activeTail];
}

function stateOf(key: string, value: string): 'off' | 'include' | 'exclude' {
  if ((props.includes[key] ?? []).includes(value)) return 'include';
  if ((props.excludes[key] ?? []).includes(value)) return 'exclude';
  return 'off';
}

function ariaLabel(g: FacetGroup, o: FacetOption): string {
  const state = stateOf(g.key, o.value);
  const stateText = state === 'include' ? 'included — tap to exclude'
    : state === 'exclude' ? 'excluded — tap to clear'
    : 'tap to include';
  return `${g.label}: ${o.value}, ${o.count} entries, ${stateText}`;
}
</script>

<template>
  <div class="facet-panel" :class="{ 'facet-panel--loading': loading }">
    <p class="facet-legend">Tap a chip to <b class="legend-inc">include</b> · tap again to <b class="legend-exc">exclude</b> · once more to clear</p>
    <div v-for="g in groups.filter(g => g.options.length > 0)" :key="g.key" class="facet-group">
      <span class="facet-group-label">{{ g.label }}</span>
      <div class="facet-chip-row" role="group" :aria-label="`${g.label} filters`">
        <button
          v-for="o in visibleOptions(g)"
          :key="o.value"
          type="button"
          class="facet-chip"
          :class="`facet-chip--${stateOf(g.key, o.value)}`"
          :aria-label="ariaLabel(g, o)"
          @click="emit('cycle', g.key, o.value)"
        >
          <span v-if="stateOf(g.key, o.value) === 'exclude'" class="chip-not" aria-hidden="true">not</span>
          <span class="chip-value">{{ o.value }}</span>
          <span class="chip-count">{{ o.count.toLocaleString() }}</span>
        </button>
        <button
          v-if="g.options.length > COLLAPSED_COUNT"
          type="button"
          class="facet-chip facet-chip--more"
          @click="toggleExpand(g.key)"
        >
          {{ expanded.has(g.key) ? 'Show fewer' : `All ${g.options.length}` }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.facet-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  margin-bottom: var(--space-3);
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius);
  transition: opacity 0.15s;
}
.facet-panel--loading { opacity: 0.6; pointer-events: none; }

.facet-legend {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin: 0;
}
.legend-inc { color: var(--accent-gold); }
.legend-exc { color: var(--accent-red, #d95b5b); }

.facet-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.facet-group-label {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

.facet-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
}

.facet-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 3px 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: 16px;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-family: inherit;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}
.facet-chip:hover { border-color: var(--accent-gold); color: var(--text-primary); }

/* Real thumbs need real targets. */
@media (pointer: coarse) {
  .facet-chip { min-height: 44px; padding: 6px 14px; }
}

.facet-chip--include {
  background: color-mix(in srgb, var(--accent-gold) 16%, var(--bg-surface));
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  font-weight: 600;
}
.facet-chip--exclude {
  background: color-mix(in srgb, var(--accent-red, #d95b5b) 12%, var(--bg-surface));
  border-color: var(--accent-red, #d95b5b);
  color: var(--accent-red, #d95b5b);
  font-weight: 600;
}
.chip-not {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.chip-count {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.facet-chip--include .chip-count,
.facet-chip--exclude .chip-count { color: inherit; opacity: 0.75; }

.facet-chip--more {
  border-style: dashed;
  color: var(--text-muted);
  font-size: var(--text-xs);
}
</style>
