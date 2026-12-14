<script setup lang="ts">
import { ref } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { DAMAGE_TYPES } from '@heroic4e/shared';

const store = useMonsterBuilderStore();

function toggleOverride(field: 'hpOverride' | 'acOverride' | 'fortOverride' | 'refOverride' | 'willOverride' | 'initiativeOverride'): void {
  if (store.monster[field] != null) {
    store.monster[field] = undefined; // Clear override → use auto
  } else {
    // Set override to current auto value
    switch (field) {
      case 'hpOverride':   store.monster.hpOverride = store.effectiveHP; break;
      case 'acOverride':   store.monster.acOverride = store.effectiveAC; break;
      case 'fortOverride': store.monster.fortOverride = store.effectiveFort; break;
      case 'refOverride':  store.monster.refOverride = store.effectiveRef; break;
      case 'willOverride': store.monster.willOverride = store.effectiveWill; break;
      case 'initiativeOverride': store.monster.initiativeOverride = store.effectiveInit; break;
    }
  }
}

// Resistance management
const newResType = ref('fire');
const newResValue = ref(5);

function addResistance(): void {
  store.addResistance({ type: newResType.value, value: newResValue.value });
}

const newImmunity = ref('poison');
function addImmunity(): void {
  store.addImmunity(newImmunity.value);
}

const newVulnType = ref('radiant');
const newVulnValue = ref(5);
function addVulnerability(): void {
  store.addVulnerability({ type: newVulnType.value, value: newVulnValue.value });
}
</script>

<template>
  <div class="defenses-step">
    <!-- HP -->
    <div class="defense-row">
      <div class="defense-card">
        <div class="defense-label">Hit Points</div>
        <div class="defense-value">{{ store.effectiveHP }}</div>
        <div class="defense-auto">Auto: {{ store.autoStats.hp }}</div>
        <div class="defense-bloodied">Bloodied: {{ store.effectiveBloodied }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.hpOverride != null" @change="toggleOverride('hpOverride')" />
          Override
        </label>
        <input
          v-if="store.monster.hpOverride != null"
          v-model.number="store.monster.hpOverride"
          type="number" min="1"
          class="override-input"
        />
      </div>

      <div class="defense-card">
        <div class="defense-label">AC</div>
        <div class="defense-value">{{ store.effectiveAC }}</div>
        <div class="defense-auto">Auto: {{ store.autoStats.ac }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.acOverride != null" @change="toggleOverride('acOverride')" />
          Override
        </label>
        <input
          v-if="store.monster.acOverride != null"
          v-model.number="store.monster.acOverride"
          type="number"
          class="override-input"
        />
      </div>

      <div class="defense-card">
        <div class="defense-label">Fortitude</div>
        <div class="defense-value">{{ store.effectiveFort }}</div>
        <div class="defense-auto">Auto: {{ store.autoStats.fortitude }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.fortOverride != null" @change="toggleOverride('fortOverride')" />
          Override
        </label>
        <input
          v-if="store.monster.fortOverride != null"
          v-model.number="store.monster.fortOverride"
          type="number"
          class="override-input"
        />
      </div>

      <div class="defense-card">
        <div class="defense-label">Reflex</div>
        <div class="defense-value">{{ store.effectiveRef }}</div>
        <div class="defense-auto">Auto: {{ store.autoStats.reflex }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.refOverride != null" @change="toggleOverride('refOverride')" />
          Override
        </label>
        <input
          v-if="store.monster.refOverride != null"
          v-model.number="store.monster.refOverride"
          type="number"
          class="override-input"
        />
      </div>

      <div class="defense-card">
        <div class="defense-label">Will</div>
        <div class="defense-value">{{ store.effectiveWill }}</div>
        <div class="defense-auto">Auto: {{ store.autoStats.will }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.willOverride != null" @change="toggleOverride('willOverride')" />
          Override
        </label>
        <input
          v-if="store.monster.willOverride != null"
          v-model.number="store.monster.willOverride"
          type="number"
          class="override-input"
        />
      </div>
    </div>

    <!-- Initiative + Saving Throws -->
    <div class="field-row">
      <div class="defense-card defense-card--sm">
        <div class="defense-label">Initiative</div>
        <div class="defense-value">+{{ store.effectiveInit }}</div>
        <div class="defense-auto">Auto: +{{ store.autoStats.initiative }}</div>
        <label class="override-toggle">
          <input type="checkbox" :checked="store.monster.initiativeOverride != null" @change="toggleOverride('initiativeOverride')" />
          Override
        </label>
        <!-- The checkbox armed the override but never showed the input
             (every other card has one) — it read as doing nothing. -->
        <input
          v-if="store.monster.initiativeOverride != null"
          v-model.number="store.monster.initiativeOverride"
          type="number"
          class="override-input"
          aria-label="Initiative modifier override"
        />
      </div>
      <div class="defense-card defense-card--sm">
        <div class="defense-label">Saving Throws</div>
        <div class="defense-value">+{{ store.autoStats.savingThrows }}</div>
        <div class="defense-auto">
          {{ store.isMinion ? 'Minion' : store.isSolo ? 'Solo (+5)' : store.isElite ? 'Elite (+2)' : 'Standard (+0)' }}
        </div>
      </div>
      <div class="defense-card defense-card--sm">
        <div class="defense-label">Action Points</div>
        <div class="defense-value">{{ store.autoStats.actionPoints }}</div>
      </div>
      <div class="defense-card defense-card--sm">
        <div class="defense-label">Regeneration</div>
        <input
          type="number" min="0"
          class="override-input"
          :value="store.monster.regeneration ?? 0"
          aria-label="Regeneration per turn"
          @change="store.monster.regeneration = Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)"
        />
        <div class="defense-auto">HP at turn start (trolls etc.)</div>
      </div>
      <div class="defense-card defense-card--sm">
        <div class="defense-label">Perception</div>
        <div class="defense-value">+{{ store.autoStats.perception }}</div>
      </div>
    </div>

    <!-- Resistances -->
    <div class="list-section">
      <h4>Resistances</h4>
      <div v-for="(r, i) in store.monster.resistances" :key="i" class="list-item">
        <span>Resist {{ r.value }} {{ r.type }}</span>
        <button class="remove-btn" @click="store.removeResistance(i)">✕</button>
      </div>
      <div class="add-row">
        <select v-model="newResType" class="field-input field-input--sm2">
          <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
        <input v-model.number="newResValue" type="number" min="1" max="30" class="field-input field-input--sm" />
        <button class="add-btn" @click="addResistance">+ Add</button>
      </div>
    </div>

    <!-- Immunities -->
    <div class="list-section">
      <h4>Immunities</h4>
      <div v-for="imm in store.monster.immunities" :key="imm" class="list-item">
        <span>Immune {{ imm }}</span>
        <button class="remove-btn" @click="store.removeImmunity(imm)">✕</button>
      </div>
      <div class="add-row">
        <select v-model="newImmunity" class="field-input field-input--sm2">
          <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
          <option value="disease">disease</option>
          <option value="charm">charm</option>
          <option value="fear">fear</option>
          <option value="sleep">sleep</option>
        </select>
        <button class="add-btn" @click="addImmunity">+ Add</button>
      </div>
    </div>

    <!-- Vulnerabilities -->
    <div class="list-section">
      <h4>Vulnerabilities</h4>
      <div v-for="(v, i) in store.monster.vulnerabilities" :key="i" class="list-item">
        <span>Vulnerable {{ v.value }} {{ v.type }}</span>
        <button class="remove-btn" @click="store.removeVulnerability(i)">✕</button>
      </div>
      <div class="add-row">
        <select v-model="newVulnType" class="field-input field-input--sm2">
          <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
        <input v-model.number="newVulnValue" type="number" min="1" max="30" class="field-input field-input--sm" />
        <button class="add-btn" @click="addVulnerability">+ Add</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.defenses-step { display: flex; flex-direction: column; gap: 18px; }

.defense-row { display: flex; gap: 8px; flex-wrap: wrap; }
.field-row { display: flex; gap: 8px; flex-wrap: wrap; }

.defense-card {
  flex: 1; min-width: 120px;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 10px 8px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-md);
}
.defense-card--sm { min-width: 100px; }
.defense-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted, #888); }
.defense-value { font-size: var(--text-2xl); font-weight: 800; color: var(--text-primary, #e8e8e8); }
.defense-auto { font-size: var(--text-3xs); color: var(--text-muted, #666); }
.defense-bloodied { font-size: var(--text-2xs); color: var(--accent-red); }
.override-toggle {
  display: flex; align-items: center; gap: 4px;
  font-size: var(--text-2xs); color: var(--text-muted, #888); cursor: pointer; margin-top: 4px;
}
.override-toggle input { accent-color: var(--accent, #7b5ea7); }
.override-input {
  width: 60px; text-align: center; margin-top: 2px;
  background: var(--bg-card, #1e2228); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm); color: var(--accent-light, #9e7fcb);
  padding: 2px 4px; font-size: var(--text-base); font-weight: 600;
}

.list-section { }
.list-section h4 {
  margin: 0 0 6px; font-size: var(--text-sm); font-weight: 700; color: var(--text-secondary, #aaa);
}
.list-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 8px; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8);
  background: var(--bg-surface, #191c22); border-radius: var(--border-radius-sm); margin-bottom: 3px;
}
.remove-btn {
  background: none; border: none; color: var(--text-muted, #666);
  cursor: pointer; font-size: var(--text-sm); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.remove-btn:hover { color: var(--accent-red); background: rgba(220,60,60,0.12); }
.add-row { display: flex; gap: 6px; align-items: center; margin-top: 4px; }
.add-btn {
  padding: 4px 10px; border: 1px dashed var(--accent, #7b5ea7); border-radius: var(--border-radius-sm);
  background: none; color: var(--accent-light, #9e7fcb); font-size: var(--text-xs); cursor: pointer;
}
.add-btn:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent); }
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 4px 8px; font-size: var(--text-sm);
}
.field-input--sm { width: 56px; text-align: center; }
.field-input--sm2 { width: 100px; }
</style>
