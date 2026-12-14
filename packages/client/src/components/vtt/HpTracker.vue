<script setup lang="ts">
/**
 * HpTracker — Per-token HP management panel.
 *
 * HP bar, damage/heal inputs, temp HP, healing surges, action points,
 * second wind, and death saves. Used in both player status strip and DM panels.
 */
import { ref, computed } from 'vue';
import { hpBarSegments } from '../../utils/hpBarSegments.js';
import HpAdjustRow from './HpAdjustRow.vue';

const props = defineProps<{
  currentHp: number;
  maxHp: number;
  tempHp: number;
  surgesRemaining: number;
  surgesPerDay: number;
  surgeValue: number;
  actionPoints: number;
  secondWindUsed: boolean;
  deathSaves: { successes: number; failures: number; stabilized?: boolean };
  /** 0.8.360: failed death saves that kill this character (three unless its build says four). */
  deathSavesToDie?: number;
  isBloodied: boolean;
  isDying: boolean;
  isDead: boolean;
  /** Show full controls (DM/owner) vs read-only (other players). */
  editable: boolean;
  /** Compact mode for inline display in initiative tracker. */
  compact?: boolean;
}>();

const emit = defineEmits<{
  (e: 'apply-damage', amount: number): void;
  (e: 'apply-healing', amount: number): void;
  (e: 'set-temp-hp', amount: number): void;
  (e: 'spend-surge'): void;
  /** 0.8.345: the surge count moved by hand (−1 spent without healing, +1 given back). */
  (e: 'adjust-surges', delta: number): void;
  (e: 'second-wind'): void;
  /** 0.8.365 (59bDBpCL): Second Wind marked unused again by hand (no short rest), logged at the table. */
  (e: 'undo-second-wind'): void;
  (e: 'spend-action-point'): void;
  (e: 'roll-death-save'): void;
  /** 0.8.351 (B-RULES2): an ally's Heal check total typed by hand (DC 15 stabilizes). */
  (e: 'stabilize', healTotal: number): void;
  (e: 'unstabilize'): void;
}>();

const healCheckInput = ref('');
function onStabilize(): void {
  const val = parseInt(healCheckInput.value, 10);
  if (!isNaN(val)) { emit('stabilize', val); healCheckInput.value = ''; }
}

const hpPercent = computed(() =>
  props.maxHp > 0 ? Math.max(0, Math.min(100, (props.currentHp / props.maxHp) * 100)) : 0,
);

const hpSeg = computed(() => (props.maxHp > 0 ? hpBarSegments(props.currentHp, props.maxHp, props.tempHp) : { hp: 0, temp: 0, ratio: 0 }));

const hpColor = computed(() => {
  if (props.isDying) return '#880000';
  if (hpPercent.value <= 25) return '#e05252';
  if (hpPercent.value <= 50) return '#d97706';
  return '#5bbd72';
});

/** 0.8.365 (NG0ojI7L): the one box's number, by the button pressed (HpAdjustRow). */
function onAdjust(kind: 'damage' | 'heal' | 'temp', n: number): void {
  if (kind === 'damage') emit('apply-damage', n);
  else if (kind === 'heal') emit('apply-healing', n);
  else emit('set-temp-hp', n);
}
</script>

<template>
  <div class="hp-tracker" :class="{ 'hp-tracker--compact': compact }">
    <!-- HP bar -->
    <div class="hp-bar-wrap">
      <div class="hp-bar" :class="{ 'hp-bar--joined': tempHp > 0 }" :style="{ width: hpSeg.hp * 100 + '%', background: hpColor }"></div>
      <!-- 0.8.363 (liqqmrZq): appended to the hit points in solid blue, the same rule as the strip and the token. -->
      <div v-if="tempHp > 0" class="hp-bar-temp" :style="{ left: hpSeg.hp * 100 + '%', width: hpSeg.temp * 100 + '%' }"></div>
    </div>
    <div class="hp-text">
      <span class="hp-current" :class="{ 'hp-bloodied': isBloodied, 'hp-dying': isDying }">
        {{ currentHp }}
      </span>
      <span class="hp-sep">/</span>
      <span class="hp-max">{{ maxHp }}</span>
      <span v-if="tempHp > 0" class="hp-temp">(+{{ tempHp }} temp)</span>
      <span v-if="isBloodied" class="hp-badge hp-badge--bloodied">Bloodied</span>
      <span v-if="isDying" class="hp-badge hp-badge--dying">Dying</span>
      <span v-if="isDead" class="hp-badge hp-badge--dead">Dead</span>
    </div>

    <template v-if="editable && !compact">
      <!-- 0.8.365 (NG0ojI7L): one number box, the button pressed decides (components/vtt/HpAdjustRow). -->
      <HpAdjustRow testid="vitals-adjust" @apply="onAdjust" />

      <!-- Resources row -->
      <div class="hp-resources">
        <!-- Healing surges -->
        <div class="resource-block">
          <span class="resource-label">Surges</span>
          <span class="resource-value">{{ surgesRemaining }}/{{ surgesPerDay }}</span>
          <button class="resource-btn" @click="emit('spend-surge')" :disabled="surgesRemaining <= 0" title="Spend 1 surge">
            Use ({{ surgeValue }} HP)
          </button>
          <!-- 0.8.345 (Usu7acuhdnfvekrfgvqT): the count adjusted by hand, without healing — a potion the
               table did not apply, or a surge given back after a mis-click or a DM's ruling. -->
          <button class="resource-btn resource-btn--adjust" :disabled="surgesRemaining <= 0" title="Mark one surge spent without healing (a potion, a power the table did not apply)" @click="emit('adjust-surges', -1)">−1</button>
          <button class="resource-btn resource-btn--adjust" :disabled="surgesRemaining >= surgesPerDay" title="Give one surge back" @click="emit('adjust-surges', 1)">+1</button>
        </div>

        <!-- Action points -->
        <div class="resource-block">
          <span class="resource-label">AP</span>
          <span class="resource-value resource-value--ap">{{ actionPoints }}</span>
          <button class="resource-btn resource-btn--ap" @click="emit('spend-action-point')" :disabled="actionPoints <= 0">
            Spend AP
          </button>
        </div>

        <!-- Second wind -->
        <div class="resource-block">
          <button
            class="resource-btn resource-btn--sw"
            :class="{ 'resource-btn--used': secondWindUsed }"
            @click="emit('second-wind')"
            :disabled="secondWindUsed || surgesRemaining <= 0"
          >
            {{ secondWindUsed ? 'Wind Used' : 'Second Wind' }}
          </button>
          <button
            v-if="secondWindUsed"
            class="resource-btn resource-btn--adjust"
            data-testid="undo-second-wind"
            title="Mark Second Wind unused again without a short rest (a mis-click put right). The table log says so; the surge and hit points are changed by hand."
            @click="emit('undo-second-wind')"
          >Undo used</button>
        </div>
      </div>

      <!-- Death saves (shown when dying). 0.8.351 (B-RULES2): 4e has no success track — 9 or lower fails (three before
           a rest = dead), 10–19 nothing, 20+ spends a surge; an ally's DC 15 Heal check stabilizes. -->
      <div v-if="isDying && !isDead" class="death-saves">
        <div class="death-saves-label">Death Saves</div>
        <div v-if="deathSaves.stabilized" class="ds-stable" data-test="hp-stabilized">
          <UiGlyph name="bandage" /> Stabilized — no death saves until damaged
          <button v-if="editable" class="resource-btn" @click="emit('unstabilize')">Undo</button>
        </div>
        <div class="death-saves-track">
          <div class="death-saves-row">
            <span class="ds-label ds-label--fail">Fails:</span>
            <span v-for="i in (deathSavesToDie ?? 3)" :key="'f'+i" class="ds-pip" :class="{ 'ds-pip--filled': deathSaves.failures >= i, 'ds-pip--fail': deathSaves.failures >= i }"></span>
          </div>
        </div>
        <template v-if="editable && !deathSaves.stabilized">
          <button class="resource-btn" @click="emit('roll-death-save')">Roll Death Save</button>
          <div class="ds-heal">
            <input v-model="healCheckInput" class="hp-input" type="number" min="0" placeholder="Heal" title="An ally's Heal check total (DC 15 stabilizes)" @keydown.enter="onStabilize" />
            <button class="resource-btn" :disabled="!healCheckInput" @click="onStabilize">Stabilize (Heal DC 15)</button>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ds-stable { font-size: var(--text-xs); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ds-heal { display: flex; gap: 4px; align-items: center; margin-top: 4px; }
.ds-heal .hp-input { width: 56px; flex: none; }
.hp-tracker { display: flex; flex-direction: column; gap: 6px; }
.hp-tracker--compact { gap: 3px; }

.hp-bar-wrap { position: relative; height: 10px; background: var(--bg-active, #333); border-radius: var(--border-radius); overflow: hidden; }
.hp-tracker--compact .hp-bar-wrap { height: 6px; }
.hp-bar { height: 100%; border-radius: var(--border-radius); transition: width 0.3s, background 0.3s; position: relative; z-index: 1; }
/* 0.8.366 (NnqkYsRn): a dark divider at the join and light stripes on the temporary hit points, so the
   two read apart without telling green from blue (0.8.365 dropped the outline that had parted them). */
.hp-bar-temp { position: absolute; top: 0; height: 100%; min-width: 3px; background: #4aa8ff; box-shadow: inset 2px 0 0 rgba(0, 0, 0, 0.85); background-image: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.3) 0 2px, transparent 2px 5px); border-radius: 0 var(--border-radius) var(--border-radius) 0; z-index: 1; transition: left 0.3s, width 0.3s; }
/* 0.8.365 (NnqkYsRn): the hit points and the temporary hit points read as one bar — a straight join, the outer
   end rounded (on the blue). */
.hp-bar--joined { border-radius: var(--border-radius) 0 0 var(--border-radius); }

.hp-text { display: flex; align-items: center; gap: 3px; font-size: var(--text-sm); flex-wrap: wrap; }
.hp-tracker--compact .hp-text { font-size: var(--text-2xs); }
.hp-current { font-weight: 700; color: var(--text-primary, #e8e8e8); }
.hp-bloodied { color: var(--accent-amber); }
.hp-dying { color: var(--accent-red); }
.hp-sep { color: var(--text-muted, #888); }
.hp-max { color: var(--text-muted, #888); }
.hp-temp { font-size: var(--text-2xs); color: var(--accent-blue); }
.hp-badge { font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; padding: 0 4px; border-radius: var(--border-radius-sm); }
.hp-badge--bloodied { background: rgba(217,119,6,0.15); color: var(--accent-amber); }
.hp-badge--dying { background: rgba(200,50,50,0.15); color: var(--accent-red); }
.hp-badge--dead { background: rgba(136,0,0,0.2); color: #880000; }

.hp-input {
  padding: 4px 2px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-xs); text-align: center;
}
.hp-input:focus { border-color: var(--accent, #7b5ea7); }
.hp-resources { display: flex; gap: 6px; flex-wrap: wrap; }
.resource-block { display: flex; align-items: center; gap: 4px; }
.resource-label { font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted, #888); }
.resource-value { font-size: var(--text-sm); font-weight: 700; color: var(--text-primary, #e8e8e8); }
.resource-value--ap { color: var(--accent-gold); }
.resource-btn {
  padding: 3px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-3xs); font-weight: 600; cursor: pointer;
  border: 1px solid var(--border-color, #444); background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #bbb);
  min-height: 28px;
}
.resource-btn:hover:not(:disabled) { background: var(--bg-active, #333); color: var(--text-primary, #e8e8e8); }
.resource-btn:disabled { opacity: 0.35; cursor: not-allowed; }
.resource-btn--ap { border-color: rgba(212,160,23,0.3); color: var(--accent-gold); }
.resource-btn--sw { border-color: rgba(91,189,114,0.3); color: var(--accent-green); }
.resource-btn--used { opacity: 0.4; text-decoration: line-through; }
/* 0.8.345: the surge count moved by hand. */
.resource-btn--adjust { min-width: 30px; padding: 2px 6px; font-weight: 700; }

.death-saves { padding: 6px 0; border-top: 1px solid var(--border-color, #333); }
.death-saves-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted, #888); margin-bottom: 4px; }
.death-saves-track { display: flex; flex-direction: column; gap: 3px; margin-bottom: 6px; }
.death-saves-row { display: flex; align-items: center; gap: 4px; }
.ds-label { font-size: var(--text-2xs); font-weight: 600; width: 40px; }
.ds-label--success { color: var(--accent-green); }
.ds-label--fail { color: var(--accent-red); }
.ds-pip { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--border-color, #555); background: transparent; }
.ds-pip--filled { border-color: transparent; }
.ds-pip--success { background: var(--accent-green); }
.ds-pip--fail { background: var(--accent-red); }

@media (max-width: 767px) {
  .resource-btn { min-height: 44px; }
}
</style>
