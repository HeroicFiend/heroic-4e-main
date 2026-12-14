<script setup lang="ts">
/**
 * Item Property-effect chips — one row of toggle chips for an equipped item's
 * parsed/manual stat bonuses.
 *
 * State per chip:
 *   applied    — folded into a computed number right now (solid gold)
 *   inactive   — enabled=false or condition unmet (hollow; click to enable)
 *   auto       — equip-conditional, gate satisfied (locked ⚿, no toggle)
 *   reminder   — on, but no number to fold into (saves, opportunity attacks,
 *                "when you hit…" triggers) — apply it yourself at the table
 *
 * `mode` controls interactivity:
 *   'builder'  — toggle persists on the character (store.setItemEffectEnabled)
 *   'session'  — toggle is session-only (liveState) — flips mid-combat
 *   'readonly' — display only (e.g. non-session sheet)
 */
import { effectStatLabel } from '@heroic4e/shared/rules/itemProperties.js';

interface EffectView {
  id: string;
  key: string;
  stat: string;
  value: number;
  type: string;
  label: string;          // full sentence (tooltip)
  chip: string;           // "+2 Fort"
  enabled: boolean;       // builder toggle (session seed)
  effectiveEnabled: boolean;
  active: boolean;
  conditionMet: boolean;
  applied: boolean;       // folded into a computed number
  reminder: boolean;      // active but manual (no number to fold into)
  numeric: boolean;
  equipCondition?: string;
  origin: 'parsed' | 'manual';
  alreadyCoded?: boolean;
}

const props = defineProps<{
  effects: EffectView[];
  mode: 'builder' | 'session' | 'readonly';
}>();

const emit = defineEmits<{
  toggle: [effect: EffectView];
  remove: [effect: EffectView];
}>();

function chipClass(fx: EffectView): string {
  if (fx.equipCondition) return fx.active ? 'iec-chip iec-chip--auto' : 'iec-chip iec-chip--auto-off';
  // Active-but-manual (reminder) → dashed; applied → solid; off → hollow.
  if (fx.reminder) return 'iec-chip iec-chip--note';
  if (fx.applied) return 'iec-chip iec-chip--on';
  return 'iec-chip iec-chip--off';
}

// Equip-conditional chips are auto — never a manual toggle target.
function toggleable(fx: EffectView): boolean {
  return props.mode !== 'readonly' && !fx.equipCondition;
}

function tooltip(fx: EffectView): string {
  const parts = [fx.label];
  if (fx.equipCondition) parts.push(fx.active ? '(active — condition met)' : '(condition not met)');
  else if (fx.reminder) parts.push('(reminder — apply this yourself; it only counts in specific situations)');
  else if (fx.applied) parts.push('(applied to your numbers)');
  if (fx.alreadyCoded) parts.push('(already applied by the item\'s own rules)');
  return parts.join(' ');
}
</script>

<template>
  <div v-if="effects.length" class="iec-row">
    <button
      v-for="fx in effects"
      :key="fx.id"
      :class="chipClass(fx)"
      :title="tooltip(fx)"
      :disabled="!toggleable(fx)"
      @click.stop="toggleable(fx) && emit('toggle', fx)"
    >
      <span v-if="fx.equipCondition" class="iec-glyph">⚿</span>
      <span v-else-if="fx.reminder" class="iec-glyph" title="apply manually">⚑</span>
      <span v-else-if="toggleable(fx)" class="iec-glyph">{{ fx.applied ? '✓' : '○' }}</span>
      <span class="iec-label">{{ fx.chip }}</span>
      <span v-if="fx.type === 'shield'" class="iec-type">shield</span>
      <button
        v-if="fx.origin === 'manual' && mode === 'builder'"
        class="iec-del"
        title="Remove this bonus"
        @click.stop="emit('remove', fx)"
      >×</button>
    </button>
  </div>
</template>

<style scoped>
.iec-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.iec-chip {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: var(--text-3xs); font-weight: 600; line-height: 1.4;
  padding: 1px 6px; border-radius: var(--border-radius-md); cursor: default;
  border: 1px solid transparent; background: transparent;
  color: var(--text-muted); transition: all 0.12s ease;
}
.iec-chip:not(:disabled) { cursor: pointer; }
.iec-glyph { font-size: var(--text-3xs); opacity: 0.85; }
.iec-type { font-size: var(--text-3xs); opacity: 0.7; text-transform: uppercase; letter-spacing: 0.03em; }

/* active numeric — solid gold */
.iec-chip--on {
  background: rgba(196,163,90,0.16); border-color: rgba(196,163,90,0.4);
  color: var(--accent-gold);
}
/* enabled-off / condition-unmet numeric — hollow */
.iec-chip--off { border-color: var(--border-primary); color: var(--text-muted); }
.iec-chip--off:hover { border-color: var(--accent-gold); color: var(--accent-gold); }

/* equip-conditional auto (locked) */
.iec-chip--auto {
  background: rgba(91,189,114,0.14); border-color: rgba(91,189,114,0.4);
  color: var(--power-at-will, #5bbd72); cursor: default;
}
.iec-chip--auto-off { border-color: var(--border-subtle); color: var(--text-muted); opacity: 0.6; cursor: default; }

/* note-only (attack/damage/saves) — muted, dashed */
.iec-chip--note {
  border: 1px dashed rgba(155,109,217,0.5); color: var(--accent-purple, #9b6dd9);
}
.iec-chip--note-off { border: 1px dashed var(--border-subtle); color: var(--text-muted); opacity: 0.6; }

.iec-del {
  border: none; background: none; color: inherit; cursor: pointer;
  font-size: var(--text-xs); line-height: 1; padding: 0 0 0 2px; opacity: 0.6;
}
.iec-del:hover { opacity: 1; color: var(--accent-red); }
</style>
