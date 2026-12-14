<script setup lang="ts">
import { computed } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import MonsterStatBlock from './MonsterStatBlock.vue';

const store = useMonsterBuilderStore();
const previewMonster = computed(() => store.finalize());
</script>

<template>
  <div class="stat-preview-wrap">
    <div class="preview-title">Live Preview</div>
    <MonsterStatBlock :monster="previewMonster" :compact="true" />
  </div>
</template>

<style scoped>
.stat-preview-wrap { }
.preview-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #666);
  margin-bottom: 8px;
}
</style>
