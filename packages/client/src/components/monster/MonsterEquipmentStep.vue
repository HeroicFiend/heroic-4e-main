<script setup lang="ts">
import { ref } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';

const store = useMonsterBuilderStore();
const newItem = ref('');

const COMMON_EQUIPMENT = [
  'longsword', 'greatsword', 'battleaxe', 'warhammer', 'mace',
  'dagger', 'longbow', 'shortbow', 'crossbow', 'javelin',
  'staff', 'wand', 'orb', 'holy symbol',
  'chainmail', 'plate armor', 'leather armor', 'scale armor', 'hide armor',
  'shield', 'heavy shield',
];

function addItem(): void {
  if (!newItem.value.trim()) return;
  store.addEquipment(newItem.value.trim());
  newItem.value = '';
}

function quickAdd(item: string): void {
  store.addEquipment(item);
}
</script>

<template>
  <div class="equipment-step">
    <div class="section-title">Equipment ({{ store.monster.equipment?.length ?? 0 }})</div>

    <div v-if="(store.monster.equipment?.length ?? 0) === 0" class="empty-state">
      No equipment. Most monsters don't need detailed equipment lists — add items only if relevant to the stat block.
    </div>

    <div v-else class="item-list">
      <div v-for="(item, i) in store.monster.equipment" :key="i" class="item-row">
        <span>{{ item }}</span>
        <button class="remove-btn" @click="store.removeEquipment(i)">✕</button>
      </div>
    </div>

    <div class="add-row">
      <input v-model="newItem" class="field-input" placeholder="Add equipment..." @keydown.enter="addItem" />
      <button class="add-btn" :disabled="!newItem.trim()" @click="addItem">+ Add</button>
    </div>

    <div class="quick-section">
      <div class="section-subtitle">Quick Add</div>
      <div class="quick-grid">
        <button
          v-for="item in COMMON_EQUIPMENT"
          :key="item"
          class="quick-btn"
          @click="quickAdd(item)"
        >
          + {{ item }}
        </button>
      </div>
    </div>

    <!-- Flavor text -->
    <div class="flavor-section">
      <div class="section-subtitle">Description / Flavor Text</div>
      <textarea
        v-model="store.monster.description"
        class="field-textarea"
        rows="3"
        placeholder="A brief description of the monster's appearance, behavior, and combat style..."
      />
      <textarea
        v-model="store.monster.flavor"
        class="field-textarea"
        rows="2"
        placeholder="Flavor quote (optional): 'The shadows move with a life of their own...'"
      />
    </div>
  </div>
</template>

<style scoped>
.equipment-step { display: flex; flex-direction: column; gap: 14px; }
.section-title { font-size: var(--text-sm); font-weight: 700; color: var(--text-secondary, #aaa); }
.section-subtitle { font-size: var(--text-xs); font-weight: 600; color: var(--text-muted, #888); margin-bottom: 6px; }
.empty-state { padding: 16px; color: var(--text-muted, #666); font-size: var(--text-sm); text-align: center; }

.item-list { display: flex; flex-direction: column; gap: 4px; }
.item-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 5px 10px; background: var(--bg-surface, #191c22);
  border-radius: var(--border-radius-sm); font-size: var(--text-base);
}
.remove-btn {
  background: none; border: none; color: var(--text-muted, #555); cursor: pointer;
}
.remove-btn:hover { color: var(--accent-red); }

.add-row { display: flex; gap: 6px; }
.field-input {
  flex: 1; background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 10px; font-size: var(--text-base);
}
.add-btn {
  padding: 6px 14px; border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius);
  background: none; color: var(--accent-light, #9e7fcb); font-size: var(--text-sm); cursor: pointer;
}
.add-btn:disabled { opacity: 0.35; }

.quick-section { border-top: 1px solid var(--border-color, #2a2d35); padding-top: 10px; }
.quick-grid { display: flex; flex-wrap: wrap; gap: 4px; }
.quick-btn {
  padding: 3px 8px; border: 1px dashed var(--border-color, #444); border-radius: var(--border-radius-sm);
  background: none; color: var(--text-secondary, #aaa); font-size: var(--text-2xs); cursor: pointer;
}
.quick-btn:hover { border-color: var(--accent, #7b5ea7); color: var(--accent-light, #9e7fcb); }

.flavor-section { border-top: 1px solid var(--border-color, #2a2d35); padding-top: 10px; }
.field-textarea {
  width: 100%; background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 10px;
  font-size: var(--text-sm); resize: vertical; font-family: inherit; margin-bottom: 6px;
}
</style>
