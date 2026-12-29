<script setup lang="ts">
import { ref } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { useFirebaseAuth } from '../../firebase.js';
import { MONSTER_ROLE_LABELS, MONSTER_GROUP_ROLE_LABELS, type MonsterRole, type MonsterGroupRole } from '@heroic4e/shared';

const store = useMonsterBuilderStore();
const { currentUser } = useFirebaseAuth();

const qLevel = ref(1);
const qRole = ref<MonsterRole>('brute');
const qGroupRole = ref<MonsterGroupRole>('standard');

function generate(): void {
  store.quickGenerate(qLevel.value, qRole.value, qGroupRole.value, currentUser.value?.uid ?? '');
}
</script>

<template>
  <div class="quick-gen">
    <div class="quick-title">Quick Monster</div>
    <div class="quick-fields">
      <div class="quick-field">
        <label>Lvl</label>
        <input v-model.number="qLevel" type="number" min="1" max="40" class="quick-input" />
      </div>
      <div class="quick-field">
        <label>Role</label>
        <select v-model="qRole" class="quick-select">
          <option v-for="[id, label] in Object.entries(MONSTER_ROLE_LABELS)" :key="id" :value="id">{{ label }}</option>
        </select>
      </div>
      <div class="quick-field">
        <label>Group</label>
        <select v-model="qGroupRole" class="quick-select">
          <option v-for="[id, label] in Object.entries(MONSTER_GROUP_ROLE_LABELS)" :key="id" :value="id">{{ label }}</option>
        </select>
      </div>
    </div>
    <button class="quick-btn" @click="generate">Generate Instant Monster</button>
  </div>
</template>

<style scoped>
.quick-gen { padding: 8px 12px; }
.quick-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #666); margin-bottom: 6px;
}
.quick-fields { display: flex; gap: 4px; margin-bottom: 6px; }
.quick-field { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.quick-field:first-child { flex: 0 0 calc(34px + var(--ns-width)); }
.quick-field label { font-size: var(--text-3xs); color: var(--text-muted, #666); }
.quick-input, .quick-select {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8);
  padding: 3px 2px; font-size: var(--text-2xs); width: 100%;
}
.quick-input { text-align: center; }
.quick-select { padding-right: 0; }
.quick-input::-webkit-inner-spin-button,
.quick-input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.quick-input[type=number] { -moz-appearance: textfield; }
.quick-btn {
  width: 100%; padding: 5px;
  background: var(--accent, #7b5ea7); border: none; border-radius: var(--border-radius);
  color: #fff; font-size: var(--text-xs); font-weight: 600; cursor: pointer;
}
.quick-btn:hover { background: var(--accent-light, #9e7fcb); }
</style>
