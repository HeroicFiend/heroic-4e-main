<script setup lang="ts">
/**
 * Single equipment slot row — shows equipped item or recommendation.
 * Handles: buy recommended, browse for slot, remove item, mode toggles.
 */
import { computed } from 'vue';
import type { RecommendedItem } from '../../../composables/useEquipmentRecommendations.js';
import { displaySlotLabel } from '../../../composables/equipmentSlot.js';
import { computeSpentGold } from '../../../composables/equipmentGold.js';

const props = defineProps<{
  slot: string;
  item?: any;                    // Equipped StoredEquipItem (if filled)
  recommendation?: RecommendedItem;  // Suggestion for empty slot
  adding?: boolean;              // Loading state when buying rec
  isProficient?: boolean;
  /** Usable with a limit (a superior implement wielded as a plain one: its
   *  properties need Superior Implement Training) — a note, not the warning. */
  proficiencyNote?: string;
  canToggleMode?: boolean;       // weapon/implement toggle
  isVersatile?: boolean;         // 1H/2H toggle
  hasAlternateSlot?: boolean;    // slot swap available
  enchantable?: boolean;         // weapon/armor/shield/implement slots
  canDraw?: boolean;             // embedded slot: draw the weapon into a hand
  canStow?: boolean;             // hand slot: stow the weapon into a free arm
  augmentable?: boolean;         // weapon/implement slots (dragonshard augments)
  /** Multiple wielded implements: show the attack-implement picker. */
  canAttackImplement?: boolean;
  isAttackImplement?: boolean;
  /** The only implement-capable item in hand: the star is lit and says so, and there is nothing to toggle. */
  attackImplementOnly?: boolean;
  /** A magic template with no base item under it (Goblin Totem +1 alone
   *  in the main hand) — offer to pick the base in place. */
  needsBase?: boolean;
}>();

/** The row's TRUE paid cost — base + enchant + augment, honoring each
 *  piece's own free flag (launch-day report: a free base displayed
 *  "free" over a paid +2 enchant, and a paid base showed only its own
 *  30 gp). Same math the budget bar uses — one source of truth. */
const rowPaid = computed(() => (props.item ? computeSpentGold([props.item]) : 0));

const emit = defineEmits<{
  browse: [slot: string];
  buyRecommended: [name: string, slot: string];
  remove: [item: any];
  /** part: which piece of a composite to preview — the name targets the
   *  BASE, each chip targets ITS OWN template. 'enchant' and 'augment'
   *  are distinct: with both attached, a shared 'attached' always
   *  resolved to the enchantment, so clicking a dragonshard showed the
   *  enchantment's description. 'attached' kept for callers
   *  with a single template. */
  preview: [item: any, part?: 'base' | 'attached' | 'enchant' | 'augment'];
  toggleMode: [item: any];
  toggleVersatile: [item: any];
  swapSlot: [item: any];
  draw: [item: any];
  stow: [item: any];
  /** Slot → carried (equippedSlot cleared). The row stays owned. */
  unequip: [item: any];
  enchant: [item: any];
  removeEnchant: [item: any];
  augment: [item: any];
  removeAugment: [item: any];
  /** Mark this wielded implement as the one attacks compute through. */
  attackImplement: [item: any];
  /** Pick the base weapon/implement/armor for an unbased template. */
  chooseBase: [item: any];
}>();

const label = displaySlotLabel(props.slot);
</script>

<template>
  <div
    class="slot-row"
    :class="{
      filled: !!item,
      empty: !item,
      'has-rec': !item && !!recommendation,
      'not-proficient': item && isProficient === false,
      'has-note': !!item && isProficient !== false && !!proficiencyNote,
    }"
  >
    <!-- Slot label -->
    <span class="slot-label">{{ label }}</span>

    <!-- Filled: show equipped item -->
    <template v-if="item">
      <button class="slot-item" @click="emit('preview', item, 'base')">
        <span class="item-name">{{ item.name }}<span v-if="(item.quantity ?? 1) > 1" class="item-qty"> ×{{ item.quantity }}</span></span>
        <span v-if="item.enchantment" class="item-ench-chip" :title="`View ${item.enchantment.name}`"
          @click.stop="emit('preview', item, 'enchant')">
          {{ item.enchantment.name }}
        </span>
        <span v-else-if="item.enhancement" class="item-enh">+{{ item.enhancement }}</span>
        <span v-if="item.augment" class="item-aug-chip" :title="`View ${item.augment.name}`"
          @click.stop="emit('preview', item, 'augment')">
          {{ item.augment.name }}
        </span>
        <span v-if="isProficient === false" class="prof-warn" title="Not proficient"><UiGlyph name="triangle-alert" /></span>
        <span v-else-if="proficiencyNote" class="prof-note" :title="proficiencyNote" :aria-label="proficiencyNote">ⓘ</span>
      </button>
      <div class="slot-actions">
        <!-- Mode toggles -->
        <button v-if="canToggleMode" class="action-btn" @click="emit('toggleMode', item)"
          :title="(item as any).equipmentMode === 'implement' ? 'Switch to weapon' : 'Switch to implement'">
          {{ (item as any).equipmentMode === 'implement' ? 'Impl' : 'Wpn' }}
        </button>
        <button v-if="isVersatile" class="action-btn" @click="emit('toggleVersatile', item)"
          :title="(item as any).versatileMode === '2h' ? 'Switch to one-handed' : 'Switch to two-handed'">
          {{ (item as any).versatileMode === '2h' ? '2H' : '1H' }}
        </button>
        <button v-if="hasAlternateSlot" class="action-btn" @click="emit('swapSlot', item)" title="Swap slot">
          ⇄
        </button>
        <button v-if="canDraw" class="action-btn" @click="emit('draw', item)"
          title="Draw — move this weapon from the arm to a free hand (minor action at the table)">
          Draw
        </button>
        <button v-if="canStow" class="action-btn" @click="emit('stow', item)"
          title="Stow — retract this weapon into a free arm (minor action at the table)">
          Stow
        </button>
        <!-- Attack implement picker. With TWO+ wielded implement-capable items it is a choice (RAW: the wielder
             chooses; the automatic tiebreak guessed wrong for staff+tome). With ONE (0.8.348) it shows lit
             so a single held implement reads as chosen, and does nothing on a click. -->
        <button
          v-if="canAttackImplement"
          class="action-btn"
          :class="{ 'atk-impl-active': isAttackImplement, 'atk-impl-only': attackImplementOnly }"
          :aria-pressed="!!isAttackImplement"
          @click="emit('attackImplement', item)"
          :title="attackImplementOnly
            ? 'Your implement attacks use this — it is the only implement you are holding'
            : isAttackImplement
              ? 'Attacks compute through this implement (click to let the engine pick automatically)'
              : 'Compute attacks through this implement — its enhancement, properties, and expertise apply'"
        >★</button>
        <!-- Enchant toggle: outlined sparkle = add, filled purple = active
             (click to remove). SVG, not emoji — the emoji glyph rendered
             inconsistently across platforms. -->
        <button
          v-if="needsBase"
          class="action-btn action-btn--base" @click="emit('chooseBase', item)"
          :title="`${item.name} has no base item — pick the weapon, implement or armor it is on`"
          :aria-label="`Choose the base item for ${item.name}`"
        >Base…</button>
        <button
          v-else-if="enchantable && !item.enchantment"
          class="action-btn action-btn--icon" @click="emit('enchant', item)"
          title="Enchant — apply a magic weapon/armor template to this item"
          aria-label="Enchant item"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 2 L14.5 9.5 L22 12 L14.5 14.5 L12 22 L9.5 14.5 L2 12 L9.5 9.5 Z" />
          </svg>
        </button>
        <button
          v-else-if="item.enchantment"
          class="action-btn action-btn--icon ench-active" @click="emit('removeEnchant', item)"
          :title="`Remove ${item.enchantment.name}`"
          :aria-label="`Remove ${item.enchantment.name}`"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
            <path d="M12 2 L14.5 9.5 L22 12 L14.5 14.5 L12 22 L9.5 14.5 L2 12 L9.5 9.5 Z" />
          </svg>
        </button>
        <!-- Dragonshard augment: outlined diamond = attach, filled gold =
             active (click to remove). One shard per item, per the book. -->
        <button
          v-if="augmentable && !item.augment"
          class="action-btn action-btn--icon" @click="emit('augment', item)"
          title="Attach shard — affix a dragonshard augment to this item"
          aria-label="Attach dragonshard augment"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 2 L20 9 L12 22 L4 9 Z M4 9 L20 9" />
          </svg>
        </button>
        <button
          v-else-if="item.augment"
          class="action-btn action-btn--icon aug-active" @click="emit('removeAugment', item)"
          :title="`Remove ${item.augment.name}`"
          :aria-label="`Remove ${item.augment.name}`"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
            <path d="M12 2 L20 9 L12 22 L4 9 Z" />
          </svg>
        </button>
        <span v-if="rowPaid === 0" class="item-cost item-cost-free" title="Taken without paying — not counted against your gold">free</span>
        <span v-else class="item-cost"
          :title="(item as any).acquiredFree ? 'Base taken free — this is the paid enchantment\'s cost' : undefined"
        >{{ rowPaid }} gp</span>
        <button
          class="action-btn" @click="emit('unequip', item)"
          title="Unequip — keep it in your pack (carried items add no bonuses)"
          aria-label="Unequip item"
        >⤓</button>
        <button class="remove-btn" @click="emit('remove', item)" aria-label="Remove item">&times;</button>
      </div>
      <div v-if="isProficient !== false && proficiencyNote" class="slot-note">{{ proficiencyNote }}</div>
    </template>

    <!-- Empty with recommendation -->
    <template v-else-if="recommendation">
      <span class="rec-name">
        <span class="rec-star">★</span>
        {{ recommendation.name }}
      </span>
      <div class="slot-actions">
        <span v-if="recommendation.estimatedCost" class="rec-cost">{{ recommendation.estimatedCost }} gp</span>
        <button
          class="buy-btn"
          @click="emit('buyRecommended', recommendation.name, props.slot)"
          :disabled="adding"
        >{{ adding ? '...' : 'Buy' }}</button>
        <button class="browse-btn" @click="emit('browse', slot)">Browse</button>
      </div>
    </template>

    <!-- Empty, no recommendation -->
    <template v-else>
      <span class="empty-label">— empty —</span>
      <button class="browse-btn" @click="emit('browse', slot)">Browse</button>
    </template>
  </div>
</template>

<style scoped>
.slot-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  min-height: 44px;
  background: var(--bg-surface);
  border-left: 3px solid transparent;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.slot-row:hover { background: var(--bg-hover); }
.slot-row.filled { border-left-color: var(--accent-gold); }
.slot-row.has-rec { border-left-color: rgba(196,163,90,0.25); }
.slot-row.not-proficient { border-left-color: var(--accent-red); }
.slot-row.has-note { flex-wrap: wrap; }
.slot-note {
  flex-basis: 100%;
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.4;
}
.prof-note { font-size: var(--text-xs); color: var(--text-muted); flex-shrink: 0; }

.slot-label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  min-width: 70px;
  flex-shrink: 0;
}

.slot-item {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  background: none;
  border: none;
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  min-width: 0;
}
.slot-item:hover .item-name { color: var(--accent-gold); }
.item-qty { color: var(--text-muted, #999); font-weight: 400; font-size: 0.85em; }

.item-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.15s ease;
}

.item-enh {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--accent-green);
  padding: 0 var(--space-1);
  border: 1px solid rgba(91,189,114,0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(91,189,114,0.08);
  flex-shrink: 0;
}

.item-ench-chip {
  font-size: var(--text-xs);
  font-weight: 600;
  color: color-mix(in srgb, var(--accent-purple) 65%, var(--chip-ink, #fff));
  padding: 1px 6px;
  border: 1px solid rgba(155,109,217,0.35);
  border-radius: var(--border-radius-sm);
  background: rgba(155,109,217,0.1);
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 40%;
}

.item-aug-chip {
  font-size: var(--text-xs);
  font-weight: 600;
  color: color-mix(in srgb, var(--accent-gold) 65%, var(--chip-ink, #fff));
  padding: 1px 6px;
  border: 1px solid rgba(196,163,90,0.35);
  border-radius: var(--border-radius-sm);
  background: rgba(196,163,90,0.1);
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 40%;
}

.prof-warn {
  font-size: var(--text-xs);
  color: var(--accent-red);
  flex-shrink: 0;
}

.slot-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

.item-cost, .rec-cost {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  font-weight: 600;
  white-space: nowrap;
}

.item-cost-free {
  color: var(--text-muted);
  font-style: italic;
}

.rec-name {
  flex: 1;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.rec-star {
  color: var(--accent-gold);
  font-size: var(--text-xs);
  flex-shrink: 0;
}

.empty-label {
  flex: 1;
  font-size: var(--text-sm);
  color: var(--text-muted);
  font-style: italic;
}

.buy-btn {
  padding: var(--space-1) var(--space-2);
  background: rgba(196,163,90,0.1);
  border: 1px solid rgba(196,163,90,0.3);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  min-height: 32px;
}
.buy-btn:hover { background: rgba(196,163,90,0.2); }
.buy-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.browse-btn {
  padding: var(--space-1) var(--space-2);
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
  min-height: 32px;
}
.browse-btn:hover { border-color: var(--accent-gold); color: var(--text-primary); }

/* Comfortable toggle buttons — the old 10px/2px versions were squint-and-
 * miss targets (the maintainer, 2026-07-24). */
.atk-impl-active {
  color: var(--accent-gold, #c4a35a);
  border-color: var(--accent-gold, #c4a35a);
}
.atk-impl-only { cursor: default; }

.action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  min-width: 32px;
  padding: 2px var(--space-2);
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition: all 0.15s ease;
}
.action-btn:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
.action-btn--icon { padding: 2px; min-width: 28px; }
.ench-active {
  color: var(--accent-purple);
  border-color: color-mix(in srgb, var(--accent-purple) 40%, transparent);
  background: color-mix(in srgb, var(--accent-purple) 10%, transparent);
}
.ench-active:hover { color: var(--accent-red); border-color: var(--accent-red); }
.aug-active {
  color: var(--accent-gold);
  border-color: color-mix(in srgb, var(--accent-gold) 40%, transparent);
  background: color-mix(in srgb, var(--accent-gold) 10%, transparent);
}
.aug-active:hover { color: var(--accent-red); border-color: var(--accent-red); }
@media (pointer: coarse) {
  .action-btn { min-height: 36px; min-width: 40px; }
}

.action-btn--base {
  color: var(--accent-gold, var(--text-primary));
  border-color: var(--accent-gold, var(--border-primary));
}

.remove-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-lg);
  cursor: pointer;
  border-radius: var(--border-radius-sm);
  transition: all 0.15s ease;
}
.remove-btn:hover { color: var(--accent-red); background: rgba(217,91,91,0.1); }

@media (max-width: 767px) {
  .slot-label { min-width: 55px; font-size: var(--text-3xs); }
  .browse-btn, .buy-btn { min-height: 36px; padding: var(--space-1) var(--space-2); }
  /* Filled rows: the action chips (Wpn/✦/◇/cost/×) crushed the item name
     to a letter or two, leaving almost nothing to tap. Wrap the
     actions onto their own line — the name gets the whole first line as
     its tap target. */
  .slot-row.filled { flex-wrap: wrap; }
  .slot-row.filled .slot-item { flex: 1 1 0; min-width: 0; min-height: 36px; }
  .slot-row.filled .slot-actions {
    flex-basis: 100%;
    justify-content: flex-end;
  }
  .item-ench-chip, .item-aug-chip { max-width: 55%; }
}
</style>
