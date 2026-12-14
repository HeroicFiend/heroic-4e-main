<script setup lang="ts">
/**
 * SituationToggles — the conditional-modifier row (corpus ask: "Power
 * Attack / CA situational row", asked in both channels).
 *
 * Chips for situations that change the math: Combat Advantage (always
 * offered — flat +2 to attack) plus every distinct conditional rider the
 * character actually owns ("when charging" from Spear Expertise, Power
 * Attack's trade, ...). Toggling one folds the matching bonuses into the
 * computed numbers and drops them from the reminder lines. Session-
 * scoped, shared across sheet variants.
 */
import { computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { useSituations } from '../../composables/usePowerMath.js';

const store = useBuilderV3Store();
const { toggle, isActive } = useSituations();

const CA = 'combat advantage';

/** label → the ORIGINAL conditional text (the fold matches on it). */
const ownConditions = computed((): Array<{ label: string; key: string }> => {
  const seen = new Map<string, { label: string; key: string }>();
  for (const [name, bonuses] of store.context.statBonuses) {
    if (!/:(attack|damage)$/i.test(name)) continue;
    for (const b of bonuses) {
      // 110-char cap: the old 60 silently dropped Bow Expertise's rider
      // ("against a single creature that is not adjacent to any other
      // creature", 62 chars) — no chip, no way to fold it.
      const c = (b.conditional ?? '').trim();
      if (!c || c.length > 110) continue;
      const lower = c.toLowerCase();
      if (lower.includes(CA)) continue; // the CA chip folds these
      if (!seen.has(lower)) {
        seen.set(lower, { key: lower, label: c.replace(/^when(ever)?\s+(you\s+)?/i, '') });
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label)).slice(0, 10);
});
</script>

<template>
  <div class="situations" role="group" aria-label="Situational modifiers">
    <button
      class="sit-chip"
      :class="{ on: isActive(CA) }"
      :aria-pressed="isActive(CA)"
      title="Combat advantage: +2 to attack rolls, plus your 'with combat advantage' riders fold into the numbers"
      @click="toggle(CA)"
    >CA</button>
    <button
      v-for="c in ownConditions"
      :key="c.key"
      class="sit-chip"
      :class="{ on: isActive(c.key) }"
      :aria-pressed="isActive(c.key)"
      :title="'Fold these bonuses into the numbers: ' + c.key"
      @click="toggle(c.key)"
    >{{ c.label }}</button>
  </div>
</template>

<style scoped>
.situations {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.sit-chip {
  background: var(--bg-primary, #14161b);
  color: var(--text-muted, #9a9a98);
  border: 1px solid var(--border-primary, #2a2d35);
  border-radius: 999px;
  padding: 1px 9px;
  font-size: var(--text-xs);
  cursor: pointer;
  white-space: nowrap;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sit-chip.on {
  background: rgba(196, 163, 90, 0.18);
  color: var(--accent-gold, #c4a35a);
  border-color: var(--accent-gold, #c4a35a);
}
</style>
