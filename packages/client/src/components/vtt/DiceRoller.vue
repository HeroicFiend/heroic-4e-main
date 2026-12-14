<script setup lang="ts">
/**
 * DiceRoller — VTT dice rolling panel.
 *
 * Quick-roll buttons (d4–d20), expression input, the Roll to DM toggle,
 * roll results with critical hit/miss indicators, and roll history.
 * Mobile-first: large tap targets, numeric keyboard, compact layout.
 *
 * Roll to DM (campaign messaging): the roll happens here and goes to the DM
 * as a roll message in a private conversation — the player's direct
 * conversation with the DM, or the DM team conversation for the DM team.
 * It never touches the shared dice log (every member reads that). The
 * roller's own history shows it marked "sent to DM".
 */
import { ref, computed, watch } from 'vue';
import type { RollResult } from '../../composables/useDice.js';
import type { FirestoreDiceRoll } from '@heroic4e/shared';
import { diceBreakdown } from '../../utils/diceLine.js';

const props = defineProps<{
  rollHistory: RollResult[];
  diceLog: FirestoreDiceRoll[];
  currentUserId: string;
  isDm?: boolean;
  /** Offer Roll to DM (off in Proving Grounds runs, D6). */
  rollToDm?: boolean;
}>();

const emit = defineEmits<{
  (e: 'roll', expression: string, label?: string, toDm?: boolean): void;
}>();

// Last expression survives panel close/open and rolling — retyping
// "2d6+8" every attack was the #1 friction in the roller.
const EXPR_KEY = 'heroic4e_vtt_dice_expr';
const expression = ref(localStorage.getItem(EXPR_KEY) ?? '');
const label = ref('');
const toDm = ref(false);
watch(() => props.rollToDm, (on) => { if (!on) toDm.value = false; });
const showHistory = ref(true);

const QUICK_DICE = [
  { sides: 4, label: 'd4' },
  { sides: 6, label: 'd6' },
  { sides: 8, label: 'd8' },
  { sides: 10, label: 'd10' },
  { sides: 12, label: 'd12' },
  { sides: 20, label: 'd20' },
  { sides: 100, label: 'd%' },
];

const sendToDm = computed(() => !!props.rollToDm && toDm.value);

function quickRoll(sides: number) {
  emit('roll', `1d${sides}`, undefined, sendToDm.value);
}

function rollExpression() {
  const expr = expression.value.trim();
  if (!expr) return;
  emit('roll', expr, label.value.trim() || undefined, sendToDm.value);
  // Keep the expression for the next roll (recurring attack/damage rolls);
  // persist it so reopening the panel doesn't forget it either.
  try { localStorage.setItem(EXPR_KEY, expr); } catch { /* fine */ }
  label.value = '';
}

// ── 3D dice settings (wave 3) ────────────────────────
import {
  DICE_THEMES, dice3dEnabled, setDice3dEnabled,
  damageColorsEnabled, setDamageColorsEnabled, diceTheme, setDiceTheme,
  quickDiceEnabled, setQuickDiceEnabled,
  type DiceThemeId,
} from '../../data/diceThemes.js';
import { useDice3D } from '../../composables/useDice3D.js';
const animate3D = useDice3D();

const d3On = ref(dice3dEnabled());
const d3DmgColors = ref(damageColorsEnabled());
const d3Theme = ref<string>(diceTheme());
const d3Quick = ref(quickDiceEnabled());

function onD3Toggle(e: Event): void {
  d3On.value = (e.target as HTMLInputElement).checked;
  setDice3dEnabled(d3On.value);
}
function onQuickToggle(e: Event): void {
  d3Quick.value = (e.target as HTMLInputElement).checked;
  setQuickDiceEnabled(d3Quick.value);
}
function onDmgColorsToggle(e: Event): void {
  d3DmgColors.value = (e.target as HTMLInputElement).checked;
  setDamageColorsEnabled(d3DmgColors.value);
}
function onThemeChange(id: string): void {
  d3Theme.value = id;
  setDiceTheme(id as DiceThemeId);
  testRoll();
}
function testRoll(): void {
  const d20 = 1 + Math.floor(Math.random() * 20);
  const d6a = 1 + Math.floor(Math.random() * 6);
  const d6b = 1 + Math.floor(Math.random() * 6);
  void animate3D(
    [{ sides: 20, values: [d20] }, { sides: 6, values: [d6a, d6b] }],
    { isCritical: d20 === 20, card: { title: `${d20 + d6a + d6b}`, lines: ['test roll — 1d20 + 2d6'] } },
  );
}

// ── Display helpers ──────────────────────────────────────────

function rollMs(roll: RollResult | FirestoreDiceRoll): number {
  if ('groups' in roll) return roll.timestamp;
  const t = roll.timestamp as { toMillis?: () => number; seconds?: number } | null;
  // A roll just written has no server time yet: it's the newest.
  return typeof t?.toMillis === 'function' ? t.toMillis() : typeof t?.seconds === 'number' ? t.seconds * 1000 : Date.now();
}

const displayLog = computed(() => {
  // Prefer Firestore log (shared across all clients); fallback to local history.
  // This client's private rolls (Roll to DM, a hidden attacker's rolls) never
  // reach the shared log, so they're merged in from local history by time.
  if (props.diceLog.length === 0) return props.rollHistory;
  const mine = props.rollHistory.filter(r => !!r.privateTo);
  // Legacy: dice docs written with isPrivate before campaign messaging (the
  // step-9 migration moves them out after the deploy) stay roller + DM only.
  const shared = props.diceLog.filter((roll) => {
    if (!isPrivateRoll(roll)) return true;
    if (props.isDm) return true;
    return roll.rollerUid === props.currentUserId;
  });
  if (mine.length === 0) return shared;
  return [...shared, ...mine]
    .map((roll, i) => ({ roll, i, at: rollMs(roll) }))
    .sort((a, b) => (a.at - b.at) || (a.i - b.i))
    .map(x => x.roll);
});

/** 0.8.363 (mx8S7Tzl): the dice term by term — "[12]+8" above "= 20" — the same words as the log and the chat. */
function formatRoll(roll: RollResult | FirestoreDiceRoll): string {
  return diceBreakdown(roll.expression, roll.results, roll.total) ?? '';
}

function getTotal(roll: RollResult | FirestoreDiceRoll): number {
  return roll.total;
}

function getExpr(roll: RollResult | FirestoreDiceRoll): string {
  return roll.expression;
}

function getLabel(roll: RollResult | FirestoreDiceRoll): string | null {
  return roll.label;
}

function getRollerName(roll: RollResult | FirestoreDiceRoll): string {
  if ('rollerName' in roll) return roll.rollerName;
  return 'You';
}

function isOwn(roll: RollResult | FirestoreDiceRoll): boolean {
  if ('rollerUid' in roll) return roll.rollerUid === props.currentUserId;
  return true;
}

function isCrit(roll: RollResult | FirestoreDiceRoll): boolean {
  if ('isCritical' in roll) return roll.isCritical;
  // For Firestore rolls, check if a d20 rolled 20
  if ('results' in roll && roll.expression.includes('d20')) {
    return roll.results.includes(20);
  }
  return false;
}

function isFumble(roll: RollResult | FirestoreDiceRoll): boolean {
  if ('isFumble' in roll) return roll.isFumble;
  if ('results' in roll && roll.expression.includes('d20')) {
    return roll.results[0] === 1;
  }
  return false;
}

function isPrivateRoll(roll: RollResult | FirestoreDiceRoll): boolean {
  if ('isPrivate' in roll) return roll.isPrivate;
  return !!roll.privateTo;
}

/** The badge on a private roll in this history. */
function privateBadge(roll: RollResult | FirestoreDiceRoll): string {
  if ('isPrivate' in roll) return 'DM only';
  if (roll.privateTo === 'local') return 'Hidden · only you';
  if (roll.privateState === 'sending') return 'Sending to DM…';
  if (roll.privateState === 'failed') return 'Not sent';
  return 'Sent to DM';
}

function privateFailed(roll: RollResult | FirestoreDiceRoll): boolean {
  return !('isPrivate' in roll) && roll.privateState === 'failed';
}

const toggleTitle = computed(() => {
  if (!toDm.value) return 'Rolls go to the shared dice log — the whole table sees them. Click to roll to the DM instead.';
  return props.isDm
    ? 'Roll to DM: each roll goes to the DM team conversation (you and your co-DMs), not the shared log. Click to roll publicly.'
    : 'Roll to DM: each roll goes to your private conversation with the DM, not the shared log. Click to roll publicly.';
});
</script>

<template>
  <div class="dice-roller">
    <div class="roller-header">
      <span class="roller-title">Dice Roller</span>
      <button
        v-if="rollToDm"
        type="button"
        class="private-toggle"
        :class="{ 'private-toggle--private': toDm }"
        role="switch"
        :aria-checked="toDm"
        aria-label="Roll to DM"
        :title="toggleTitle"
        @click="toDm = !toDm"
      ><span aria-hidden="true"><UiGlyph :name="toDm ? 'lock' : 'lock-open'" /></span> {{ toDm ? 'Roll to DM' : 'Public' }}</button>
    </div>
    <p v-if="rollToDm && toDm" class="to-dm-note">
      {{ isDm ? 'Rolls go to the DM team conversation, not the table.' : 'Rolls go to your conversation with the DM, not the table.' }}
    </p>

    <!-- Quick dice -->
    <div class="quick-dice">
      <button
        v-for="die in QUICK_DICE"
        :key="die.sides"
        class="die-btn"
        @click="quickRoll(die.sides)"
      >{{ die.label }}</button>
    </div>

    <!-- Expression input -->
    <div class="expr-form">
      <input
        v-model="expression"
        class="expr-input"
        inputmode="text"
        placeholder="e.g. 1d20+5, 2d6+3"
        @keydown.enter="rollExpression"
      />
      <input
        v-model="label"
        class="label-input"
        placeholder="Label (optional)"
        @keydown.enter="rollExpression"
      />
      <button class="roll-btn" @click="rollExpression" :disabled="!expression.trim()">Roll</button>
    </div>

    <!-- 3D dice settings -->
    <div class="d3-settings">
      <label class="d3-check" title="Physical dice tumble across the screen and land on the rolled numbers">
        <input type="checkbox" :checked="d3On" @change="onD3Toggle" />
        3D dice
      </label>
      <label v-if="d3On" class="d3-check" title="Shorter tumble and readout — keeps combat moving">
        <input type="checkbox" :checked="d3Quick" @change="onQuickToggle" />
        Quick dice
      </label>
      <label v-if="d3On" class="d3-check" title="Fire rolls red, lightning yellow, cold blue…">
        <input type="checkbox" :checked="d3DmgColors" @change="onDmgColorsToggle" />
        Color by damage type
      </label>
      <select v-if="d3On" class="d3-theme" :value="d3Theme" title="Dice theme (used when a roll has no damage type)" @change="onThemeChange(($event.target as HTMLSelectElement).value)">
        <option v-for="(t, id) in DICE_THEMES" :key="id" :value="id">{{ t.name }}</option>
      </select>
      <button v-if="d3On" class="d3-test" title="Test roll with the current theme" @click="testRoll">Test</button>
    </div>

    <!-- Roll log -->
    <div class="roll-log-header" @click="showHistory = !showHistory">
      <span>Roll History</span>
      <span>{{ showHistory ? '▾' : '▸' }}</span>
    </div>
    <div v-if="showHistory" class="roll-log">
      <div v-if="displayLog.length === 0" class="log-empty">No rolls yet</div>
      <div
        v-for="(roll, i) in displayLog.slice().reverse().slice(0, 20)"
        :key="i"
        class="roll-entry"
        :class="{
          'roll-entry--own': isOwn(roll),
          'roll-entry--crit': isCrit(roll),
          'roll-entry--fumble': isFumble(roll),
          'roll-entry--private': isPrivateRoll(roll),
        }"
      >
        <div class="roll-top">
          <span class="roll-roller">{{ getRollerName(roll) }}</span>
          <span v-if="getLabel(roll)" class="roll-label">{{ getLabel(roll) }}</span>
          <span class="roll-expr">{{ getExpr(roll) }}</span>
          <span
            v-if="isPrivateRoll(roll)"
            class="roll-private-badge"
            :class="{ 'roll-private-badge--failed': privateFailed(roll) }"
          >{{ privateBadge(roll) }}</span>
        </div>
        <div class="roll-bottom">
          <span class="roll-dice">{{ formatRoll(roll) }}</span>
          <span class="roll-total" :class="{ 'roll-total--crit': isCrit(roll), 'roll-total--fumble': isFumble(roll) }">
            <span v-if="isCrit(roll)" class="crit-badge">CRIT!</span>
            <span v-if="isFumble(roll)" class="fumble-badge">MISS!</span>
            = {{ getTotal(roll) }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dice-roller {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.roller-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.roller-title { font-weight: 600; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #888); }

.private-toggle {
  display: flex; align-items: center;
  padding: 3px 10px;
  border: 1px solid var(--border-color, #333);
  border-radius: 999px;
  background: none;
  color: var(--text-muted, #888);
  font-size: var(--text-2xs);
  cursor: pointer;
  transition: all 0.12s;
}
.private-toggle:hover { color: var(--text-primary, #e8e8e8); border-color: var(--text-muted, #888); }
.private-toggle--private {
  border-color: var(--accent, #c4a35a);
  color: var(--accent, #c4a35a);
  background: color-mix(in srgb, var(--accent, #c4a35a) 12%, transparent);
}
.private-toggle:focus-visible { outline: 2px solid var(--accent, #7b5ea7); outline-offset: 2px; }
@media (pointer: coarse) { .private-toggle { min-height: 44px; padding: 3px 14px; } }
.to-dm-note {
  margin: 0; padding: 4px 10px; font-size: var(--text-2xs);
  color: var(--accent, #c4a35a); border-bottom: 1px solid var(--border-color, #2a2d35);
}

.d3-settings {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 6px 2px; border-top: 1px dashed var(--border-color, #333);
}
.d3-check {
  display: flex; align-items: center; gap: 5px;
  font-size: var(--text-xs); color: var(--text-secondary, #aaa); cursor: pointer;
}
.d3-check input { accent-color: var(--accent, #7b5ea7); }
.d3-theme {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-xs); padding: 2px 6px;
}
.d3-test {
  padding: 2px 10px; border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius-sm);
  background: none; color: var(--accent-light, #9e7fcb); font-size: var(--text-2xs); cursor: pointer;
}
.d3-test:hover { background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent); }

.quick-dice {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
}
.die-btn {
  flex: 1;
  min-width: 36px;
  min-height: 36px;
  background: var(--bg-hover, #22252f);
  border: 1px solid var(--border-color, #444);
  color: var(--text-primary, #e8e8e8);
  border-radius: var(--border-radius);
  cursor: pointer;
  font-size: var(--text-sm);
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.die-btn:hover { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; }
.die-btn:active { transform: scale(0.95); }

.expr-form {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
}
.expr-input, .label-input {
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8);
  padding: 6px 8px;
  font-size: var(--text-base);
}
.expr-input:focus, .label-input:focus { border-color: var(--accent, #7b5ea7); }
.label-input { font-size: var(--text-xs); }
.roll-btn {
  background: var(--accent, #7b5ea7);
  border: none;
  color: white;
  border-radius: var(--border-radius);
  padding: 8px;
  cursor: pointer;
  font-size: var(--text-base);
  font-weight: 600;
  min-height: 40px;
}
.roll-btn:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.roll-btn:disabled { opacity: 0.4; cursor: not-allowed; }

.roll-log-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 10px;
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--text-muted, #888);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  cursor: pointer;
  border-bottom: 1px solid var(--border-color, #2a2d35);
  flex-shrink: 0;
}
.roll-log-header:hover { color: var(--text-primary, #e8e8e8); }

.roll-log { overflow-y: auto; flex: 1; }
.log-empty { text-align: center; color: var(--text-muted, #888); padding: 12px; font-size: var(--text-sm); }

.roll-entry {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
  font-size: var(--text-sm);
}
.roll-entry--own { background: rgba(123,94,167,0.06); }
.roll-entry--crit { background: rgba(255,215,0,0.06); border-left: 2px solid #ffd700; }
.roll-entry--fumble { background: rgba(200,50,50,0.06); border-left: 2px solid var(--accent-red); }
.roll-entry--private { opacity: 0.7; }

.roll-top { display: flex; gap: 5px; align-items: baseline; flex-wrap: wrap; margin-bottom: 2px; }
.roll-roller { font-weight: 600; color: var(--accent, #7b5ea7); font-size: var(--text-xs); }
.roll-label { color: var(--text-muted, #888); font-style: italic; font-size: var(--text-xs); }
.roll-expr { color: var(--text-muted, #888); font-family: monospace; font-size: var(--text-xs); }
.roll-private-badge {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; padding: 0 4px; border-radius: var(--border-radius-sm);
  background: rgba(200,50,50,0.12); color: var(--accent-red);
}
.roll-private-badge--failed { background: rgba(200,50,50,0.2); color: var(--accent-red, #d95b5b); }

.roll-bottom { display: flex; align-items: baseline; gap: 6px; }
.roll-dice { color: var(--text-muted, #888); font-size: var(--text-xs); font-family: monospace; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.roll-total { font-weight: 700; font-size: var(--text-lg); color: var(--text-primary, #e8e8e8); flex-shrink: 0; display: flex; align-items: baseline; gap: 4px; }
.roll-total--crit { color: #ffd700; }
.roll-total--fumble { color: var(--accent-red); }

.crit-badge {
  font-size: var(--text-3xs); font-weight: 800; padding: 1px 4px; border-radius: var(--border-radius-sm);
  background: rgba(255,215,0,0.2); color: #ffd700; text-transform: uppercase;
  animation: crit-pulse 0.6s ease-in-out 2;
}
.fumble-badge {
  font-size: var(--text-3xs); font-weight: 800; padding: 1px 4px; border-radius: var(--border-radius-sm);
  background: rgba(200,50,50,0.15); color: var(--accent-red); text-transform: uppercase;
}

@keyframes crit-pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.15); }
}

/* Mobile: make die buttons bigger */
@media (max-width: 767px) {
  .die-btn { min-height: 44px; font-size: var(--text-base); }
  .roll-btn { min-height: 44px; }
}
</style>
