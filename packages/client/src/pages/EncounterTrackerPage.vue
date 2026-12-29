<script setup lang="ts">
/**
 * Encounter Tracker — initiative, hit points and conditions for a table that
 * already has a physical map on it.
 *
 * R9uOfKAMtPQZpVBfTsZS: "Hope you could manage to add an Encounter
 * Tracker module like 4e TurnTracker with conditions and everything without
 * the need to have a VTT with map, for those of us who play in person with
 * physical maps."
 *
 * So: no session, no Firestore, no sign-in, no grid. The whole tracker lives
 * in this browser's localStorage and nothing leaves it. Signing in only adds
 * one convenience — pulling your own characters' names and hit points off
 * their saved sheets instead of typing them.
 *
 * The rules live in `utils/encounterTracker.ts`, which has no Vue in it and is
 * covered by tests/unit/encounter-tracker.test.ts. This file is the widgets.
 */
import { ref, computed, onMounted, watch, defineAsyncComponent } from 'vue';
import type { Monster } from '@heroic4e/shared';
import { CONDITIONS_4E, POWER_PLACED_CONDITIONS } from '../data/conditions4e.js';
import { PRINTED_MARK_PENALTY, markEffectWords } from '../utils/markWords.js';
import { useToast } from '../composables/useToast.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useAuthStore } from '../stores/auth.js';
import { copyText as copyToClipboard } from '../utils/clipboard.js';
import {
  TRACKER_STORAGE_KEY, ENCOUNTER_DRAFT_KEY,
  DURATION_LABELS, DURATION_ORDER,
  emptyState, hydrateDoc, makeCombatant, makeId,
  orderedCombatants, setInitiative, activeCombatant,
  advanceTurn, rewindTurn, moveCombatant, reseatAt,
  addCondition, removeCondition, conditionReminder,
  rollInitiative, rollSave, rollDeathSave, reviveWithSurge, reviveOnNaturalTwenty,
  applyDamage, applyHealing, setTempHp,
  secondWind, spendSurge, refundSurge, spendActionPoint, surgeValueOf,
  rollRecharge, setRechargeSpent, combatantFromStatblock,
  pushSnapshot, undoLast, undoToLastTurn, encounterAsText, snapshotTyping,
  isBloodied, isDying, isDead,
  newEncounter, endEncounter,
  readEncounterDraft, expandDraftRow,
  conditionEffects, effectChips, effectiveDefense, markPenaltyOfSource,
  TRACKER_BLOCKS_KEY, localBlockId, pruneBlocks,
  type TrackerState, type Combatant, type TurnPrompt, type TurnNotice,
  type ConditionPrompt, type DeathSavePrompt, type RechargePrompt,
  type DurationKind, type EncounterDraft, type TrackerSnapshot,
  type TrackedCondition, type ConditionEffects, type EffectChip,
} from '../utils/encounterTracker.js';

/** The compendium's own statblock renderer — loaded only if a row is opened. */
import { parseDiceExpression } from '../composables/useDice.js';
import { clampLevelAdjust, rowLevelStep, scaleMonster, LEVEL_ADJUST_MAX } from '../utils/monsterLevelScale.js';
import { briefingFrom, briefingSections, hydrateBriefing, type EncounterBriefing } from '../utils/encounterNotes.js';
const MonsterStatBlock = defineAsyncComponent(() => import('../components/monster/MonsterStatBlock.vue'));

const toast = useToast();
const auth = useAuthStore();

const state = ref<TrackerState>(emptyState());
/** Undo snapshots, oldest first. Saved with the state — see `hydrateDoc`. */
const history = ref<TrackerSnapshot[]>([]);
const order = computed(() => orderedCombatants(state.value.combatants));
const active = computed(() => activeCombatant(state.value));

// ─────────────────────────────── persistence ───────────────────────────────

onMounted(() => {
  try {
    const raw = localStorage.getItem(TRACKER_STORAGE_KEY);
    if (raw) {
      const doc = hydrateDoc(JSON.parse(raw));
      state.value = doc.state;
      history.value = doc.history;
    }
  } catch {
    // A corrupt slot is not worth a broken page — start clean.
  }
  loadLocalBlocks();
  refreshDraftAvailability();
});

watch([state, history], () => {
  try {
    localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify({ state: state.value, history: history.value }));
  } catch { /* private mode, or a full quota — the session still runs */ }
}, { deep: true });

// ── The rows' own statblocks (homebrew monsters, custom stand-ins) ──

/**
 * Statblocks with no compendium entry to fetch again, by block id. Kept in their
 * own slot rather than on the rows, so the undo stack does not copy them fifty
 * times; pruned to what the board and the stack still point at.
 */
const localBlocks = ref<Record<string, Monster>>({});

function loadLocalBlocks(): void {
  try {
    const raw = localStorage.getItem(TRACKER_BLOCKS_KEY);
    const parsed = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    const blocks: Record<string, Monster> = {};
    for (const [id, b] of Object.entries(parsed ?? {})) {
      if (b && typeof b === 'object' && typeof (b as Monster).name === 'string') blocks[id] = b as Monster;
    }
    localBlocks.value = pruneBlocks(blocks, { state: state.value, history: history.value });
  } catch {
    localBlocks.value = {};
  }
}

function saveLocalBlocks(): void {
  try {
    localStorage.setItem(TRACKER_BLOCKS_KEY, JSON.stringify(
      pruneBlocks(localBlocks.value, { state: state.value, history: history.value })));
  } catch { /* a full quota costs the stored block, never the session */ }
}

/** Keep one monster's own block and hand back the id the rows point at. */
function rememberBlock(m: Monster): string {
  const json = JSON.stringify(m);
  const id = localBlockId(json);
  if (!localBlocks.value[id]) localBlocks.value = { ...localBlocks.value, [id]: JSON.parse(json) as Monster };
  return id;
}

/** Every mutation goes through here so the deep watcher always fires. */
function patch(c: Combatant, fields: Partial<Combatant>): void {
  state.value = {
    ...state.value,
    combatants: state.value.combatants.map(x => (x.id === c.id ? { ...x, ...fields } : x)),
  };
}

// ──────────────────────────────── undo ────────────────────────────────

/** The box the current burst of typing is in; null between bursts (see `typing`). */
let typingKey: string | null = null;

/**
 * Remember where we were, before changing it. Called at the action sites —
 * pressing Next, applying damage, adding a condition. Typing goes through
 * `typing()` below instead: one snapshot per burst in one box, not one per
 * keystroke, which would push the useful snapshots off the end of a
 * fifty-deep stack in one sentence of typing.
 */
function snapshot(label: string, kind: TrackerSnapshot['kind'] = 'edit'): void {
  typingKey = null;
  history.value = pushSnapshot(history.value, state.value, label, kind);
}

/**
 * Called on every keystroke of a typed edit, BEFORE the change lands. The first
 * keystroke into a box pushes the board as it was, so typed hit points and
 * initiative undo like everything else; later keystrokes into the same box ride
 * that one step (`snapshotTyping`).
 */
function typing(key: string, label: string): void {
  const r = snapshotTyping(history.value, state.value, typingKey, key, label);
  history.value = r.history;
  typingKey = r.activeKey;
}

/** The box lost focus: the next keystroke anywhere is a new undo step. */
function endTyping(): void {
  typingKey = null;
}

/** Drop the snapshot just pushed — the thing it was for did not happen. */
function dropSnapshot(): void {
  history.value = history.value.slice(0, -1);
}

function onUndo(): void {
  const r = undoLast(history.value);
  if (!r) { toast.info('Nothing left to undo.'); return; }
  typingKey = null;
  state.value = r.state;
  history.value = r.history;
  clearPrompts();
  toast.success(`Undid ${r.label}.`);
}

// ────────────────────────────── the turn cycle ──────────────────────────────

/** Work the DM still has to do: ongoing damage, saves, and death saves. */
const pending = ref<TurnPrompt[]>([]);
/** Expiries that already happened, shown once so nobody misses them. */
const expired = ref<ConditionPrompt[]>([]);
/** What the creature now acting may still do — "dazed: one action", read before it acts. */
const notices = ref<TurnNotice[]>([]);
const saveResults = ref<Record<string, string>>({});
/** A rolled death save, kept beside its prompt until the DM clears it. */
const deathResults = ref<Record<string, { text: string; result: 'fail' | 'none' | 'surge' }>>({});
const surgeHp = ref<Record<string, string>>({});
const rechargeResults = ref<Record<string, string>>({});

/** One key per prompt row — a death save hangs on nobody's condition. */
function promptKey(p: TurnPrompt): string {
  if (p.kind === 'death') return `death:${p.combatantId}`;
  if (p.kind === 'recharge') return `recharge:${p.combatantId}:${p.power.powerId}`;
  return `${p.kind}:${p.condition.id}`;
}

function onNext(): void {
  if (state.value.combatants.length === 0) {
    toast.info('Add somebody to the list first.');
    return;
  }
  // The snapshot is what makes "Previous turn" able to give back an expired
  // condition and the ongoing damage already applied.
  snapshot(state.value.started ? 'that turn' : 'starting the encounter', 'turn');
  const r = advanceTurn(state.value);
  state.value = r.state;
  expired.value = r.prompts.filter((p): p is ConditionPrompt => p.kind === 'expired');
  pending.value = r.prompts.filter(p => p.kind !== 'expired');
  notices.value = r.notices;
  saveResults.value = {};
  deathResults.value = {};
  surgeHp.value = {};
  rechargeResults.value = {};
}

/**
 * Previous turn — the whole board as it stood before Next was pressed, not
 * just the pointer. A tracker saved by 0.8.308 has no snapshots to restore,
 * so that one still walks the pointer back and says so.
 */
function onPrev(): void {
  const r = undoToLastTurn(history.value);
  if (r) {
    state.value = r.state;
    history.value = r.history;
    clearPrompts();
    toast.success('Back a turn — conditions and hit points are as they were.');
    return;
  }
  state.value = rewindTurn(state.value);
  clearPrompts();
  toast.info('Stepped the pointer back. Nothing was recorded for that turn, so expired conditions do not come back.');
}

function applyOngoing(p: ConditionPrompt): void {
  const c = state.value.combatants.find(x => x.id === p.combatantId);
  if (c) {
    snapshot(`${c.name}'s ongoing damage`);
    patch(c, applyDamage(c, p.condition.ongoing));
  }
  dismiss(p);
}

/**
 * The recharge die at the start of a monster's turn. Same manners as a save:
 * the number stays on the row, and the button cannot be pressed twice for two
 * rolls in one turn.
 */
function rollForRecharge(p: RechargePrompt): void {
  const key = promptKey(p);
  if (rechargeResults.value[key]) return;
  const r = rollRecharge(p.power.value);
  if (r.recharged) {
    snapshot(`${p.power.name} recharging`);
    state.value = setRechargeSpent(state.value, p.combatantId, p.power.powerId, false);
  }
  rechargeResults.value = {
    ...rechargeResults.value,
    [key]: `d6 ${r.roll} — ${r.recharged ? 'it is back' : 'still spent'}`,
  };
}

/**
 * Roll one saving throw. The prompt row STAYS on screen afterwards showing the
 * number, pass or fail — a DM who only sees the row vanish has no idea what
 * was rolled, and a failed save has to be visible to be believed at the table.
 * The DM clears it themselves, which also means the button cannot be pressed
 * twice for two saves in one turn.
 */
function rollForSave(p: ConditionPrompt): void {
  if (saveResults.value[promptKey(p)]) return;
  snapshot(`${p.combatantName}'s save against ${p.condition.label}`);
  const r = rollSave(p.condition.saveMod);
  const mod = p.condition.saveMod ? ` ${p.condition.saveMod > 0 ? '+' : ''}${p.condition.saveMod}` : '';
  saveResults.value = {
    ...saveResults.value,
    [promptKey(p)]: `d20 ${r.roll}${mod} = ${r.total} — ${r.success ? 'saved, it ends' : 'failed, still on'}`,
  };
  if (r.success) state.value = removeCondition(state.value, p.combatantId, p.condition.id);
}

/**
 * Roll the death save the turn engine asked for. Same manners as a save-ends
 * roll: the number stays on screen and the button will not fire twice.
 *
 * A natural 20 spends a surge on its own when the row has one left — that is
 * what the character would do, and asking a DM to type the hit points they
 * already told us is busywork. Only a character with no surges (or one whose
 * surges were never typed in) still gets the question.
 */
function rollForDeath(p: DeathSavePrompt): void {
  const key = promptKey(p);
  if (deathResults.value[key]) return;
  const c = state.value.combatants.find(x => x.id === p.combatantId);
  if (!c) return;
  snapshot(`${c.name}'s death save`);
  const { outcome, combatant } = rollDeathSave(c);
  let after = combatant;
  let result = outcome.result;
  let text: string;
  if (outcome.result === 'surge') {
    const surge = reviveOnNaturalTwenty(combatant);
    if (surge.spent) {
      after = surge.combatant;
      result = 'none';
      text = `d20 20 — a natural 20: a surge puts ${c.name} on ${surge.combatant.hp} HP (${surge.combatant.surges} left).`;
    } else {
      text = 'd20 20 — a natural 20: spend a healing surge?';
    }
  } else if (outcome.result === 'fail') {
    text = `d20 ${outcome.roll} — failed (${outcome.failures} of 3)${outcome.dead ? ', and that is three' : ''}`;
  } else {
    text = `d20 ${outcome.roll} — no failure`;
  }
  patch(c, after);
  deathResults.value = { ...deathResults.value, [key]: { text, result } };
  if (outcome.dead) toast.error(`${c.name} has failed three death saves.`);
}

/** The DM typed where the surge put them. The failed saves stay until a rest (0.8.353). */
function spendSurgeByHand(p: DeathSavePrompt): void {
  const c = state.value.combatants.find(x => x.id === p.combatantId);
  const hp = parseInt(surgeHp.value[p.combatantId] ?? '', 10);
  if (!c || !Number.isFinite(hp)) {
    toast.info('Type the hit points the surge leaves them on.');
    return;
  }
  snapshot(`${c.name}'s surge`);
  patch(c, reviveWithSurge(c, hp));
  dismiss(p);
}

/** Clear one prompt row — "I rolled it on paper", or "I have read the result". */
function dismiss(p: TurnPrompt): void {
  const key = promptKey(p);
  pending.value = pending.value.filter(x => x !== p);
  const { [key]: _s, ...restSaves } = saveResults.value;
  saveResults.value = restSaves;
  const { [key]: _d, ...restDeaths } = deathResults.value;
  deathResults.value = restDeaths;
  const { [key]: _r, ...restRecharges } = rechargeResults.value;
  rechargeResults.value = restRecharges;
}

function clearPrompts(): void {
  pending.value = [];
  expired.value = [];
  notices.value = [];
  saveResults.value = {};
  deathResults.value = {};
  surgeHp.value = {};
  rechargeResults.value = {};
}

// ───────────────────────────── initiative ─────────────────────────────

function rollOne(c: Combatant): void {
  snapshot(`${c.name}'s initiative roll`);
  state.value = setInitiative(state.value, c.id, rollInitiative(c.initiativeBonus));
}

/** One press at the top of the fight: every monster rolls, PCs say their own. */
function rollAllMonsters(): void {
  let s = state.value;
  let n = 0;
  for (const c of s.combatants) {
    if (c.kind !== 'pc') { s = setInitiative(s, c.id, rollInitiative(c.initiativeBonus)); n += 1; }
  }
  if (n) snapshot('the monsters\' initiative rolls');
  state.value = s;
  toast.success(n ? `Rolled initiative for ${n} monster${n === 1 ? '' : 's'}.` : 'No monsters to roll for.');
}

function onInitInput(c: Combatant, value: string): void {
  const v = value.trim() === '' ? null : Number(value);
  typing(`init:${c.id}`, `typing ${c.name}'s initiative`);
  state.value = setInitiative(state.value, c.id, v != null && Number.isFinite(v) ? v : null);
}

/**
 * Every other typed box on a row — hit points, maximum, the initiative bonus,
 * the name, the notes, a character's surges and action points — lands through
 * here, so each burst of typing is one step Undo can take back.
 */
function typeInto(c: Combatant, field: string, label: string, fields: Partial<Combatant>): void {
  typing(`${field}:${c.id}`, `typing ${c.name}'s ${label}`);
  patch(c, fields);
}

function onDrop(targetId: string): void {
  if (!dragId.value || dragId.value === targetId) { dragId.value = null; return; }
  const to = order.value.findIndex(c => c.id === targetId);
  if (to >= 0) {
    snapshot('the reorder');
    state.value = reseatAt(state.value, dragId.value, to);
  }
  dragId.value = null;
}
const dragId = ref<string | null>(null);

function nudge(c: Combatant, dir: -1 | 1): void {
  snapshot(`moving ${c.name}`);
  state.value = moveCombatant(state.value, c.id, dir);
}

// ── dragging the order on a touch screen ──
//
// HTML5 drag-and-drop does not exist on a phone: `dragstart` never fires for
// a finger, so the desktop reorder above is dead weight at the table, which
// is where this page is used. Pointer events cover both — a finger, a mouse
// and a pen all raise them — so the grip handle drags with pointer capture
// and works out where the row would land from the row rectangles. The ▲▼
// buttons stay for anyone who would rather tap than drag.

const listEl = ref<HTMLElement | null>(null);
/** Slot the dragged row would drop into, as an index in the visible order. */
const dropIndex = ref<number | null>(null);

function onGripDown(e: PointerEvent, c: Combatant): void {
  // Stop the browser from starting its own drag (or scrolling the page) so
  // the finger moves the row and not the list.
  e.preventDefault();
  dragId.value = c.id;
  dropIndex.value = order.value.findIndex(x => x.id === c.id);
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* older engines */ }
}

function onGripMove(e: PointerEvent): void {
  if (!dragId.value || !listEl.value) return;
  const rows = Array.from(listEl.value.children) as HTMLElement[];
  let idx = rows.length - 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect();
    if (e.clientY < r.top + r.height / 2) { idx = i; break; }
  }
  dropIndex.value = idx;
}

function onGripUp(): void {
  const id = dragId.value;
  const want = dropIndex.value;
  dragId.value = null;
  dropIndex.value = null;
  if (!id || want == null) return;
  const from = order.value.findIndex(c => c.id === id);
  if (from < 0) return;
  // `reseatAt` counts slots in the list WITHOUT the row being moved, so a
  // drop below its old seat is one slot further up than the pointer says.
  const to = want > from ? want - 1 : want;
  if (to === from) return;
  snapshot('the reorder');
  state.value = reseatAt(state.value, id, to);
}

// ───────────────────────────── hit points ─────────────────────────────

const dmgInput = ref<Record<string, string>>({});
const healInput = ref<Record<string, string>>({});
const tempInput = ref<Record<string, string>>({});

function readNum(bag: Record<string, string>, id: string): number {
  const v = parseInt(bag[id] ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * `half` applies half the typed number, rounded down (RC: half damage rounds
 * down) — the miss that deals half, a weakened attacker, an insubstantial
 * target. The row says which of those applies; the DM says which button.
 */
function doDamage(c: Combatant, half = false): void {
  const typed = readNum(dmgInput.value, c.id);
  if (!typed) return;
  const n = half ? Math.floor(typed / 2) : typed;
  snapshot(half ? `half of ${typed} damage (${n}) to ${c.name}` : `${n} damage to ${c.name}`);
  patch(c, applyDamage(c, n));
  dmgInput.value = { ...dmgInput.value, [c.id]: '' };
}
function doHeal(c: Combatant): void {
  const n = readNum(healInput.value, c.id);
  if (!n) return;
  snapshot(`${n} healing on ${c.name}`);
  patch(c, applyHealing(c, n));
  healInput.value = { ...healInput.value, [c.id]: '' };
}
function doTemp(c: Combatant): void {
  const n = readNum(tempInput.value, c.id);
  if (!n) return;
  snapshot(`temporary hit points on ${c.name}`);
  patch(c, setTempHp(c, n));
  tempInput.value = { ...tempInput.value, [c.id]: '' };
}

// ───────────── surges, second wind and action points (characters) ─────────────

/**
 * Second wind: a surge, its hit points, and +2 to every defense until the
 * start of their next turn — the bonus rides the duration engine as an
 * ordinary condition, so it expires on its own and shows on the row while it
 * is up. Once per encounter, and "End encounter" gives it back.
 */
function doSecondWind(c: Combatant): void {
  snapshot(`${c.name}'s second wind`);
  const r = secondWind(state.value, c.id);
  if (!r.ok) {
    dropSnapshot();
    toast.info(r.reason);
    return;
  }
  state.value = r.state;
  const left = state.value.combatants.find(x => x.id === c.id)?.surges ?? 0;
  toast.success(`${c.name} takes a second wind: +${r.healed} HP, ${left} surge${left === 1 ? '' : 's'} left, +2 to defenses until the start of their next turn.`);
}

/** A surge spent on its own — a power, a potion, a leader's word. */
function doSpendSurge(c: Combatant): void {
  const r = spendSurge(c);
  if (!r.spent) { toast.info(`${c.name} has no healing surges left.`); return; }
  snapshot(`${c.name}'s healing surge`);
  patch(c, r.combatant);
  toast.success(`${c.name} spends a surge: +${r.healed} HP, ${r.combatant.surges} left.`);
}

function doRefundSurge(c: Combatant): void {
  snapshot(`a surge back for ${c.name}`);
  patch(c, refundSurge(c));
}

function doActionPoint(c: Combatant): void {
  if (c.actionPoints <= 0) { toast.info(`${c.name} has no action points.`); return; }
  snapshot(`${c.name}'s action point`);
  patch(c, spendActionPoint(c));
  toast.success(`${c.name} spends an action point — an extra action this turn.`);
}

/** Editable resource boxes: surges left, surges a day, surge value, points. */
const RESOURCE_WORDS: Record<'surges' | 'surgesPerDay' | 'surgeValue' | 'actionPoints', string> = {
  surges: 'surges', surgesPerDay: 'surges per day', surgeValue: 'surge value', actionPoints: 'action points',
};
function setResource(c: Combatant, field: 'surges' | 'surgesPerDay' | 'surgeValue' | 'actionPoints', value: string): void {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  typeInto(c, field, RESOURCE_WORDS[field], { [field]: n } as Partial<Combatant>);
}

function hpPercent(c: Combatant): number {
  if (c.maxHp <= 0) return 0;
  return Math.max(0, Math.min(100, (c.hp / c.maxHp) * 100));
}
function hpColor(c: Combatant): string {
  if (isDead(c)) return '#55555f';
  if (isDying(c)) return '#880000';
  const p = hpPercent(c);
  if (p <= 25) return '#e05252';
  if (p <= 50) return '#d97706';
  return '#5bbd72';
}

/**
 * The row's own death-save button, for rolling out of turn order. It goes
 * through the same rule as the end-of-turn prompt so the two cannot drift;
 * the prompt is the one that also offers the healing surge.
 */
function deathSave(c: Combatant): void {
  snapshot(`${c.name}'s death save`);
  const { outcome, combatant } = rollDeathSave(c);
  if (outcome.result === 'surge') {
    const surge = reviveOnNaturalTwenty(combatant);
    patch(c, surge.combatant);
    if (surge.spent) toast.success(`${c.name} rolled a natural 20 — a surge puts them on ${surge.combatant.hp} HP.`);
    else toast.success(`${c.name} rolled a natural 20 — they may spend a healing surge, but none are left on the row.`);
    return;
  }
  patch(c, combatant);
  if (outcome.result === 'fail') toast.info(`${c.name} failed a death save (${outcome.failures} of 3).`);
  else toast.success(`${c.name} rolled ${outcome.roll} — no failure.`);
  if (outcome.dead) toast.error(`${c.name} has failed three death saves.`);
}

/**
 * Typing hit points straight into the row is the other way a character comes
 * back up. Like healing, it leaves the failed death saves where they are: they
 * count until a rest (0.8.353, T-RULES2 — End encounter or the row's Reset).
 */
function setHp(c: Combatant, value: string): void {
  const hp = Number(value) || 0;
  typeInto(c, 'hp', 'hit points', { hp });
}

/** The row's own Dead box and the death-save Reset — both undoable. */
function setDead(c: Combatant, dead: boolean): void {
  snapshot(dead ? `marking ${c.name} dead` : `marking ${c.name} alive`);
  patch(c, { dead });
}
function resetDeathSaves(c: Combatant): void {
  snapshot(`resetting ${c.name}'s death saves`);
  patch(c, { deathSaves: { successes: 0, failures: 0 } });
}

// ───────────────────────────── conditions ─────────────────────────────

const CONDITION_LIST = Object.values(CONDITIONS_4E).filter(c => !POWER_PLACED_CONDITIONS.has(c.id)).sort((a, b) => a.label.localeCompare(b.label));

const condOpen = ref<string | null>(null);
const condForm = ref({
  conditionId: 'dazed',
  custom: '',
  duration: 'saveEnds' as DurationKind,
  sourceId: '',
  ongoing: '',
  ongoingType: '',
  saveMod: '',
});

function openCondition(c: Combatant): void {
  condOpen.value = condOpen.value === c.id ? null : c.id;
  // Default the applier to whoever is acting — that is nearly always right.
  condForm.value = {
    conditionId: 'dazed', custom: '', duration: 'saveEnds',
    sourceId: state.value.activeId ?? '', ongoing: '', ongoingType: '', saveMod: '',
  };
}

function submitCondition(c: Combatant): void {
  const f = condForm.value;
  const custom = f.conditionId === '__custom';
  const label = custom ? f.custom.trim() : (CONDITIONS_4E[f.conditionId]?.label ?? f.conditionId);
  const ongoing = parseInt(f.ongoing, 10);
  if (!label && !(Number.isFinite(ongoing) && ongoing > 0)) {
    toast.info('Give the condition a name, or an ongoing damage amount.');
    return;
  }
  const amt = Number.isFinite(ongoing) && ongoing > 0 ? ongoing : 0;
  const mod = parseInt(f.saveMod, 10);
  snapshot(`${label || 'that condition'} on ${c.name}`);
  state.value = addCondition(state.value, c.id, {
    conditionId: custom ? '' : f.conditionId,
    label: label || `Ongoing ${amt} ${f.ongoingType}`.trim(),
    duration: f.duration,
    sourceId: f.sourceId,
    ongoing: amt,
    ongoingType: f.ongoingType.trim(),
    saveMod: Number.isFinite(mod) ? mod : 0,
  });
  condOpen.value = null;
}

function conditionTitle(cond: { conditionId: string; label: string; sourceId?: string }): string {
  // 0.8.367 (lane C): a mark's line carries its marker's number (Mark of Warding: -3), read by the one function.
  if (cond.conditionId === 'marked') {
    const marker = state.value.combatants.find(x => x.id === cond.sourceId)?.name ?? null;
    return markEffectWords(markPenaltyOfSource(state.value, cond.sourceId), marker);
  }
  return CONDITIONS_4E[cond.conditionId]?.effect ?? cond.label;
}

/**
 * The short "what it does to you" line printed under the condition's name.
 * It is a reminder and nothing else: no number on this page is adjusted by
 * it, which the footer says out loud. The long form is still the tooltip.
 */
function conditionWhy(cond: { conditionId: string; sourceId?: string }): string {
  return conditionReminder(cond.conditionId, CONDITIONS_4E[cond.conditionId]?.effect ?? '', markPenaltyOfSource(state.value, cond.sourceId));
}

function dropCondition(c: Combatant, cond: TrackedCondition): void {
  snapshot(`removing ${cond.label} from ${c.name}`);
  state.value = removeCondition(state.value, c.id, cond.id);
}

/**
 * What each row's conditions add up to (RC's conditions list): the numbers the
 * row prints — attacks −2, grants CA, defenses −5, speed 2, half damage — so a
 * dazed and prone ogre reads as one line instead of two reminders to add up.
 */
const rowEffects = computed(() => {
  const out: Record<string, { e: ConditionEffects; chips: EffectChip[] }> = {};
  for (const c of state.value.combatants) {
    const e = conditionEffects(c, id => markPenaltyOfSource(state.value, id));
    out[c.id] = { e, chips: effectChips(e) };
  }
  return out;
});

/** The four defenses as the row prints them — already moved by unconscious, second wind and the rest. */
function defenseList(c: Combatant): Array<{ label: string; value: string; delta: number; title: string }> {
  const e = rowEffects.value[c.id]?.e;
  const delta = e?.defenses ?? 0;
  const why = e?.why.defenses.join(', ') ?? '';
  const pairs: Array<[string, number | null]> = [['AC', c.ac], ['Fort', c.fortitude], ['Ref', c.reflex], ['Will', c.will]];
  return pairs.map(([label, base]) => {
    const shown = e ? effectiveDefense(base, e) : base;
    return {
      label,
      value: shown == null ? '—' : String(shown),
      delta,
      title: delta && base != null ? `${base} ${delta > 0 ? '+' : '−'} ${Math.abs(delta)} (${why})` : '',
    };
  });
}
function conditionColor(cond: { conditionId: string }): string {
  return CONDITIONS_4E[cond.conditionId]?.color ?? '#6a6a78';
}
function sourceName(id: string): string {
  return state.value.combatants.find(c => c.id === id)?.name ?? '';
}
/** "Save ends", or "End of Riardon's next turn" when a source is named. */
function durationText(cond: { duration: DurationKind; sourceId: string }): string {
  const who = sourceName(cond.sourceId);
  if (!who) return DURATION_LABELS[cond.duration];
  if (cond.duration === 'endOfSourceNextTurn') return `End of ${who}'s next turn`;
  if (cond.duration === 'startOfSourceNextTurn') return `Start of ${who}'s next turn`;
  return DURATION_LABELS[cond.duration];
}

// ──────────────────────────── adding combatants ────────────────────────────

const addTab = ref<'monster' | 'pc' | 'blank'>('monster');

const monsterQuery = ref('');
/**
 * The WHOLE parsed statblock, not the six numbers the row shows: the powers
 * come with it, which is what the row's statblock panel and the recharge
 * buttons are read from. It is the same `Monster` the Encounter Builder and
 * the VTT use, straight off the compendium parser.
 */
const monsterResults = ref<Monster[]>([]);
const monsterSearching = ref(false);

/** The Encounter Builder's own compendium path, lazily loaded exactly as it does. */
async function searchMonsters(): Promise<void> {
  const q = monsterQuery.value.trim();
  if (!q || monsterSearching.value) return;
  monsterSearching.value = true;
  try {
    const { searchCompendiumMonsters } = await import('../utils/compendiumMonster.js');
    monsterResults.value = await searchCompendiumMonsters(q, 20);
    if (monsterResults.value.length === 0) toast.info('No monsters matched that.');
  } catch {
    toast.error('The compendium did not answer — try again, or add a blank row.');
  } finally {
    monsterSearching.value = false;
  }
}

/** Display helpers: an override beats the calculated number, as everywhere. */
function mHp(m: Monster): number { return m.hpOverride ?? m.hp; }
function mAc(m: Monster): number { return m.acOverride ?? m.ac; }
function mRole(m: Monster): string { return [m.groupRole, m.role].filter(Boolean).join(' '); }

const monsterQty = ref(1);

function addMonster(m: Monster): void {
  const qty = Math.max(1, Math.min(20, Math.floor(monsterQty.value) || 1));
  const rows: Combatant[] = [];
  for (let i = 0; i < qty; i++) {
    // One shared path for every monster add — the compendium search, the
    // draft and the saved encounter — so minions get their 1 HP and recharge
    // powers get their buttons whichever door the monster came in by.
    rows.push(combatantFromStatblock(m, i, qty, { id: makeId() }));
  }
  if (m.entryUuid) statBlocks.value = { ...statBlocks.value, [m.entryUuid]: m };
  snapshot(`adding ${m.name}`);
  state.value = { ...state.value, combatants: [...state.value.combatants, ...rows] };
  toast.success(`Added ${qty > 1 ? `${qty} × ` : ''}${m.name}.`);
}

// ─────────────────────── the statblock on the row ───────────────────────

/** Parsed statblocks by compendium entry id — one fetch per monster kind. */
const statBlocks = ref<Record<string, Monster>>({});
const blockOpen = ref<string | null>(null);

/** 0.8.361 (Discord): the stat block's numbers roll here, and a line takes any dice by hand — a tracker
 *  at a physical table needs no VTT session for its monsters' rolls. The last results stay on screen, newest first;
 *  nothing is saved or sent anywhere. */
interface TrackerRoll { id: number; label: string; expr: string; total: number; dice: number[]; crit: boolean; fumble: boolean }
const trackerRolls = ref<TrackerRoll[]>([]);
const freeRollExpr = ref('');
const freeRollError = ref('');
let trackerRollSeq = 0;
function trackerRoll(label: string, expr: string): boolean {
  const clean = expr.replace(/\s+/g, '');
  if (!/^[+-]?(?:\d*d\d+|\d+)(?:[+-](?:\d*d\d+|\d+))*$/i.test(clean)) return false;
  const r = parseDiceExpression(clean);
  trackerRolls.value = [{ id: ++trackerRollSeq, label, expr: clean, total: r.total, dice: [...r.results], crit: r.isCritical, fumble: r.isFumble }, ...trackerRolls.value].slice(0, 8);
  return true;
}
function rollFree(): void {
  const expr = freeRollExpr.value.trim();
  if (!expr) return;
  freeRollError.value = trackerRoll('Roll', expr) ? '' : 'Dice look like 1d20+7 or 2d6+3.';
}
const blockLoading = ref<string | null>(null);
const blockFailed = ref<Record<string, boolean>>({});

/**
 * Open the row's statblock. It is the same `MonsterStatBlock` component the
 * Monster Builder's review step and the VTT's monster panel render, fed by
 * the same compendium loader — the tracker does not re-parse or re-style
 * anything, so a fix to the parser reaches all three.
 */
async function toggleStatBlock(c: Combatant): Promise<void> {
  if (blockOpen.value === c.id) { blockOpen.value = null; return; }
  blockOpen.value = c.id;
  // A row's own block (homebrew, a custom row's stand-in) is already here.
  if (!c.entryId && c.blockId) return;
  if (!c.entryId || statBlocks.value[c.entryId] || blockLoading.value) return;
  blockLoading.value = c.id;
  try {
    const { loadCompendiumMonster } = await import('../utils/compendiumMonster.js');
    const m = await loadCompendiumMonster(c.entryId);
    if (m) statBlocks.value = { ...statBlocks.value, [c.entryId]: m };
    else blockFailed.value = { ...blockFailed.value, [c.entryId]: true };
  } catch {
    blockFailed.value = { ...blockFailed.value, [c.entryId]: true };
  } finally {
    blockLoading.value = null;
  }
}

function blockFor(c: Combatant): Monster | null {
  const fromCompendium = c.entryId ? statBlocks.value[c.entryId] ?? null : null;
  const block = fromCompendium ?? (c.blockId ? localBlocks.value[c.blockId] ?? null : null);
  // 0.8.361: a row moved off its printed level shows its block at that level (attack, defenses, hit points, damage).
  return block && c.levelAdjust ? scaleMonster(block, c.levelAdjust) : block;
}

/** 0.8.361 (Discord): one level up or down for a monster's row — the DMG's procedure, within five levels
 *  of the printed one. The row's defenses and hit points move now; the block it opens is scaled to match. */
function canStepLevel(c: Combatant, step: number): boolean {
  if (c.kind !== 'monster' || c.level == null) return false;
  const printed = c.level - (c.levelAdjust ?? 0);
  return clampLevelAdjust(printed, (c.levelAdjust ?? 0) + step) === (c.levelAdjust ?? 0) + step;
}
function stepLevel(c: Combatant, step: number): void {
  if (!canStepLevel(c, step)) return;
  snapshot(`${step > 0 ? 'raising' : 'lowering'} ${c.name}'s level`);
  patch(c, { ...rowLevelStep(c, step), levelAdjust: (c.levelAdjust ?? 0) + step });
}

/** A row has a statblock to open: a compendium entry, or its own stored block. */
function hasStatBlock(c: Combatant): boolean {
  return !!c.entryId || !!c.blockId;
}

/** "It just used that" — the power goes spent and asks for a die next turn. */
function markRecharge(c: Combatant, powerId: string, spent: boolean): void {
  snapshot(`a recharge power on ${c.name}`);
  state.value = setRechargeSpent(state.value, c.id, powerId, spent);
}

const pcName = ref('');
const pcHp = ref('');
const pcBonus = ref('');

function addPc(): void {
  const name = pcName.value.trim();
  if (!name) { toast.info('Give the character a name.'); return; }
  const hp = parseInt(pcHp.value, 10);
  const bonus = parseInt(pcBonus.value, 10);
  pushRow(makeCombatant({
    name, kind: 'pc',
    hp: Number.isFinite(hp) ? hp : 0,
    maxHp: Number.isFinite(hp) ? hp : 0,
    initiativeBonus: Number.isFinite(bonus) ? bonus : 0,
  }));
  pcName.value = ''; pcHp.value = ''; pcBonus.value = '';
}

function addBlank(): void {
  pushRow(makeCombatant({ name: 'New combatant', kind: 'other' }));
}

function pushRow(c: Combatant): void {
  snapshot(`adding ${c.name}`);
  state.value = { ...state.value, combatants: [...state.value.combatants, c] };
}

function removeRow(c: Combatant): void {
  snapshot(`removing ${c.name}`);
  state.value = {
    ...state.value,
    combatants: state.value.combatants.filter(x => x.id !== c.id),
    activeId: state.value.activeId === c.id ? null : state.value.activeId,
  };
}

// ── Your own characters (only worth offering when signed in) ──

interface PcOption {
  id: string; name: string; level: number; maxHp: number; initiative: number;
  surges: number; surgeValue: number;
  ac: number | null; fortitude: number | null; reflex: number | null; will: number | null;
  /** 0.8.353 (B-RULES4): the saved stamp is from an older version — worked out again when the row is added. */
  outdated?: boolean;
}
/** 0.8.353 (B-RULES4): the docs behind the list, for the re-derivation on add. */
const myCharDocs = new Map<string, { id: string; ownerUid?: string | null; payload?: unknown; cachedStats?: unknown }>();
const addingChar = ref<string | null>(null);
const myChars = ref<PcOption[]>([]);
const charsLoading = ref(false);
const charsTried = ref(false);

/**
 * Character docs carry a `cachedStats` snapshot (maxHp, initiative, defenses)
 * stamped at save time, so this is one Firestore list read — no engine run, no
 * payload parsing. Characters saved before that snapshot existed simply come
 * across with 0 HP for the DM to type over.
 */
async function loadMyCharacters(): Promise<void> {
  if (charsLoading.value) return;
  charsLoading.value = true;
  charsTried.value = true;
  try {
    const { useCloudSave } = await import('../composables/useCloudSave.js');
    const chars = await useCloudSave().listCloudCharacters();
    const { trackerNumbersFromStamp } = await import('../utils/stampAdvisory.js');
    const { stampIsOutdated } = await import('../utils/stampVersion.js');
    myCharDocs.clear();
    for (const c of chars) myCharDocs.set(c.id, c as unknown as { id: string; ownerUid?: string | null; payload?: unknown; cachedStats?: unknown });
    myChars.value = chars.map(c => ({
      id: c.id,
      name: c.name,
      level: c.level,
      ...trackerNumbersFromStamp(c.cachedStats),
      outdated: stampIsOutdated(c.cachedStats),
    }));
    if (myChars.value.length === 0) toast.info('No saved characters on this account.');
  } catch {
    toast.error('Could not read your characters — add them by name instead.');
  } finally {
    charsLoading.value = false;
  }
}

/**
 * A character off their own sheet arrives with the day in hand: surges, what
 * a surge heals, and the one action point everybody starts a day with. All
 * four boxes stay editable, because the row is where the fight happens and
 * the sheet was stamped whenever it was last saved.
 */
async function addMyCharacter(row: PcOption): Promise<void> {
  if (addingChar.value) return;
  let p = row;
  // 0.8.353 (B-RULES4, owed from B-RULES3 item 4): a stamp an older version derived is worked out again (the delve's
  // headless derivation, bounded 8 s) and written back — the tracker lists only your own characters — so the row
  // starts on today's numbers. On a timeout or a failed derivation the saved numbers are used, as before.
  if (row.outdated) {
    addingChar.value = row.id;
    try {
      const { refreshedStampFor } = await import('../utils/refreshStamp.js');
      const { trackerNumbersFromStamp } = await import('../utils/stampAdvisory.js');
      const fresh = await refreshedStampFor(myCharDocs.get(row.id), auth.currentUser?.uid ?? null, { timeoutMs: 8000 });
      if (fresh) {
        p = { ...row, ...trackerNumbersFromStamp(fresh as Parameters<typeof trackerNumbersFromStamp>[0]), outdated: false };
        myChars.value = myChars.value.map(c => (c.id === row.id ? p : c));
      }
    } catch { /* keep the saved numbers */ } finally { addingChar.value = null; }
  }
  const added = makeCombatant({
    name: p.name, kind: 'pc', level: p.level,
    hp: p.maxHp, maxHp: p.maxHp, initiativeBonus: p.initiative,
    surges: p.surges, surgesPerDay: p.surges, surgeValue: p.surgeValue,
    actionPoints: 1,
    ac: p.ac, fortitude: p.fortitude, reflex: p.reflex, will: p.will,
  });
  pushRow(added);
  void readMarkPenalty(added.id, myCharDocs.get(p.id)?.payload, p.level);
  toast.success(p.surges
    ? `Added ${p.name} — ${p.surges} surges at ${p.surgeValue || Math.floor(p.maxHp / 4)} each.`
    : `Added ${p.name}. Their sheet had no saved surges, so type them on the row.`);
}

/**
 * 0.8.367 (lane C): the penalty a creature this character marks takes (Mark of Warding: -3), read from the saved build's
 * features by the campaign table's own reader (proving/heroSetup `loadHeroSources` + utils/markPenalty), in the
 * background. Until it lands, or if it cannot be read, the row's marks print the printed -2.
 */
async function readMarkPenalty(rowId: string, payload: unknown, level: number): Promise<void> {
  if (!payload) return;
  try {
    const [{ loadHeroSources }, { markPenaltyFromSources }] = await Promise.all([import('../proving/heroSetup.js'), import('../utils/markPenalty.js')]);
    const src = await loadHeroSources(payload as Parameters<typeof loadHeroSources>[0], level || 1);
    const n = markPenaltyFromSources((src.features ?? []) as Parameters<typeof markPenaltyFromSources>[0], level || 1);
    const row = state.value.combatants.find(x => x.id === rowId);
    if (row && n !== PRINTED_MARK_PENALTY) patch(row, { markPenalty: n });
  } catch { /* unreadable: the printed -2 */ }
}

// ── Importing the Encounter Builder's working draft ──

const draft = ref<EncounterDraft | null>(null);
const importing = ref(false);

/**
 * The Encounter Builder autosaves its working encounter to localStorage on
 * every edit, so this needs no sign-in. Encounters SAVED to the cloud live in
 * Firestore and are not offered here.
 */
function refreshDraftAvailability(): void {
  try {
    const raw = localStorage.getItem(ENCOUNTER_DRAFT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    draft.value = parsed ? readEncounterDraft(parsed) : null;
    draftBriefing = draft.value ? briefingFrom(draft.value.name, parsed) : null;
  } catch {
    draft.value = null;
    draftBriefing = null;
  }
}

// ── lane V (Discord): the imported encounter's own notes ──
// Tactics, terrain and features, and the free note the Encounter Builder saves with an encounter
// (utils/encounterNotes.ts), shown above the list after an import. Kept in a slot of their own, beside the
// tracker's — never inside the undo history — and cleared by New encounter and End encounter.
const BRIEFING_KEY = 'heroic4e_encounter_briefing_v1';
const briefing = ref<EncounterBriefing | null>(null);
const briefingOpen = ref(true);
let draftBriefing: EncounterBriefing | null = null;
function setBriefing(b: EncounterBriefing | null): void {
  briefing.value = b;
  briefingOpen.value = true;
  try {
    if (b) localStorage.setItem(BRIEFING_KEY, JSON.stringify(b));
    else localStorage.removeItem(BRIEFING_KEY);
  } catch { /* private mode — the notes still show this visit */ }
}
onMounted(() => {
  try { briefing.value = hydrateBriefing(JSON.parse(localStorage.getItem(BRIEFING_KEY) ?? 'null')); } catch { briefing.value = null; }
});

async function importDraft(): Promise<void> {
  const d = draft.value;
  if (!d || importing.value) return;
  importing.value = true;
  try {
    const { loadCompendiumMonster } = await import('../utils/compendiumMonster.js');
    const rows: Combatant[] = [];
    let missing = 0;
    for (const row of d.rows) {
      // Ally rows are companions fighting with the party; they still belong on
      // the initiative list, just not as things to kill.
      let full = row.entryId ? await loadCompendiumMonster(row.entryId) : null;
      if (!full && row.entryId) missing += 1;
      // No compendium entry to fetch: a homebrew row carries its own block, and a
      // custom row gets the same stand-in the VTT fights with — the saved-encounter
      // resolver, which reads `monsterData` first and generates from level and role
      // last. These rows used to arrive with no hit points and no powers at all.
      let blockId = '';
      if (!full && !row.entryId) {
        const { resolveEncounterRoster } = await import('../utils/resolveEncounterRoster.js');
        type Row = import('../utils/resolveEncounterRoster.js').SavedRosterRow;
        const one: Row = {
          name: row.name, level: row.level ?? 1, qty: 1,
          ...(row.groupRole ? { groupRole: row.groupRole as Row['groupRole'] } : {}),
          ...(row.combatRole ? { role: row.combatRole } : {}),
          ...(row.monsterData ? { monsterData: row.monsterData } : {}),
        };
        full = (await resolveEncounterRoster([one], []))[0]?.monster ?? null;
        if (full && !full.entryUuid) blockId = rememberBlock(full);
      }
      if (full?.entryUuid) statBlocks.value = { ...statBlocks.value, [full.entryUuid]: full };
      const names = expandDraftRow(row);
      names.forEach((name, i) => {
        rows.push(full
          ? combatantFromStatblock(full, i, names.length, {
            name,
            ...(row.ally ? { kind: 'other' as const } : {}),
            level: row.level,
            role: row.role || mRole(full),
            entryId: row.entryId || full.entryUuid || '',
            blockId,
          })
          : makeCombatant({
            name,
            kind: row.ally ? 'other' : 'monster',
            level: row.level,
            role: row.role,
            minion: row.role.toLowerCase().includes('minion'),
            entryId: row.entryId,
          }));
      });
    }
    snapshot(`importing "${d.name}"`);
    state.value = { ...state.value, combatants: [...state.value.combatants, ...rows] };
    saveLocalBlocks();
    if (draftBriefing) setBriefing(draftBriefing);
    toast.success(missing
      ? `Imported ${rows.length} from "${d.name}" — ${missing} statblock${missing === 1 ? '' : 's'} would not load, so those rows have no HP yet.`
      : `Imported ${rows.length} from "${d.name}".`);
  } catch {
    toast.error('Could not read that encounter.');
  } finally {
    importing.value = false;
  }
}

// ── Encounters saved to the cloud (signed in) ──

/**
 * The Encounter Builder saves finished encounters as prep documents
 * (`encounters` in Firestore, owner-only, `payload.roster` holding the rows).
 * The VTT's encounter panel and the scene planner both load them through
 * `resolveEncounterRoster`, which resolves a row to a homebrew block, then a
 * compendium entry, then a generated stand-in — so the tracker asks the same
 * resolver and gets the same monsters the table would have fought.
 */
const cloudEncounters = ref<Array<{ id: string; name: string; rows: unknown[]; briefing?: EncounterBriefing | null }>>([]);
const cloudLoading = ref(false);
const cloudTried = ref(false);
const cloudImportingId = ref<string | null>(null);

async function loadCloudEncounters(): Promise<void> {
  if (cloudLoading.value) return;
  cloudLoading.value = true;
  cloudTried.value = true;
  try {
    const { listPrepDocs, useFirebaseAuth } = await import('../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) { toast.info('Sign in to see your saved encounters.'); return; }
    const docs = await listPrepDocs(uid, 'encounter');
    cloudEncounters.value = docs.map(d => ({
      id: d.id,
      name: d.name,
      rows: Array.isArray(d.payload?.roster) ? (d.payload.roster as unknown[]) : [],
      briefing: briefingFrom(d.name, d.payload),
    }));
    if (cloudEncounters.value.length === 0) toast.info('No saved encounters on this account yet.');
  } catch {
    toast.error('Could not read your saved encounters.');
  } finally {
    cloudLoading.value = false;
  }
}

async function importCloudEncounter(enc: { id: string; name: string; rows: unknown[]; briefing?: EncounterBriefing | null }): Promise<void> {
  if (cloudImportingId.value) return;
  if (enc.rows.length === 0) { toast.info(`"${enc.name}" has no monsters in it.`); return; }
  cloudImportingId.value = enc.id;
  try {
    const { resolveEncounterRoster } = await import('../utils/resolveEncounterRoster.js');
    type Row = import('../utils/resolveEncounterRoster.js').SavedRosterRow;
    const resolved = await resolveEncounterRoster(enc.rows as Row[], []);
    const rows: Combatant[] = [];
    for (const r of resolved) {
      const count = Math.max(1, Math.min(40, r.count));
      if (r.monster.entryUuid) statBlocks.value = { ...statBlocks.value, [r.monster.entryUuid]: r.monster };
      // No compendium entry behind it (a Monster Builder monster, a custom row's
      // stand-in): the row carries the block it was resolved to, powers and all.
      // It used to arrive with no statblock to open, so its powers were nowhere.
      const blockId = r.monster.entryUuid ? '' : rememberBlock(r.monster);
      for (let i = 0; i < count; i++) {
        rows.push(combatantFromStatblock(r.monster, i, count, {
          id: makeId(),
          ...(r.ally ? { kind: 'other' as const } : {}),
          blockId,
        }));
      }
    }
    snapshot(`importing "${enc.name}"`);
    state.value = { ...state.value, combatants: [...state.value.combatants, ...rows] };
    saveLocalBlocks();
    if (enc.briefing) setBriefing(enc.briefing);
    toast.success(`Imported ${rows.length} row${rows.length === 1 ? '' : 's'} from "${enc.name}".`);
  } catch {
    toast.error('Could not import that encounter.');
  } finally {
    cloudImportingId.value = null;
  }
}

// ──────────────────────────── encounter lifecycle ────────────────────────────

async function onNewEncounter(): Promise<void> {
  if (state.value.combatants.length && !(await confirmDialog({
    title: 'New encounter',
    message: 'This clears the whole list, the party included. Undo can put it back until the tab is closed.',
  }))) return;
  snapshot('clearing the list');
  state.value = newEncounter();
  clearPrompts();
  setBriefing(null);
}

async function onEndEncounter(): Promise<void> {
  const monsters = state.value.combatants.filter(c => c.kind !== 'pc').length;
  if (!(await confirmDialog({
    title: 'End encounter',
    message: `The party stays on the list with its current hit points. ${monsters} other row${monsters === 1 ? '' : 's'}, every condition, every initiative and all temporary hit points go.`,
  }))) return;
  snapshot('ending the encounter');
  state.value = endEncounter(state.value);
  clearPrompts();
  setBriefing(null);
  toast.success('Encounter ended — the party is still here, second winds are back.');
}

const pcCount = computed(() => state.value.combatants.filter(c => c.kind === 'pc').length);

// ────────────────────────── sharing and printing ──────────────────────────

/** Shown when the clipboard is refused — the DM selects and copies by hand. */
const shareText = ref('');

/**
 * The order as text for a group chat. Monsters give away bloodied and
 * nothing else: a party reading exact monster hit points out of Discord has
 * stopped playing the fight. Characters show their own numbers.
 */
function buildShareText(): string {
  return encounterAsText(state.value, cond => {
    const why = conditionWhy(cond);
    return `${cond.label} (${durationText(cond)}${why ? `, ${why}` : ''})`;
  });
}

async function copyAsText(): Promise<void> {
  const text = buildShareText();
  // `writeText` does not reject when the permission prompt is never answered
  // or the document has no activation — it stays pending forever, and the
  // button would sit there with no result and no fallback. 0.8.351: utils/clipboard races it and falls back to
  // execCommand; this page keeps its own failure UI (the text box), so no failure toast.
  const ok = await copyToClipboard(text, { failure: null });
  if (ok) {
    shareText.value = '';
    toast.success('The order is on your clipboard.');
  } else {
    shareText.value = text;
    toast.info('This browser would not take the clipboard — copy it out of the box.');
  }
}

function printSheet(): void {
  window.print();
}
</script>

<template>
  <div class="etr">
    <header class="etr-head">
      <div class="etr-title">
        <h1>Encounter Tracker</h1>
        <p class="etr-sub">
          Initiative, hit points and conditions for a table that already has a map on it.
          Everything stays in this browser — no session, no sign-in, nothing sent anywhere.
        </p>
      </div>
      <div class="etr-round" :class="{ 'etr-round--live': state.started }">
        <span class="etr-round-label">Round</span>
        <span class="etr-round-num">{{ state.started ? state.round : '—' }}</span>
        <span v-if="active" class="etr-round-active">{{ active.name }}</span>
      </div>
    </header>

    <!-- Turn controls. Sticky so they stay under the DM's thumb on a phone. -->
    <div class="etr-bar">
      <button class="etr-btn" :disabled="!state.started && !history.length" @click="onPrev">‹ Previous</button>
      <button class="etr-btn etr-btn--primary" @click="onNext">
        {{ state.started ? 'Next turn ›' : 'Start encounter' }}
      </button>
      <button
        class="etr-btn" :disabled="!history.length"
        :title="history.length ? `Undo ${history[history.length - 1].label}` : 'Nothing to undo'"
        @click="onUndo"
      >↶ Undo</button>
      <button class="etr-btn" @click="rollAllMonsters">Roll monster init</button>
      <span class="etr-bar-gap"></span>
      <button class="etr-btn etr-btn--quiet" :disabled="!order.length" @click="copyAsText">Copy as text</button>
      <button class="etr-btn etr-btn--quiet" :disabled="!order.length" @click="printSheet">Print</button>
      <button class="etr-btn etr-btn--quiet" :disabled="!state.combatants.length" @click="onEndEncounter">End encounter</button>
      <button class="etr-btn etr-btn--quiet" :disabled="!state.combatants.length" @click="onNewEncounter">New</button>
    </div>

    <!-- Clipboard refused: the text, to select by hand -->
    <div v-if="shareText" class="etr-share">
      <textarea class="etr-share-box" readonly rows="6" :value="shareText"></textarea>
      <button class="etr-btn etr-btn--sm" @click="shareText = ''">Close</button>
    </div>

    <!-- What just happened, and what the DM still owes -->
    <section v-if="pending.length || expired.length || notices.length" class="etr-prompts">
      <div class="etr-prompts-head">
        <h2>This turn</h2>
        <button class="etr-x" title="Dismiss" @click="clearPrompts">✕</button>
      </div>
      <p v-for="p in expired" :key="'e' + p.condition.id" class="etr-prompt etr-prompt--gone">
        <strong>{{ p.combatantName }}</strong>: {{ p.condition.label }} ended.
      </p>
      <!-- What the creature now acting may still do, from its conditions -->
      <p v-for="n in notices" :key="'n' + n.combatantId" class="etr-prompt etr-prompt--notice" data-testid="etr-notice">
        <strong>{{ n.combatantName }}</strong> — {{ n.text }}
      </p>
      <div v-for="p in pending" :key="promptKey(p)" class="etr-prompt">
        <template v-if="p.kind === 'death'">
          <span>
            <strong>{{ p.combatantName }}</strong> is dying — death saving throw.
            <em v-if="deathResults[promptKey(p)]" class="etr-save-result">{{ deathResults[promptKey(p)].text }}</em>
          </span>
          <span class="etr-prompt-acts">
            <button v-if="!deathResults[promptKey(p)]" class="etr-btn etr-btn--sm etr-btn--primary" @click="rollForDeath(p)">
              Roll death save
            </button>
            <template v-else-if="deathResults[promptKey(p)].result === 'surge'">
              <input
                v-model="surgeHp[p.combatantId]" class="etr-input etr-input--tiny"
                type="number" inputmode="numeric" placeholder="HP"
                @keydown.enter="spendSurgeByHand(p)"
              />
              <button class="etr-btn etr-btn--sm etr-btn--heal" @click="spendSurgeByHand(p)">Spend a surge</button>
              <button class="etr-btn etr-btn--sm" @click="dismiss(p)">No surge</button>
            </template>
            <button v-else class="etr-btn etr-btn--sm" @click="dismiss(p)">Done</button>
          </span>
        </template>
        <template v-else-if="p.kind === 'recharge'">
          <span>
            <strong>{{ p.combatantName }}</strong>: {{ p.power.name }} is spent — recharge {{ p.power.value }}+.
            <em v-if="rechargeResults[promptKey(p)]" class="etr-save-result">{{ rechargeResults[promptKey(p)] }}</em>
          </span>
          <span class="etr-prompt-acts">
            <button v-if="!rechargeResults[promptKey(p)]" class="etr-btn etr-btn--sm etr-btn--primary" @click="rollForRecharge(p)">
              Roll d6
            </button>
            <button class="etr-btn etr-btn--sm" @click="dismiss(p)">
              {{ rechargeResults[promptKey(p)] ? 'Done' : 'Rolled it myself' }}
            </button>
          </span>
        </template>
        <template v-else-if="p.kind === 'ongoing'">
          <span>
            <strong>{{ p.combatantName }}</strong> takes ongoing
            {{ p.condition.ongoing }}{{ p.condition.ongoingType ? ' ' + p.condition.ongoingType : '' }} damage.
          </span>
          <span class="etr-prompt-acts">
            <button class="etr-btn etr-btn--sm etr-btn--primary" @click="applyOngoing(p)">Apply {{ p.condition.ongoing }}</button>
            <button class="etr-btn etr-btn--sm" @click="dismiss(p)">Skip</button>
          </span>
        </template>
        <template v-else>
          <span>
            <strong>{{ p.combatantName }}</strong> saves against {{ p.condition.label }}.
            <em v-if="saveResults[promptKey(p)]" class="etr-save-result">{{ saveResults[promptKey(p)] }}</em>
          </span>
          <span class="etr-prompt-acts">
            <button v-if="!saveResults[promptKey(p)]" class="etr-btn etr-btn--sm etr-btn--primary" @click="rollForSave(p)">
              Roll save<template v-if="p.condition.saveMod"> {{ p.condition.saveMod > 0 ? '+' : '' }}{{ p.condition.saveMod }}</template>
            </button>
            <button class="etr-btn etr-btn--sm" @click="dismiss(p)">
              {{ saveResults[promptKey(p)] ? 'Done' : 'Rolled it myself' }}
            </button>
          </span>
        </template>
      </div>
    </section>

    <!-- ───────────────────────────── add panel ───────────────────────────── -->
    <section class="etr-add">
      <div class="etr-tabs" role="tablist">
        <button class="etr-tab" :class="{ active: addTab === 'monster' }" role="tab" @click="addTab = 'monster'">Monsters</button>
        <button class="etr-tab" :class="{ active: addTab === 'pc' }" role="tab" @click="addTab = 'pc'">Characters</button>
        <button class="etr-tab" :class="{ active: addTab === 'blank' }" role="tab" @click="addTab = 'blank'">Blank row</button>
      </div>

      <div v-if="addTab === 'monster'" class="etr-tabbody">
        <div class="etr-searchrow">
          <input
            v-model="monsterQuery" class="etr-input etr-input--grow" type="search"
            placeholder="Search the compendium — kobold, ogre, wraith…"
            @keydown.enter="searchMonsters"
          />
          <label class="etr-qty">
            ×<input v-model.number="monsterQty" class="etr-input etr-input--tiny" type="number" min="1" max="20" />
          </label>
          <button class="etr-btn etr-btn--primary" :disabled="monsterSearching" @click="searchMonsters">
            {{ monsterSearching ? 'Searching…' : 'Search' }}
          </button>
        </div>
        <ul v-if="monsterResults.length" class="etr-results">
          <li v-for="m in monsterResults" :key="m.entryUuid || m.name" class="etr-result">
            <button class="etr-result-btn" @click="addMonster(m)">
              <span class="etr-result-name">{{ m.name }}</span>
              <span class="etr-result-meta">Level {{ m.level }} {{ mRole(m) }}</span>
              <span class="etr-result-stats">
                {{ m.groupRole === 'minion' ? '1 HP (minion)' : mHp(m) + ' HP' }} ·
                AC {{ mAc(m) }} · Fort {{ m.fortOverride ?? m.fortitude }} · Ref {{ m.refOverride ?? m.reflex }} ·
                Will {{ m.willOverride ?? m.will }} · init +{{ m.initiativeOverride ?? m.initiative }}
              </span>
            </button>
          </li>
        </ul>

        <div v-if="draft" class="etr-import">
          <span>Encounter Builder has a working encounter: <strong>{{ draft.name }}</strong> ({{ draft.rows.length }} row{{ draft.rows.length === 1 ? '' : 's' }}).</span>
          <button class="etr-btn etr-btn--sm" :disabled="importing" @click="importDraft">
            {{ importing ? 'Importing…' : 'Import its monsters' }}
          </button>
        </div>

        <!-- Encounters saved to the cloud, for a DM who is signed in -->
        <div v-if="auth.isSignedIn" class="etr-import">
          <button v-if="!cloudTried" class="etr-btn etr-btn--sm" :disabled="cloudLoading" @click="loadCloudEncounters">
            {{ cloudLoading ? 'Loading…' : 'Import from my encounters' }}
          </button>
          <template v-else>
            <span v-if="!cloudEncounters.length">No saved encounters on this account — build one in the Encounter Builder and save it.</span>
            <ul v-else class="etr-results etr-results--flush">
              <li v-for="enc in cloudEncounters" :key="enc.id" class="etr-result">
                <button class="etr-result-btn" :disabled="!!cloudImportingId" @click="importCloudEncounter(enc)">
                  <span class="etr-result-name">{{ enc.name }}</span>
                  <span class="etr-result-meta">{{ enc.rows.length }} row{{ enc.rows.length === 1 ? '' : 's' }}</span>
                  <span class="etr-result-stats">
                    {{ cloudImportingId === enc.id ? 'Importing…' : 'Adds its monsters, in their counts, with their statblocks' }}
                  </span>
                </button>
              </li>
            </ul>
          </template>
        </div>
      </div>

      <div v-else-if="addTab === 'pc'" class="etr-tabbody">
        <div class="etr-searchrow">
          <input v-model="pcName" class="etr-input etr-input--grow" placeholder="Character name" @keydown.enter="addPc" />
          <input v-model="pcHp" class="etr-input etr-input--sm" type="number" inputmode="numeric" placeholder="Max HP" @keydown.enter="addPc" />
          <input v-model="pcBonus" class="etr-input etr-input--sm" type="number" inputmode="numeric" placeholder="Init +" @keydown.enter="addPc" />
          <button class="etr-btn etr-btn--primary" @click="addPc">Add</button>
        </div>
        <p class="etr-hint">Players call out their own initiative; type it on the row, or press the d20 to roll it for them.</p>

        <div v-if="auth.isSignedIn" class="etr-mychars">
          <button v-if="!charsTried" class="etr-btn etr-btn--sm" :disabled="charsLoading" @click="loadMyCharacters">
            {{ charsLoading ? 'Loading…' : 'Pull from my saved characters' }}
          </button>
          <ul v-else-if="myChars.length" class="etr-results">
            <li v-for="p in myChars" :key="p.id" class="etr-result">
              <button class="etr-result-btn" :disabled="addingChar === p.id" @click="addMyCharacter(p)">
                <span class="etr-result-name">{{ p.name }}</span>
                <span class="etr-result-meta">Level {{ p.level }}</span>
                <span class="etr-result-stats">
                  <template v-if="p.maxHp">
                    {{ p.maxHp }} HP · init +{{ p.initiative }}
                    <template v-if="p.surges"> · {{ p.surges }} surges at {{ p.surgeValue || Math.floor(p.maxHp / 4) }}</template>
                  </template>
                  <template v-else>No saved stats — type the HP on the row</template>
                  <template v-if="p.outdated"> · <span class="etr-outdated" title="Saved before the current rules — worked out again when you add it">{{ addingChar === p.id ? 'working out today’s numbers…' : '⟳ saved before the current rules' }}</span></template>
                </span>
              </button>
            </li>
          </ul>
        </div>
      </div>

      <div v-else class="etr-tabbody">
        <p class="etr-hint">An empty row for anything the compendium does not have — a homebrew monster, an NPC, a hazard that rolls initiative.</p>
        <button class="etr-btn etr-btn--primary" @click="addBlank">Add blank row</button>
      </div>
    </section>

    <!-- lane V: the imported encounter's own notes — tactics, terrain and features, the free note. -->
    <section v-if="briefing" class="etr-briefing" data-testid="tracker-briefing">
      <div class="etr-briefing-head">
        <button type="button" class="etr-briefing-toggle" :aria-expanded="briefingOpen" @click="briefingOpen = !briefingOpen">
          {{ briefingOpen ? '▾' : '▸' }} Encounter notes — {{ briefing.name }}
        </button>
        <button type="button" class="etr-btn etr-btn--quiet etr-btn--sm" title="Put the notes away" @click="setBriefing(null)">Close</button>
      </div>
      <dl v-if="briefingOpen" class="etr-briefing-body">
        <template v-for="s in briefingSections(briefing)" :key="s.label">
          <dt>{{ s.label }}</dt>
          <dd>{{ s.text }}</dd>
        </template>
      </dl>
    </section>

    <!-- ───────────────────────────── the list ───────────────────────────── -->
    <p v-if="!order.length" class="etr-empty">
      Nothing in the initiative order yet. Add the party, add the monsters, then press <strong>Start encounter</strong>.
    </p>

    <ul v-else ref="listEl" class="etr-list">
      <li
        v-for="(c, i) in order" :key="c.id"
        class="etr-row"
        :class="{
          'etr-row--active': c.id === state.activeId,
          'etr-row--bloodied': isBloodied(c),
          'etr-row--down': isDying(c) || isDead(c),
          'etr-row--dragging': dragId === c.id,
          'etr-row--dropbefore': dragId !== null && dragId !== c.id && dropIndex === i,
        }"
        draggable="true"
        @dragstart="dragId = c.id"
        @dragend="dragId = null"
        @dragover.prevent
        @drop.prevent="onDrop(c.id)"
      >
        <!-- initiative + order controls -->
        <div class="etr-init">
          <div class="etr-nudge">
            <!-- Pointer events, not HTML5 drag: a finger never fires dragstart -->
            <button
              class="etr-grip" title="Drag to reorder" aria-label="Drag to reorder"
              @pointerdown="onGripDown($event, c)"
              @pointermove="onGripMove"
              @pointerup="onGripUp"
              @pointercancel="onGripUp"
            >⠿</button>
            <button class="etr-nudge-btn" :disabled="i === 0" title="Move up (delay)" @click="nudge(c, -1)">▲</button>
            <button class="etr-nudge-btn" :disabled="i === order.length - 1" title="Move down (delay)" @click="nudge(c, 1)">▼</button>
          </div>
          <input
            class="etr-init-input" type="number" inputmode="numeric" placeholder="—"
            :value="c.initiative ?? ''"
            @input="onInitInput(c, ($event.target as HTMLInputElement).value)"
            @blur="endTyping"
          />
          <button class="etr-d20" :title="`Roll d20 + ${c.initiativeBonus}`" @click="rollOne(c)">d20</button>
          <label class="etr-bonus" title="Initiative modifier">
            +<input
              class="etr-bonus-input ns-reveal" type="number" inputmode="numeric"
              :value="c.initiativeBonus"
              @input="typeInto(c, 'initBonus', 'initiative bonus', { initiativeBonus: Number(($event.target as HTMLInputElement).value) || 0 })"
              @blur="endTyping"
            />
          </label>
        </div>

        <!-- name, defenses, HP -->
        <div class="etr-body">
          <div class="etr-nameline">
            <input
              class="etr-name" :value="c.name"
              @input="typeInto(c, 'name', 'name', { name: ($event.target as HTMLInputElement).value })"
              @blur="endTyping"
            />
            <span class="etr-kind" :class="'etr-kind--' + c.kind">{{ c.kind === 'pc' ? 'PC' : c.kind === 'monster' ? 'Monster' : 'Other' }}</span>
            <span v-if="c.level != null || c.role" class="etr-meta">
              <template v-if="c.level != null">Lv {{ c.level }}</template> {{ c.role }}
            </span>
            <span v-if="c.kind === 'monster' && c.level != null" class="etr-level" role="group" :aria-label="`${c.name}'s level`">
              <button type="button" class="etr-level-btn" :disabled="!canStepLevel(c, -1)" :aria-label="`Lower ${c.name} one level`" title="One level lower: attack and defenses −1, hit points by role, damage −1 per two levels (DMG p.174)" @click="stepLevel(c, -1)">−</button>
              <span v-if="c.levelAdjust" class="etr-level-note" :title="`Printed at level ${c.level - c.levelAdjust}; adjusted within ${LEVEL_ADJUST_MAX} levels`">{{ c.levelAdjust > 0 ? '+' : '−' }}{{ Math.abs(c.levelAdjust) }}</span>
              <button type="button" class="etr-level-btn" :disabled="!canStepLevel(c, 1)" :aria-label="`Raise ${c.name} one level`" title="One level higher: attack and defenses +1, hit points by role, damage +1 per two levels (DMG p.174)" @click="stepLevel(c, 1)">+</button>
            </span>
            <span v-if="isDead(c)" class="etr-badge etr-badge--dead">Dead</span>
            <span v-else-if="isDying(c)" class="etr-badge etr-badge--dying">Dying</span>
            <span v-else-if="isBloodied(c)" class="etr-badge etr-badge--bloodied">Bloodied</span>
            <span v-if="c.minion" class="etr-badge etr-badge--minion" title="One hit point, and a miss deals it no damage — including half damage on a miss">
              Minion · a miss never damages
            </span>
            <button v-if="hasStatBlock(c)" class="etr-blockbtn" @click="toggleStatBlock(c)">
              {{ blockOpen === c.id ? 'Hide stat block' : 'Stat block' }}
            </button>
            <button class="etr-remove" title="Remove from the encounter" @click="removeRow(c)">✕</button>
          </div>

          <!-- The defenses as they stand: unconscious, second wind and the rest already applied -->
          <div v-if="c.ac != null" class="etr-defenses">
            <span v-for="d in defenseList(c)" :key="d.label" :title="d.title">
              {{ d.label }} <b :class="{ 'etr-def--down': d.delta < 0, 'etr-def--up': d.delta > 0 }">{{ d.value }}</b>
            </span>
          </div>

          <!-- What the conditions add up to (RC's conditions list), as numbers -->
          <div v-if="rowEffects[c.id]?.chips.length" class="etr-fx" data-testid="etr-fx">
            <span
              v-for="chip in rowEffects[c.id].chips" :key="chip.key"
              class="etr-fx-chip" :class="'etr-fx-chip--' + chip.tone"
              :title="chip.why ? `From: ${chip.why}` : ''"
            >{{ chip.text }}</span>
          </div>

          <div class="etr-hp">
            <div class="etr-hpbar">
              <div class="etr-hpbar-fill" :style="{ width: hpPercent(c) + '%', background: hpColor(c) }"></div>
            </div>
            <div class="etr-hpnums">
              <input
                class="etr-hpcur ns-reveal" type="number" inputmode="numeric" :value="c.hp"
                @input="setHp(c, ($event.target as HTMLInputElement).value)"
                @blur="endTyping"
              />
              <span class="etr-hpsep">/</span>
              <input
                class="etr-hpmax ns-reveal" type="number" inputmode="numeric" :value="c.maxHp" title="Maximum hit points"
                @input="typeInto(c, 'maxHp', 'maximum hit points', { maxHp: Number(($event.target as HTMLInputElement).value) || 0 })"
                @blur="endTyping"
              />
              <span v-if="c.tempHp > 0" class="etr-temp">+{{ c.tempHp }} temp</span>
            </div>
            <div class="etr-hpacts">
              <input v-model="dmgInput[c.id]" class="etr-input etr-input--tiny" type="number" inputmode="numeric" placeholder="Dmg" @keydown.enter="doDamage(c)" />
              <button class="etr-btn etr-btn--sm etr-btn--dmg" @click="doDamage(c)">−HP</button>
              <button
                class="etr-btn etr-btn--sm etr-btn--dmg"
                :title="rowEffects[c.id]?.e.halfTaken ? 'Apply half the typed damage, rounded down — this creature takes half damage' : 'Apply half the typed damage, rounded down (a miss that deals half, a weakened attacker)'"
                @click="doDamage(c, true)"
              >−½</button>
              <input v-model="healInput[c.id]" class="etr-input etr-input--tiny" type="number" inputmode="numeric" placeholder="Heal" @keydown.enter="doHeal(c)" />
              <button class="etr-btn etr-btn--sm etr-btn--heal" @click="doHeal(c)">+HP</button>
              <input v-model="tempInput[c.id]" class="etr-input etr-input--tiny" type="number" inputmode="numeric" placeholder="Temp" @keydown.enter="doTemp(c)" />
              <button class="etr-btn etr-btn--sm" @click="doTemp(c)">Temp</button>
            </div>
          </div>

          <!-- a character's day: surges, second wind, action points -->
          <div v-if="c.kind === 'pc'" class="etr-res">
            <label class="etr-res-field" title="Healing surges left">
              <span>Surges</span>
              <input
                class="etr-res-input" type="number" inputmode="numeric" min="0" :value="c.surges"
                @input="setResource(c, 'surges', ($event.target as HTMLInputElement).value)" @blur="endTyping"
              />
              <em>of</em>
              <input
                class="etr-res-input" type="number" inputmode="numeric" min="0" :value="c.surgesPerDay" title="Surges per day"
                @input="setResource(c, 'surgesPerDay', ($event.target as HTMLInputElement).value)" @blur="endTyping"
              />
            </label>
            <label class="etr-res-field" :title="`What one surge heals — blank falls back to a quarter of maximum HP (${surgeValueOf(c)})`">
              <span>Value</span>
              <input
                class="etr-res-input" type="number" inputmode="numeric" min="0" :value="c.surgeValue"
                :placeholder="String(surgeValueOf(c))"
                @input="setResource(c, 'surgeValue', ($event.target as HTMLInputElement).value)" @blur="endTyping"
              />
            </label>
            <button
              class="etr-btn etr-btn--sm etr-btn--heal"
              :disabled="c.secondWindUsed || c.surges <= 0"
              :title="c.secondWindUsed ? 'Already used this encounter' : `Spend a surge, heal ${surgeValueOf(c)}, +2 to defenses until the start of their next turn`"
              @click="doSecondWind(c)"
            >{{ c.secondWindUsed ? 'Second wind used' : 'Second wind' }}</button>
            <button class="etr-btn etr-btn--sm" :disabled="c.surges <= 0" title="Spend a surge without the second wind" @click="doSpendSurge(c)">−Surge</button>
            <button class="etr-btn etr-btn--sm etr-btn--quiet" title="Put a surge back" @click="doRefundSurge(c)">+Surge</button>
            <label class="etr-res-field" title="Action points in hand">
              <span>AP</span>
              <input
                class="etr-res-input" type="number" inputmode="numeric" min="0" :value="c.actionPoints"
                @input="setResource(c, 'actionPoints', ($event.target as HTMLInputElement).value)" @blur="endTyping"
              />
            </label>
            <button class="etr-btn etr-btn--sm" :disabled="c.actionPoints <= 0" @click="doActionPoint(c)">Spend AP</button>
          </div>

          <!-- recharge powers, when the statblock has any -->
          <div v-if="c.recharge.length" class="etr-recharge">
            <span
              v-for="rp in c.recharge" :key="rp.powerId"
              class="etr-rchip" :class="{ 'etr-rchip--spent': rp.spent }"
              :title="rp.spent ? 'Spent — a d6 is asked for at the start of its turn' : 'Ready'"
            >
              <b>{{ rp.name }}</b>
              <em>recharge {{ rp.value }}+</em>
              <button class="etr-btn etr-btn--sm etr-btn--quiet" @click="markRecharge(c, rp.powerId, !rp.spent)">
                {{ rp.spent ? 'Mark ready' : 'Mark used' }}
              </button>
            </span>
          </div>

          <!-- the compendium statblock, same renderer as the monster pages -->
          <div v-if="blockOpen === c.id" class="etr-block">
            <p v-if="blockLoading === c.id" class="etr-hint">Reading the compendium…</p>
            <template v-else-if="blockFor(c)">
              <div class="etr-rolls" data-testid="etr-rolls">
                <form class="etr-rolls-free" @submit.prevent="rollFree">
                  <label class="etr-rolls-label" :for="`etr-free-${c.id}`">Dice</label>
                  <input :id="`etr-free-${c.id}`" v-model="freeRollExpr" class="etr-rolls-input" type="text" inputmode="text" autocomplete="off" placeholder="2d6+3" aria-describedby="etr-rolls-hint" />
                  <button type="submit" class="btn btn--sm">Roll</button>
                  <span id="etr-rolls-hint" class="etr-hint">{{ freeRollError || 'The gold numbers in the block roll too.' }}</span>
                </form>
                <ol v-if="trackerRolls.length" class="etr-rolls-list" aria-live="polite">
                  <li v-for="(r, i) in trackerRolls" :key="r.id" :class="{ 'etr-roll--latest': i === 0, 'etr-roll--crit': r.crit, 'etr-roll--fumble': r.fumble }">
                    <strong class="etr-roll-total">{{ r.total }}</strong>
                    <span class="etr-roll-label">{{ r.label }}</span>
                    <span class="etr-roll-detail">{{ r.expr }} · rolled {{ r.dice.join(', ') }}<template v-if="r.crit"> · natural 20</template><template v-else-if="r.fumble"> · natural 1</template></span>
                  </li>
                </ol>
              </div>
              <component :is="MonsterStatBlock" :monster="blockFor(c)!" compact rollable @roll="trackerRoll" />
            </template>
            <p v-else class="etr-hint">
              That statblock would not load. The row keeps its numbers; the powers are in the compendium entry.
            </p>
          </div>

          <!-- death saves, only once it matters -->
          <div v-if="c.kind === 'pc' && (isDying(c) || c.deathSaves.failures > 0)" class="etr-deaths">
            <span>Death saves</span>
            <span class="etr-deaths-pips">
              <i v-for="n in 3" :key="'f' + n" class="etr-pip" :class="{ 'etr-pip--fail': c.deathSaves.failures >= n }"></i>
            </span>
            <button v-if="isDying(c)" class="etr-btn etr-btn--sm" @click="deathSave(c)">Roll</button>
            <span v-else class="etr-deaths-note" title="Failed death saves count until a short or an extended rest (End encounter, or Reset)">until a rest</span>
            <button v-if="c.deathSaves.failures || c.deathSaves.successes" class="etr-btn etr-btn--sm etr-btn--quiet" @click="resetDeathSaves(c)">Reset</button>
            <label class="etr-deadbox">
              <input type="checkbox" :checked="c.dead" @change="setDead(c, ($event.target as HTMLInputElement).checked)" /> Dead
            </label>
          </div>

          <!-- conditions -->
          <div class="etr-conds">
            <span
              v-for="cond in c.conditions" :key="cond.id"
              class="etr-cond" :style="{ borderColor: conditionColor(cond) }" :title="conditionTitle(cond)"
            >
              <b class="etr-cond-label">{{ cond.label }}</b>
              <em class="etr-cond-dur">{{ durationText(cond) }}</em>
              <span v-if="conditionWhy(cond)" class="etr-cond-why">{{ conditionWhy(cond) }}</span>
              <span v-if="cond.ongoing" class="etr-cond-ongoing">ongoing {{ cond.ongoing }}{{ cond.ongoingType ? ' ' + cond.ongoingType : '' }}</span>
              <button class="etr-cond-x" title="Remove" @click="dropCondition(c, cond)">✕</button>
            </span>
            <button class="etr-cond-add" @click="openCondition(c)">＋ Condition</button>
          </div>

          <!-- condition form -->
          <div v-if="condOpen === c.id" class="etr-condform">
            <div class="etr-condform-row">
              <select v-model="condForm.conditionId" class="etr-input etr-select">
                <option v-for="opt in CONDITION_LIST" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
                <option value="__custom">Something else…</option>
              </select>
              <input v-if="condForm.conditionId === '__custom'" v-model="condForm.custom" class="etr-input etr-input--grow" placeholder="e.g. -2 to attacks, blinded by pollen" />
            </div>
            <div class="etr-condform-row">
              <label class="etr-field">
                <span>Lasts</span>
                <select v-model="condForm.duration" class="etr-input etr-select">
                  <option v-for="d in DURATION_ORDER" :key="d" :value="d">{{ DURATION_LABELS[d] }}</option>
                </select>
              </label>
              <label class="etr-field">
                <span>Applied by</span>
                <select v-model="condForm.sourceId" class="etr-input etr-select">
                  <option value="">Nobody on the list</option>
                  <option v-for="o in state.combatants" :key="o.id" :value="o.id">{{ o.name }}</option>
                </select>
              </label>
            </div>
            <div class="etr-condform-row">
              <label class="etr-field">
                <span>Ongoing</span>
                <input v-model="condForm.ongoing" class="etr-input etr-input--tiny" type="number" inputmode="numeric" placeholder="0" />
              </label>
              <label class="etr-field">
                <span>Type</span>
                <input v-model="condForm.ongoingType" class="etr-input etr-input--sm" placeholder="fire" />
              </label>
              <label v-if="condForm.duration === 'saveEnds'" class="etr-field">
                <span>Save mod</span>
                <input v-model="condForm.saveMod" class="etr-input etr-input--tiny" type="number" inputmode="numeric" placeholder="0" />
              </label>
            </div>
            <p class="etr-hint">
              "Applied by" is what makes <em>end of my next turn</em> mean the right creature's turn.
            </p>
            <div class="etr-condform-row">
              <button class="etr-btn etr-btn--primary etr-btn--sm" @click="submitCondition(c)">Apply</button>
              <button class="etr-btn etr-btn--sm etr-btn--quiet" @click="condOpen = null">Cancel</button>
            </div>
          </div>

          <input class="etr-notes" :value="c.notes" placeholder="Notes — tactics, what it is saving for, who it is marked by" @input="typeInto(c, 'notes', 'notes', { notes: ($event.target as HTMLInputElement).value })" @blur="endTyping" />
        </div>
      </li>
    </ul>

    <!-- Print only: the same order as a table nobody has to squint at. The
         live list is full of input boxes, which print as empty rectangles. -->
    <table v-if="order.length" class="etr-print">
      <caption>Encounter Tracker — {{ state.started ? `round ${state.round}` : 'not started' }}</caption>
      <thead>
        <tr><th>Init</th><th>Name</th><th>Hit points</th><th>Defenses</th><th>Conditions</th></tr>
      </thead>
      <tbody>
        <tr v-for="c in order" :key="'p' + c.id">
          <td>{{ c.initiative ?? '—' }}</td>
          <td><UiGlyph v-if="c.id === state.activeId" name="play" /> {{ c.name }}<template v-if="c.minion"> (minion)</template></td>
          <td>
            <template v-if="isDead(c)">dead</template>
            <template v-else-if="c.kind === 'pc'">{{ c.hp }} / {{ c.maxHp }}<template v-if="isBloodied(c)"> — bloodied</template></template>
            <template v-else>{{ isBloodied(c) ? 'bloodied' : 'unbloodied' }}</template>
          </td>
          <td>
            <template v-if="c.ac != null">{{ defenseList(c).map(d => `${d.label} ${d.value}`).join(' · ') }}</template>
          </td>
          <td>
            <template v-for="(cond, ci) in c.conditions" :key="cond.id">
              <template v-if="ci"> · </template>{{ cond.label }} ({{ durationText(cond) }})
            </template>
            <template v-if="rowEffects[c.id]?.chips.length"> — {{ rowEffects[c.id].chips.map(x => x.text).join(', ') }}</template>
          </td>
        </tr>
      </tbody>
    </table>

    <p v-if="order.length" class="etr-foot">
      {{ order.length }} in the order · {{ pcCount }} character{{ pcCount === 1 ? '' : 's' }} ·
      saved in this browser only. Conditions show what they change on each row — attacks, defenses,
      combat advantage, speed, half damage — but the tracker never rolls, so the dice are still yours to adjust.
    </p>
  </div>
</template>

<style scoped>
.etr {
  max-width: 1100px;
  margin: 0 auto;
  padding: var(--space-4);
}

/* ── header ── */
.etr-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}
.etr-title h1 { margin: 0 0 var(--space-1); }
.etr-sub {
  margin: 0;
  max-width: 60ch;
  color: var(--text-secondary);
  font-size: var(--text-base);
}
.etr-round {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
}
.etr-round--live { border-color: var(--accent); }
.etr-round-label { font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); }
.etr-round-num { font-size: var(--text-2xl); font-weight: 700; line-height: 1; }
.etr-round-active { font-size: var(--text-base); color: var(--accent); font-weight: 600; }

/* ── turn bar ── */
.etr-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-3) 0;
  padding: var(--space-2);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
}
.etr-bar-gap { flex: 1 1 auto; }

.etr-btn {
  padding: 6px 12px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: var(--text-base);
  cursor: pointer;
}
.etr-btn:hover:not(:disabled) { background: var(--bg-hover); }
.etr-btn:disabled { opacity: 0.45; cursor: default; }
.etr-btn--primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
.etr-btn--primary:hover:not(:disabled) { filter: brightness(1.1); background: var(--accent); }
.etr-btn--quiet { color: var(--text-secondary); }
.etr-btn--sm { padding: 3px 8px; font-size: var(--text-xs); }
.etr-btn--dmg { border-color: #a14848; color: var(--accent-red); }
.etr-btn--heal { border-color: #3f7a4f; color: #6dbb83; }

/* ── prompts ── */
.etr-prompts {
  margin-bottom: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--accent);
  border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
}
.etr-prompts-head { display: flex; align-items: center; justify-content: space-between; }
.etr-prompts-head h2 { margin: 0 0 var(--space-2); font-size: var(--text-base); }
.etr-x { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-base); }
.etr-prompt {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0 0 var(--space-2);
  font-size: var(--text-base);
}
.etr-prompt--gone { color: var(--text-muted); }
.etr-prompt-acts { display: flex; gap: var(--space-1); }
.etr-save-result { margin-left: var(--space-2); color: var(--accent); font-style: normal; }

/* ── add panel ── */
.etr-add {
  margin-bottom: var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
  overflow: hidden;
}
.etr-tabs { display: flex; border-bottom: 1px solid var(--border-primary); }
.etr-tab {
  flex: 1 1 auto;
  padding: var(--space-2);
  border: none;
  background: none;
  color: var(--text-secondary);
  font-size: var(--text-base);
  cursor: pointer;
}
.etr-tab.active { color: var(--text-primary); font-weight: 600; box-shadow: inset 0 -2px 0 var(--accent); }
.etr-tabbody { padding: var(--space-3); }

.etr-searchrow { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.etr-input {
  padding: 5px 8px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: var(--text-base);
  min-width: 0;
}
.etr-input--grow { flex: 1 1 12rem; }
.etr-input--sm { width: 5.5rem; }
.etr-input--tiny { width: 4rem; }
.etr-select { max-width: 100%; }
.etr-qty { display: flex; align-items: center; gap: 2px; color: var(--text-muted); font-size: var(--text-base); }
.etr-hint { margin: var(--space-2) 0 0; color: var(--text-muted); font-size: var(--text-xs); }
.etr-deaths-note { color: var(--text-muted); font-size: var(--text-xs); }

.etr-results { list-style: none; margin: var(--space-2) 0 0; padding: 0; max-height: 17rem; overflow-y: auto; }
.etr-result + .etr-result { border-top: 1px solid var(--border-primary); }
.etr-result-btn {
  display: block;
  width: 100%;
  padding: var(--space-2);
  border: none;
  background: none;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}
.etr-result-btn:hover { background: var(--bg-hover); }
.etr-result-name { font-weight: 600; font-size: var(--text-base); }
.etr-result-meta { margin-left: var(--space-2); color: var(--text-muted); font-size: var(--text-xs); text-transform: capitalize; }
.etr-result-stats { display: block; color: var(--text-secondary); font-size: var(--text-xs); }

.etr-briefing { margin: 0 0 12px; padding: 8px 12px; border: 1px solid var(--border-primary); border-left: 3px solid var(--accent-gold); border-radius: var(--border-radius); background: var(--bg-surface); }
.etr-briefing-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.etr-briefing-toggle { background: none; border: none; padding: 4px 0; color: var(--text-primary); font-weight: 600; font-size: var(--text-sm); cursor: pointer; text-align: left; }
.etr-briefing-body { margin: 6px 0 2px; }
.etr-briefing-body dt { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); margin-top: 6px; }
.etr-briefing-body dd { margin: 2px 0 0; font-size: var(--text-sm); white-space: pre-wrap; color: var(--text-primary); }
.etr-import {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-primary);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.etr-mychars { margin-top: var(--space-3); }

/* ── the list ── */
.etr-empty { color: var(--text-muted); font-size: var(--text-base); text-align: center; padding: var(--space-4) 0; }
.etr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }

.etr-row {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-primary);
  border-left: 4px solid transparent;
  border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
}
.etr-row--active { border-left-color: var(--accent); background: var(--bg-hover); }
.etr-row--bloodied { border-left-color: #aa2222; }
.etr-row--active.etr-row--bloodied { border-left-color: var(--accent); }
.etr-row--down { opacity: 0.6; }
.etr-row--dragging { opacity: 0.4; }

.etr-init {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  flex: 0 0 4.5rem;
}
.etr-nudge { display: flex; gap: 2px; }
.etr-nudge-btn {
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  color: var(--text-muted);
  font-size: var(--text-3xs);
  line-height: 1;
  padding: 3px 5px;
  cursor: pointer;
}
.etr-nudge-btn:disabled { opacity: 0.3; cursor: default; }
.etr-init-input {
  width: 3.2rem;
  padding: 4px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: var(--text-lg);
  font-weight: 700;
  text-align: center;
}
.etr-d20 {
  padding: 2px 8px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  color: var(--text-secondary);
  font-size: var(--text-2xs);
  cursor: pointer;
}
.etr-bonus { display: flex; align-items: center; color: var(--text-muted); font-size: var(--text-2xs); }
.etr-bonus-input {
  width: 2.4rem;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: var(--text-2xs);
  text-align: left;
}

.etr-body { flex: 1 1 auto; min-width: 0; }
.etr-nameline { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); }
.etr-name {
  flex: 1 1 8rem;
  min-width: 0;
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-primary);
  font-size: var(--text-lg);
  font-weight: 600;
}
.etr-name:hover, .etr-name:focus { border-color: var(--border-primary); background: var(--bg-primary); }
.etr-kind { font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.06em; padding: 1px 5px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-primary); color: var(--text-muted); }
.etr-kind--pc { color: #6ba3d6; border-color: #3d5f80; }
.etr-kind--monster { color: #c08a5c; border-color: #7a5637; }
.etr-meta { font-size: var(--text-2xs); color: var(--text-muted); text-transform: capitalize; }
.etr-badge { font-size: var(--text-3xs); font-weight: 700; padding: 1px 6px; border-radius: var(--border-radius-sm); }
.etr-badge--bloodied { background: #aa2222; color: #fff; }
.etr-badge--dying { background: #880000; color: #fff; }
.etr-badge--dead { background: #333344; color: #ccc; }
.etr-remove { margin-left: auto; border: none; background: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-sm); }
.etr-remove:hover { color: var(--accent-red); }

.etr-defenses { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: 2px; font-size: var(--text-xs); color: var(--text-secondary); }
.etr-def--down { color: var(--accent-red); }
.etr-def--up { color: #6dbb83; }

/* ── what the conditions add up to ── */
.etr-fx { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.etr-fx-chip {
  padding: 1px 6px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: var(--bg-primary);
  font-size: var(--text-2xs);
  line-height: 1.4;
  color: var(--text-secondary);
}
.etr-fx-chip--bad { border-color: #a14848; color: var(--accent-red); }
.etr-fx-chip--good { border-color: #3f7a4f; color: #6dbb83; }
/* A sentence, not a row of controls: the flex layout above split the name from its text. */
.etr-prompt--notice, .etr-prompt--gone { display: block; }
.etr-prompt--notice { color: var(--text-primary); }

.etr-hp { margin-top: var(--space-1); }
.etr-hpbar { height: 6px; border-radius: var(--border-radius-sm); background: var(--bg-primary); overflow: hidden; }
.etr-hpbar-fill { height: 100%; transition: width 0.15s ease; }
.etr-hpnums { display: flex; align-items: center; gap: 2px; margin-top: 2px; font-size: var(--text-sm); }
.etr-hpcur, .etr-hpmax {
  width: 3.4rem;
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-primary);
  font-size: var(--text-base);
  text-align: right;
}
.etr-hpcur { font-weight: 700; }
.etr-hpmax { color: var(--text-secondary); text-align: left; }
.etr-hpcur:hover, .etr-hpcur:focus, .etr-hpmax:hover, .etr-hpmax:focus { border-color: var(--border-primary); background: var(--bg-primary); }
.etr-hpsep { color: var(--text-muted); }
.etr-temp { margin-left: var(--space-1); color: #7fb5d8; font-size: var(--text-xs); }
.etr-hpacts { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: var(--space-1); }

.etr-deaths { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-1); font-size: var(--text-xs); color: var(--text-secondary); }
.etr-deaths-pips { display: flex; gap: 3px; }
.etr-pip { width: 9px; height: 9px; border-radius: 50%; border: 1px solid var(--border-primary); }
.etr-pip--fail { background: #aa2222; border-color: #aa2222; }
.etr-deadbox { display: flex; align-items: center; gap: 3px; }

.etr-conds { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); margin-top: var(--space-1); }
.etr-cond {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 2px 6px;
  border: 1px solid;
  border-left-width: 3px;
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  font-size: var(--text-2xs);
}
.etr-cond-label { font-weight: 600; }
.etr-cond-dur { color: var(--text-muted); font-style: normal; font-size: var(--text-3xs); }
.etr-cond-ongoing { color: #e08a5c; font-size: var(--text-3xs); }
.etr-cond-x { border: none; background: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-3xs); padding: 0; }
.etr-cond-add {
  padding: 2px 8px;
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-2xs);
  cursor: pointer;
}
.etr-cond-add:hover { color: var(--text-primary); }

.etr-condform {
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
}
.etr-condform-row { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-2); }
.etr-condform-row:last-child { margin-bottom: 0; }
.etr-field { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-2xs); color: var(--text-muted); }

.etr-notes {
  width: 100%;
  margin-top: var(--space-1);
  padding: 3px 5px;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-secondary);
  font-size: var(--text-xs);
}
.etr-notes:hover, .etr-notes:focus { border-color: var(--border-primary); background: var(--bg-primary); }

.etr-foot { margin-top: var(--space-3); color: var(--text-muted); font-size: var(--text-xs); }

/* ── share box ── */
.etr-share { display: flex; gap: var(--space-2); align-items: flex-start; margin-bottom: var(--space-3); }
.etr-share-box {
  flex: 1 1 auto;
  padding: var(--space-2);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: var(--text-xs);
}

/* ── drag handle ── */
.etr-grip {
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  color: var(--text-muted);
  font-size: var(--text-base);
  line-height: 1;
  padding: 4px 7px;
  cursor: grab;
  /* Without this the browser scrolls the page instead of giving us the
     pointer stream, and the row never moves on a phone. */
  touch-action: none;
}
.etr-grip:active { cursor: grabbing; color: var(--text-primary); }
.etr-row--dropbefore { box-shadow: 0 -3px 0 -1px var(--accent); }

/* ── character resources ── */
.etr-res {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  margin-top: var(--space-1);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}
.etr-res-field { display: inline-flex; align-items: center; gap: 3px; color: var(--text-muted); }
.etr-res-field em { font-style: normal; }
.etr-res-input {
  width: 2.8rem;
  padding: 2px 4px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: var(--text-xs);
  text-align: center;
}

/* ── recharge powers ── */
.etr-recharge { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: var(--space-1); }
.etr-rchip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
  font-size: var(--text-2xs);
}
.etr-rchip em { color: var(--text-muted); font-style: normal; font-size: var(--text-3xs); }
.etr-rchip--spent { border-color: #a1704a; color: #d9a066; }

/* ── the statblock panel ── */
.etr-blockbtn {
  padding: 1px 7px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-2xs);
  cursor: pointer;
}
.etr-blockbtn:hover { color: var(--text-primary); }
/* 0.8.361: the level adjuster beside "Lv N". */
.etr-level { display: inline-flex; align-items: center; gap: 2px; }
.etr-level-btn { min-width: 24px; min-height: 24px; padding: 0 4px; border-radius: 4px; border: 1px solid var(--border-primary); background: transparent; color: var(--text-muted); font: inherit; line-height: 1; cursor: pointer; }
.etr-level-btn:hover:not(:disabled), .etr-level-btn:focus-visible { color: var(--text-primary); border-color: var(--accent-gold); outline: none; }
.etr-level-btn:disabled { opacity: 0.35; cursor: default; }
.etr-level-note { font-size: var(--text-3xs); color: var(--accent-gold); font-variant-numeric: tabular-nums; }
@media (pointer: coarse) { .etr-level-btn { min-width: 32px; min-height: 32px; } }
/* 0.8.361: the tracker's own rolls — a dice line and the last results above the block. */
.etr-rolls { display: grid; gap: 8px; margin-bottom: 10px; }
.etr-rolls-free { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.etr-rolls-label { font-size: 0.8rem; color: var(--text-muted); }
.etr-rolls-input { width: 9rem; min-height: 32px; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border-primary); background: var(--bg-primary); color: var(--text-primary); font: inherit; }
.etr-rolls-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.etr-rolls-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; padding: 3px 8px; border-radius: 6px; color: var(--text-muted); font-size: 0.82rem; }
.etr-rolls-list li.etr-roll--latest { background: var(--bg-hover, rgba(255, 255, 255, 0.05)); color: var(--text-primary); }
.etr-roll-total { min-width: 2ch; font-size: 1rem; font-variant-numeric: tabular-nums; color: var(--accent-gold); }
.etr-roll--crit .etr-roll-total { color: #7fd48a; }
.etr-roll--fumble .etr-roll-total { color: #e08a8a; }
.etr-roll-detail { font-variant-numeric: tabular-nums; }
.etr-block {
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-primary);
  max-height: 60vh;
  overflow-y: auto;
}

.etr-badge--minion { background: #4a4230; color: #e0c48a; font-weight: 600; }
.etr-cond-why { color: var(--text-secondary); font-size: var(--text-3xs); }
.etr-results--flush { max-height: 12rem; }

/* ── print: the live list is made of input boxes, so print the table ── */
.etr-print { display: none; }

@media print {
  .etr { max-width: none; padding: 0; color: #000; }
  .etr-bar, .etr-add, .etr-prompts, .etr-share, .etr-list, .etr-empty, .etr-foot, .etr-sub { display: none !important; }
  .etr-head { margin-bottom: 8pt; }
  .etr-round { border: none; background: none; padding: 0; }
  .etr-print {
    display: table;
    width: 100%;
    border-collapse: collapse;
    font-size: 10pt;
    color: #000;
  }
  .etr-print caption { text-align: left; font-weight: 700; padding-bottom: 6pt; }
  .etr-print th, .etr-print td {
    border: 1px solid var(--border-primary);
    padding: 4pt 6pt;
    text-align: left;
    vertical-align: top;
  }
  .etr-print th { background: #eee; }
  .etr-print tr { break-inside: avoid; }
}

/* ── phones and tablets: the row stacks, the bar stays reachable ── */
@media (max-width: 640px) {
  .etr { padding: var(--space-2); }
  .etr-row { flex-direction: column; gap: var(--space-1); }
  .etr-init {
    flex: 0 0 auto;
    flex-direction: row;
    align-items: center;
    gap: var(--space-2);
  }
  .etr-nudge { flex-direction: row; }
  .etr-round { width: 100%; justify-content: space-between; }
  .etr-hpacts .etr-input--tiny { width: 3.2rem; }
  /* The grip is the touch target that replaces drag-and-drop, so it gets a
     finger-sized one rather than the ▲▼ buttons' mouse-sized one. */
  .etr-grip { padding: 9px 11px; font-size: var(--text-lg); }
  .etr-res-input { width: 3.2rem; padding: 5px 4px; }
}
</style>
