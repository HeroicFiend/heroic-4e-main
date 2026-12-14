<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Monster, MonsterPower } from '@heroic4e/shared';
import ImageLightbox from '../common/ImageLightbox.vue';
import {
  MONSTER_ROLE_LABELS, MONSTER_GROUP_ROLE_LABELS,
  MONSTER_SIZE_LABELS, MONSTER_ORIGIN_LABELS, MONSTER_TYPE_LABELS,
} from '@heroic4e/shared';
import { statblockAbilityMod } from '../../engine/monsterMath.js';
import { formatMonsterSpeed, rangeOnlyLine, attackRangeText, rechargeLabel } from '../../utils/monsterBlockText.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  monster: Monster;
  compact?: boolean;
  /** 0.8.361 (Discord — "click the modifiers right there to roll … like we can in the VTT blocks"): the
   *  block's numbers become buttons — an attack's bonus, a hit's dice, an ability check, a skill. The block only says
   *  what to roll (`roll`); the page that shows it rolls and keeps the result (the Encounter Tracker). */
  rollable?: boolean;
  /** 0.8.367 (lane C): a power's attack button says which power was pressed (`attack`) instead of rolling a d20 — the
   *  table's page sends it to the fight the table runs. Unset everywhere else (the Encounter Tracker rolls as before). */
  attackEmits?: boolean;
}>();

const emit = defineEmits<{
  (e: 'roll', label: string, expr: string): void;
  (e: 'attack', powerName: string): void;
}>();
function pressAttack(powerName: string, defense: string | null | undefined, bonus: number): void {
  if (props.attackEmits) { emit('attack', powerName); return; }
  rollCheck(`${powerName} vs ${defense}`, bonus);
}

/** The dice of a Hit line ("2d8 + 5 fire damage", a minion's "6 damage"), or null when it prints none. The same
 *  reading the table's monster panel makes (components/vtt/MonsterPanel.vue `cleanDamageExpr`). */
function damageExpr(text: string | null | undefined): string | null {
  if (!text) return null;
  const dice = text.match(/\d+\s*d\s*\d+(?:\s*[+-]\s*\d+(?:\s*d\s*\d+)?)*/i);
  if (dice) return dice[0].replace(/\s+/g, '');
  const flat = text.match(/^\s*(\d+)\s+(?:[a-z]+\s+)*damage/i);
  return flat ? flat[1] : null;
}
const signed = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);
function rollCheck(what: string, bonus: number): void {
  emit('roll', `${props.monster.name} — ${what}`, `1d20${signed(bonus)}`);
}
function rollDamage(powerName: string, text: string | null | undefined): void {
  const expr = damageExpr(text);
  if (expr) emit('roll', `${props.monster.name} — ${powerName} damage`, expr);
}
const skillRows = computed(() => {
  const m = props.monster;
  const all: Array<[string, number]> = [['Perception', Number(m.skills?.Perception ?? m.perception ?? 0)]];
  for (const [k, v] of Object.entries(m.skills ?? {})) if (k !== 'Perception') all.push([k, Number(v)]);
  return all;
});
const ABILITY_ROWS = [['Str', 'str'], ['Dex', 'dex'], ['Wis', 'wis'], ['Con', 'con'], ['Int', 'int'], ['Cha', 'cha']] as const;

/** 0.8.354 (x9Lj8dFfKcZtDoZxi1G0): the portrait opens at the size of the window. */
const portraitOpen = ref(false);

/**
 * The book's parenthetical: the ability modifier PLUS half the monster's level, which
 * is the number its checks actually use — the compendium's own Ogre Savage (level 8)
 * prints "Str 21 (+9)" and "Int 4 (+1)", not the bare "+5" / "−3" this used to show.
 */
function mod(score: number): string {
  const m = statblockAbilityMod(score, props.monster.level ?? 0);
  return m >= 0 ? `+${m}` : `${m}`;
}

// Sort powers: traits → auras → standard → move → minor → free → triggered
const ACTION_ORDER: Record<string, number> = {
  trait: 0, aura: 1, standard: 2, move: 3, minor: 4, free: 5, triggered: 6,
};

const traits = computed(() =>
  (props.monster.powers ?? []).filter(p => p.actionType === 'trait' || p.actionType === 'aura'),
);

const activePowers = computed(() =>
  (props.monster.powers ?? [])
    .filter(p => p.actionType !== 'trait' && p.actionType !== 'aura')
    .sort((a, b) => (ACTION_ORDER[a.actionType] ?? 9) - (ACTION_ORDER[b.actionType] ?? 9)),
);

function powerIcon(p: MonsterPower): string {
  if (p.isBasicAttack) return '⚔';
  if (p.actionType === 'aura') return '◉';
  if (p.actionType === 'trait') return '⚔';
  if (p.attackType === 'melee') return '⚔';
  if (p.attackType === 'ranged') return '🏹';
  if (p.attackType === 'close' || p.attackType === 'area') return '◈';
  return '◆';
}

function usageLabel(p: MonsterPower): string {
  if (p.usage === 'at-will') return 'At-Will';
  if (p.usage === 'encounter') return 'Encounter';
  if (p.usage === 'recharge') return rechargeLabel(p);
  if (p.usage === 'daily') return 'Daily';
  return '';
}

const USAGE_CLASS: Record<string, string> = {
  'at-will': 'usage--atwill',
  encounter: 'usage--encounter',
  recharge: 'usage--recharge',
  daily: 'usage--daily',
};

const m = computed(() => props.monster);
</script>

<template>
  <div class="stat-block" :class="{ compact }">
    <!-- Header -->
    <div class="sb-header" :class="{ 'sb-header--portrait': m.portraitUrl }">
      <button
        v-if="m.portraitUrl"
        type="button"
        class="sb-portrait-btn"
        :title="`View ${m.name}'s picture larger`"
        :aria-label="`View ${m.name}'s picture larger`"
        data-testid="monster-portrait-open"
        @click.stop="portraitOpen = true"
      ><img :src="safeImageUrl(m.portraitUrl) ?? undefined" class="sb-portrait" alt="" /></button>
      <ImageLightbox v-if="m.portraitUrl" v-model:open="portraitOpen" :src="m.portraitUrl" :title="m.name" />
      <div class="sb-header-top">
        <span class="sb-name">{{ m.name }}</span>
        <span class="sb-level">Level {{ m.level }} {{ m.isCompanion ? 'Companion Character' : MONSTER_GROUP_ROLE_LABELS[m.groupRole] }} {{ MONSTER_ROLE_LABELS[m.role] }}</span>
      </div>
      <div class="sb-header-sub">
        {{ MONSTER_SIZE_LABELS[m.size] }} {{ MONSTER_ORIGIN_LABELS[m.origin] }} {{ MONSTER_TYPE_LABELS[m.type] }}
        <span v-if="m.keywords.length > 0"> ({{ m.keywords.join(', ') }})</span>
      </div>
      <div class="sb-xp">XP {{ m.xp }}</div>
    </div>

    <div class="sb-divider sb-divider--gold" />

    <!-- Defenses -->
    <div class="sb-section">
      <!-- Minions have 1 HP and no meaningful bloodied value — "Bloodied 0"
           read as broken data on printed sheets. The book
           line is "a missed attack never damages a minion". -->
      <div class="sb-line"><strong>HP</strong> {{ m.hp }}<template v-if="m.bloodiedValue > 0">; <strong>Bloodied</strong> {{ m.bloodiedValue }}</template><template v-else-if="m.groupRole === 'minion'">; a missed attack never damages a minion</template><template v-if="m.isCompanion">; <strong>Healing Surges</strong> {{ m.healingSurges ?? 0 }} (value {{ m.surgeValue ?? Math.floor(m.hp / 4) }})</template></div>
      <div class="sb-line">
        <strong>AC</strong> {{ m.ac }},
        <strong>Fortitude</strong> {{ m.fortitude }},
        <strong>Reflex</strong> {{ m.reflex }},
        <strong>Will</strong> {{ m.will }}
      </div>
      <div class="sb-line">
        <strong>Speed</strong> {{ formatMonsterSpeed(m.speed, m.speedModifiers) }}
      </div>
      <div v-if="m.resistances.length > 0" class="sb-line">
        <strong>Resist</strong> {{ m.resistances.map(r => (r.value ? `${r.type} ${r.value}` : r.type)).join(', ') }}
      </div>
      <div v-if="m.immunities.length > 0" class="sb-line">
        <strong>Immune</strong> {{ m.immunities.join(', ') }}
      </div>
      <div v-if="m.vulnerabilities.length > 0" class="sb-line">
        <strong>Vulnerable</strong> {{ m.vulnerabilities.map(v => `${v.type} ${v.value}`).join(', ') }}
      </div>
      <!-- Only elites/solos carry these; "+0 / 0" was noise on every
           standard and minion block (a user's print report). -->
      <div v-if="(m.savingThrows ?? 0) > 0 || (m.actionPoints ?? 0) > 0" class="sb-line">
        <strong>Saving Throws</strong> +{{ m.savingThrows }};
        <strong>Action Points</strong> {{ m.actionPoints }}
      </div>
    </div>

    <div class="sb-divider" />

    <!-- Traits & Auras -->
    <div v-if="traits.length > 0 || (m.traits ?? []).length > 0" class="sb-section">
      <div v-for="trait in m.traits ?? []" :key="trait.id" class="sb-power">
        <div class="sb-power-name"><UiGlyph name="swords" /> {{ trait.name }}</div>
        <div class="sb-power-body">{{ trait.description }}</div>
      </div>
      <div v-for="power in traits" :key="power.id" class="sb-power">
        <div class="sb-power-header">
          <span class="sb-power-name"><UiGlyph :glyph="powerIcon(power)" /> {{ power.name }}</span>
          <span v-if="power.auraRange" class="sb-aura-range"><UiGlyph name="diamond" /> Aura {{ power.auraRange }}</span>
        </div>
        <div v-if="power.auraEffect" class="sb-power-body">{{ power.auraEffect }}</div>
        <div v-if="power.effect" class="sb-power-body">{{ power.effect }}</div>
      </div>
    </div>

    <div v-if="traits.length > 0 || (m.traits ?? []).length > 0" class="sb-divider" />

    <!-- Active Powers -->
    <div v-if="activePowers.length > 0" class="sb-section">
      <div v-for="power in activePowers" :key="power.id" class="sb-power">
        <div class="sb-power-header">
          <span class="sb-power-name">
            <UiGlyph :glyph="powerIcon(power)" /> {{ power.name }}
          </span>
          <span class="sb-power-meta">
            ({{ power.actionType }}; <span :class="USAGE_CLASS[power.usage]">{{ usageLabel(power) }}</span>)
          </span>
        </div>
        <div v-if="power.triggerCondition" class="sb-power-body"><em>Trigger:</em> {{ power.triggerCondition }}</div>
        <div v-if="power.requirement" class="sb-power-body"><em>Requirement:</em> {{ power.requirement }}</div>
        <div v-if="power.attackPreamble" class="sb-power-body">{{ power.attackPreamble }}</div>
        <!-- The attack line needs an attack: a power with a reach and no roll printed "Melee 1; + vs". -->
        <div v-if="power.attackType && power.attackBonus != null" class="sb-power-body">
          <template v-if="!rollable">{{ attackRangeText(power) }}; +{{ power.attackBonus }} vs {{ power.defense }}</template>
          <template v-else>{{ attackRangeText(power) }}; <button type="button" class="sb-roll" :title="attackEmits ? `Use ${power.name} in the fight (it opens on the Monsters panel with its targets)` : `Roll ${power.name}: 1d20 ${signed(power.attackBonus)} vs ${power.defense}`" @click="pressAttack(power.name, power.defense, power.attackBonus)">+{{ power.attackBonus }} vs {{ power.defense }}</button></template>
        </div>
        <!-- A printed range with no roll stays; the "Melee 1" the ⚔ glyph implies is the engine's reach, not text. -->
        <div v-else-if="rangeOnlyLine(power)" class="sb-power-body">{{ rangeOnlyLine(power) }}</div>
        <div v-if="power.hitDamage" class="sb-power-body"><em>Hit:</em> {{ power.hitDamage }}
          <button v-if="rollable && damageExpr(power.hitDamage)" type="button" class="sb-roll" :title="`Roll ${damageExpr(power.hitDamage)} for ${power.name}`" @click="rollDamage(power.name, power.hitDamage)">Roll {{ damageExpr(power.hitDamage) }}</button>
        </div>
        <!-- A hit with no damage ("the target is dominated") still says it is the Hit line. -->
        <div v-if="power.hitEffect" class="sb-power-body"><em v-if="!power.hitDamage && power.attackBonus != null">Hit: </em>{{ power.hitEffect }}</div>
        <div v-if="power.missEffect" class="sb-power-body"><em>Miss:</em> {{ power.missEffect }}</div>
        <div v-if="power.firstFailedSave" class="sb-power-body"><em>First Failed Saving Throw:</em> {{ power.firstFailedSave }}</div>
        <div v-if="power.secondFailedSave" class="sb-power-body"><em>Second Failed Saving Throw:</em> {{ power.secondFailedSave }}</div>
        <div v-if="power.aftereffect" class="sb-power-body"><em>Aftereffect:</em> {{ power.aftereffect }}</div>
        <!-- An attack power's unconditional line prints too (MM3 attack powers carry Effect lines). -->
        <div v-if="power.effect" class="sb-power-body"><em>Effect:</em> {{ power.effect }}</div>
      </div>
    </div>

    <div class="sb-divider" />

    <!-- Ability Scores -->
    <div v-if="rollable" class="sb-abilities">
      <span v-for="[label, key] in ABILITY_ROWS" :key="key"><strong>{{ label }}</strong> {{ m.abilities[key] }}
        <button type="button" class="sb-roll" :title="`Roll a ${label} check: 1d20 ${mod(m.abilities[key])}`" @click="rollCheck(`${label} check`, Number(mod(m.abilities[key])))">({{ mod(m.abilities[key]) }})</button>
      </span>
    </div>
    <div v-else class="sb-abilities">
      <span><strong>Str</strong> {{ m.abilities.str }} ({{ mod(m.abilities.str) }})</span>
      <span><strong>Dex</strong> {{ m.abilities.dex }} ({{ mod(m.abilities.dex) }})</span>
      <span><strong>Wis</strong> {{ m.abilities.wis }} ({{ mod(m.abilities.wis) }})</span>
      <span><strong>Con</strong> {{ m.abilities.con }} ({{ mod(m.abilities.con) }})</span>
      <span><strong>Int</strong> {{ m.abilities.int }} ({{ mod(m.abilities.int) }})</span>
      <span><strong>Cha</strong> {{ m.abilities.cha }} ({{ mod(m.abilities.cha) }})</span>
    </div>

    <div class="sb-divider" />

    <!-- Footer -->
    <div class="sb-footer">
      <div class="sb-line"><strong>Alignment</strong> {{ m.alignment }}</div>
      <div v-if="m.languages.length > 0" class="sb-line"><strong>Languages</strong> {{ m.languages.join(', ') }}</div>
      <div v-if="rollable" class="sb-line">
        <strong>Skills</strong>
        <template v-for="([skill, bonus], i) in skillRows" :key="skill">{{ i ? ', ' : ' ' }}{{ skill }}
          <button type="button" class="sb-roll" :title="`Roll ${skill}: 1d20 ${signed(bonus)}`" @click="rollCheck(skill, bonus)">{{ signed(bonus) }}</button>
        </template>
      </div>
      <div v-else class="sb-line">
        <strong>Skills</strong> Perception +{{ m.skills?.Perception ?? m.perception }}{{ Object.keys(m.skills).filter(k => k !== 'Perception').length > 0 ? ', ' + Object.entries(m.skills).filter(([k]) => k !== 'Perception').map(([k, v]) => `${k} +${v}`).join(', ') : '' }}
      </div>
      <div v-if="m.senses.length > 0" class="sb-line"><strong>Senses</strong> {{ m.senses.join(', ') }}</div>
      <div v-if="m.equipment.length > 0" class="sb-line"><strong>Equipment</strong> {{ m.equipment.join(', ') }}</div>
    </div>

    <!-- Flavor -->
    <div v-if="m.flavor" class="sb-flavor">{{ m.flavor }}</div>
    <div v-if="m.description && !compact" class="sb-description">{{ m.description }}</div>
  </div>
</template>

<style scoped>
.stat-block {
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.82rem;
  color: var(--text-primary, #e8e8e8);
  background: color-mix(in srgb, #2a1a0a 40%, var(--bg-card, #1e2228));
  border: 2px solid #8b6914;
  border-radius: 8px;
  overflow: hidden;
}
.stat-block.compact { font-size: 0.74rem; }

.sb-header {
  padding: 10px 14px 6px;
  background: linear-gradient(135deg, #4a2a0a, #2a1a08);
  border-bottom: 2px solid #8b6914;
}
.sb-header--portrait { padding-right: 78px; position: relative; }
.sb-portrait-btn {
  position: absolute; top: 6px; right: 8px;
  width: 60px; height: 60px; padding: 0; border: none; background: none;
  border-radius: 6px; cursor: zoom-in;
}
.sb-portrait-btn:hover .sb-portrait, .sb-portrait-btn:focus-visible .sb-portrait { border-color: #e2c26a; box-shadow: 0 0 0 2px rgba(226, 194, 106, 0.35); }
.sb-portrait-btn:focus-visible { outline: 2px solid #e2c26a; outline-offset: 2px; }
.sb-portrait {
  display: block;
  width: 60px; height: 60px; object-fit: cover;
  border-radius: 6px; border: 1px solid #8b6914;
}
.sb-header-top { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px; }
.sb-name { font-size: 1.1rem; font-weight: 700; color: #fff; }
.compact .sb-name { font-size: 0.92rem; }
.sb-level { font-size: 0.76rem; color: #d4a850; }
.sb-header-sub { font-size: 0.72rem; color: #b89860; font-style: italic; }
.sb-xp { font-size: 0.7rem; color: #d4a850; font-weight: 600; margin-top: 2px; }

.sb-divider { height: 1px; background: #6b4a14; margin: 0; }
.sb-divider--gold { height: 2px; background: linear-gradient(90deg, #8b6914, #d4a850, #8b6914); }

.sb-section { padding: 6px 14px; }
.sb-line { margin-bottom: 2px; line-height: 1.5; }
.sb-line strong { color: #d4a850; font-family: sans-serif; font-size: 0.76rem; }

.sb-power { margin-bottom: 8px; }
.sb-power-header { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.sb-power-name { font-weight: 700; font-size: 0.86rem; color: #fff; }
.compact .sb-power-name { font-size: 0.78rem; }
.sb-power-meta { font-size: 0.7rem; color: #b89860; }
.sb-aura-range { font-size: 0.72rem; color: #d4a850; font-weight: 600; }
.sb-power-body { font-size: 0.78rem; padding-left: 12px; line-height: 1.5; color: #ccc; }
.sb-power-body em { color: #d4a850; font-style: normal; font-weight: 600; }
/* 0.8.361: a number that rolls. It reads as the number it replaces, with a dotted rule to say it is a control. */
.sb-roll {
  font: inherit; color: #e6c276; background: rgba(212, 168, 80, 0.12); border: 1px solid rgba(212, 168, 80, 0.45);
  border-radius: 4px; padding: 0 6px; min-height: 24px; cursor: pointer;
}
.sb-roll:hover, .sb-roll:focus-visible { background: rgba(212, 168, 80, 0.28); outline: none; border-color: #d4a850; }
@media (pointer: coarse) { .sb-roll { min-height: 32px; padding: 2px 10px; } }
@media print { .sb-roll { border: 0; background: none; color: inherit; padding: 0; } }

.usage--atwill { color: #6b6; }
.usage--encounter { color: #c66; }
.usage--recharge { color: #68c; }
.usage--daily { color: #999; }

.sb-abilities {
  display: grid; grid-template-columns: repeat(3, 1fr);
  gap: 1px 8px; padding: 6px 14px;
  font-size: 0.76rem;
}
.sb-abilities strong { color: #d4a850; }

.sb-footer { padding: 6px 14px; font-size: 0.74rem; }

.sb-flavor {
  padding: 6px 14px; font-style: italic; font-size: 0.74rem;
  color: #a89070; border-top: 1px solid #4a3a14;
}
.sb-description {
  padding: 6px 14px; font-size: 0.72rem;
  color: #8a7a60; font-family: sans-serif;
}

@media print {
  .stat-block {
    background: #fff; color: #222; border-color: #8b6914;
  }
  .sb-header { background: #f5e8c8; }
  .sb-name, .sb-power-name { color: #222; }
  .sb-line strong, .sb-abilities strong { color: #6b4a14; }
  .sb-power-body { color: #333; }
}
</style>
