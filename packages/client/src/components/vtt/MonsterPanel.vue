<script setup lang="ts">
/**
 * MonsterPanel — DM sidebar for using monster powers in the VTT.
 *
 * Shows compact stat block, interactive power list (click to roll),
 * HP bar with quick damage/heal, condition toggles, and remove button.
 * Mobile: slides up as a bottom sheet. Desktop: in right sidebar.
 */
import { ref, computed } from 'vue';
import type { Monster, MonsterPower, MonsterRole } from '@heroic4e/shared';
import { QUICK_CONDITION_IDS } from '../../data/conditions4e.js';
import { calculateAttackBonus } from '../../engine/monsterMath.js';
import { parseDiceExpression, type RollResult } from '../../composables/useDice.js';
import { monsterBasicActions } from '../../utils/basicActions.js';
import { DM_MOVE_HINT, DM_MOVE_LABEL, type DmMoveChoice } from '../../utils/dmCreatureMove.js';

const props = defineProps<{
  monster: Monster;
  currentHp: number;
  maxHp: number;
  conditions: string[];
  tokenId: string;
  /** Names of expended encounter/recharge powers (token doc `usedPowers`). */
  usedPowers?: string[];
  /** Target tokens are selected: attack clicks resolve through the parent's
   *  targeted pipeline, so the panel's own pre-roll display is suppressed. */
  hasTargets?: boolean;
  /** Whether this token is already in the initiative order — drives the
   *  Add to/Remove from Initiative toggle ("Remove from Combat" on
   *  a monster that wasn't in combat yet read as nonsense). */
  inInitiative?: boolean;
  /** The encounter that placed this token (durable grouping). */
  encounterLabel?: string | null;
  /** How many of this encounter's tokens are NOT yet in initiative. */
  encounterPending?: number;
  /** The panel follows the initiative order: whenever the turn passes to a monster, that monster's block
   *  takes the panel (uTWmKxGH8ww95WEYWy7b — "a current creature panel"). */
  followTurn?: boolean;
  /** 0.8.366 (LbzLhnpu): the moves the DM can arm this creature's next drag with (Charge, Shift, Run, Fly…). */
  moveChoices?: readonly DmMoveChoice[] | null;
  /** The move armed for this creature now (it is the DM's move subject), or null. */
  moveArmed?: string | null;
  /** 0.8.367 (lane C): the fight the table runs seats this creature — its power presses can go to the engine. */
  tableRuns?: boolean;
  /** 0.8.367 (lane C): the DM's choice at such a fight: its powers roll by hand (true) or the fight uses them (false). */
  byHand?: boolean;
}>();

const emit = defineEmits<{
  (e: 'toggle-follow'): void;
  (e: 'roll-attack', power: MonsterPower, attackRoll: RollResult, damageRoll: RollResult | null): void;
  /** Pick targets on the map — the roll resolves vs their real defenses. */
  (e: 'target-attack', power: MonsterPower, bonus: number, damageExpr: string | null): void;
  (e: 'apply-damage', amount: number): void;
  (e: 'apply-healing', amount: number): void;
  (e: 'toggle-condition', condition: string): void;
  (e: 'remove-from-combat'): void;
  /** Roll this ONE monster into the initiative order. */
  (e: 'add-to-initiative'): void;
  /** Pull this monster back out of the initiative order (token stays). */
  (e: 'remove-from-initiative'): void;
  /** Roll every not-yet-added token from this encounter into initiative. */
  (e: 'roll-encounter-initiative'): void;
  (e: 'close'): void;
  /** Encounter/recharge power expended — parent marks it on the token doc. */
  (e: 'power-used', powerName: string): void;
  /** 0.8.353 (V-CTABLE2): a power with no attack roll used from the panel (its heals land at the table). */
  (e: 'use-power', power: MonsterPower): void;
  /** Manual recharge roll on a spent recharge power (d6 vs recharge
   *  value) — parent rolls into the dice log and clears on success. */
  (e: 'recharge-roll', power: MonsterPower): void;
  /** Tap a skill chip → parent rolls 1d20+bonus into the dice log. */
  (e: 'skill-roll', skill: string, bonus: number): void;
  /** 0.8.366 (LbzLhnpu, 5fqCFbAg): arm this creature's next drag with a move (Charge, Shift, Run, Fly…). */
  (e: 'move-mode', mode: DmMoveChoice): void;
  /** 0.8.366 (g5LRC5Yc): open its whole stat block over the table. */
  (e: 'open-stat-block'): void;
  /** 0.8.367 (lane C): a power pressed while the fight the table runs uses its powers — the page opens it there. */
  (e: 'engine-power', power: MonsterPower): void;
  /** 0.8.367 (lane C): the DM switches how its powers go at a table-run fight (true = by hand). */
  (e: 'set-by-hand', byHand: boolean): void;
}>();

/** 0.8.367 (lane C): at a fight the table runs, a press is the fight's (the Monsters panel opens the card with its
 *  targets; the action and the use are spent there) unless the DM switched this panel to by hand. */
const fightUses = computed(() => !!props.tableRuns && !props.byHand);
function pressPower(p: MonsterPower): void {
  if (fightUses.value) { emit('engine-power', p); return; }
  if (p.defense) rollPower(p); else useEffectPower(p);
}
function pressTarget(p: MonsterPower): void {
  if (fightUses.value) { emit('engine-power', p); return; }
  emit('target-attack', p, getAttackBonus(p), cleanDamageExpr(p));
}

/** Trained skills off the stat block, alphabetical — tappable to roll
 *  (grabbed Splug needed his Athletics to attempt the escape;
 *  the panel showed attacks and defenses but hid the skills). */
const skillEntries = computed(() =>
  Object.entries(props.monster.skills ?? {}).sort((a, b) => a[0].localeCompare(b[0])));

const damageInput = ref('');
const healInput = ref('');
const lastRollResult = ref<{ power: MonsterPower; attack: RollResult; damage: RollResult | null } | null>(null);

// ── Computed ─────────────────────────────────────────────────

const hpPercent = computed(() =>
  props.maxHp > 0 ? Math.max(0, Math.min(100, (props.currentHp / props.maxHp) * 100)) : 100,
);

const hpColor = computed(() => {
  const p = hpPercent.value;
  if (p <= 25) return '#e05252';
  if (p <= 50) return '#d97706';
  return '#5bbd72';
});

const isBloodied = computed(() => props.currentHp <= props.maxHp / 2 && props.currentHp > 0);
const isDead = computed(() => props.currentHp <= 0);

// Sort powers: traits/auras first, then by action type
const ACTION_ORDER: Record<string, number> = {
  trait: 0, aura: 1, standard: 2, move: 3, minor: 4, free: 5, triggered: 6,
};

// Token-doc stat blocks (token.monsterData) can be minimal — no powers array.
const traits = computed(() =>
  (props.monster.powers ?? []).filter(p => p.actionType === 'trait' || p.actionType === 'aura'),
);

const activePowers = computed(() =>
  (props.monster.powers ?? [])
    .filter(p => p.actionType !== 'trait' && p.actionType !== 'aura')
    .sort((a, b) => (ACTION_ORDER[a.actionType] ?? 9) - (ACTION_ORDER[b.actionType] ?? 9)),
);
/** 0.8.366 (LbzLhnpu): the basic attacks every creature has — Bull Rush, Grab, Opportunity Attack — as its
 *  own cards with its own numbers (utils/basicActions `monsterBasicActions`, the same printed cards a hero's Basic Actions
 *  read). They roll and target like its powers. */
const basicActions = computed(() => monsterBasicActions(props.monster));
const powerGroups = computed(() => [
  { key: 'powers', label: 'Powers', list: activePowers.value },
  { key: 'basic', label: 'Basic actions', list: basicActions.value },
].filter(g => g.list.length > 0));

// ── Power rolling ────────────────────────────────────────────

// Global modifier applied to every monster attack this session — for
// zones, curses, "the party's leader aura gives -2 to enemies", etc.
// Persists per campaign so it survives panel switches.
const globalAttackMod = ref(0);
try {
  globalAttackMod.value = Number(sessionStorage.getItem('vtt-monster-atk-mod') ?? 0) || 0;
} catch { /* ignore */ }
function setGlobalAttackMod(v: number): void {
  globalAttackMod.value = v;
  try { sessionStorage.setItem('vtt-monster-atk-mod', String(v)); } catch { /* ignore */ }
}

function defOf(field: 'ac' | 'fortitude' | 'reflex' | 'will'): number | string {
  const m = props.monster as Monster & { defenses?: Record<string, number> };
  return m[field] ?? m.defenses?.[field] ?? '?';
}

function getAttackBonus(power: MonsterPower): number {
  const base = power.attackBonus ?? calculateAttackBonus(props.monster.level, props.monster.role);
  return base + globalAttackMod.value;
}

/** Dice expression from a hitDamage line. EXTRACTS the roll instead of
 *  stripping prose — the old strip regex ate the flat modifier from
 *  "2d6 + 4 damage" (matched " 4 damage"), leaving "2d6+" and silently
 *  under-dealing every spaced compendium-style damage line (playtest 3,
 *  2026-08-12). Handles "2d8 + 5", "1d12+4 fire damage", and minion
 *  flat "4 damage". */
function cleanDamageExpr(power: MonsterPower): string | null {
  if (!power.hitDamage) return null;
  const dice = power.hitDamage.match(/\d+\s*d\s*\d+(?:\s*[+-]\s*\d+(?:\s*d\s*\d+)?)*/i);
  if (dice) return dice[0].replace(/\s+/g, '');
  const flat = power.hitDamage.match(/^\s*(\d+)\s+(?:[a-z]+\s+)*damage/i);
  return flat ? flat[1] : null;
}

function rollPower(power: MonsterPower): void {
  let attackRoll: RollResult | null = null;
  let damageRoll: RollResult | null = null;
  // With targets selected, the parent resolves through the targeted
  // pipeline (its own dice) — the values rolled here only seed the bonus/
  // expression, so showing them reads as a second, contradictory result
  // (overlay said 22/hit, panel said crit + 6).
  const targeted = !!props.hasTargets;

  // Roll attack if it has one
  if (power.defense) {
    const bonus = getAttackBonus(power);
    const sign = bonus >= 0 ? '+' : '';
    attackRoll = parseDiceExpression(`1d20${sign}${bonus}`);
    attackRoll.label = `${props.monster.name} — ${power.name}: 1d20${sign}${bonus} vs ${power.defense}`;
  }

  // Roll damage if it has one
  const cleanDamage = cleanDamageExpr(power);
  if (cleanDamage) {
    damageRoll = parseDiceExpression(cleanDamage);
    damageRoll.label = `${props.monster.name} — ${power.name} damage`;
  }

  if (attackRoll) {
    if (!targeted) lastRollResult.value = { power, attack: attackRoll, damage: damageRoll };
    emit('roll-attack', power, attackRoll, damageRoll);
  }
  // Limited-use bookkeeping: rolling an encounter/recharge/daily power
  // expends it (daily = companion characters).
  if (power.usage === 'encounter' || power.usage === 'recharge' || power.usage === 'daily') {
    emit('power-used', power.name);
  }
}

/** 0.8.353 (V-CTABLE2): a click on a power with no attack roll uses it — its Effect is the table's to apply (a heal lands;
 *  the rest is logged); a limited one is expended as a rolled one is. A spent one does nothing. */
function useEffectPower(power: MonsterPower): void {
  if (isSpent(power)) return;
  emit('use-power', power);
  if (power.usage === 'encounter' || power.usage === 'recharge' || power.usage === 'daily') emit('power-used', power.name);
}

function isSpent(power: MonsterPower): boolean {
  // 0.8.367 (lane C follow-up): in a fight the table runs the list is the engine's names — matched without case or spacing.
  const name = power.name.trim().toLowerCase();
  return (props.usedPowers ?? []).some(n => n.trim().toLowerCase() === name);
}

function powerUsageLabel(power: MonsterPower): string {
  if (power.usage === 'at-will') return '';
  if (power.usage === 'encounter') return 'Enc';
  // A recharge with no die is the kit's recharge-when-bloodied ("recharges when first bloodied"); it printed "Rchg ".
  if (power.usage === 'recharge') return power.rechargeValue != null ? `Rchg ${power.rechargeValue}` : 'Rchg bloodied';
  if (power.usage === 'daily') return 'Daily';
  return power.usage ?? '';
}

function powerActionLabel(power: MonsterPower): string {
  const a = power.actionType;
  if (a === 'standard') return 'Std';
  if (a === 'move') return 'Move';
  if (a === 'minor') return 'Minor';
  if (a === 'free') return 'Free';
  if (a === 'triggered') return power.triggerResponse ?? 'Trigger';
  return a ?? '';
}

function powerIcon(power: MonsterPower): string {
  if (power.isBasicAttack) return '⚔';
  if (power.actionType === 'aura') return '◉';
  if (power.attackType === 'melee') return '⚔';
  if (power.attackType === 'ranged') return '🏹';
  if (power.attackType === 'close') return '💥';
  if (power.attackType === 'area') return '🔥';
  return '•';
}

// ── HP actions ───────────────────────────────────────────────

function applyDamage(): void {
  const val = parseInt(damageInput.value, 10);
  if (!isNaN(val) && val > 0) {
    emit('apply-damage', val);
    damageInput.value = '';
  }
}

function applyHealing(): void {
  const val = parseInt(healInput.value, 10);
  if (!isNaN(val) && val > 0) {
    emit('apply-healing', val);
    healInput.value = '';
  }
}

const QUICK_CONDITIONS = QUICK_CONDITION_IDS;
</script>

<template>
  <div class="monster-panel">
    <!-- Header -->
    <div class="mp-header">
      <div class="mp-header-info">
        <span class="mp-name">{{ monster.name }}</span>
        <span class="mp-level">Level {{ monster.level }} {{ monster.role }}</span>
      </div>
      <button
        class="mp-follow"
        :class="{ on: followTurn }"
        type="button"
        :aria-pressed="!!followTurn"
        :title="followTurn
          ? 'Following the turn order: when the turn passes to a monster, this panel shows that monster. Click to stop following.'
          : 'Follow the turn order: when the turn passes to a monster, this panel switches to that monster. Selecting a token still switches it too.'"
        @click="emit('toggle-follow')"
      >{{ followTurn ? '⟳ Following turn' : '⟳ Follow turn' }}</button>
      <label class="mp-global-mod" title="Global modifier added to every monster attack roll this session (zones, auras, curses)">
        Atk±
        <input
          type="number"
          class="mp-mod-input"
          :value="globalAttackMod"
          @change="setGlobalAttackMod(Number(($event.target as HTMLInputElement).value) || 0)"
        />
      </label>
      <button class="mp-close" @click="emit('close')">×</button>
    </div>

    <div class="mp-body">
      <!-- HP Section -->
      <div class="mp-hp-section">
        <div class="mp-hp-bar-wrap">
          <div class="mp-hp-bar" :style="{ width: hpPercent + '%', background: hpColor }"></div>
        </div>
        <div class="mp-hp-text">
          <span>{{ currentHp }} / {{ maxHp }}</span>
          <span v-if="isBloodied" class="mp-bloodied">Bloodied</span>
          <span v-if="isDead" class="mp-dead">Dead</span>
        </div>
        <div class="mp-hp-inputs">
          <div class="mp-hp-input-group">
            <input
              v-model="damageInput"
              type="number"
              inputmode="numeric"
              class="mp-hp-input"
              placeholder="Dmg"
              @keydown.enter="applyDamage"
            />
            <button class="mp-hp-btn mp-hp-btn--damage" @click="applyDamage">−HP</button>
          </div>
          <div class="mp-hp-input-group">
            <input
              v-model="healInput"
              type="number"
              inputmode="numeric"
              class="mp-hp-input"
              placeholder="Heal"
              @keydown.enter="applyHealing"
            />
            <button class="mp-hp-btn mp-hp-btn--heal" @click="applyHealing">+HP</button>
          </div>
        </div>
      </div>

      <!-- Defenses (top-level fields, with a nested defenses{} fallback —
           imported stat blocks store them that way; the roll math already
           tolerated both but the panel showed blanks, playtest 2026-08-12) -->
      <div class="mp-defenses">
        <span class="mp-def"><strong>AC</strong> {{ defOf('ac') }}</span>
        <span class="mp-def"><strong>Fort</strong> {{ defOf('fortitude') }}</span>
        <span class="mp-def"><strong>Ref</strong> {{ defOf('reflex') }}</span>
        <span class="mp-def"><strong>Will</strong> {{ defOf('will') }}</span>
        <span class="mp-def"><strong>Spd</strong> {{ monster.speed ?? '?' }}</span>
      </div>

      <!-- Skills — tap to roll (grab escapes, stealth, checks at the table) -->
      <div class="mp-skills" v-if="skillEntries.length">
        <button
          v-for="[sk, bonus] in skillEntries"
          :key="sk"
          class="mp-skill"
          :title="`Roll ${sk}: 1d20${bonus >= 0 ? '+' : ''}${bonus}`"
          @click="emit('skill-roll', sk, bonus)"
        ><UiGlyph name="dices" /> {{ sk }} {{ bonus >= 0 ? '+' : '' }}{{ bonus }}</button>
      </div>

      <!-- Conditions -->
      <div class="mp-conditions">
        <button
          v-for="cond in QUICK_CONDITIONS"
          :key="cond"
          class="mp-cond-btn"
          :class="{ 'mp-cond-btn--active': conditions.includes(cond) }"
          @click="emit('toggle-condition', cond)"
        >{{ cond }}</button>
      </div>

      <!-- Traits -->
      <div v-if="traits.length" class="mp-section">
        <div v-for="t in traits" :key="t.id" class="mp-trait">
          <span class="mp-trait-icon"><UiGlyph :glyph="powerIcon(t)" /></span>
          <span class="mp-trait-name">{{ t.name }}</span>
          <span v-if="t.auraRange" class="mp-trait-range">Aura {{ t.auraRange }}</span>
          <div v-if="t.auraEffect || t.effect" class="mp-trait-effect">{{ t.auraEffect || t.effect }}</div>
        </div>
      </div>

      <!-- 0.8.367 (lane C): at a fight the table runs, the DM picks how a press on its powers goes -->
      <div v-if="tableRuns" class="mp-way" role="group" aria-label="How its powers go" data-testid="mp-attack-way">
        <span class="mp-moves-label">Its powers:</span>
        <button type="button" class="mp-move" :class="{ on: !byHand }" :aria-pressed="!byHand" data-testid="mp-attack-way-fight"
          title="A press opens the power on the Monsters panel with the targets the fight allows; the roll, damage, riders, the action and the use are the fight's"
          @click.stop="emit('set-by-hand', false)">The fight uses them</button>
        <button type="button" class="mp-move" :class="{ on: !!byHand }" :aria-pressed="!!byHand" data-testid="mp-attack-way-hand"
          title="A press rolls the dice into the log and you apply the result; the fight's record does not count it"
          @click.stop="emit('set-by-hand', true)">By hand</button>
        <span class="mp-way-note" data-testid="mp-attack-way-note">{{ byHand ? 'Dice in the log; you apply the result. The fight does not count the action or the use.' : 'A press opens it on the Monsters panel, with its targets. Its turn only (triggered ones come to your banner).' }}</span>
      </div>

      <!-- Powers (interactive); 0.8.366 (LbzLhnpu): then the basic actions every creature has -->
      <div v-for="g in powerGroups" :key="g.key" class="mp-section" :data-testid="`mp-group-${g.key}`">
        <div class="mp-section-label">{{ g.label }}</div>
        <div
          v-for="p in g.list"
          :key="p.id"
          class="mp-power"
          :class="{ 'mp-power--spent': isSpent(p), 'mp-power--attack': !!p.defense }"
          :data-testid="`mp-power-${p.id}`"
          @click="pressPower(p)"
        >
          <div class="mp-power-header">
            <span class="mp-power-icon"><UiGlyph :glyph="powerIcon(p)" /></span>
            <span class="mp-power-name">{{ p.name }}</span>
            <span v-if="p.isBasicAttack" class="mp-basic-badge">Basic</span>
            <span v-if="powerUsageLabel(p)" class="mp-usage-badge">{{ powerUsageLabel(p) }}</span>
            <span class="mp-action-badge">{{ powerActionLabel(p) }}</span>
            <button
              v-if="isSpent(p) && p.usage === 'recharge' && p.rechargeValue && !fightUses"
              class="mp-recharge-btn"
              :title="`Roll d6 — recharges on ${p.rechargeValue}+ (also rolled automatically at the monster's turn start)`"
              @click.stop="emit('recharge-roll', p)"
            ><UiGlyph name="dices" /> {{ p.rechargeValue }}+</button>
          </div>
          <div class="mp-power-detail">
            <span v-if="p.range" class="mp-power-meta">{{ p.range }}</span>
            <span v-if="p.targetText ?? p.targets" class="mp-power-meta">{{ p.targetText ?? p.targets }}</span>
          </div>
          <div v-if="p.requirement" class="mp-power-trigger">Requirement: {{ p.requirement }}</div>
          <div v-if="p.attackPreamble" class="mp-power-effect">{{ p.attackPreamble }}</div>
          <div v-if="p.defense" class="mp-power-attack">
            <span>+{{ getAttackBonus(p) }} vs {{ p.defense }}</span>
            <button
              class="mp-target-btn"
              title="Pick the target(s) on the map — the roll resolves against their real defenses"
              @click.stop="pressTarget(p)"
            ><UiGlyph name="target" /> Target</button>
          </div>
          <div v-if="p.hitDamage" class="mp-power-hit">
            Hit: {{ p.hitDamage }}
          </div>
          <div v-if="p.hitEffect" class="mp-power-effect">{{ p.hitEffect }}</div>
          <div v-if="p.missEffect" class="mp-power-miss">Miss: {{ p.missEffect }}</div>
          <div v-if="p.effect" class="mp-power-effect">Effect: {{ p.effect }}</div>
          <div v-if="p.triggerCondition" class="mp-power-trigger">Trigger: {{ p.triggerCondition }}</div>
        </div>
        <!-- 0.8.366 (LbzLhnpu, 5fqCFbAg): the moves every creature has — the next drag of this creature is that move -->
        <div v-if="g.key === 'basic' || (g.key === 'powers' && basicActions.length === 0)" class="mp-moves" data-testid="mp-moves">
          <span class="mp-moves-label">Its next drag:</span>
          <button
            v-for="m in (moveChoices ?? [])" :key="m" type="button" class="mp-move"
            :class="{ on: moveArmed === m }" :aria-pressed="moveArmed === m" :title="DM_MOVE_HINT[m]"
            :data-testid="`mp-move-${m}`"
            @click.stop="emit('move-mode', m)"
          >{{ DM_MOVE_LABEL[m] }}</button>
        </div>
      </div>
      <button type="button" class="mp-statblock-btn" data-testid="mp-open-stat-block" @click="emit('open-stat-block')"><UiGlyph name="book-open" /> Whole stat block</button>

      <!-- Last roll result -->
      <div v-if="lastRollResult" class="mp-last-roll">
        <div class="mp-roll-header">
          <span>{{ lastRollResult.power.name }}</span>
          <span
            class="mp-roll-total"
            :class="{ 'mp-roll-crit': lastRollResult.attack.isCritical, 'mp-roll-fumble': lastRollResult.attack.isFumble }"
          >
            <span v-if="lastRollResult.attack.isCritical" class="crit-label">CRIT!</span>
            <span v-if="lastRollResult.attack.isFumble" class="fumble-label">MISS!</span>
            = {{ lastRollResult.attack.total }} vs {{ lastRollResult.power.defense }}
          </span>
        </div>
        <div v-if="lastRollResult.damage" class="mp-roll-damage">
          Damage: {{ lastRollResult.damage.total }}
        </div>
      </div>

      <!-- Combat membership + token removal. "Remove from Combat" used to
           DELETE the token while the monster wasn't even in initiative —
           the CTA now says what it does (a user's VTT walkthrough). -->
      <div v-if="props.encounterLabel" class="mp-encounter-line" :title="props.encounterLabel">
        Part of: <b>{{ props.encounterLabel }}</b>
      </div>
      <button
        v-if="props.encounterLabel && (props.encounterPending ?? 0) > 0"
        class="mp-init-btn"
        :title="`Roll initiative for all ${props.encounterPending} remaining member${(props.encounterPending ?? 0) === 1 ? '' : 's'} of this encounter`"
        @click="emit('roll-encounter-initiative')"
      ><UiGlyph name="swords" /> Roll Encounter into Initiative ({{ props.encounterPending }})</button>
      <button
        v-if="!props.inInitiative"
        class="mp-init-btn"
        title="Roll initiative for this monster and add it to the tracker"
        @click="emit('add-to-initiative')"
      ><UiGlyph name="swords" /> Add to Initiative</button>
      <button
        v-else
        class="mp-init-btn"
        title="Take this monster out of the initiative order (the token stays on the map)"
        @click="emit('remove-from-initiative')"
      >Remove from Initiative</button>
      <button class="mp-remove-btn" title="Delete this token from the map" @click="emit('remove-from-combat')">Remove Token from Map</button>
    </div>
  </div>
</template>

<style scoped>
.mp-global-mod {
  display: flex; align-items: center; gap: 4px;
  font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0);
}
.mp-mod-input {
  width: 44px; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); padding: 2px 4px;
  font-size: var(--text-xs);
}

.monster-panel { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

.mp-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333); flex-shrink: 0;
  background: rgba(200,50,50,0.06);
}
.mp-header-info { display: flex; flex-direction: column; gap: 1px; }
.mp-name { font-weight: 700; font-size: var(--text-base); color: var(--text-primary, #e8e8e8); }
.mp-level { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.mp-close { background: none; border: none; color: var(--text-muted, #888); font-size: var(--text-lg2); cursor: pointer; padding: 2px 6px; }
.mp-follow {
  background: none; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-lg);
  color: var(--text-muted, #999); font-size: var(--text-2xs); font-weight: 600; padding: 3px 8px; cursor: pointer;
  min-height: 28px; white-space: nowrap;
}
.mp-follow:hover { color: var(--text-primary, #e8e8e8); }
.mp-follow.on { color: var(--accent, #c4a35a); border-color: var(--accent, #c4a35a); background: rgba(196, 163, 90, 0.12); }

.mp-body { overflow-y: auto; flex: 1; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }

/* HP */
.mp-hp-section { display: flex; flex-direction: column; gap: 4px; }
.mp-hp-bar-wrap { height: 8px; background: var(--bg-active, #333); border-radius: var(--border-radius-sm); overflow: hidden; }
.mp-hp-bar { height: 100%; border-radius: var(--border-radius-sm); transition: width 0.2s, background 0.2s; }
.mp-hp-text { display: flex; gap: 6px; font-size: var(--text-xs); color: var(--text-secondary, #bbb); }
.mp-bloodied { color: var(--accent-red); font-weight: 700; }
.mp-dead { color: var(--text-muted); font-weight: 700; }
/* Wraps: in a narrow panel the heal group drops under the damage group
   instead of forcing horizontal scroll. */
.mp-hp-inputs { display: flex; gap: 6px; flex-wrap: wrap; }
.mp-hp-input-group { display: flex; gap: 2px; flex: 1 1 110px; }
.mp-hp-input {
  flex: 1; min-width: 40px; padding: 4px 6px; background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm); text-align: center;
}
.mp-hp-input:focus { border-color: var(--accent, #7b5ea7); }
.mp-hp-btn {
  padding: 4px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-2xs); font-weight: 700; cursor: pointer; border: 1px solid;
  min-height: 32px;
}
.mp-hp-btn--damage { background: rgba(200,50,50,0.1); border-color: rgba(200,50,50,0.3); color: var(--accent-red); }
.mp-hp-btn--damage:hover { background: rgba(200,50,50,0.2); }
.mp-hp-btn--heal { background: rgba(91,189,114,0.1); border-color: rgba(91,189,114,0.3); color: var(--accent-green); }
.mp-hp-btn--heal:hover { background: rgba(91,189,114,0.2); }

/* Defenses */
.mp-defenses { display: flex; flex-wrap: wrap; gap: 6px; font-size: var(--text-xs); color: var(--text-secondary, #bbb); }
.mp-skills { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.mp-skill {
  font-size: var(--text-2xs); padding: 2px 8px; border-radius: var(--border-radius-md);
  background: var(--bg-hover); color: var(--text-secondary, #bbb);
  border: 1px solid var(--border-color, #3a3a44); cursor: pointer;
}
.mp-skill:hover { color: var(--text-primary, #eee); border-color: var(--accent-gold, #c9a227); }
.mp-def strong { color: var(--text-primary, #e8e8e8); margin-right: 2px; }

/* Conditions */
.mp-conditions { display: flex; flex-wrap: wrap; gap: 3px; }
.mp-cond-btn {
  font-size: var(--text-3xs); font-weight: 600; text-transform: uppercase; padding: 2px 6px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-color, #444); background: var(--bg-hover, #2a2d35); color: var(--text-muted, #888);
  cursor: pointer;
}
.mp-cond-btn:hover { background: var(--bg-active, #333); }
.mp-cond-btn--active { background: rgba(217,119,6,0.1); border-color: rgba(217,119,6,0.3); color: var(--accent-amber); }

/* Traits */
.mp-trait { padding: 4px 0; font-size: var(--text-xs); }
.mp-trait-icon { margin-right: 4px; }
.mp-trait-name { font-weight: 700; color: var(--text-primary, #e8e8e8); }
.mp-trait-range { font-size: var(--text-2xs); color: var(--text-muted, #888); margin-left: 4px; }
.mp-trait-effect { font-size: var(--text-xs); color: var(--text-secondary, #bbb); margin-top: 1px; padding-left: 18px; }

/* Powers */
.mp-section { border-top: 1px solid var(--border-color, #333); padding-top: 6px; }
.mp-section-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted, #888); letter-spacing: 0.05em; margin-bottom: 4px; }

.mp-power--spent { opacity: 0.45; }
.mp-recharge-btn {
  background: var(--accent-gold, #daa520);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius-sm);
  padding: 1px 6px;
  font-size: var(--text-2xs);
  font-weight: 700;
  cursor: pointer;
  margin-left: auto;
}
.mp-power--spent .mp-power-name::after {
  content: ' · spent';
  font-size: var(--text-2xs);
  color: var(--text-secondary, #9a9a9a);
  font-style: italic;
}

.mp-power {
  padding: 6px; border-radius: var(--border-radius); margin-bottom: 4px;
  border: 1px solid var(--border-color, #333); background: var(--bg-hover, #22252f);
}
.mp-power--attack { cursor: pointer; }
.mp-power--attack:hover { border-color: var(--accent, #7b5ea7); background: rgba(123,94,167,0.08); }
.mp-power--attack:active { transform: scale(0.99); }

.mp-power-header { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.mp-power-icon { font-size: var(--text-sm); }
.mp-power-name { font-weight: 700; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); }
.mp-basic-badge { font-size: var(--text-3xs); font-weight: 700; padding: 0 3px; border-radius: 2px; background: rgba(91,189,114,0.15); color: var(--accent-green); }
.mp-usage-badge { font-size: var(--text-3xs); font-weight: 700; padding: 0 3px; border-radius: 2px; background: rgba(200,50,50,0.1); color: var(--accent-red); }
.mp-action-badge { font-size: var(--text-3xs); color: var(--text-muted, #888); margin-left: auto; }

.mp-power-detail { font-size: var(--text-2xs); color: var(--text-muted, #888); display: flex; gap: 8px; }
.mp-power-attack { font-size: var(--text-xs); font-weight: 600; color: var(--accent, #7b5ea7); margin-top: 2px; display: flex; align-items: center; gap: 8px; }
.mp-target-btn {
  padding: 1px 8px; border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius-sm);
  background: none; color: var(--accent-light, #9e7fcb); font-size: var(--text-2xs); cursor: pointer;
}
.mp-target-btn:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 15%, transparent); }
.mp-power-hit { font-size: var(--text-xs); color: var(--text-secondary, #bbb); margin-top: 1px; }
.mp-power-effect { font-size: var(--text-2xs); color: var(--text-muted, #888); font-style: italic; }
.mp-power-miss { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.mp-power-trigger { font-size: var(--text-2xs); color: var(--accent-amber); }

/* Last roll */
.mp-last-roll {
  padding: 6px 8px; background: rgba(123,94,167,0.08); border: 1px solid rgba(123,94,167,0.2);
  border-radius: var(--border-radius);
}
.mp-roll-header { display: flex; justify-content: space-between; font-size: var(--text-sm); font-weight: 600; }
.mp-roll-total { font-family: monospace; }
.mp-roll-crit { color: #ffd700; }
.mp-roll-fumble { color: var(--accent-red); }
.crit-label { font-size: var(--text-3xs); font-weight: 800; padding: 0 3px; border-radius: 2px; background: rgba(255,215,0,0.2); color: #ffd700; margin-right: 3px; }
.fumble-label { font-size: var(--text-3xs); font-weight: 800; padding: 0 3px; border-radius: 2px; background: rgba(200,50,50,0.15); color: var(--accent-red); margin-right: 3px; }
.mp-roll-damage { font-size: var(--text-xs); color: var(--accent-red); font-weight: 600; margin-top: 2px; }

/* Remove */
.mp-encounter-line {
  margin-top: auto; font-size: var(--text-2xs); color: var(--text-muted, #8b90a0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 0;
}
.mp-encounter-line b { color: var(--text-secondary, #c8cad2); font-weight: 600; }
.mp-encounter-line + .mp-init-btn, .mp-encounter-line ~ .mp-init-btn { margin-top: 6px; }
.mp-init-btn {
  margin-top: auto; padding: 8px; border-radius: var(--border-radius); border: 1px solid rgba(196,163,90,0.4);
  background: rgba(196,163,90,0.08); color: var(--accent, #c4a35a); font-size: var(--text-xs); font-weight: 700;
  cursor: pointer; min-height: 36px;
}
.mp-init-btn:hover { background: rgba(196,163,90,0.16); }
.mp-remove-btn {
  padding: 8px; border-radius: var(--border-radius); border: 1px solid rgba(200,50,50,0.3);
  background: rgba(200,50,50,0.06); color: var(--accent-red); font-size: var(--text-xs); font-weight: 600;
  cursor: pointer; min-height: 36px; margin-top: 6px;
}
.mp-remove-btn:hover { background: rgba(200,50,50,0.12); }

@media (max-width: 767px) {
  .mp-hp-btn { min-height: 44px; }
  .mp-power { padding: 8px; }
  .mp-remove-btn { min-height: 44px; }
}
.mp-moves { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 6px; }
.mp-way { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 6px 0; }
.mp-way-note { flex-basis: 100%; font-size: var(--text-2xs); color: var(--text-secondary); }
.mp-moves-label { font-size: var(--text-2xs); color: var(--text-secondary); margin-right: 2px; }
.mp-move {
  min-height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--border-color); background: var(--bg-primary);
  color: var(--text-primary); font-size: var(--text-xs); cursor: pointer;
}
.mp-move:hover { background: var(--bg-hover); }
.mp-move.on { border-color: var(--accent-gold); background: var(--bg-active); font-weight: 700; }
.mp-move:focus-visible, .mp-statblock-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.mp-statblock-btn {
  display: inline-flex; gap: 6px; align-items: center; margin: 6px 0; min-height: 32px; padding: 0 12px;
  border-radius: var(--border-radius-sm); border: 1px solid var(--border-color); background: var(--bg-primary);
  color: var(--text-primary); font-size: var(--text-xs); cursor: pointer;
}
.mp-statblock-btn:hover { background: var(--bg-hover); }
@media (pointer: coarse) { .mp-move, .mp-statblock-btn { min-height: 44px; } }
</style>
