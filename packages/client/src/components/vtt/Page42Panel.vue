<script setup lang="ts">
/**
 * Page42Panel — the most-photocopied page of the DMG, as a button
 * (roadmap B5). "She wants to swing from the chandelier onto the ogre":
 * pick difficulty, read the DC; it lands, click the damage to roll it.
 * Tables are the ones the site already trusts: the post-errata Rules
 * Compendium DC-by-level table (skill challenges use it) and the MM3
 * damage-by-level expressions (the monster builder's math).
 */
import { ref, computed, watch } from 'vue';
import { dcsForLevel } from '../../data/skillChallengeDCs.js';
import { DAMAGE_BY_LEVEL } from '../../engine/monsterMath.js';

const props = defineProps<{
  /** Party level from the encounter setup — the panel's default. */
  partyLevel: number;
}>();
const emit = defineEmits<{
  /** Ask the page to roll an expression through the shared dice pipeline. */
  (e: 'roll', expression: string, label: string): void;
}>();

const level = ref(Math.max(1, Math.min(30, props.partyLevel || 1)));
watch(() => props.partyLevel, (l) => { if (l) level.value = Math.max(1, Math.min(30, l)); });

const dcs = computed(() => dcsForLevel(level.value));
const damage = computed(() => DAMAGE_BY_LEVEL[Math.max(1, Math.min(30, level.value))]);

const DAMAGE_ROWS = [
  { key: 'low' as const, label: 'Minor stunt / a nuisance hazard' },
  { key: 'medium' as const, label: 'Solid stunt / typical hazard' },
  { key: 'high' as const, label: 'Big one-shot / brutal hazard' },
];
</script>

<template>
  <div class="p42">
    <div class="p42-head">
      <h4>Page 42 — improvised actions</h4>
      <label class="p42-level">
        Level
        <input v-model.number="level" type="number" min="1" max="30" />
      </label>
    </div>

    <div class="p42-section">
      <div class="p42-section-title">Difficulty class</div>
      <div class="p42-dcs">
        <div class="p42-dc"><span class="p42-dc-label">Easy</span><span class="p42-dc-val">{{ dcs.easy }}</span></div>
        <div class="p42-dc"><span class="p42-dc-label">Moderate</span><span class="p42-dc-val">{{ dcs.moderate }}</span></div>
        <div class="p42-dc"><span class="p42-dc-label">Hard</span><span class="p42-dc-val">{{ dcs.hard }}</span></div>
      </div>
      <p class="p42-hint">Easy = anyone could; Moderate = trained or talented; Hard = trained AND lucky.</p>
    </div>

    <div class="p42-section">
      <div class="p42-section-title">Improvised damage — click to roll</div>
      <div v-for="row in DAMAGE_ROWS" :key="row.key" class="p42-dmg-row">
        <span class="p42-dmg-label">{{ row.label }}</span>
        <button
          class="p42-dmg-btn"
          :title="`Roll ${damage[row.key]}`"
          @click="emit('roll', damage[row.key], `Improvised (${row.key})`)"
        ><UiGlyph name="dices" /> {{ damage[row.key] }}</button>
      </div>
      <p class="p42-hint">One-shot stunts and traps deal the listed damage; halve it for effects that also stun, immobilize, or repeat.</p>
    </div>
  </div>
</template>

<style scoped>
.p42 {
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  font-size: var(--text-base);
}

.p42-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.p42-head h4 { margin: 0; font-size: var(--text-base); }

.p42-level {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--text-secondary);
  font-size: var(--text-xs);
}

.p42-level input {
  width: 3.4rem;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-1);
}

.p42-section-title {
  color: var(--text-muted, #a2a2a0);
  font-size: var(--text-2xs);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  margin-bottom: var(--space-1);
}

.p42-dcs {
  display: flex;
  gap: var(--space-2);
}

.p42-dc {
  flex: 1;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: var(--space-2);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.p42-dc-label {
  font-size: var(--text-2xs);
  color: var(--text-secondary);
}

.p42-dc-val {
  font-size: var(--text-xl);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.p42-dmg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 2px 0;
}

.p42-dmg-label { color: var(--text-secondary); }

.p42-dmg-btn {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-2);
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.p42-dmg-btn:hover { border-color: var(--accent); }

.p42-hint {
  margin: var(--space-1) 0 0;
  font-size: var(--text-2xs);
  color: var(--text-muted, #a2a2a0);
}
</style>
