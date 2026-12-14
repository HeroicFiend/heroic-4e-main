<script setup lang="ts">
/**
 * Interactive magic item card for session mode.
 * Shows item properties and lets player track daily power usage.
 */
import { computed, ref } from 'vue';
import { itemPowerField, itemHasTrackablePower } from '../../utils/itemFields.js';

const props = defineProps<{
  item: {
    id: string;
    name: string;
    type: string | null;
    slot: string | null;
    level?: number | null;
    goldCost?: number | null;
    fields?: Record<string, string>;
    description?: string;
  };
  used?: boolean; // daily power used today
  equipped?: boolean;
  equippedAsWeapon?: boolean;
  equippedAsOffhand?: boolean;
}>();

const emit = defineEmits<{
  (e: 'toggle-used', id: string): void;
}>();

const expanded = ref(false);

const ITEM_FIELDS = ['Property', 'Power', 'Critical', 'Enhancement', 'Weapon', 'Armor'];
// Power fields are inconsistently named in the data ("Power", "Power (Daily)",
// "Utility Power (Consumable ✦ Healing)") — pattern-match instead of the
// exact 'Power' key, which missed most items.
const powerField = computed(() => itemPowerField(props.item.fields));
const hasDailyPower = computed(() => itemHasTrackablePower(props.item.fields));

const equippedLabel = computed(() => {
  if (props.equippedAsWeapon) return 'Main Hand';
  if (props.equippedAsOffhand) return 'Off Hand';
  if (props.equipped) return 'Equipped';
  return null;
});
</script>

<template>
  <div
    class="iic"
    :class="{ 'iic--used': used && hasDailyPower, 'iic--expanded': expanded }"
  >
    <div class="iic-header" @click="expanded = !expanded">
      <span class="iic-expand">{{ expanded ? '▾' : '▸' }}</span>
      <span class="iic-name">{{ item.name }}</span>
      <span v-if="item.slot" class="iic-slot-chip">{{ item.slot }}</span>
      <span v-if="equippedLabel" class="iic-equipped-badge">{{ equippedLabel }}</span>
      <span v-if="item.level" class="iic-level">Lv{{ item.level }}</span>
    </div>

    <div v-if="expanded" class="iic-detail">
      <dl class="iic-fields">
        <template v-for="key in ITEM_FIELDS" :key="key">
          <template v-if="item.fields?.[key]">
            <dt>{{ key }}</dt>
            <dd>{{ item.fields[key] }}</dd>
          </template>
        </template>
        <!-- Variant-named power fields ("Utility Power (Consumable ✦ …)")
             that the fixed key list above misses -->
        <template v-if="powerField && !item.fields?.['Power']">
          <dt>{{ powerField.label }}</dt>
          <dd>{{ powerField.text }}</dd>
        </template>
      </dl>
      <p v-if="item.description" class="iic-desc">{{ item.description }}</p>
    </div>

    <div class="iic-footer">
      <button
        v-if="hasDailyPower"
        class="iic-toggle-btn"
        :class="{ 'iic-toggle-btn--used': used }"
        @click.stop="emit('toggle-used', item.id)"
        :title="used ? 'Restore daily power' : 'Use daily power'"
      >
        {{ used ? '✓ Power Used' : 'Use Daily Power' }}
      </button>
      <span v-else class="iic-no-power">No daily power</span>
      <router-link
        v-if="item.id"
        :to="{ name: 'entry-detail', params: { id: item.id } }"
        class="iic-link"
        title="Full details"
        @click.stop
      >→</router-link>
    </div>
  </div>
</template>

<style scoped>
.iic {
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--accent-gold);
  border-radius: 6px;
  background: var(--bg-surface);
  overflow: hidden;
  transition: opacity 0.2s;
}
.iic--used { opacity: 0.45; }
.iic--used .iic-name { text-decoration: line-through; }

.iic-header {
  display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  cursor: pointer; flex-wrap: wrap;
}
.iic-header:hover { background: var(--bg-hover); }
.iic-expand { font-size: 10px; color: var(--text-muted); width: 12px; flex-shrink: 0; }
.iic-name { font-weight: 600; font-size: var(--text-sm); flex: 1; min-width: 0; }
.iic-level { font-size: var(--text-xs); color: var(--text-muted); }

.iic-slot-chip {
  font-size: 9px; font-weight: 600; padding: 1px 5px; border-radius: 3px;
  background: rgba(212,175,55,0.12); color: var(--accent-gold);
}
.iic-equipped-badge {
  font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px;
  background: rgba(91,189,114,0.12); color: var(--power-at-will);
}

.iic-detail {
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-primary);
}
.iic-fields {
  display: grid; grid-template-columns: auto 1fr; gap: 2px var(--space-3);
  font-size: var(--text-xs); line-height: 1.5;
}
.iic-fields dt { font-weight: 600; color: var(--accent-gold); white-space: nowrap; }
.iic-fields dd { color: var(--text-primary); }
.iic-desc { font-size: var(--text-xs); color: var(--text-secondary); margin-top: var(--space-2); }

.iic-footer {
  display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
}
.iic-toggle-btn {
  font-size: var(--text-xs); font-weight: 600;
  padding: 2px 10px; border-radius: 4px; border: 1px solid;
  cursor: pointer; transition: all 0.15s; background: transparent;
  border-color: var(--accent-purple); color: var(--accent-purple);
}
.iic-toggle-btn:hover { background: rgba(155,109,217,0.12); }
.iic-toggle-btn--used {
  background: var(--bg-secondary); border-color: var(--border-primary); color: var(--text-muted);
}
.iic-no-power { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.iic-link {
  margin-left: auto; color: var(--text-muted); text-decoration: none;
  font-size: var(--text-sm); padding: 0 var(--space-1);
}
.iic-link:hover { color: var(--accent-blue); }
</style>
