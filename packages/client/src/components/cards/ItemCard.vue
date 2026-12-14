<script setup lang="ts">
/**
 * D&D 4e Item/Equipment Card — colored by item type.
 *
 * Color scheme:
 *   Armor      → Blue
 *   Weapon     → Red
 *   Implement  → Purple
 *   Other/Gear → Neutral gray
 *
 * Reusable across: character sheet, community browser, print layouts.
 */

export interface ItemCardData {
  name: string;
  slot?: string | null;          // 'Armor', 'Main Hand', 'Off-Hand', 'Head', etc.
  itemType?: string | null;      // 'armor', 'weapon', 'implement', 'gear'
  enhancement?: number | null;   // +1, +2, etc.
  level?: number | null;
  goldCost?: number | null;
  properties?: string | null;    // Special properties text
  /** Item power text ("Power (Daily): …") — the mechanically-relevant line
   *  for wondrous items, boons, consumables; previously never modeled. */
  power?: string | null;
  /** Critical line ("Critical: +1d6 fire damage per plus"). */
  critical?: string | null;
  sourceBook?: string | null;
  equipped?: boolean;
  /** Stack size (consumables). Shown as ×N when > 1. */
  quantity?: number;
}

const props = defineProps<{
  item: ItemCardData;
  compact?: boolean;
}>();

const typeClass = (() => {
  const t = (props.item.itemType || props.item.slot || '').toLowerCase();
  if (t.includes('armor') || t.includes('shield')) return 'item--armor';
  if (t.includes('weapon') || t.includes('main hand')) return 'item--weapon';
  if (t.includes('implement')) return 'item--implement';
  return 'item--gear';
})();

const enhancementLabel = (() => {
  if (!props.item.enhancement) return null;
  return `+${props.item.enhancement}`;
})();
</script>

<template>
  <div class="item-card" :class="[typeClass, { compact, equipped: item.equipped }]">
    <!-- Header -->
    <div class="item-card-header">
      <div class="item-card-title">
        <span class="item-card-name">{{ item.name }}</span>
        <span v-if="(item.quantity ?? 1) > 1" class="item-card-qty">×{{ item.quantity }}</span>
        <span v-if="item.slot" class="item-card-slot">{{ item.slot }}</span>
      </div>
      <div class="item-card-badges">
        <span v-if="enhancementLabel" class="item-card-enhancement">{{ enhancementLabel }}</span>
        <span v-if="item.level" class="item-card-level">Lv{{ item.level }}</span>
      </div>
    </div>

    <!-- Body -->
    <div class="item-card-body" v-if="!compact && (item.properties || item.goldCost)">
      <div v-if="item.properties" class="item-card-field">
        <span class="field-label">Properties:</span>
        <span class="field-value">{{ item.properties }}</span>
      </div>
      <div v-if="item.goldCost" class="item-card-cost">
        {{ item.goldCost.toLocaleString() }} gp
      </div>
    </div>
    <!-- Compact keeps a one-line property snippet — a magic item whose card
         shows only its name reads as mundane (full text is a tap away). -->
    <div v-else-if="compact && item.properties" class="item-card-prop-snippet">
      {{ item.properties }}
    </div>

    <!-- Item power + critical: shown in BOTH modes — this is the line that
         makes the item worth carrying. -->
    <div v-if="item.power" class="item-card-power">{{ item.power }}</div>
    <div v-if="item.critical && !compact" class="item-card-field">
      <span class="field-label">Critical:</span>
      <span class="field-value">{{ item.critical }}</span>
    </div>

    <!-- Source -->
    <div v-if="item.sourceBook && !compact" class="item-card-source">
      {{ item.sourceBook }}
    </div>
  </div>
</template>

<style scoped>
.item-card {
  border-radius: var(--border-radius);
  overflow: hidden;
  background: var(--bg-surface);
}

.item--armor { border: 2px solid #2b5ea0; }
.item--weapon { border: 2px solid #9b2c2c; }
.item--implement { border: 2px solid #5b3a8c; }
.item--gear { border: 2px solid #666; }

/* ── Header ──────────────────────────────────────────────── */
.item-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  color: #fff;
  gap: var(--space-2);
}

.item--armor .item-card-header { background: #2b5ea0; }
.item--weapon .item-card-header { background: #9b2c2c; }
.item--implement .item-card-header { background: #5b3a8c; }
.item--gear .item-card-header { background: #666; }

.item-card-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.item-card-name {
  font-size: var(--text-sm);
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-card-slot {
  font-size: var(--text-xs);
  opacity: 0.8;
}

.item-card-badges {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}

.item-card-enhancement {
  font-size: var(--text-sm);
  font-weight: 700;
  background: rgba(255,255,255,0.2);
  padding: 0 var(--space-2);
  border-radius: var(--border-radius-sm);
}

.item-card-level {
  font-size: var(--text-xs);
  font-weight: 600;
  opacity: 0.85;
}

/* ── Body ────────────────────────────────────────────────── */
.item-card-body {
  padding: var(--space-2) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.item-card-field {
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

.item-card-cost {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  font-weight: 600;
}

.item-card-qty {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--accent-gold);
}

.item-card-power {
  padding: 3px 10px 6px;
  font-size: var(--text-xs);
  color: var(--accent-gold);
}

.item-card-prop-snippet {
  /* No bottom PADDING on a line-clamped box: overflow clips at the padding
     box, so the next line's top sliver painted inside the padding — the
     "cut off text" in a user's mobile screenshots. Margin carries the
     spacing instead (margin is outside the clip). */
  padding: 2px 10px 0;
  margin-bottom: 6px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* ── Source ───────────────────────────────────────────────── */
.item-card-source {
  padding: var(--space-1) var(--space-3);
  font-size: 10px;
  color: var(--text-muted);
  border-top: 1px solid var(--border-subtle);
  text-align: right;
}

/* ── Equipped indicator ──────────────────────────────────── */
.item-card.equipped {
  box-shadow: 0 0 0 1px var(--accent-green);
}

/* ── Compact mode ────────────────────────────────────────── */
.item-card.compact .item-card-header { padding: var(--space-1) var(--space-2); }
.item-card.compact .item-card-name { font-size: var(--text-xs); }
</style>
