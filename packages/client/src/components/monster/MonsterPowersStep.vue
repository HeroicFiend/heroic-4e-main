<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import type { MonsterPower } from '@heroic4e/shared';
import { POWER_TEMPLATES } from '../../data/monsterTraitLibrary.js';
import MonsterPowerModal from './MonsterPowerModal.vue';

const store = useMonsterBuilderStore();

const showModal = ref(false);
const editingPower = ref<MonsterPower | null>(null);

// Sort powers: traits/auras first, then by action type priority
const ACTION_ORDER: Record<string, number> = {
  trait: 0, aura: 1, standard: 2, move: 3, minor: 4, free: 5, triggered: 6,
};

const sortedPowers = computed(() => {
  const powers = [...(store.monster.powers ?? [])];
  return powers.sort((a, b) => (ACTION_ORDER[a.actionType] ?? 9) - (ACTION_ORDER[b.actionType] ?? 9));
});

const USAGE_COLORS: Record<string, string> = {
  'at-will': '#4a8040',
  'encounter': '#c04040',
  'recharge': '#4060c0',
};

function openNewPower(): void {
  editingPower.value = null;
  showModal.value = true;
}

function openEditPower(power: MonsterPower): void {
  editingPower.value = power;
  showModal.value = true;
}

function onSavePower(power: MonsterPower): void {
  if (editingPower.value) {
    store.updatePower(editingPower.value.id, power);
  } else {
    store.addPower({ ...power, id: crypto.randomUUID(), sortOrder: store.monster.powers?.length ?? 0 });
  }
  showModal.value = false;
  editingPower.value = null;
}

function addFromTemplate(template: typeof POWER_TEMPLATES[number]): void {
  const attackBonus = store.suggestedAttackBonus();
  const damage = store.suggestedDamage(template.power.usage);
  store.addPower({
    ...template.power,
    id: crypto.randomUUID(),
    attackBonus: template.power.attackType ? attackBonus : undefined,
    hitDamage: template.power.attackType ? damage : template.power.hitDamage,
    sortOrder: store.monster.powers?.length ?? 0,
  });
}

function removePower(id: string): void {
  store.removePower(id);
}
</script>

<template>
  <div class="powers-step">
    <!-- Quick add from templates -->
    <div class="template-section">
      <div class="section-title">Quick Add</div>
      <div class="template-row">
        <button
          v-for="t in POWER_TEMPLATES"
          :key="t.name"
          class="template-btn"
          @click="addFromTemplate(t)"
        >
          + {{ t.name }}
        </button>
      </div>
    </div>

    <!-- Power list -->
    <div class="section-title">
      Powers ({{ store.monster.powers?.length ?? 0 }})
      <button class="add-btn" @click="openNewPower">+ Add Custom Power</button>
    </div>

    <div v-if="(store.monster.powers?.length ?? 0) === 0" class="empty-state">
      No powers yet. Add a basic attack to get started.
    </div>

    <div v-else class="power-list">
      <div
        v-for="power in sortedPowers"
        :key="power.id"
        class="power-card"
        @click="openEditPower(power)"
      >
        <div class="power-header">
          <span class="power-icon">
            <UiGlyph :name="power.actionType === 'aura' ? 'circle-dot' : (power.actionType === 'trait' || power.isBasicAttack) ? 'swords' : 'diamond'" />
          </span>
          <span class="power-name">{{ power.name }}</span>
          <span
            class="usage-badge"
            :style="{ background: USAGE_COLORS[power.usage] ?? '#666' }"
          >
            {{ power.usage === 'at-will' ? 'At-Will' : power.usage === 'encounter' ? 'Encounter' : `Recharge ${power.rechargeValue ?? 6}+` }}
          </span>
          <button class="remove-btn" @click.stop="removePower(power.id)" title="Delete this power">✕</button>
        </div>
        <div class="power-details">
          <span class="power-action">{{ power.actionType }}</span>
          <span v-if="power.attackType" class="power-attack">
            {{ power.range }} · +{{ power.attackBonus ?? store.suggestedAttackBonus() }} vs {{ power.defense ?? 'AC' }}
          </span>
        </div>
        <div v-if="power.hitDamage" class="power-damage">
          Hit: {{ power.hitDamage }}
        </div>
        <div v-if="power.hitEffect" class="power-effect">{{ power.hitEffect }}</div>
        <div v-if="power.effect" class="power-effect">Effect: {{ power.effect }}</div>
        <div v-if="power.triggerCondition" class="power-effect">Trigger: {{ power.triggerCondition }}</div>
        <div v-if="power.auraEffect" class="power-effect">Aura {{ power.auraRange }}: {{ power.auraEffect }}</div>
      </div>
    </div>

    <!-- Damage suggestion hint -->
    <div class="damage-hint">
      Suggested at-will damage for Level {{ store.monster.level ?? 1 }} {{ store.monster.role ?? 'brute' }}: <strong>{{ store.suggestedDamage('at-will') }}</strong>
    </div>

    <!-- Power editor modal -->
    <MonsterPowerModal
      v-if="showModal"
      :power="editingPower"
      @save="onSavePower"
      @close="showModal = false"
    />
  </div>
</template>

<style scoped>
.powers-step { display: flex; flex-direction: column; gap: 14px; }

.section-title {
  display: flex; align-items: center; justify-content: space-between;
  font-size: var(--text-sm); font-weight: 700; color: var(--text-secondary, #aaa);
}

.template-section { }
.template-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.template-btn {
  padding: 4px 10px; border: 1px dashed var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-xs); cursor: pointer;
}
.template-btn:hover { border-color: var(--accent, #7b5ea7); color: var(--accent-light, #9e7fcb); }

.add-btn {
  padding: 4px 12px; border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius); background: none; color: var(--accent-light, #9e7fcb);
  font-size: var(--text-xs); cursor: pointer;
}
.add-btn:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 15%, transparent); }

.empty-state {
  text-align: center; padding: 30px; color: var(--text-muted, #666); font-size: var(--text-base);
}

.power-list { display: flex; flex-direction: column; gap: 6px; }
.power-card {
  padding: 10px 12px; position: relative;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius); cursor: pointer; transition: border-color 0.12s;
}
.power-card:hover { border-color: var(--accent, #7b5ea7); }

.power-header { display: flex; align-items: center; gap: 6px; }
.power-icon { font-size: var(--text-lg); }
.power-name { font-weight: 600; font-size: var(--text-base); flex: 1; }
.usage-badge {
  padding: 1px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-3xs); font-weight: 700; color: #fff;
}
.power-details { font-size: var(--text-xs); color: var(--text-muted, #888); margin-top: 2px; }
.power-action { text-transform: capitalize; }
.power-attack { margin-left: 8px; }
.power-damage { font-size: var(--text-xs); color: var(--text-secondary, #ccc); margin-top: 2px; }
.power-effect { font-size: var(--text-xs); color: var(--text-muted, #aaa); margin-top: 1px; }

/* In the header row (after the usage badge) — the old absolute-positioned
 * ✕ sat exactly under the badge, so it read as undeletable. */
.remove-btn {
  flex-shrink: 0; margin-left: 4px;
  background: none; border: 1px solid var(--border-color, #444); color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-sm); padding: 1px 7px; border-radius: var(--border-radius-sm);
}
.remove-btn:hover { color: var(--accent-red); border-color: var(--accent-red); background: rgba(220,60,60,0.12); }

.damage-hint {
  font-size: var(--text-xs); color: var(--text-muted, #777); padding: 8px 0;
  border-top: 1px solid var(--border-color, #2a2d35);
}
.damage-hint strong { color: var(--accent-light, #9e7fcb); }
</style>
