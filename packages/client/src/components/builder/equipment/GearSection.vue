<script setup lang="ts">
/**
 * Gear & Inventory section — non-slot items like Adventurer's Kit, ammo, ritual book.
 * Shows recommended gear + owned gear with remove buttons.
 */
import type { RecommendedItem } from '../../../composables/useEquipmentRecommendations.js';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useEquipmentSlots } from '../../../composables/useEquipmentSlots.js';
import { composeItemDisplayName } from '../../../utils/itemName.js';

const props = defineProps<{
  recommendations: RecommendedItem[];
  addingRec: string | null;
  /** True for an owned magic weapon/implement/armor template with no base
   *  under it (the Equipment step's needsBaseItem) — its row gets Base…,
   *  like the slot rows. */
  needsBase?: (item: any) => boolean;
}>();

const emit = defineEmits<{
  buyRecommended: [name: string];
  remove: [item: any];
  /** Buy one more of an owned stackable (ritual components, ammo, potions). */
  addOne: [item: any];
  /** Equip an owned item into its slot (no re-buy through Browse). */
  equip: [item: any];
  preview: [item: any];
  /** Open the entry preview for a SUGGESTED row (name-only — the parent
   *  resolves it). No way to see what a kit actually contains. */
  previewRec: [name: string];
  /** Open the item browser. Optional slot key ('wondrous') scopes the picker;
   *  absent = mundane gear. */
  browse: [slot?: string];
  /** 0.8.304 (gg6tjZQYEbSr2qpieWKQ): enchant a CARRIED weapon, armor or implement — the slot rows
   *  had the button, the inventory never did. */
  enchant: [item: any];
  removeEnchant: [item: any];
  /** Pick the base weapon/implement/armor for a carried unbased template
   *  (the slot rows' Base…; the row stays in the pack). */
  chooseBase: [item: any];
}>();

/** A mundane weapon, armor piece or implement in the inventory can take a magic template, like a slotted one. */
function canEnchant(item: any): boolean {
  if (item.enchantment || item.magicItemType) return false;
  return !!(item.weaponGroup || item.armorType || item.implementGroup);
}

/** The inventory row shows what the item IS: its enchantment by name, a bare enhancement, or a magic item's kind. */
function displayName(item: any): string {
  return composeItemDisplayName(item.name, item.enchantment?.name);
}

const store = useBuilderV3Store();
const { inferSlot } = useEquipmentSlots();

/** Owned gear items (no equipped slot = inventory/gear) */
function ownedGear() {
  return store.selectedEquipmentList.filter(e => !e.equippedSlot);
}

/** Multi-item bundles and plain gear (Adventurer's Kit, ritual components)
 *  have no equipment slot — the Equip button only produced a warning toast.
 *  Keep it for anything with a slot signal: an inferable slot,
 *  a magic item type, or a weapon group (sparse imported rows resolve their
 *  slot from fetched details at equip time). */
function canEquip(item: any): boolean {
  // A poison is applied from the pack, never worn or wielded (DMG p.50).
  if (String(item.magicItemType ?? '').toLowerCase() === 'poison') return false;
  return !!(inferSlot(item) || item.magicItemType || item.weaponGroup || item.armorType);
}
</script>

<template>
  <div class="gear-section">
    <div class="gear-head">
      <h4 class="section-title">Gear &amp; Inventory</h4>
      <div class="gear-head-actions">
        <button class="btn btn--sm" @click="emit('browse')">Browse Gear</button>
        <button class="btn btn--sm" @click="emit('browse', 'wondrous')" title="Bags of holding, everburning torches, and other slotless wonders">Wondrous Items</button>
      </div>
    </div>

    <!-- Suggested for this character: rules-driven (skills, rituals,
         equipped weapons) with the WHY always shown. -->
    <template v-if="recommendations.length">
      <div class="gear-subhead">Suggested for this character</div>
      <div v-for="rec in recommendations" :key="rec.name" class="gear-row rec">
        <span class="rec-star" aria-hidden="true">★</span>
        <div
          class="gear-name-col gear-name-col--clickable"
          role="button"
          tabindex="0"
          :title="`What's in ${rec.name}?`"
          @click="emit('previewRec', rec.name)"
          @keydown.enter.prevent="emit('previewRec', rec.name)"
        >
          <span class="gear-name">{{ rec.name }}</span>
          <span class="gear-reason">{{ rec.reason }}</span>
        </div>
        <span v-if="rec.estimatedCost" class="gear-cost">{{ rec.estimatedCost }} gp</span>
        <button
          class="buy-btn"
          @click="emit('buyRecommended', rec.name)"
          :disabled="addingRec === rec.name"
        >{{ addingRec === rec.name ? '…' : 'Buy' }}</button>
      </div>
    </template>

    <!-- Owned gear -->
    <template v-if="ownedGear().length">
      <div class="gear-subhead">Your items</div>
      <div v-for="item in ownedGear()" :key="item.id" class="gear-row owned" :class="{ magic: item.enchantment || (item as any).magicItemType || (item as any).enhancement }">
        <span class="gear-name owned-name gear-name--clickable" role="button" tabindex="0" :title="`View ${displayName(item)}`"
          @click="emit('preview', item)" @keydown.enter.prevent="emit('preview', item)">{{ displayName(item) }}</span>
        <span v-if="item.enchantment" class="gear-chip gear-chip--ench" :title="item.enchantment.name">✦ {{ item.enchantment.name }}</span>
        <span v-else-if="(item as any).enhancement" class="gear-chip gear-chip--ench">+{{ (item as any).enhancement }}</span>
        <span v-else-if="(item as any).magicItemType" class="gear-chip">{{ (item as any).magicItemType }}</span>
        <span v-if="(item as any).goldCost" class="gear-cost">{{ (item as any).goldCost }} gp</span>
        <button v-if="canEnchant(item)" class="qty-btn" @click="emit('enchant', item)" :aria-label="`Enchant ${item.name}`" title="Enchant — apply a magic weapon/armor template to this item">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 L14.5 9.5 L22 12 L14.5 14.5 L12 22 L9.5 14.5 L2 12 L9.5 9.5 Z" /></svg>
        </button>
        <button v-else-if="item.enchantment" class="qty-btn ench-active" @click="emit('removeEnchant', item)" :aria-label="`Remove ${item.enchantment.name}`" :title="`Remove ${item.enchantment.name}`">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 L14.5 9.5 L22 12 L14.5 14.5 L12 22 L9.5 14.5 L2 12 L9.5 9.5 Z" /></svg>
        </button>
        <button
          v-if="props.needsBase?.(item)"
          class="buy-btn" @click="emit('chooseBase', item)"
          :title="`${item.name} has no base item — pick the weapon, implement or armor it is on`"
          :aria-label="`Choose the base item for ${item.name}`"
        >Base…</button>
        <button v-if="canEquip(item)" class="buy-btn" @click="emit('equip', item)" :title="`Equip ${displayName(item)}`">Equip</button>
        <!-- The count (DPmiPArptqCjRY7UO1xg): "+" was the only
             way to change it, and × took the whole stack. − and a typed
             number now set it; the gold follows. -->
        <span class="gear-stepper" role="group" :aria-label="`How many ${item.name}`">
          <button class="qty-btn" :disabled="(item.quantity ?? 1) <= 1" @click="store.setItemQuantity(item.id, (item.quantity ?? 1) - 1)"
            :aria-label="`One fewer ${item.name}`" title="One fewer">−</button>
          <input class="gear-qty-in ns-off" type="number" min="1" max="9999" :value="item.quantity ?? 1"
            :aria-label="`Count of ${item.name}`" title="How many — the gold spent follows the count"
            @change="store.setItemQuantity(item.id, Number(($event.target as HTMLInputElement).value) || 1)" />
          <button class="qty-btn" @click="emit('addOne', item)" :aria-label="`Buy another ${item.name}`" title="Buy another">+</button>
        </span>
        <button class="remove-btn" @click="emit('remove', item)" aria-label="Remove">&times;</button>
      </div>
    </template>
    <div v-else-if="!recommendations.length" class="gear-empty">
      No gear yet — browse the lists above to stock up.
    </div>
  </div>
</template>

<style scoped>
.gear-section {
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--border-subtle);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.gear-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary);
}
.gear-head-actions { display: flex; gap: var(--space-2); }

.section-title {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  margin: 0;
}

.gear-subhead {
  padding: var(--space-2) var(--space-3) var(--space-1);
  background: var(--bg-surface);
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent-gold);
}

.gear-name-col { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.gear-name-col--clickable { cursor: pointer; border-radius: var(--border-radius-sm); }
.gear-name-col--clickable:hover .gear-name,
.gear-name-col--clickable:focus-visible .gear-name { color: var(--accent-gold); text-decoration: underline; }

.gear-empty {
  padding: var(--space-4) var(--space-3);
  background: var(--bg-surface);
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-align: center;
}

.gear-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  min-height: 40px;
}

.gear-row.rec {
  border-left: 3px solid rgba(196,163,90,0.25);
}

.gear-row.owned {
  border-left: 3px solid var(--accent-green);
  flex-wrap: wrap;
}

.rec-star {
  color: var(--accent-gold);
  font-size: var(--text-xs);
  flex-shrink: 0;
}

.gear-name {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  flex-shrink: 0;
}
.gear-name.owned-name {
  color: var(--text-primary);
  font-weight: 500;
  flex: 1;
}
.gear-name--clickable { cursor: pointer; border-radius: var(--border-radius-sm); }
.gear-name--clickable:hover, .gear-name--clickable:focus-visible { color: var(--accent-gold); text-decoration: underline; }
.gear-row.owned.magic { border-left-color: var(--accent-purple, #9b7fd4); }
.gear-chip {
  font-size: var(--text-2xs); font-weight: 600; padding: 1px 6px; border-radius: var(--border-radius-md); white-space: nowrap; flex-shrink: 0;
  color: var(--text-secondary); background: var(--bg-secondary); border: 1px solid var(--border-subtle);
  max-width: 40%; overflow: hidden; text-overflow: ellipsis;
}
.gear-chip--ench { color: var(--accent-purple, #9b7fd4); border-color: rgba(155,127,212,0.4); background: rgba(155,127,212,0.1); }
.qty-btn.ench-active { color: var(--accent-purple, #9b7fd4); border-color: rgba(155,127,212,0.5); }

.gear-reason {
  font-size: var(--text-2xs);
  line-height: 1.4;
  color: var(--text-muted);
}

.gear-cost {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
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
  flex-shrink: 0;
}
.buy-btn:hover { background: rgba(196,163,90,0.2); }
.buy-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.gear-qty {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--accent-gold);
  flex-shrink: 0;
}

.qty-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: none;
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
  font-size: var(--text-base);
  cursor: pointer;
  border-radius: var(--border-radius-sm);
  transition: all 0.15s ease;
  flex-shrink: 0;
}
.qty-btn:hover:not(:disabled) { color: var(--accent-gold); border-color: var(--accent-gold); }
.qty-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.gear-stepper { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.gear-qty-in {
  width: 48px; height: 28px; text-align: center; flex-shrink: 0;
  background: var(--bg-primary); color: var(--accent-gold); font-weight: 700;
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); font-size: var(--text-xs);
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
  flex-shrink: 0;
}
.remove-btn:hover { color: var(--accent-red); background: rgba(217,91,91,0.1); }

@media (pointer: coarse) {
  .buy-btn { min-height: 42px; min-width: 56px; }
  .remove-btn { width: 42px; height: 42px; }
}

</style>
