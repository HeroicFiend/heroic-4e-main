<script setup lang="ts">
/**
 * Interactive power card for session mode.
 * Shows full power fields upfront and lets player mark encounter/daily powers as used.
 */
import { computed, ref } from 'vue';
import { cardText as kp } from '../../utils/keepParentheticals.js';
import StatBreakdown from '../common/StatBreakdown.vue';
import type { StatBreakdownData } from '@heroic4e/shared/rules/statBreakdown.js';
import { collectExtraLines, inBookOrder, withStoredOrder } from '../powercards/types.js';
import { parseDiceExpression, type RollResult } from '../../composables/useDice.js';
import { isAreaAttackType } from '../../utils/dpr.js';

const props = defineProps<{
  power: {
    id: string;
    name: string;
    usage: string | null;
    type: string | null;
    level: number | null;
    /** 'Standard Action', 'Minor Action', 'Immediate Interrupt', etc. — the
     *  same field the non-session PowerCardV3 card has always carried.
     *  Abbreviated for the header chip by actionAbbr() below. */
    actionType: string | null;
    attackType: string | null;
    keywords: string[];
    displayText: string | null;
    className: string | null;
    // Session-mode extras (pre-loaded)
    fields?: Record<string, string>;
    /** The stored printed order of the power's lines (migration 105). */
    fieldOrder?: string[] | null;
    description?: string;
  };
  used?: boolean;
  /** 0.8.351 (Improved Pact Weapon): uses this card has per encounter (absent = 1) and uses left now. A card
   *  with more than one shows "Use (2 left)" and stays available until the last is spent. */
  usesMax?: number;
  usesLeft?: number;
  /** Computed attack/hit replacements (toggleable full-accuracy values). */
  computedLines?: {
    attack?: string | null; attackTitle?: string | null;
    hit?: string | null; hitTitle?: string | null;
    /** The workup's own terms, structured — the shared popover renders them
     *  as named rows. Older callers pass only the prose title. */
    attackBreakdown?: StatBreakdownData | null;
    hitBreakdown?: StatBreakdownData | null;
  } | null;
  /** Active-condition reminder badges per stat (session mode). */
  conditionBadges?: { attack: string[]; damage: string[]; speed: string[] } | null;
  /** Character-scoped rider lines (feat reminders, healing bonuses, temp
   *  HP, Divine Sanction) — the sheet card shows these and session mode
   *  dropped them (Spirit of Vigor vanished mid-combat). */
  riderLines?: Array<{ key: string; label: string; text: string }> | null;
  /** 0.8.351 (F-MISC): the table's misc numbers for the next attack / damage roll (DM fiat) — added to the
   *  roll and named "by hand +2" on it. The page resets each after the roll it was for (`rolled`'s `part`). */
  misc?: { attack: number; damage: number } | null;
}>();

const emit = defineEmits<{
  (e: 'toggle-used', id: string): void;
  (e: 'rolled', roll: RollResult, part: 'attack' | 'damage'): void;
}>();

// ── Tap-to-roll (session mode) ────────────────────────────────
// The computed lines carry the character's real math — "Wis (+10) vs.
// Reflex", "1d8+4 damage" — so the card itself can roll. Phone + sheet
// replaces phone + sheet + dice (persona-audit sprint).
const lastAttackRoll = ref<RollResult | null>(null);
const lastDamageRoll = ref<RollResult | null>(null);

/** "+10" out of "Wis (+10) vs. Reflex" — null when no bonus is present. */
const attackBonus = computed(() => {
  const m = props.computedLines?.attack?.match(/\(([+-]\d+)\)/);
  return m ? m[1] : null;
});

/** Leading dice chain of the computed hit line ("1d12+1d8+5 damage" →
 *  "1d12+1d8+5") — extra dice terms (Devastating Strike) roll too. */
const damageExpr = computed(() => {
  const m = props.computedLines?.hit?.match(/(\d+d\d+(?:\s*[+-]\s*\d+(?:d\d+)?)*)/);
  return m ? m[1].replace(/\s+/g, '') : null;
});

/** 0.8.351 (P-PRINT2, the sheet half of P-PRINT item 9): a close/area card rolls its damage once and every creature it
 *  hits takes that roll — the result says "each target", never a bare total that reads as the burst's sum. */
const isArea = computed(() => isAreaAttackType(props.power.attackType));

/** 0.8.351 (F-MISC): the misc number each last roll was made with, for its "by hand +2". */
const lastAttackMisc = ref(0);
const lastDamageMisc = ref(0);
const miscPart = (n: number): string => (n ? `${n > 0 ? '+' : ''}${n}` : '');
const byHand = (n: number): string => (n ? `by hand ${n > 0 ? '+' : ''}${n}` : '');

function rollAttack(): void {
  if (!attackBonus.value) return;
  const misc = props.misc?.attack ?? 0;
  const r = parseDiceExpression(`1d20${attackBonus.value}${miscPart(misc)}`);
  r.label = `${props.power.name} attack${misc ? ` (${byHand(misc)})` : ''}`;
  lastAttackRoll.value = r;
  lastAttackMisc.value = misc;
  emit('rolled', r, 'attack');
}

function rollDamage(): void {
  if (!damageExpr.value) return;
  const misc = props.misc?.damage ?? 0;
  const r = parseDiceExpression(`${damageExpr.value}${miscPart(misc)}`);
  r.label = `${props.power.name} damage${isArea.value ? ' (each target)' : ''}${misc ? ` (${byHand(misc)})` : ''}`;
  lastDamageRoll.value = r;
  lastDamageMisc.value = misc;
  emit('rolled', r, 'damage');
}

function rollBreakdown(r: RollResult): string {
  const dice = r.results.join(' + ');
  const mods = r.groups.filter(g => g.dice.length === 0).reduce((s, g) => s + g.modifier, 0);
  return mods !== 0 ? `${dice} ${mods > 0 ? '+' : '−'} ${Math.abs(mods)}` : dice;
}

const expanded = ref(false);
/** Prefer the structured terms; fall back to the prose title a caller that
 *  predates the term model still supplies, so nothing regresses to blank. */
function asBreakdown(bd: StatBreakdownData | null | undefined, title: string | null | undefined): StatBreakdownData | null {
  if (bd && bd.terms.length) return bd;
  return title ? { total: '', terms: [], caption: title } : null;
}
const attackBd = computed(() => asBreakdown(props.computedLines?.attackBreakdown, props.computedLines?.attackTitle));
const hitBd = computed(() => asBreakdown(props.computedLines?.hitBreakdown, props.computedLines?.hitTitle));

const isAtWill = computed(() => props.power.usage?.startsWith('At-Will'));
const isEncounter = computed(() => props.power.usage?.startsWith('Encounter'));
const isDaily = computed(() => props.power.usage?.startsWith('Daily'));
const canBeUsed = computed(() => isEncounter.value || isDaily.value);

function usageColorClass(): string {
  if (isAtWill.value) return 'pw-atwill';
  if (isEncounter.value) return 'pw-encounter';
  if (isDaily.value) return 'pw-daily';
  return '';
}

function usageAbbr(): string {
  const u = props.power.usage;
  if (!u) return '';
  if (u.startsWith('At-Will')) return 'At-Will';
  if (u.startsWith('Encounter')) return 'Enc';
  if (u.startsWith('Daily')) return 'Daily';
  return u;
}

/** "Standard Action" → "Standard", "Immediate Interrupt" → "Imm. Interrupt" —
 *  the same compact form the builder's power picker uses (PowersStep.vue's
 *  formatAction). The action a power costs is the one thing a player needs
 *  at a glance mid-combat, and Play Mode never rendered it at all: this
 *  card's power prop carried no actionType field until now (a user's
 *  report, tracker 2026-09-12: "action requirements are hidden" in Play Mode). */
function actionAbbr(): string {
  const a = props.power.actionType;
  if (!a) return '';
  // The data glues some ("MoveAction", Noxious Step); "No Action" is a phrase of its own.
  if (/^no\s*action$/i.test(a.trim())) return 'No action';
  return a
    .replace(/^(Standard|Move|Minor|Free|Opportunity)Action$/i, '$1')
    .replace(/\s+[Aa]ction$/, '')
    .replace(/^Immediate Interrupt$/i, 'Imm. Interrupt')
    .replace(/^Immediate Reaction$/i, 'Imm. Reaction');
}

/** Stat rows in book order. The old fixed whitelist dropped multi-attack
 *  powers' 'Primary Target'/'Primary Attack' and every Secondary/Tertiary
 *  section (the offline CB's printed cards had the same bug).
 *  `label` drives the 'Attack'/'Hit' computed-line + condition-badge hooks;
 *  those attach to the PRIMARY attack only. */
const fieldRows = computed((): Array<{ key: string; label: string; text: string }> => {
  const f = props.power.fields ?? {};
  const rows: Array<{ key: string; label: string; text: string }> = [];
  const consumed = new Set<string>();
  const add = (key: string, label?: string) => {
    const v = f[key];
    if (v && v.trim()) { rows.push({ key, label: label ?? key.trim(), text: v }); consumed.add(key); }
  };
  add('Prerequisite');
  add('Prerequisites', 'Prerequisite');
  add('Requirement');
  add('Trigger');
  if (f['Target']?.trim()) add('Target');
  else if (f['Targets']?.trim()) add('Targets', 'Target');
  else add('Primary Target');
  if (f['Attack']?.trim()) add('Attack');
  else add('Primary Attack', 'Attack');
  add('Hit');
  add('Miss');
  add('Effect');
  for (const ln of collectExtraLines(f, consumed) ?? []) rows.push(ln);
  // 0.8.367 (RITQlUX3): the book's order, not the fixed one (Thundering Armor's Effect before its attack).
  return inBookOrder(rows, withStoredOrder(f, props.power.fieldOrder));
});
</script>

<template>
  <div
    class="ipc"
    :class="[usageColorClass(), { 'ipc--used': used && canBeUsed, 'ipc--expanded': expanded }]"
  >
    <!-- Header row -->
    <div class="ipc-header" @click="expanded = !expanded">
      <span class="ipc-expand">{{ expanded ? '▾' : '▸' }}</span>
      <span class="ipc-name">{{ power.name }}</span>
      <span class="ipc-usage-chip" :class="usageColorClass()">{{ usageAbbr() }}</span>
      <span v-if="power.actionType" class="ipc-action-chip">{{ actionAbbr() }}</span>
      <span v-if="power.level" class="ipc-level">{{ power.level }}</span>
      <span v-if="used && canBeUsed" class="ipc-used-badge">Used</span>
    </div>

    <!-- Meta chips -->
    <div class="ipc-meta">
      <span v-if="power.attackType" class="chip">{{ power.attackType }}</span>
      <span v-if="power.type" class="chip">{{ power.type }}</span>
      <span v-for="kw in power.keywords.slice(0, 4)" :key="kw" class="chip chip--blue">{{ kw }}</span>
    </div>

    <!-- Expanded: full detail -->
    <div v-if="expanded" class="ipc-detail">
      <div v-if="power.displayText" class="ipc-display-text">{{ power.displayText }}</div>
      <dl v-if="fieldRows.length" class="ipc-fields">
        <template v-for="(row, i) in fieldRows" :key="row.key + i">
          <dt>{{ row.label }}
            <span
              v-for="b in (row.key === 'Attack' ? conditionBadges?.attack : row.key === 'Hit' ? conditionBadges?.damage : [])"
              :key="b" class="ipc-cond-badge" :title="b"
            >{{ b.split(':')[0] }}</span>
          </dt>
          <dd
            v-if="row.key === 'Attack' && computedLines?.attack"
            class="ipc-computed"
          ><StatBreakdown :data="attackBd" label="Attack">{{ computedLines.attack }}</StatBreakdown>
            <button v-if="attackBonus" class="ipc-roll-btn" :title="misc?.attack ? `Roll this attack (${byHand(misc.attack)})` : 'Roll this attack'" aria-label="Roll attack" @click.stop="rollAttack"><UiGlyph name="dices" /><span v-if="misc?.attack" class="ipc-misc">{{ miscPart(misc.attack) }}</span></button>
            <span v-if="lastAttackRoll" class="ipc-roll-result" :class="{ 'ipc-roll--crit': lastAttackRoll.isCritical, 'ipc-roll--fumble': lastAttackRoll.isFumble }">
              {{ lastAttackRoll.total }}<span class="ipc-roll-detail"> = {{ rollBreakdown(lastAttackRoll) }}<template v-if="lastAttackMisc"> ({{ byHand(lastAttackMisc) }})</template></span>
              <template v-if="lastAttackRoll.isCritical"> · nat 20!</template>
              <template v-else-if="lastAttackRoll.isFumble"> · nat 1</template>
            </span>
          </dd>
          <dd
            v-else-if="row.key === 'Hit' && computedLines?.hit"
            class="ipc-computed"
          ><StatBreakdown :data="hitBd" label="Damage">{{ computedLines.hit }}</StatBreakdown>
            <button v-if="damageExpr" class="ipc-roll-btn" :title="misc?.damage ? `Roll damage (${byHand(misc.damage)})` : 'Roll damage'" aria-label="Roll damage" @click.stop="rollDamage"><UiGlyph name="dices" /><span v-if="misc?.damage" class="ipc-misc">{{ miscPart(misc.damage) }}</span></button>
            <span v-if="lastDamageRoll" class="ipc-roll-result">
              {{ lastDamageRoll.total }}<template v-if="isArea"> to each target</template><span class="ipc-roll-detail"> = {{ rollBreakdown(lastDamageRoll) }}<template v-if="lastDamageMisc"> ({{ byHand(lastDamageMisc) }})</template></span>
            </span>
          </dd>
          <dd v-else :class="{ 'ipc-summon-math': row.label.startsWith('Summon ') }">{{ kp(row.text) }}</dd>
        </template>
        <template v-for="(ln, i) in (riderLines ?? [])" :key="'rider-' + ln.key + i">
          <dt class="ipc-rider-label">{{ ln.label }}</dt>
          <dd class="ipc-rider-text">{{ kp(ln.text) }}</dd>
        </template>
      </dl>
    </div>

    <!-- Footer: toggle + link -->
    <div class="ipc-footer">
      <button
        v-if="canBeUsed"
        class="ipc-toggle-btn"
        :class="{ 'ipc-toggle-btn--used': used }"
        @click.stop="emit('toggle-used', power.id)"
        :title="used ? 'Mark as available' : (usesMax ?? 1) > 1 ? `Spend one use (${usesLeft ?? usesMax} of ${usesMax} left this encounter)` : 'Mark as used'"
      >
        {{ used ? '✓ Used' : (usesMax ?? 1) > 1 ? `Use (${usesLeft ?? usesMax} of ${usesMax} left)` : 'Use' }}
      </button>
      <span v-else class="ipc-atwill-label">Always available</span>
      <router-link
        :to="{ name: 'entry-detail', params: { id: power.id } }"
        class="ipc-link"
        title="Full details"
        @click.stop
      >→</router-link>
    </div>
  </div>
</template>

<style scoped>
.ipc {
  border-left: 3px solid transparent;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface);
  overflow: hidden;
  transition: opacity 0.2s, border-color 0.2s;
}
.ipc.pw-atwill { border-left-color: var(--power-at-will); }
.ipc.pw-encounter { border-left-color: var(--power-encounter); }
.ipc.pw-daily { border-left-color: var(--power-daily); }
.ipc--used { opacity: 0.45; }
.ipc--used .ipc-name { text-decoration: line-through; }

.ipc-header {
  display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  cursor: pointer; flex-wrap: wrap;
}
.ipc-header:hover { background: var(--bg-hover); }
.ipc-expand { font-size: 10px; color: var(--text-muted); width: 12px; flex-shrink: 0; }
.ipc-name { font-weight: 600; font-size: var(--text-sm); flex: 1; min-width: 0; }
.ipc-level { font-size: var(--text-xs); color: var(--text-muted); }
.ipc-used-badge {
  font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px;
  background: var(--bg-secondary); color: var(--text-muted); letter-spacing: 0.04em;
}

.ipc-usage-chip {
  padding: 0 5px; border-radius: 3px; font-size: 9px; font-weight: 600; line-height: 1.7;
}
.ipc-usage-chip.pw-atwill { background: rgba(91,189,114,0.12); color: var(--power-at-will); }
.ipc-usage-chip.pw-encounter { background: rgba(217,91,91,0.12); color: var(--power-encounter); }
.ipc-usage-chip.pw-daily { background: color-mix(in srgb, var(--power-daily) 14%, transparent); color: var(--power-daily); }

/* Action-type chip: what this power costs to use (Standard/Minor/Move/…) —
   same header row as the usage chip so it reads at a glance mid-combat. */
.ipc-action-chip {
  font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px;
  background: var(--bg-secondary); color: var(--text-secondary); letter-spacing: 0.04em;
  white-space: nowrap;
}

.ipc-meta {
  display: flex; gap: 3px; flex-wrap: wrap;
  padding: 0 var(--space-3) var(--space-1) calc(var(--space-3) + 12px);
}

.ipc-detail {
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-primary);
}
.ipc-display-text { font-size: var(--text-xs); color: var(--text-secondary); margin-bottom: var(--space-2); font-style: italic; }

.ipc-fields {
  display: grid; grid-template-columns: auto 1fr; gap: 2px var(--space-3);
  font-size: var(--text-xs); line-height: 1.5;
}
.ipc-fields dt { font-weight: 600; color: var(--accent-gold); white-space: nowrap; }
/* Rider lines are character-scoped additions, not book text — mute them a
   step so the stat block still reads as the power. */
.ipc-rider-label { font-style: italic; opacity: 0.85; white-space: normal; }
.ipc-rider-text { color: var(--text-secondary); font-style: italic; }
/* Summon math rows: boxed like the workup reveal, not book text. */
.ipc-summon-math {
  background: color-mix(in srgb, var(--accent-gold, #c4a35a) 8%, transparent);
  border-left: 2px solid var(--accent-gold, #c4a35a);
  border-radius: 4px;
  padding: 3px 8px;
  font-size: 0.72rem;
  color: var(--text-secondary);
}
.ipc-fields dd { color: var(--text-primary); }
.ipc-computed {
  font-weight: 600;
  text-decoration: underline dotted;
  text-underline-offset: 2px;
  cursor: help;
}
.ipc-cond-badge {
  font-size: 8px; font-weight: 700; text-transform: uppercase;
  padding: 0 5px; border-radius: 7px; margin-left: 3px;
  border: 1px solid var(--power-encounter, #d95b5b);
  color: var(--power-encounter, #d95b5b);
  background: rgba(217,91,91,0.08);
  cursor: help; vertical-align: 1px;
}

.ipc-roll-btn {
  background: none;
  border: 1px solid color-mix(in srgb, var(--accent-gold) 45%, transparent);
  border-radius: 6px;
  padding: 1px 8px;
  margin-left: 6px;
  font-size: 0.95em;
  cursor: pointer;
  line-height: 1.3;
}
.ipc-roll-btn:hover { background: color-mix(in srgb, var(--accent-gold) 14%, transparent); }
@media (pointer: coarse) { .ipc-roll-btn { padding: 4px 12px; } }

.ipc-roll-result {
  display: inline-block;
  margin-left: 8px;
  padding: 1px 8px;
  border-radius: 6px;
  background: var(--bg-active);
  border: 1px solid var(--border-primary);
  font-weight: 700;
  color: var(--text-primary);
}
.ipc-misc { margin-left: 3px; font-size: 0.75em; font-weight: 700; color: var(--accent-gold); }
.ipc-roll-detail { font-weight: 400; color: var(--text-muted); font-size: 0.85em; }
.ipc-roll--crit { border-color: var(--accent-gold); color: var(--accent-gold); }
.ipc-roll--fumble { border-color: var(--accent-red, #d95b5b); color: var(--accent-red, #d95b5b); }


.ipc-footer {
  display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
}

.ipc-toggle-btn {
  font-size: var(--text-xs); font-weight: 600;
  padding: 2px 10px; border-radius: 4px; border: 1px solid;
  cursor: pointer; transition: all 0.15s;
  background: transparent;
  border-color: var(--power-encounter); color: var(--power-encounter);
}
.ipc-toggle-btn:hover { background: rgba(217,91,91,0.12); }
.ipc-toggle-btn--used {
  background: var(--bg-secondary);
  border-color: var(--border-primary); color: var(--text-muted);
}
.ipc-atwill-label { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }

.ipc-link {
  margin-left: auto; color: var(--text-muted); text-decoration: none;
  font-size: var(--text-sm); padding: 0 var(--space-1);
}
.ipc-link:hover { color: var(--accent-blue); }
</style>
