<script setup lang="ts">
/**
 * D&D 4e Feat Card — gold/amber themed card for feat display.
 *
 * Reusable across: character sheet, community browser, print layouts.
 */

export interface FeatCardData {
  name: string;
  tier?: string | null;       // 'Heroic', 'Paragon', 'Epic'
  prerequisite?: string | null;
  benefit?: string | null;
  sourceBook?: string | null;
  grantedBy?: string | null;  // e.g., "Granted by Race" or feat slot label
}

const props = defineProps<{
  feat: FeatCardData;
  compact?: boolean;
}>();
</script>

<template>
  <div class="feat-card" :class="{ compact }">
    <!-- Header -->
    <div class="feat-card-header">
      <span class="feat-card-name">{{ feat.name }}</span>
      <span v-if="feat.tier" class="feat-card-tier">{{ feat.tier }}</span>
      <span v-if="feat.grantedBy" class="feat-card-granted">{{ feat.grantedBy }}</span>
    </div>

    <!-- Body -->
    <div class="feat-card-body" v-if="!compact">
      <div v-if="feat.prerequisite" class="feat-card-field">
        <span class="field-label">Prerequisite:</span>
        <span class="field-value">{{ feat.prerequisite }}</span>
      </div>
      <div v-if="feat.benefit" class="feat-card-field">
        <span class="field-label">Benefit:</span>
        <span class="field-value">{{ feat.benefit }}</span>
      </div>
    </div>

    <!-- Source -->
    <div v-if="feat.sourceBook && !compact" class="feat-card-source">
      {{ feat.sourceBook }}
    </div>
  </div>
</template>

<style scoped>
.feat-card {
  border-radius: var(--border-radius);
  overflow: hidden;
  background: var(--bg-surface);
  border: 2px solid #9b7d2f;
}

/* ── Header ──────────────────────────────────────────────── */
.feat-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  background: #9b7d2f;
  color: #fff;
  gap: var(--space-2);
}

.feat-card-name {
  font-size: var(--text-sm);
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.feat-card-tier {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  white-space: nowrap;
  flex-shrink: 0;
  opacity: 0.85;
}

.feat-card-granted {
  font-size: var(--text-xs);
  opacity: 0.8;
  white-space: nowrap;
  flex-shrink: 0;
}

/* ── Body ────────────────────────────────────────────────── */
.feat-card-body {
  padding: var(--space-2) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.feat-card-field {
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--text-primary);
}

.field-label {
  font-weight: 700;
  color: var(--text-secondary);
  margin-right: var(--space-1);
}

.field-value {
  color: var(--text-primary);
}

/* ── Source ───────────────────────────────────────────────── */
.feat-card-source {
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-3xs);
  color: var(--text-muted);
  border-top: 1px solid var(--border-subtle);
  text-align: right;
}

/* ── Compact mode ────────────────────────────────────────── */
.feat-card.compact .feat-card-header { padding: var(--space-1) var(--space-2); }
.feat-card.compact .feat-card-name { font-size: var(--text-xs); }
</style>
