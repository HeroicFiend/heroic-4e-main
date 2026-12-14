<script setup lang="ts">
/**
 * D&D 4e Power Card — the iconic colored card format.
 *
 * Reusable across: Builder power picker, character sheet, VTT,
 * community sharing, and print layouts.
 *
 * Color scheme:
 *   At-Will   → Green
 *   Encounter → Red
 *   Daily     → Gray (--power-daily-ink, as the books print it)
 *   Utility   → Blue
 */

export interface PowerCardData {
  name: string;
  flavor?: string | null;
  usage?: string | null;      // 'At-Will', 'Encounter', 'Daily'
  type?: string | null;       // 'Attack', 'Utility'
  level?: number | null;
  actionType?: string | null; // 'Standard action', 'Minor action', etc.
  attackType?: string | null; // 'Melee weapon', 'Ranged 10', etc.
  attack?: string | null;     // 'Strength vs. AC'
  target?: string | null;     // 'One creature'
  hit?: string | null;        // '1[W] + Strength modifier damage...'
  miss?: string | null;
  effect?: string | null;
  special?: string | null;
  trigger?: string | null;
  requirement?: string | null;
  prerequisite?: string | null;
  /** 0.8.367 (RITQlUX3): where each row goes when the book's order is not the fixed one — row id
   *  ('target', 'attack', 'hit', 'miss', 'effect', 'x:' + an extra line's key) to its place, from `slotBookOrder`.
   *  Applied as a flex order; absent for the many powers the fixed layout already prints in book order. */
  bodyOrder?: Record<string, number> | null;
  /** The target line's own label when it is not plain "Target" ("Primary Target"). */
  targetLabel?: string | null;
  /** Stat lines beyond the fixed set (secondary/tertiary attacks,
   *  Requirement, Sustain, Aftereffect, …) in book order — previously
   *  dropped from cards entirely (the offline CB had the same bug). */
  extraLines?: Array<{ key: string; label: string; text: string; header?: boolean; rider?: boolean; applied?: boolean }>;
  keywords?: string[];
  className?: string | null;
  display?: string | null;    // 'Paladin Attack 1'
  sourceBook?: string | null;
  /** Computed attack line ("Strength (+9) vs. AC") — shown instead of
   *  `attack` when present. Tooltip carries the full workup. */
  computedAttack?: string | null;
  computedAttackTitle?: string | null;
  /** Computed hit line ("1d8+7 damage, and…") — shown instead of `hit`. */
  computedHit?: string | null;
  computedHitTitle?: string | null;
  /** 0.8.351 (E-EXPORT2): the Critical line — maximized damage plus the weapon's or implement's crit dice, its
   *  alternates and riders. Set only when that item has a Critical line (or is magic). */
  computedCrit?: string | null;
  /** The workup's OWN terms, structured: "+1 enhancement (Longsword +1)"
   *  as rows with type badges rather than one comma-joined sentence. A
   *  title attribute never appears on a phone, which is how a player ends
   *  up asking Discord whether their Curse is in the number. */
  attackBreakdown?: StatBreakdownData | null;
  hitBreakdown?: StatBreakdownData | null;
  computedDpr?: string | null;
  /** Loadout check verdict for the Requirement line ('unmet' renders it
   *  amber with a hint — a longsword+shield Fighter carrying a "two
   *  melee weapons" daily discovered it at the table, UX audit). Only
   *  callers with equipment knowledge (the sheet) set this. */
  requirementUnmet?: boolean;
  /** Choose-at-creation attack ability (Razor Storm's Str/Con/Dex): the
   *  candidates and the locked pick. With >1 candidates the workup pop
   *  offers a lock control instead of silently best-of-ing. */
  powerId?: string | null;
  abilityCandidates?: string[];
  abilityPick?: string | null;
}

const props = defineProps<{
  power: PowerCardData;
  compact?: boolean;
}>();

// Reactive: usage can change after mount — power details load async and
// utility powers swap their flat "Utility" badge for the real recharge.
const usageClass = computed(() => {
  const u = (props.power.usage || '').toLowerCase();
  if (u.includes('at-will')) return 'at-will';
  if (u.includes('encounter')) return 'encounter';
  if (u.includes('daily')) return 'daily';
  return 'utility';
});

const usageLabel = computed(() => {
  const u = props.power.usage || '';
  const t = props.power.type || '';
  if (t === 'Utility') return `${u || 'Utility'}`.trim();
  return u || 'Utility';
});

// Tap/click reveals the workup breakdown inline — title-attr tooltips
// never show on touch screens.
import { computed } from 'vue';
import { cardText as kp } from '../../utils/keepParentheticals.js';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import StatBreakdown from '../common/StatBreakdown.vue';
import type { StatBreakdownData } from '@heroic4e/shared/rules/statBreakdown.js';
/** The power's own printed lines vs the character-layer riders stacked
 *  under them (feat/item/conditional reminders). */
const bookLines = computed(() => (props.power.extraLines ?? []).filter(l => !l.rider));
const riderLines = computed(() => (props.power.extraLines ?? []).filter(l => l.rider));

/** Prefer the structured terms; fall back to the prose title a caller that
 *  predates the term model still supplies, so nothing regresses to blank. */
function asBreakdown(bd: StatBreakdownData | null | undefined, title: string | null | undefined): StatBreakdownData | null {
  if (bd && bd.terms.length) return bd;
  return title ? { total: '', terms: [], caption: title } : null;
}
/** 0.8.367 (RITQlUX3): a row's flex order when the card carries the book's order (see bodyOrder). Rows
 *  above the attack lines (prerequisite, requirement, trigger) keep 0; a line the order does not name follows the
 *  ordered ones; Special and the riders go last. */
function ord(id: string): Record<string, number> | undefined {
  const o = props.power.bodyOrder;
  if (!o) return undefined;
  if (id === 'end') return { order: 9999 };
  return { order: o[id] ?? 5000 };
}
const attackBd = computed(() => asBreakdown(props.power.attackBreakdown, props.power.computedAttackTitle));
const hitBd = computed(() => asBreakdown(props.power.hitBreakdown, props.power.computedHitTitle));

// Choose-at-creation ability lock (Razor Storm's Str/Con/Dex).
// Explicit choice beats a silent best-of that "looks wrong"; Best stays
// the default and clears the lock.
const AB_LABEL: Record<string, string> = { str: 'Str', con: 'Con', dex: 'Dex', int: 'Int', wis: 'Wis', cha: 'Cha' };
const showsAbilityLock = computed(() =>
  !!props.power.powerId && (props.power.abilityCandidates?.length ?? 0) > 1);
function lockAbility(ab: string | null): void {
  if (!props.power.powerId) return;
  useBuilderV3Store().setAbilityPick(props.power.powerId, ab);
}
</script>

<template>
  <div class="power-card" :class="[`power-card--${usageClass}`, { compact }]">
    <!-- Header bar -->
    <div class="power-card-header">
      <div class="power-card-title">
        <span class="power-card-name">{{ power.name }}</span>
        <span class="power-card-display" v-if="power.display">{{ power.display }}</span>
      </div>
      <span class="power-card-usage">{{ usageLabel }}</span>
    </div>

    <!-- Flavor text -->
    <p v-if="power.flavor && !compact" class="power-card-flavor">{{ power.flavor }}</p>

    <!-- Stat line -->
    <div class="power-card-stats">
      <span v-if="power.actionType" class="power-card-stat">
        <strong>{{ power.actionType }}</strong>
      </span>
      <span v-if="power.attackType" class="power-card-stat">
        <strong>{{ power.attackType }}</strong>
      </span>
    </div>

    <!-- Keywords -->
    <div v-if="power.keywords && power.keywords.length > 0" class="power-card-keywords">
      {{ power.keywords.join(', ') }}
    </div>

    <!-- Body fields -->
    <div class="power-card-body" v-if="!compact">
      <div v-if="power.prerequisite" class="power-card-field">
        <span class="field-label">Prerequisite:</span>
        <span class="field-value">{{ kp(power.prerequisite.replace(/\r/g, ' ')) }}</span>
      </div>
      <div v-if="power.requirement" class="power-card-field" :class="{ 'field--unmet': power.requirementUnmet }">
        <span class="field-label">Requirement:</span>
        <span class="field-value">{{ kp(power.requirement.replace(/\r/g, ' ')) }}</span>
        <span
          v-if="power.requirementUnmet"
          class="unmet-chip"
          title="Your current equipment doesn't satisfy this requirement — check your main hand, off hand, and shield on the Equipment step."
        ><UiGlyph name="triangle-alert" /> gear</span>
      </div>
      <div v-if="power.trigger" class="power-card-field">
        <span class="field-label">Trigger:</span>
        <span class="field-value">{{ kp(power.trigger.replace(/\r/g, ' ')) }}</span>
      </div>
      <div v-if="power.target" class="power-card-field" :style="ord('target')">
        <span class="field-label">{{ power.targetLabel || 'Target' }}:</span>
        <span class="field-value">{{ kp(power.target) }}</span>
      </div>
      <div v-if="power.computedAttack || power.attack" class="power-card-field" :style="ord('attack')">
        <span class="field-label">Attack:</span>
        <StatBreakdown v-if="power.computedAttack" :data="attackBd" label="Attack">
          <span class="field-value field-value--computed">{{ kp(power.computedAttack) }}</span>
          <template #extra>
            <div v-if="showsAbilityLock" class="ability-lock">
              <span class="ability-lock-label">Attack ability:</span>
              <button
                class="ability-lock-btn" :class="{ on: !power.abilityPick }"
                title="Use whichever listed ability is best (default)"
                @click.stop="lockAbility(null)"
              >Best</button>
              <button
                v-for="ab in power.abilityCandidates" :key="ab"
                class="ability-lock-btn" :class="{ on: power.abilityPick === ab }"
                :title="`Always use ${AB_LABEL[ab] ?? ab} for this power (the book's create-time choice)`"
                @click.stop="lockAbility(ab)"
              >{{ AB_LABEL[ab] ?? ab }}</button>
            </div>
          </template>
        </StatBreakdown>
        <span v-else class="field-value">{{ kp(power.attack) }}</span>
      </div>
      <div v-if="power.computedHit || power.hit" class="power-card-field" :style="ord('hit')">
        <span class="field-label">Hit:</span>
        <StatBreakdown v-if="power.computedHit" :data="hitBd" label="Damage">
          <span class="field-value field-value--computed">{{ kp(power.computedHit.replace(/\r/g, ' ')) }}</span>
        </StatBreakdown>
        <span v-else-if="power.hit" class="field-value">{{ kp(power.hit.replace(/\r/g, ' ')) }}</span>
      </div>
      <div v-if="power.computedCrit" class="power-card-field power-card-crit" :style="ord('hit')">
        <span class="field-label">Critical:</span>
        <span class="field-value field-value--computed">{{ power.computedCrit }}</span>
      </div>
      <div
        v-if="power.computedDpr" class="power-card-dpr" :style="ord('hit')"
        :title="/per target/.test(power.computedDpr)
          ? 'Expected damage to EACH creature in the area vs an MM3-formula monster of your level (AC = level+14, others level+12): one damage roll, which every creature hit takes. Not a total for the burst. Before riders, vulnerabilities, and combat advantage.'
          : 'Expected damage of one use vs an MM3-formula monster of your level (AC = level+14, others level+12). Single target, before riders, vulnerabilities, and combat advantage.'"
      ><UiGlyph name="scale" /> {{ power.computedDpr }}</div>
      <div v-if="power.miss" class="power-card-field" :style="ord('miss')">
        <span class="field-label">Miss:</span>
        <span class="field-value">{{ kp(power.miss.replace(/\r/g, ' ')) }}</span>
      </div>
      <div v-if="power.effect" class="power-card-field" :style="ord('effect')">
        <span class="field-label">Effect:</span>
        <span class="field-value">{{ kp(power.effect.replace(/\r/g, ' ')) }}</span>
      </div>
      <div
        v-for="(ln, i) in bookLines" :key="ln.key + i"
        class="power-card-field" :style="ord('x:' + ln.key)"
        :class="{ 'summon-math-box': ln.key.startsWith('summon-math') }"
      >
        <template v-if="ln.header"><span class="field-section-head">{{ ln.label }}</span></template>
        <template v-else>
          <span class="field-label">{{ ln.label }}:</span>
          <span class="field-value">{{ kp(ln.text.replace(/\r/g, ' ')) }}</span>
        </template>
      </div>
      <div v-if="power.special" class="power-card-field" :style="ord('end')">
        <span class="field-label">Special:</span>
        <span class="field-value">{{ kp(power.special.replace(/\r/g, ' ')) }}</span>
      </div>
      <!-- Character-layer riders (feats, items, conditionals) sit below a
           divider so the power's OWN text never reads as one more feat
           note (L9emKTsX). An active condition lights its
           label gold — matching the gold the toggle chips use. -->
      <div v-if="riderLines.length" class="power-card-riders" :style="ord('end')">
        <div
          v-for="(ln, i) in riderLines" :key="ln.key + i"
          class="power-card-field power-card-rider"
          :class="{ 'power-card-rider--on': ln.applied }"
        >
          <span class="field-label rider-label">{{ ln.label }}:</span>
          <span class="field-value">{{ kp(ln.text.replace(/\r/g, ' ')) }}</span>
        </div>
      </div>
    </div>

    <!-- Source -->
    <div v-if="power.sourceBook && !compact" class="power-card-source">
      {{ power.sourceBook }}
    </div>
  </div>
</template>

<style scoped>
.power-card {
  border-radius: var(--border-radius);
  overflow: hidden;
  background: var(--bg-surface);
}

.power-card--at-will { border: 2px solid #2d7a3a; }
.power-card--encounter { border: 2px solid #9b2c2c; }
.power-card--daily { border: 2px solid var(--power-daily-ink); }
.power-card--utility { border: 2px solid #2b5ea0; }

/* ── Header bar — colored by usage ──────────────────────── */
.power-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  color: #fff;
  gap: var(--space-2);
}

.power-card--at-will .power-card-header { background: #2d7a3a; }
.power-card--encounter .power-card-header { background: #9b2c2c; }
.power-card--daily .power-card-header { background: var(--power-daily-ink); }
.power-card--utility .power-card-header { background: #2b5ea0; }

.power-card-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.power-card-name {
  font-size: var(--text-sm);
  font-weight: 700;
  overflow-wrap: anywhere;
}

.power-card-display {
  font-size: var(--text-xs);
  opacity: 0.8;
}

.power-card-usage {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  white-space: nowrap;
  flex-shrink: 0;
}

/* ── Flavor ─────────────────────────────────────────────── */
.power-card-flavor {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  font-style: italic;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-subtle);
  margin: 0;
}

/* ── Stat line ──────────────────────────────────────────── */
.power-card-stats {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-subtle);
}

/* ── Keywords ───────────────────────────────────────────── */
.power-card-keywords {
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-accent);
  background: var(--bg-secondary);
}

/* ── Body fields ────────────────────────────────────────── */
.power-card-body {
  padding: var(--space-2) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.power-card-field {
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--text-primary);
}

/* Requirement the current loadout can't satisfy */
.field--unmet .field-value { color: #e8a33d; }
.unmet-chip {
  margin-left: 6px;
  font-size: 9px;
  font-weight: 700;
  color: #e8a33d;
  background: rgba(232, 163, 61, 0.12);
  border: 1px solid rgba(232, 163, 61, 0.45);
  border-radius: 4px;
  padding: 0 5px;
  cursor: help;
  white-space: nowrap;
}

.field-label {
  font-weight: 700;
  color: var(--text-secondary);
  margin-right: var(--space-1);
}
/* Character-layer riders: a faint gold rule separates them from the
   power's own printed text. */
.power-card-riders {
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, var(--accent-gold) 32%, transparent);
}
.power-card-rider .rider-label { color: var(--text-muted, #9a9a98); font-weight: 600; }
.power-card-rider--on .rider-label { color: var(--accent-gold); }
.field-section-head {
  display: block;
  font-weight: 700;
  color: var(--text-primary);
  border-left: 3px solid var(--accent-gold);
  padding-left: 6px;
  margin-top: 4px;
}

/* Summon math: computed workups, not book text — boxed at the card's
   bottom so they don't blend into the stat lines. */
.summon-math-box {
  background: color-mix(in srgb, var(--accent-gold, #c4a35a) 8%, transparent);
  border-left: 2px solid var(--accent-gold, #c4a35a);
  border-radius: 4px;
  padding: 3px 8px;
  font-size: 0.72rem;
}
.summon-math-box .field-label { color: var(--accent-gold, #c4a35a); }
.summon-math-box + .summon-math-box { margin-top: 2px; }

.field-value {
  color: var(--text-primary);
}
/* Computed values: the dotted underline lives on StatBreakdown's own trigger
   now, so hover and tap open the same anchored panel on every device. */
.field-value--computed { font-weight: 600; }
.power-card-dpr {
  font-size: 0.68rem;
  color: var(--text-muted, #a2a2a0);
  padding: 1px 0 0;
  cursor: help;
}

.ability-lock {
  display: flex; align-items: center; flex-wrap: wrap; gap: 4px;
  margin-top: 5px; padding-top: 5px;
  border-top: 1px solid var(--border-subtle, rgba(255,255,255,0.08));
}
.ability-lock-label { font-weight: 600; color: var(--text-muted, #888); }
.ability-lock-btn {
  padding: 1px 8px; font-size: 0.7rem; cursor: pointer;
  background: none; border: 1px solid var(--border-primary, #3a3d45);
  border-radius: 999px; color: var(--text-secondary, #aaa);
}
.ability-lock-btn:hover { border-color: var(--accent-gold, #c9a227); }
.ability-lock-btn.on {
  border-color: var(--accent-gold, #c9a227);
  color: var(--accent-gold, #c9a227);
  font-weight: 700;
}


/* ── Source ──────────────────────────────────────────────── */
.power-card-source {
  padding: var(--space-1) var(--space-3);
  font-size: 10px;
  color: var(--text-muted);
  border-top: 1px solid var(--border-subtle);
  text-align: right;
}

/* ── Compact mode ───────────────────────────────────────── */
.power-card.compact .power-card-header { padding: var(--space-1) var(--space-2); }
.power-card.compact .power-card-name { font-size: var(--text-xs); }
.power-card.compact .power-card-stats { padding: var(--space-1) var(--space-2); }
.power-card.compact .power-card-keywords { padding: 0 var(--space-2); }
</style>
