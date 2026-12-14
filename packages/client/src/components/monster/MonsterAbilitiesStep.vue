<script setup lang="ts">
import { computed } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { abilityMod } from '../../engine/monsterMath.js';
import { splitSpeedModifiers } from '../../utils/monsterBlockText.js';
import { COMMON_LANGUAGES, MONSTER_SENSES } from '@heroic4e/shared';

const store = useMonsterBuilderStore();

const ABILITY_NAMES = [
  { key: 'str' as const, label: 'Strength' },
  { key: 'con' as const, label: 'Constitution' },
  { key: 'dex' as const, label: 'Dexterity' },
  { key: 'int' as const, label: 'Intelligence' },
  { key: 'wis' as const, label: 'Wisdom' },
  { key: 'cha' as const, label: 'Charisma' },
];

const abilities = computed(() => store.monster.abilities ?? { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 });

function setAbility(key: keyof typeof abilities.value, val: number): void {
  if (!store.monster.abilities) return;
  store.monster.abilities[key] = Math.max(1, Math.min(30, val));
}

function modStr(score: number): string {
  const m = abilityMod(score);
  return m >= 0 ? `+${m}` : `${m}`;
}

// Speed modifiers as comma-separated string
const speedModStr = computed({
  get: () => store.monster.speedModifiers?.join(', ') ?? '',
  set: (v: string) => {
    // Commas inside a parenthetical belong to its entry: "fly 8 (clumsy, altitude limit 2)" is one mode.
    store.monster.speedModifiers = splitSpeedModifiers(v);
  },
});

// Senses as array toggle
function toggleSense(sense: string): void {
  if (!store.monster.senses) store.monster.senses = [];
  const idx = store.monster.senses.indexOf(sense);
  if (idx >= 0) store.monster.senses.splice(idx, 1);
  else store.monster.senses.push(sense);
}

function toggleLanguage(lang: string): void {
  if (!store.monster.languages) store.monster.languages = [];
  const idx = store.monster.languages.indexOf(lang);
  if (idx >= 0) store.monster.languages.splice(idx, 1);
  else store.monster.languages.push(lang);
}

// ── Trained skills (the stat block preview has a Skills section
// the builder couldn't populate). Toggle trains at the 4e formula —
// level/2 + ability mod + 5 — and the bonus stays editable after.
const SKILL_ABILITY: Record<string, keyof typeof abilities.value> = {
  Acrobatics: 'dex', Arcana: 'int', Athletics: 'str', Bluff: 'cha',
  Diplomacy: 'cha', Dungeoneering: 'wis', Endurance: 'con', Heal: 'wis',
  History: 'int', Insight: 'wis', Intimidate: 'cha', Nature: 'wis',
  Perception: 'wis', Religion: 'int', Stealth: 'dex', Streetwise: 'cha',
  Thievery: 'dex',
};
const SKILL_NAMES = Object.keys(SKILL_ABILITY);

function suggestedSkillBonus(name: string): number {
  const level = store.monster.level ?? 1;
  return Math.floor(level / 2) + abilityMod(abilities.value[SKILL_ABILITY[name]]) + 5;
}

function toggleSkill(name: string): void {
  if (store.monster.skills?.[name] != null) store.removeSkill(name);
  else store.setSkill(name, suggestedSkillBonus(name));
}
</script>

<template>
  <div class="abilities-step">
    <!-- Ability scores -->
    <div class="field">
      <label>Ability Scores</label>
      <button class="suggest-btn" @click="store.applySuggestedAbilities()">
        Apply suggested for {{ store.monster.role ?? 'brute' }}
      </button>
      <div class="ability-grid">
        <div v-for="ab in ABILITY_NAMES" :key="ab.key" class="ability-card">
          <span class="ability-label">{{ ab.label.slice(0, 3).toUpperCase() }}</span>
          <input
            :value="abilities[ab.key]"
            type="number"
            min="1" max="30"
            class="ability-input"
            @input="setAbility(ab.key, parseInt(($event.target as HTMLInputElement).value) || 10)"
          />
          <span class="ability-mod">{{ modStr(abilities[ab.key]) }}</span>
        </div>
      </div>
    </div>

    <!-- Speed -->
    <div class="field-row">
      <div class="field">
        <label>Speed (squares)</label>
        <input v-model.number="store.monster.speed" type="number" min="0" max="20" class="field-input field-input--sm" />
      </div>
      <div class="field" style="flex:2">
        <label>Movement Modifiers <span class="hint-inline">(e.g. "fly 6, swim 4")</span></label>
        <input v-model="speedModStr" class="field-input" placeholder="fly 6, swim 4, teleport 3..." />
      </div>
    </div>

    <!-- Senses -->
    <div class="field">
      <label>Senses</label>
      <div class="check-row">
        <label v-for="sense in MONSTER_SENSES" :key="sense" class="check-label">
          <input
            type="checkbox"
            :checked="store.monster.senses?.includes(sense)"
            @change="toggleSense(sense)"
          />
          {{ sense }}
        </label>
      </div>
    </div>

    <!-- Languages -->
    <div class="field">
      <label>Languages</label>
      <div class="check-row">
        <label v-for="lang in COMMON_LANGUAGES" :key="lang" class="check-label">
          <input
            type="checkbox"
            :checked="store.monster.languages?.includes(lang)"
            @change="toggleLanguage(lang)"
          />
          {{ lang }}
        </label>
      </div>
    </div>

    <!-- Trained skills -->
    <div class="field">
      <label>Trained Skills <span class="hint-inline">(level/2 + ability + 5; bonus editable once trained)</span></label>
      <div class="skill-grid">
        <div v-for="name in SKILL_NAMES" :key="name" class="skill-row">
          <label class="check-label">
            <input
              type="checkbox"
              :checked="store.monster.skills?.[name] != null"
              @change="toggleSkill(name)"
            />
            {{ name }}
          </label>
          <input
            v-if="store.monster.skills?.[name] != null"
            type="number"
            class="skill-input"
            :value="store.monster.skills[name]"
            :aria-label="`${name} bonus`"
            @change="store.setSkill(name, Number(($event.target as HTMLInputElement).value) || 0)"
          />
          <span v-else class="skill-suggest">+{{ suggestedSkillBonus(name) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.abilities-step { display: flex; flex-direction: column; gap: 18px; }

.field { display: flex; flex-direction: column; gap: 4px; }
.field label {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--text-muted, #888);
}
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
  padding: 6px 10px; font-size: var(--text-base);
}
.field-input--sm { width: 64px; text-align: center; }
.field-row { display: flex; gap: 12px; align-items: flex-end; }
.hint-inline { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted, #666); }

.suggest-btn {
  align-self: flex-start; padding: 4px 12px; margin-bottom: 6px;
  border: 1px dashed var(--accent, #7b5ea7); border-radius: var(--border-radius);
  background: none; color: var(--accent-light, #9e7fcb);
  font-size: var(--text-xs); cursor: pointer;
}
.suggest-btn:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent); }

.ability-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
.ability-card {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 8px 4px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
}
.ability-label { font-size: var(--text-2xs); font-weight: 700; color: var(--text-muted, #888); }
.ability-input {
  width: 48px; text-align: center; padding: 4px;
  background: var(--bg-card, #1e2228); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8);
  font-size: var(--text-lg); font-weight: 600;
}
.ability-mod { font-size: var(--text-sm); font-weight: 600; color: var(--accent-light, #9e7fcb); }

.check-row { display: flex; flex-wrap: wrap; gap: 6px 14px; }
.check-label {
  display: flex; align-items: center; gap: 4px;
  font-size: var(--text-sm); color: var(--text-secondary, #aaa); cursor: pointer;
}
.check-label input { accent-color: var(--accent, #7b5ea7); }

.skill-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 14px; }
.skill-row { display: flex; align-items: center; gap: 6px; min-height: 26px; }
.skill-input {
  width: 52px; text-align: center; padding: 2px 4px;
  background: var(--bg-card, #1e2228); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm);
}
.skill-suggest { font-size: var(--text-2xs); color: var(--text-muted, #666); }

@media (max-width: 767px) {
  .ability-grid { grid-template-columns: repeat(3, 1fr); }
  .skill-grid { grid-template-columns: repeat(2, 1fr); }
}
</style>
