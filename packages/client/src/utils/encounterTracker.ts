/**
 * Encounter Tracker — the turn/duration engine, as plain TypeScript.
 *
 * R9uOfKAMtPQZpVBfTsZS: "an Encounter Tracker module like 4e
 * TurnTracker with conditions and everything without the need to have a VTT
 * with map, for those of us who play in person with physical maps."
 *
 * Everything that has a right answer in the rulebook lives here, with no Vue
 * and no browser API, so the turn order, the duration bookkeeping and the HP
 * math can be tested on their own. `EncounterTrackerPage.vue` owns the
 * widgets, the compendium fetches and localStorage; it calls into this.
 *
 * DURATIONS. 4e hangs an effect on somebody's turn, and which somebody
 * matters: "until the end of YOUR next turn" is the attacker's turn, "until
 * the end of the target's next turn" is the victim's. Both are stored with a
 * `sourceId` (who applied it) and a `turnIndex` stamp taken when it landed.
 * `state.turnIndex` is monotonic across the whole encounter — one tick per
 * turn taken — so "next turn" is simply the first turn of the right creature
 * whose index is greater than the stamp. That is what stops an effect applied
 * on a creature's own turn from expiring at the end of that same turn, which
 * is the bug every hand-rolled tracker ships with.
 *
 * What this module does NOT decide: it never rolls an attack, so it cannot
 * apply a condition to one. It does work out what the conditions on a row add
 * up to (`conditionEffects`) — attacks −2, grants combat advantage, defenses
 * −5, speed 2, half damage — so the row shows the numbers instead of leaving
 * the DM to sum the reminders, and it tells the table at the start of a turn
 * what a dazed or stunned creature may still do (`startOfTurnNotices`).
 */

import { PRINTED_MARK_PENALTY, markPenaltyNumber, markReminderWords } from './markWords.js';

export type DurationKind =
  | 'saveEnds'
  | 'endOfSourceNextTurn'
  | 'endOfTargetNextTurn'
  | 'startOfSourceNextTurn'
  | 'endOfEncounter';

export const DURATION_LABELS: Record<DurationKind, string> = {
  saveEnds: 'Save ends',
  endOfSourceNextTurn: "End of applier's next turn",
  endOfTargetNextTurn: "End of target's next turn",
  startOfSourceNextTurn: "Start of applier's next turn",
  endOfEncounter: 'Until end of encounter',
};

export const DURATION_ORDER: DurationKind[] = [
  'saveEnds',
  'endOfSourceNextTurn',
  'endOfTargetNextTurn',
  'startOfSourceNextTurn',
  'endOfEncounter',
];

export interface TrackedCondition {
  id: string;
  /** A `CONDITIONS_4E` id, or '' when the DM typed their own text. */
  conditionId: string;
  /** What the row shows — the 4e label, or the free text. */
  label: string;
  duration: DurationKind;
  /** Combatant id that applied it. '' = nobody in the list (a trap, the room). */
  sourceId: string;
  /**
   * `state.turnIndex` at the moment it was applied. A turn-based duration
   * expires on the first qualifying turn with a STRICTLY greater index, so an
   * effect landed on its own referent's turn survives that turn.
   */
  appliedAtTurn: number;
  /** Ongoing damage per turn; 0 = an ordinary condition. */
  ongoing: number;
  /** "ongoing 5 fire" — free text, display only. */
  ongoingType: string;
  /** Bonus/penalty to the saving throw (a cloak of resistance, a warlord). */
  saveMod: number;
  note: string;
}

export type CombatantKind = 'pc' | 'monster' | 'other';

/**
 * A monster power that has to be rolled back (MM3 "Recharge 5 6"). The
 * tracker only remembers whether it is spent and what the die has to beat;
 * the text of the power itself is read from the compendium statblock.
 */
export interface RechargePower {
  /** The statblock power's id, so two powers with one name stay apart. */
  powerId: string;
  name: string;
  /** The die result the power recharges on, 2–6. */
  value: number;
  /** True once the monster has used it and it has not come back yet. */
  spent: boolean;
}

export interface Combatant {
  id: string;
  name: string;
  kind: CombatantKind;
  /** null until rolled/typed — unrolled rows sort to the bottom. */
  initiative: number | null;
  initiativeBonus: number;
  /**
   * Manual tiebreak, written only by a drag or a move button. 4e breaks an
   * initiative tie with the bigger modifier, but a DM who drags a row inside a
   * tie block means it, so a hand-set seat wins over the modifier. Reset to 0
   * whenever the row's initiative is typed or rolled again.
   */
  seat: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  /** Monster defenses, shown on the row. null = not known (PCs, blank rows). */
  ac: number | null;
  fortitude: number | null;
  reflex: number | null;
  will: number | null;
  level: number | null;
  /** 'minion' rows die on any damage; shown as a tag. */
  role: string;
  conditions: TrackedCondition[];
  notes: string;
  /** Set by hand — "it's dead", regardless of what the HP box says. */
  dead: boolean;
  deathSaves: { successes: number; failures: number };
  /** Compendium entry uuid when it came from a search, for the statblock link. */
  entryId: string;
  /**
   * The row's OWN statblock when it has no compendium entry — a homebrew monster
   * from the Monster Builder, a stand-in generated for a custom row. A key into
   * the page's block store (`TRACKER_BLOCKS_KEY`), '' when there is none. Rows
   * from the compendium keep using `entryId`, which can always be fetched again.
   */
  blockId: string;
  /** 0.8.361: levels this monster's row stands above (or below) its printed level — the Encounter Tracker's level
   *  adjuster (utils/monsterLevelScale.ts, DMG p.174). The row's own numbers already carry it; the stat block the
   *  row opens is scaled by it. 0 for every other row. */
  levelAdjust: number;
  /** 0.8.367 (lane C): the penalty a creature THIS row marks takes (Mark of Warding: 3), read from the character's own
   *  features when the row is added from a saved character (utils/markPenalty). 0 = not known: the printed 2. */
  markPenalty: number;

  // ── the per-character day, for the rows that have one ──
  /**
   * Healing surges LEFT. Seeded from the saved sheet's `cachedStats` when the
   * row comes from a character; typed by hand otherwise. Monsters have none,
   * and nothing here spends one without being asked.
   */
  surges: number;
  /** Surges per day, kept so "x of y" reads right and a rest can refill. */
  surgesPerDay: number;
  /**
   * What one surge heals. 0 means "not known": `surgeValueOf` then falls back
   * to a quarter of maximum hit points, which is the rule the sheet started
   * from anyway (PHB p.293).
   */
  surgeValue: number;
  /** Action points in hand — 1 at the start of a day for a character. */
  actionPoints: number;
  /** Second wind is once per encounter, so this clears when the fight does. */
  secondWindUsed: boolean;
  /**
   * A minion: one hit point, and a miss never damages it (MM p.7). The
   * tracker does not enforce the second half — it cannot see the roll — so
   * the row carries it as a reminder the DM reads before applying half damage.
   */
  minion: boolean;
  /** Recharge powers from the statblock, rolled at the start of its turn. */
  recharge: RechargePower[];
}

export interface TrackerState {
  combatants: Combatant[];
  round: number;
  /** id of the creature whose turn it is; null before the first "Next turn". */
  activeId: string | null;
  /** Monotonic count of turns taken this encounter. See the file header. */
  turnIndex: number;
  started: boolean;
}

/** Storage slot. Bump the suffix if the shape ever stops being readable. */
export const TRACKER_STORAGE_KEY = 'heroic4e_encounter_tracker_v1';

/** The Encounter Builder's autosaved draft — the one cheap import source. */
export const ENCOUNTER_DRAFT_KEY = 'heroic4e_encounter_draft';

let idSeq = 0;
/** Ids only have to be unique inside one tracker, and stable across a save. */
export function makeId(prefix = 'c'): string {
  idSeq += 1;
  return `${prefix}${Date.now().toString(36)}${idSeq.toString(36)}`;
}

export function emptyState(): TrackerState {
  return { combatants: [], round: 0, activeId: null, turnIndex: 0, started: false };
}

export function makeCombatant(patch: Partial<Combatant> = {}): Combatant {
  return {
    id: makeId(),
    name: 'New combatant',
    kind: 'other',
    initiative: null,
    initiativeBonus: 0,
    seat: 0,
    hp: 0,
    maxHp: 0,
    tempHp: 0,
    ac: null,
    fortitude: null,
    reflex: null,
    will: null,
    level: null,
    role: '',
    conditions: [],
    notes: '',
    dead: false,
    deathSaves: { successes: 0, failures: 0 },
    entryId: '',
    blockId: '',
    levelAdjust: 0,
    markPenalty: 0,
    surges: 0,
    surgesPerDay: 0,
    surgeValue: 0,
    actionPoints: 0,
    secondWindUsed: false,
    minion: false,
    recharge: [],
    ...patch,
  };
}

export function makeCondition(patch: Partial<TrackedCondition> = {}): TrackedCondition {
  return {
    id: makeId('x'),
    conditionId: '',
    label: 'Condition',
    duration: 'saveEnds',
    sourceId: '',
    appliedAtTurn: 0,
    ongoing: 0,
    ongoingType: '',
    saveMod: 0,
    note: '',
    ...patch,
  };
}

// ────────────────────────────── turn order ──────────────────────────────

/**
 * Initiative order: higher total first, ties broken by the higher initiative
 * modifier (PHB p.268 — the tie goes to the bigger bonus), then by name so the
 * list never shuffles under the DM between renders. Rows with no initiative
 * yet sit at the bottom in the order they were added, because a DM mid-entry
 * should not watch the list jump.
 */
export function orderedCombatants(list: Combatant[]): Combatant[] {
  const indexed = list.map((c, i) => ({ c, i }));
  indexed.sort((a, b) => {
    const ai = a.c.initiative;
    const bi = b.c.initiative;
    if (ai != null || bi != null) {
      if (ai == null) return 1;
      if (bi == null) return -1;
      if (bi !== ai) return bi - ai;
    }
    // Tied (or both unrolled): a hand-placed seat first, then the 4e rule,
    // then the name, then the order they were added — so the list is stable.
    if (a.c.seat !== b.c.seat) return a.c.seat - b.c.seat;
    if (b.c.initiativeBonus !== a.c.initiativeBonus) return b.c.initiativeBonus - a.c.initiativeBonus;
    const byName = a.c.name.localeCompare(b.c.name);
    return byName !== 0 ? byName : a.i - b.i;
  });
  return indexed.map(e => e.c);
}

/**
 * Typing or rolling an initiative clears the hand-placed seat: the DM has
 * given the row a real number again, so the rulebook tiebreak takes back over.
 */
export function setInitiative(state: TrackerState, id: string, value: number | null): TrackerState {
  return {
    ...state,
    combatants: state.combatants.map(c => (c.id === id ? { ...c, initiative: value, seat: 0 } : c)),
  };
}

/** Position of `id` in the initiative order, or -1. */
export function orderIndex(state: TrackerState, id: string | null): number {
  if (!id) return -1;
  return orderedCombatants(state.combatants).findIndex(c => c.id === id);
}

export function activeCombatant(state: TrackerState): Combatant | null {
  return state.combatants.find(c => c.id === state.activeId) ?? null;
}

/**
 * Move a row up or down the list by hand — delay and ready, without asking the
 * DM to do initiative arithmetic. The row takes an initiative between its new
 * neighbours (or just past the end of the list), which is what "I delay until
 * after the ogre" actually means.
 */
export function moveCombatant(state: TrackerState, id: string, dir: -1 | 1): TrackerState {
  const order = orderedCombatants(state.combatants);
  const at = order.findIndex(c => c.id === id);
  if (at < 0) return state;
  const to = at + dir;
  if (to < 0 || to >= order.length) return state;
  return reseatAt(state, id, to);
}

/**
 * Drop `id` into slot `to` of the initiative order (a drag, or an arrow
 * press) — delaying and readying, without asking the DM to do arithmetic.
 *
 * The moved row takes the initiative of the row it now sits under, so it is
 * tied with it rather than parked on some invented half-point; the `seat`
 * tiebreak then holds the exact slot the DM dropped it in. Seats are stamped
 * across the whole list from the intended order, which is the only way a drop
 * inside a block of tied initiatives survives a re-sort.
 */
export function reseatAt(state: TrackerState, id: string, to: number): TrackerState {
  const order = orderedCombatants(state.combatants);
  const from = order.findIndex(c => c.id === id);
  if (from < 0 || to < 0 || to >= order.length || from === to) return state;

  const rest = order.filter(c => c.id !== id);
  const before = rest[to - 1] ?? null;
  const after = rest[to] ?? null;
  const moved = order[from];

  // Tie with the neighbour above; at the very top, tie with the one below.
  // A list of unrolled rows keeps its nulls and is ordered by seat alone.
  let value: number | null = moved.initiative;
  if (before) value = before.initiative;
  else if (after) value = after.initiative;

  const want = rest.slice();
  want.splice(to, 0, { ...moved, initiative: value });
  return { ...state, combatants: want.map((c, i) => ({ ...c, seat: i })) };
}

// ──────────────────────────── duration engine ────────────────────────────

interface PromptBase {
  combatantId: string;
  combatantName: string;
}

/** A prompt about one condition on one creature. */
export interface ConditionPrompt extends PromptBase {
  kind: 'expired' | 'save' | 'ongoing';
  condition: TrackedCondition;
}

/** A dying creature's death saving throw. It hangs on no condition. */
export interface DeathSavePrompt extends PromptBase {
  kind: 'death';
}

/** A spent recharge power, asked for at the start of the monster's turn. */
export interface RechargePrompt extends PromptBase {
  kind: 'recharge';
  power: RechargePower;
}

export type TurnPrompt = ConditionPrompt | DeathSavePrompt | RechargePrompt;

/**
 * Conditions that fall off when `combatantId`'s turn ends.
 *
 * Two of the five durations land here: one keyed to the holder ("end of the
 * target's next turn" — the holder IS the target) and one keyed to whoever
 * applied it ("until the end of my next turn"). Both need a turn strictly
 * later than the one they were applied on.
 */
export function expiringAtEndOfTurn(state: TrackerState, combatantId: string): ConditionPrompt[] {
  const out: ConditionPrompt[] = [];
  for (const c of state.combatants) {
    for (const cond of c.conditions) {
      if (cond.appliedAtTurn >= state.turnIndex) continue;
      const hit =
        (cond.duration === 'endOfTargetNextTurn' && c.id === combatantId)
        || (cond.duration === 'endOfSourceNextTurn' && cond.sourceId === combatantId);
      if (hit) out.push({ kind: 'expired', combatantId: c.id, combatantName: c.name, condition: cond });
    }
  }
  return out;
}

/** Conditions that fall off when `combatantId`'s turn begins. */
export function expiringAtStartOfTurn(state: TrackerState, combatantId: string): ConditionPrompt[] {
  const out: ConditionPrompt[] = [];
  for (const c of state.combatants) {
    for (const cond of c.conditions) {
      if (cond.appliedAtTurn >= state.turnIndex) continue;
      if (cond.duration === 'startOfSourceNextTurn' && cond.sourceId === combatantId) {
        out.push({ kind: 'expired', combatantId: c.id, combatantName: c.name, condition: cond });
      }
    }
  }
  return out;
}

/**
 * Save-ends effects on `combatantId` — rolled at the END of that creature's
 * turn (PHB p.279). A save-ends effect applied during the creature's own turn
 * is not saved against until its NEXT turn ends, same rule as the others.
 */
export function savesDueAtEndOfTurn(state: TrackerState, combatantId: string): ConditionPrompt[] {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c) return [];
  return c.conditions
    .filter(cond => cond.duration === 'saveEnds' && cond.appliedAtTurn < state.turnIndex)
    .map(cond => ({ kind: 'save' as const, combatantId: c.id, combatantName: c.name, condition: cond }));
}

/**
 * The death saving throw a dying creature owes at the end of its own turn
 * (PHB p.295). Raised beside the save-ends prompts and answered the same way;
 * a creature that is already dead is asked for nothing.
 */
export function deathSaveDueAtEndOfTurn(state: TrackerState, combatantId: string): DeathSavePrompt[] {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c || !isDying(c) || isDead(c)) return [];
  return [{ kind: 'death', combatantId: c.id, combatantName: c.name }];
}

/** Ongoing damage owed at the start of `combatantId`'s turn. */
export function ongoingAtStartOfTurn(state: TrackerState, combatantId: string): ConditionPrompt[] {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c) return [];
  return c.conditions
    .filter(cond => cond.ongoing > 0)
    .map(cond => ({ kind: 'ongoing' as const, combatantId: c.id, combatantName: c.name, condition: cond }));
}

/**
 * Recharge rolls owed at the start of `combatantId`'s turn — one per power
 * the monster has already used and not got back (MM3 p.?; the die is rolled
 * at the start of the monster's turn and the power returns on a hit).
 *
 * A power that is not spent raises nothing, so a monster that has used none
 * of its recharge powers never interrupts the DM.
 */
export function rechargeDueAtStartOfTurn(state: TrackerState, combatantId: string): RechargePrompt[] {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c || isDead(c)) return [];
  return c.recharge
    .filter(p => p.spent)
    .map(p => ({ kind: 'recharge' as const, combatantId: c.id, combatantName: c.name, power: p }));
}

/** A recharge die: 1d6 against the power's number, "Recharge 5 6" = 5+. */
export function rollRecharge(value: number, rng: () => number = Math.random): { roll: number; recharged: boolean } {
  const roll = Math.floor(rng() * 6) + 1;
  return { roll, recharged: roll >= Math.max(2, Math.min(6, value || 6)) };
}

/** Mark one recharge power spent or ready on one row. */
export function setRechargeSpent(
  state: TrackerState, combatantId: string, powerId: string, spent: boolean,
): TrackerState {
  return {
    ...state,
    combatants: state.combatants.map(c => (c.id === combatantId
      ? { ...c, recharge: c.recharge.map(p => (p.powerId === powerId ? { ...p, spent } : p)) }
      : c)),
  };
}

/**
 * Pull the recharge powers out of a statblock's power list. Structural, not
 * typed against `@heroic4e/shared`, so this module stays free of imports and
 * the test can hand it a literal.
 */
export function rechargeFromPowers(
  powers: Array<{ id?: string; name?: string; usage?: string; rechargeValue?: number }> | undefined,
): RechargePower[] {
  if (!Array.isArray(powers)) return [];
  return powers
    .filter(p => p && p.usage === 'recharge')
    .map((p, i) => ({
      powerId: p.id || `rp${i}`,
      name: p.name || 'Recharge power',
      // A statblock that prints no die ("Recharge when first bloodied") gets
      // 6 so the button still exists; the DM reads the real trigger above it.
      value: Math.max(2, Math.min(6, Math.floor(p.rechargeValue ?? 6))),
      spent: false,
    }));
}

export function removeCondition(state: TrackerState, combatantId: string, conditionId: string): TrackerState {
  return {
    ...state,
    combatants: state.combatants.map(c =>
      c.id === combatantId ? { ...c, conditions: c.conditions.filter(x => x.id !== conditionId) } : c),
  };
}

export function addCondition(state: TrackerState, combatantId: string, patch: Partial<TrackedCondition>): TrackerState {
  const cond = makeCondition({ appliedAtTurn: state.turnIndex, ...patch });
  return {
    ...state,
    combatants: state.combatants.map(c =>
      c.id === combatantId ? { ...c, conditions: [...c.conditions, cond] } : c),
  };
}

// ───────────────────────────── advancing time ─────────────────────────────

export interface TurnResult {
  state: TrackerState;
  /** Everything the DM has to act on, in the order it happens. */
  prompts: TurnPrompt[];
  /** True when the order wrapped and the round counter moved. */
  newRound: boolean;
  /**
   * What the creature coming up may still do, read off its conditions once the
   * start-of-turn expiries have run — "dazed: one action", "stunned: no actions".
   * Nothing to answer, so these sit apart from `prompts`.
   */
  notices: TurnNotice[];
}

/**
 * End the current turn and begin the next one.
 *
 * Order of operations, which is the whole point of the module:
 *   1. end-of-turn expiries for the creature that just acted,
 *   2. its save-ends rolls (returned as prompts; the page rolls them),
 *   3. advance the pointer (wrapping bumps the round),
 *   4. start-of-turn expiries for the creature coming up,
 *   5. its ongoing damage.
 *
 * Expiries are applied to the returned state; SAVES ARE NOT — a save-ends
 * effect stays on until somebody rolls, because a failed save keeps it.
 */
export function advanceTurn(state: TrackerState): TurnResult {
  const order = orderedCombatants(state.combatants);
  if (order.length === 0) return { state, prompts: [], newRound: false, notices: [] };

  const prompts: TurnPrompt[] = [];
  let next: TrackerState = state;

  if (!state.started || state.activeId == null) {
    // First "Next turn" starts round 1 on the top of the order; nothing has
    // ended yet, so only the incoming creature's start-of-turn work runs.
    next = { ...state, started: true, round: 1, activeId: order[0].id, turnIndex: state.turnIndex + 1 };
    const opening = expiringAtStartOfTurn(next, order[0].id);
    prompts.push(...opening);
    prompts.push(...ongoingAtStartOfTurn(next, order[0].id));
    prompts.push(...rechargeDueAtStartOfTurn(next, order[0].id));
    const opened = applyExpiries(next, opening);
    return { state: opened, prompts, newRound: true, notices: startOfTurnNotices(opened, order[0].id) };
  }

  const from = order.findIndex(c => c.id === state.activeId);
  const at = from < 0 ? 0 : from;

  const endExpiries = expiringAtEndOfTurn(state, order[at].id);
  prompts.push(...endExpiries);
  prompts.push(...savesDueAtEndOfTurn(state, order[at].id));
  prompts.push(...deathSaveDueAtEndOfTurn(state, order[at].id));

  const wrapped = at + 1 >= order.length;
  const toId = order[wrapped ? 0 : at + 1].id;
  next = {
    ...applyExpiries(state, endExpiries),
    activeId: toId,
    round: wrapped ? state.round + 1 : state.round,
    turnIndex: state.turnIndex + 1,
  };

  const startExpiries = expiringAtStartOfTurn(next, toId);
  prompts.push(...startExpiries);
  prompts.push(...ongoingAtStartOfTurn(next, toId));
  prompts.push(...rechargeDueAtStartOfTurn(next, toId));

  const begun = applyExpiries(next, startExpiries);
  return { state: begun, prompts, newRound: wrapped, notices: startOfTurnNotices(begun, toId) };
}

/**
 * Step the pointer back one seat.
 *
 * A misclick should not cost the DM their place, so this walks the pointer and
 * the round counter backwards. It does NOT resurrect conditions it expired or
 * un-apply ongoing damage — nothing here records enough to undo that, and a
 * tracker that silently re-applied a stun would be worse than one that asks
 * the DM to retype it. `turnIndex` goes back too, so the duration stamps stay
 * consistent with the pointer.
 */
export function rewindTurn(state: TrackerState): TrackerState {
  const order = orderedCombatants(state.combatants);
  if (order.length === 0 || !state.started || state.activeId == null) return state;
  const at = order.findIndex(c => c.id === state.activeId);
  if (at < 0) return state;
  if (at === 0) {
    if (state.round <= 1) return { ...state, started: false, activeId: null, round: 0, turnIndex: Math.max(0, state.turnIndex - 1) };
    return {
      ...state,
      activeId: order[order.length - 1].id,
      round: state.round - 1,
      turnIndex: Math.max(0, state.turnIndex - 1),
    };
  }
  return { ...state, activeId: order[at - 1].id, turnIndex: Math.max(0, state.turnIndex - 1) };
}

function applyExpiries(state: TrackerState, prompts: ConditionPrompt[]): TrackerState {
  const drop = prompts.filter(p => p.kind === 'expired');
  if (drop.length === 0) return state;
  return {
    ...state,
    combatants: state.combatants.map(c => {
      const ids = drop.filter(p => p.combatantId === c.id).map(p => p.condition.id);
      return ids.length ? { ...c, conditions: c.conditions.filter(x => !ids.includes(x.id)) } : c;
    }),
  };
}

// ───────────────────────────────── dice ─────────────────────────────────

export function rollD20(rng: () => number = Math.random): number {
  return Math.floor(rng() * 20) + 1;
}

export interface SaveResult { roll: number; total: number; success: boolean }

/** A saving throw is a flat d20, 10 or higher, plus modifiers (PHB p.279). */
export function rollSave(mod = 0, rng: () => number = Math.random): SaveResult {
  const roll = rollD20(rng);
  const total = roll + mod;
  return { roll, total, success: total >= 10 };
}

export function rollInitiative(bonus: number, rng: () => number = Math.random): number {
  return rollD20(rng) + bonus;
}

// ─────────────────────────────── hit points ───────────────────────────────

/** Bloodied at half maximum hit points or lower, and still up. */
export function isBloodied(c: Combatant): boolean {
  return c.maxHp > 0 && c.hp > 0 && c.hp <= Math.floor(c.maxHp / 2);
}

/**
 * A PC at 0 or fewer is dying; a monster at 0 is simply gone.
 *
 * A row with no maximum hit points typed is not dying, it is unfilled — a
 * freshly added character sits at 0/0 while the DM is still typing, and
 * calling that "dying" would put a death save on the board every round.
 */
export function isDying(c: Combatant): boolean {
  return !c.dead && c.maxHp > 0 && c.hp <= 0 && c.kind === 'pc';
}

/** Dead at negative bloodied value, at three failed death saves, or by hand. */
export function isDead(c: Combatant): boolean {
  if (c.dead) return true;
  if (c.kind === 'pc') {
    return c.deathSaves.failures >= 3 || (c.maxHp > 0 && c.hp <= -Math.floor(c.maxHp / 2));
  }
  return c.maxHp > 0 && c.hp <= 0;
}

/**
 * Damage eats temporary hit points first and they do not stack back up
 * (PHB p.294). HP is allowed to go negative so the death threshold is real.
 */
export function applyDamage(c: Combatant, amount: number): Combatant {
  const dmg = Math.max(0, Math.floor(amount));
  if (dmg === 0) return c;
  const soaked = Math.min(c.tempHp, dmg);
  return { ...c, tempHp: c.tempHp - soaked, hp: c.hp - (dmg - soaked) };
}

/**
 * Healing a creature at or below 0 starts counting from 0, not from its
 * negative total (PHB p.295) — the classic tracker mistake.
 *
 * 0.8.353 (T-RULES2, found by B-RULES4): waking up does NOT wipe the failed
 * death saves. The prod glossary "Dying and Death": a 9 or lower "three times
 * before the adventurer takes a short or an extended rest" kills — the count
 * runs until a rest (here: End encounter, or the row's Reset), so a character
 * who drops again the same fight starts from the failures already rolled.
 */
export function applyHealing(c: Combatant, amount: number): Combatant {
  const heal = Math.max(0, Math.floor(amount));
  if (heal === 0) return c;
  const base = c.hp < 0 ? 0 : c.hp;
  const cap = c.maxHp > 0 ? c.maxHp : base + heal;
  const next = Math.min(cap, base + heal);
  return { ...c, hp: next };
}

export interface DeathSaveOutcome {
  roll: number;
  /**
   * 'fail'  — 9 or lower: one failure, and the third one kills.
   * 'none'  — 10 to 19: nothing happens, which is the good outcome.
   * 'surge' — a natural 20: the creature MAY spend a healing surge.
   */
  result: 'fail' | 'none' | 'surge';
  failures: number;
  dead: boolean;
}

/**
 * Roll one death saving throw (PHB p.295): a flat d20, no modifier tracked
 * here. Unlike a save-ends roll there is no "success" track in 4e — 10 or
 * higher simply means you did not fail — so only the failures move.
 *
 * A natural 20 lets the creature spend a healing surge. The tracker does not
 * know anyone's surges, so this only reports 'surge' and leaves the creature
 * where it is; the DM either fills in the hit points with `reviveWithSurge`
 * or declines, and declining is just a roll that did not fail.
 */
export function rollDeathSave(c: Combatant, rng: () => number = Math.random): {
  outcome: DeathSaveOutcome;
  combatant: Combatant;
} {
  const roll = rollD20(rng);
  if (roll >= 20) {
    return { outcome: { roll, result: 'surge', failures: c.deathSaves.failures, dead: false }, combatant: c };
  }
  if (roll >= 10) {
    return { outcome: { roll, result: 'none', failures: c.deathSaves.failures, dead: false }, combatant: c };
  }
  const next: Combatant = {
    ...c,
    deathSaves: { ...c.deathSaves, failures: c.deathSaves.failures + 1 },
  };
  return {
    outcome: { roll, result: 'fail', failures: next.deathSaves.failures, dead: isDead(next) },
    combatant: next,
  };
}

/**
 * Spend the healing surge a natural 20 earned. The DM types where the hit
 * points land, because the tracker does not know the character's surge value.
 * Anything above 0 stands them up. The failed death saves stay until a rest
 * (0.8.353, T-RULES2 — see `applyHealing`); End encounter or Reset clears them.
 */
export function reviveWithSurge(c: Combatant, hp: number): Combatant {
  const want = Math.floor(hp);
  if (!Number.isFinite(want)) return c;
  const cap = c.maxHp > 0 ? c.maxHp : Math.max(0, want);
  const target = Math.max(0, Math.min(cap, want));
  return { ...c, hp: target };
}

/**
 * The natural 20 a dying character just rolled, resolved without a question
 * when the tracker knows the answer: if the row still has a surge, it is
 * spent and the character stands up on their surge value. Only a row with no
 * surges left (or none typed in) comes back with `spent: false`, and the page
 * then asks the DM where the hit points landed.
 */
export function reviveOnNaturalTwenty(c: Combatant): SurgeResult {
  return spendSurge(c);
}

/** Temporary hit points do not stack — you keep the better set (PHB p.294). */
export function setTempHp(c: Combatant, amount: number): Combatant {
  const t = Math.max(0, Math.floor(amount));
  return { ...c, tempHp: Math.max(c.tempHp, t) };
}

// ──────────────── healing surges, second wind, action points ────────────────

/**
 * What one surge heals. The saved sheet stamps the real number (feats and
 * items move it), and a row that has none falls back to a quarter of maximum
 * hit points, rounded down — the value the sheet itself starts from
 * (PHB p.293). A row with no maximum either heals nothing, which is honest:
 * the DM has not typed the character in yet.
 */
export function surgeValueOf(c: Combatant): number {
  if (c.surgeValue > 0) return Math.floor(c.surgeValue);
  return c.maxHp > 0 ? Math.floor(c.maxHp / 4) : 0;
}

export interface SurgeResult {
  combatant: Combatant;
  /** False when there was no surge left — nothing was healed. */
  spent: boolean;
  healed: number;
}

/**
 * Spend one healing surge and heal by its value. Healing from 0 or below
 * starts at 0, which `applyHealing` already knows, so a dying character
 * stands up on exactly their surge value.
 */
export function spendSurge(c: Combatant): SurgeResult {
  if (c.surges <= 0) return { combatant: c, spent: false, healed: 0 };
  const value = surgeValueOf(c);
  const healed = applyHealing(c, value);
  return {
    combatant: { ...healed, surges: c.surges - 1 },
    spent: true,
    healed: Math.max(0, healed.hp - Math.max(0, c.hp)),
  };
}

/** The label the second wind defense bonus rides on the row under. */
export const SECOND_WIND_LABEL = 'Second wind: +2 defenses';

export interface SecondWindResult {
  state: TrackerState;
  ok: boolean;
  /** Why it did not happen, for the toast. '' when it did. */
  reason: string;
  healed: number;
}

/**
 * Second wind (PHB p.291): spend a surge, heal its value, and take +2 to all
 * defenses until the start of your next turn. Once per encounter, and it
 * costs a standard action the tracker does not police.
 *
 * The defense bonus is stored as an ordinary condition keyed to the
 * character's OWN next turn, so the existing duration engine expires it — and
 * because it is applied during their turn, the stamp keeps it alive until the
 * turn after, which is what "until the start of your next turn" means.
 */
export function secondWind(state: TrackerState, combatantId: string): SecondWindResult {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c) return { state, ok: false, reason: 'That row is gone.', healed: 0 };
  if (c.secondWindUsed) return { state, ok: false, reason: `${c.name} has already taken a second wind this encounter.`, healed: 0 };
  if (c.surges <= 0) return { state, ok: false, reason: `${c.name} has no healing surges left.`, healed: 0 };

  const { combatant, healed } = spendSurge(c);
  const withHp: TrackerState = {
    ...state,
    combatants: state.combatants.map(x => (x.id === c.id ? { ...combatant, secondWindUsed: true } : x)),
  };
  return {
    state: addCondition(withHp, c.id, {
      label: SECOND_WIND_LABEL,
      duration: 'startOfSourceNextTurn',
      sourceId: c.id,
    }),
    ok: true,
    reason: '',
    healed,
  };
}

/** Put a spent surge back — a misclick, or a power that did the healing. */
export function refundSurge(c: Combatant): Combatant {
  const cap = c.surgesPerDay > 0 ? c.surgesPerDay : c.surges + 1;
  return { ...c, surges: Math.min(cap, c.surges + 1) };
}

export function spendActionPoint(c: Combatant): Combatant {
  return c.actionPoints > 0 ? { ...c, actionPoints: c.actionPoints - 1 } : c;
}

// ──────────────────────────── encounter lifecycle ────────────────────────────

/** Wipe everything. */
export function newEncounter(): TrackerState {
  return emptyState();
}

/**
 * "End encounter": the party stays on the list for the next fight, the
 * monsters leave, and every condition and every initiative goes away — which
 * is what end of encounter means in 4e, including the durations that were
 * waiting for it. Temp HP goes too; current HP does not, because the party
 * carries its wounds to the next room.
 */
export function endEncounter(state: TrackerState): TrackerState {
  const keep = state.combatants.filter(c => c.kind === 'pc');
  return {
    combatants: keep.map(c => ({
      ...c,
      conditions: [],
      initiative: null,
      seat: 0,
      tempHp: 0,
      deathSaves: { successes: 0, failures: 0 },
      // Second wind is once per ENCOUNTER, so it comes back here. Surges and
      // action points are a day's worth and deliberately do not.
      secondWindUsed: false,
    })),
    round: 0,
    activeId: null,
    turnIndex: 0,
    started: false,
  };
}

// ───────────────────────────────── storage ─────────────────────────────────

/**
 * Rehydrate a saved tracker. Anything missing or the wrong type is replaced
 * with a default rather than thrown away, so a tracker saved by an older build
 * still opens mid-session — losing a DM's live encounter to a schema change is
 * the one failure this page cannot afford.
 */
export function hydrateState(raw: unknown): TrackerState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o.combatants) ? o.combatants : [];
  const combatants = list
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => {
      const conds = Array.isArray(c.conditions) ? c.conditions : [];
      return makeCombatant({
        id: str(c.id) || makeId(),
        name: str(c.name) || 'Combatant',
        kind: (['pc', 'monster', 'other'].includes(str(c.kind)) ? str(c.kind) : 'other') as CombatantKind,
        initiative: num(c.initiative, null),
        initiativeBonus: num(c.initiativeBonus, 0) ?? 0,
        seat: num(c.seat, 0) ?? 0,
        hp: num(c.hp, 0) ?? 0,
        maxHp: num(c.maxHp, 0) ?? 0,
        tempHp: num(c.tempHp, 0) ?? 0,
        ac: num(c.ac, null),
        fortitude: num(c.fortitude, null),
        reflex: num(c.reflex, null),
        will: num(c.will, null),
        level: num(c.level, null),
        role: str(c.role),
        notes: str(c.notes),
        entryId: str(c.entryId),
        blockId: str(c.blockId),
        levelAdjust: num(c.levelAdjust, 0) ?? 0,
        markPenalty: num(c.markPenalty, 0) ?? 0,
        dead: c.dead === true,
        surges: num(c.surges, 0) ?? 0,
        surgesPerDay: num(c.surgesPerDay, 0) ?? 0,
        surgeValue: num(c.surgeValue, 0) ?? 0,
        actionPoints: num(c.actionPoints, 0) ?? 0,
        secondWindUsed: c.secondWindUsed === true,
        minion: c.minion === true,
        recharge: (Array.isArray(c.recharge) ? c.recharge : [])
          .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
          .map((p, i) => ({
            powerId: str(p.powerId) || `rp${i}`,
            name: str(p.name) || 'Recharge power',
            value: Math.max(2, Math.min(6, num(p.value, 6) ?? 6)),
            spent: p.spent === true,
          })),
        deathSaves: {
          successes: num((c.deathSaves as Record<string, unknown>)?.successes, 0) ?? 0,
          failures: num((c.deathSaves as Record<string, unknown>)?.failures, 0) ?? 0,
        },
        conditions: conds
          .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
          .map(x => makeCondition({
            id: str(x.id) || makeId('x'),
            conditionId: str(x.conditionId),
            label: str(x.label) || 'Condition',
            duration: (DURATION_ORDER.includes(str(x.duration) as DurationKind)
              ? str(x.duration) : 'saveEnds') as DurationKind,
            sourceId: str(x.sourceId),
            appliedAtTurn: num(x.appliedAtTurn, 0) ?? 0,
            ongoing: num(x.ongoing, 0) ?? 0,
            ongoingType: str(x.ongoingType),
            saveMod: num(x.saveMod, 0) ?? 0,
            note: str(x.note),
          })),
      });
    });
  return {
    combatants,
    round: num(o.round, 0) ?? 0,
    activeId: typeof o.activeId === 'string' && combatants.some(c => c.id === o.activeId) ? o.activeId : null,
    turnIndex: num(o.turnIndex, 0) ?? 0,
    started: o.started === true && combatants.length > 0,
  };
}

// ─────────────────────────────── undo history ───────────────────────────────

/**
 * How many snapshots the tracker keeps. Fifty is more turns than a 4e fight
 * has and still small enough to write to localStorage on every keystroke.
 */
export const HISTORY_LIMIT = 50;

export interface TrackerSnapshot {
  /** 'turn' = a whole turn advance; 'edit' = damage, a condition, a surge. */
  kind: 'turn' | 'edit';
  /** What the Undo button says it will take back. */
  label: string;
  /** The state BEFORE the thing happened. */
  state: TrackerState;
}

/** What actually goes in localStorage: the live state and its undo stack. */
export interface TrackerDoc {
  state: TrackerState;
  history: TrackerSnapshot[];
}

/**
 * Remember the state before a change. The stack is bounded from the front, so
 * the oldest snapshot falls off rather than the newest being refused.
 */
export function pushSnapshot(
  history: TrackerSnapshot[], before: TrackerState, label: string, kind: TrackerSnapshot['kind'] = 'edit',
): TrackerSnapshot[] {
  const next = [...history, { kind, label, state: before }];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

export interface UndoResult {
  state: TrackerState;
  history: TrackerSnapshot[];
  label: string;
}

/** Take back the last thing that happened, whatever it was. */
export function undoLast(history: TrackerSnapshot[]): UndoResult | null {
  if (history.length === 0) return null;
  const top = history[history.length - 1];
  return { state: top.state, history: history.slice(0, -1), label: top.label };
}

/**
 * "Previous turn": rewind to the state before the most recent TURN advance,
 * throwing away the edits made during the turn being left.
 *
 * This is the one the old `rewindTurn` could not do. Walking the pointer
 * backwards never brought back a condition that expired or the ongoing damage
 * already applied; restoring the snapshot does, because it is the same state
 * the DM was looking at before they pressed Next.
 */
export function undoToLastTurn(history: TrackerSnapshot[]): UndoResult | null {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].kind === 'turn') {
      return { state: history[i].state, history: history.slice(0, i), label: history[i].label };
    }
  }
  return null;
}

/**
 * One undo step per BURST of typing into one box. Typed hit points, initiative
 * and the rest used to change the board with nothing on the stack, so Undo took
 * back whatever came before them instead. The first keystroke into a box pushes
 * the board as it stood; every later keystroke into the SAME box rides that one
 * snapshot, so a DM typing "112" costs one step, not three, and a name typed in
 * full does not push the useful steps off the end of the stack.
 *
 * `activeKey` is the box the current burst is in — the page clears it when the
 * box loses focus and whenever anything else takes a snapshot.
 */
export function snapshotTyping(
  history: TrackerSnapshot[], before: TrackerState, activeKey: string | null, key: string, label: string,
): { history: TrackerSnapshot[]; activeKey: string } {
  if (activeKey === key) return { history, activeKey };
  return { history: pushSnapshot(history, before, label), activeKey: key };
}

/**
 * Read the saved slot. Accepts both shapes: the `{ state, history }` document
 * this build writes, and a bare `TrackerState` from 0.8.308, which opens with
 * an empty stack rather than not opening at all.
 */
export function hydrateDoc(raw: unknown): TrackerDoc {
  if (!raw || typeof raw !== 'object') return { state: emptyState(), history: [] };
  const o = raw as Record<string, unknown>;
  if (!o.state) return { state: hydrateState(raw), history: [] };
  const list = Array.isArray(o.history) ? o.history : [];
  const history = list
    .filter((h): h is Record<string, unknown> => !!h && typeof h === 'object')
    .map(h => ({
      kind: (h.kind === 'turn' ? 'turn' : 'edit') as TrackerSnapshot['kind'],
      label: str(h.label) || 'a change',
      state: hydrateState(h.state),
    }))
    .slice(-HISTORY_LIMIT);
  return { state: hydrateState(o.state), history };
}

// ──────────────── condition reminders (display only, never math) ────────────────

/**
 * The one-line version of what a condition does to you, for the row.
 *
 * `conditions4e.ts` already carries the full sentence for tooltips; at the
 * table the DM wants the short form beside the name, and a phone has no room
 * for the long one. Both are our own paraphrase of the mechanics, never the
 * book's wording. Nothing here is applied to a number anywhere — the tracker
 * reminds, the DM subtracts.
 */
export const CONDITION_REMINDERS: Record<string, string> = {
  blinded: 'cannot see, -5 to attacks, grants CA',
  dazed: 'one action, no immediates, grants CA',
  deafened: 'cannot hear, -10 Perception',
  dominated: 'dazed, the dominator picks the action',
  dying: 'unconscious, death saves at end of turn',
  grabbed: 'immobilized until it ends, escape to break out',
  helpless: 'grants CA, open to a coup de grace',
  immobilized: 'cannot move, can still be pushed',
  marked: markReminderWords(PRINTED_MARK_PENALTY),
  petrified: 'stone: no actions, resist 20, unaware',
  prone: '+2 vs ranged, grants CA in melee, move to stand',
  restrained: 'cannot move, -2 to attacks, grants CA',
  slowed: 'speed 2, shift only 1',
  stunned: 'no actions, grants CA',
  surprised: 'no actions, grants CA, ends after the first turn',
  unconscious: 'helpless, -5 to defenses, prone, no actions',
  weakened: 'attacks deal half damage',
  bloodied: 'half HP or less, bloodied powers turn on',
  partialConcealment: '-2 to attacks against it',
  totalConcealment: '-5 to attacks against it',
  cover: '-2 to attacks against it',
  superiorCover: '-5 to attacks against it',
  grantingAdvantage: 'enemies get +2 to attack it',
  insubstantial: 'takes half damage',
  invisible: '-5 to attacks against it, CA against those who cannot see it',
  hidden: 'unseen and unheard, attacking reveals it',
  flying: 'airborne; knocked prone means a fall',
  burrowing: 'underground, no OAs from the surface',
  mounted: 'shares the mount’s space, acts on its own initiative',
  squeezing: 'half speed, -5 to attacks, grants CA',
  running: 'speed +2, -5 to attacks, grants CA',
  charging: '+1 on the charge, nothing else this turn',
  dead: 'out of the fight',
  removedFromPlay: 'off the board: cannot act or be targeted',
  powerDefBonus: 'a power is holding its defenses up',
  quarry: 'the hunter’s extra damage once a round',
  curse: 'the warlock’s extra damage once a turn',
  oath: 'the avenger rolls twice against it',
};

/**
 * The reminder to print on the row: the short form when we have written one,
 * otherwise the first clause of the long `conditions4e` sentence the page
 * hands in, otherwise nothing. Free-text conditions get nothing, which is
 * right — the DM typed what it does in the label.
 */
export function conditionReminder(conditionId: string, longEffect = '', markPenalty?: number | null): string {
  // 0.8.367 (lane C): a mark's number is its marker's (Mark of Warding: -3), read by the one function every page uses.
  if (conditionId === 'marked') return markReminderWords(markPenaltyNumber(markPenalty));
  const short = CONDITION_REMINDERS[conditionId];
  if (short) return short;
  // No lookbehind: Safari 16.3 throws on the regex at parse time, and a
  // SyntaxError here would take the whole page down rather than one label.
  const first = (/^[^.!?]*/.exec(longEffect.trim())?.[0] ?? '').trim();
  return first.length > 0 && first.length <= 70 ? first.toLowerCase() : '';
}

// ─────────────── what the conditions on a row add up to (the numbers) ───────────────

/**
 * One condition's mechanical footprint, as the Rules Compendium's conditions
 * list gives it (our paraphrase). Only what moves a number or takes an action
 * away is here; the rest stays in the one-line reminder.
 */
interface ConditionRule {
  /** Flat modifier to the creature's OWN attack rolls. */
  attack?: number;
  /** Flat modifier to all four of its defenses. */
  defenses?: number;
  /** It grants combat advantage (attackers +2); 'melee' = only to melee attacks. */
  grantsCA?: 'all' | 'melee';
  /** What it may still do on its turn. */
  actions?: ActionLimit;
  /** No immediate or opportunity actions. */
  noReactions?: true;
  /** It cannot leave its square on its own (teleporting and being moved aside). */
  noMove?: true;
  /** Its speed becomes this (slowed: 2). */
  speed?: number;
  /** Its attacks deal half damage. */
  halfDealt?: true;
  /** It takes half damage. */
  halfTaken?: true;
  /** Resist this much of all damage. */
  resistAll?: number;
  /** Attacks AGAINST it take this, and which kind it is — cover and concealment each
   *  count their worst instance, and the two kinds add (RC: they are separate things). */
  against?: { kind: 'cover' | 'concealment'; value: number };
  /** Things that hold only sometimes, each said once on the row (the same line from two conditions is one). */
  when?: string[];
}

export type ActionLimit = 'none' | 'freeOnly' | 'dominated' | 'one';

/** Most restrictive first — the row reports the one that binds. */
const ACTION_RANK: ActionLimit[] = ['none', 'freeOnly', 'dominated', 'one'];

/**
 * RC conditions list (and the statuses the tracker's picker offers beside them).
 * Penalties from different conditions add (prone and restrained together are −4
 * to attacks); combat advantage is +2 however many conditions grant it.
 */
const COUP_DE_GRACE = 'open to a coup de grace';
const PRONE_VS_RANGED = '+2 defenses vs ranged attacks from non-adjacent enemies';

/** RC unconscious: "You're helpless … You fall prone" — so it carries both of those rows' lines. */
const UNCONSCIOUS_RULE: ConditionRule = {
  defenses: -5, grantsCA: 'all', actions: 'none', noReactions: true, when: [COUP_DE_GRACE, PRONE_VS_RANGED],
};

const CONDITION_RULES: Record<string, ConditionRule> = {
  // "Your targets have total concealment against you" — −5 to hit anything it cannot see.
  blinded: { attack: -5, grantsCA: 'all', when: ['−10 Perception'] },
  dazed: { grantsCA: 'all', actions: 'one', noReactions: true },
  deafened: { when: ['−10 Perception'] },
  dominated: { grantsCA: 'all', actions: 'dominated', noReactions: true },
  // RC: "You're unconscious" — dying IS unconscious, and counts once beside it (CONDITION_SAME_AS).
  dying: UNCONSCIOUS_RULE,
  grabbed: { noMove: true },
  helpless: { grantsCA: 'all', when: [COUP_DE_GRACE] },
  immobilized: { noMove: true },
  // The mark's line carries its marker's number (conditionEffects reads it per condition: 0.8.367, lane C).
  marked: {},
  // RC petrified: no actions, resist 20 to all damage, unaware of its surroundings — not unconscious.
  petrified: { actions: 'none', noReactions: true, resistAll: 20 },
  prone: { attack: -2, grantsCA: 'melee', when: [PRONE_VS_RANGED, 'crawls, or stands as a move action'] },
  restrained: { attack: -2, grantsCA: 'all', noMove: true, when: ['cannot be pulled, pushed or slid'] },
  slowed: { speed: 2 },
  stunned: { grantsCA: 'all', actions: 'none', noReactions: true },
  surprised: { grantsCA: 'all', actions: 'freeOnly', noReactions: true },
  unconscious: UNCONSCIOUS_RULE,
  weakened: { halfDealt: true },
  removedFromPlay: { actions: 'none', noReactions: true },
  grantingAdvantage: { grantsCA: 'all' },
  insubstantial: { halfTaken: true },
  invisible: { against: { kind: 'concealment', value: -5 }, when: ['combat advantage against anything that cannot see it'] },
  partialConcealment: { against: { kind: 'concealment', value: -2 } },
  totalConcealment: { against: { kind: 'concealment', value: -5 } },
  cover: { against: { kind: 'cover', value: -2 } },
  superiorCover: { against: { kind: 'cover', value: -5 } },
  squeezing: { attack: -5, grantsCA: 'all', when: ['moves at half speed'] },
  running: { attack: -5, grantsCA: 'all' },
  charging: { when: ['+1 to the charge attack'] },
};

/**
 * Update 2 (W1-PENALTY): which of these conditions grant combat advantage — the VTT's by-hand table asks the same
 * table the tracker's rows read, so "dazed" means the same +2 in both places. 'all' = to every attacker; 'melee' = to
 * melee attackers only (prone). `why` names the conditions that grant it, most general first.
 */
export function conditionsGrantCA(conditionIds: Iterable<string>): { grants: 'all' | 'melee' | null; why: string[] } {
  const all: string[] = [];
  const melee: string[] = [];
  for (const id of new Set(conditionIds)) {
    const g = CONDITION_RULES[id]?.grantsCA;
    if (g === 'all') all.push(id);
    else if (g === 'melee') melee.push(id);
  }
  return { grants: all.length ? 'all' : melee.length ? 'melee' : null, why: [...all, ...melee] };
}

/** Conditions that are the same condition under another name, so they count once (dying is unconscious). */
const CONDITION_SAME_AS: Record<string, string> = { dying: 'unconscious' };

/** Second wind's +2 rides the duration engine as an ordinary labelled condition. */
const SECOND_WIND_RULE: ConditionRule = { defenses: 2 };

export interface ConditionEffects {
  /** Flat change to its own attack rolls. */
  attack: number;
  /** Flat change to all four defenses — the row shows them already adjusted. */
  defenses: number;
  /** Attackers get combat advantage (+2): against everything, or only in melee. */
  grantsCA: 'all' | 'melee' | null;
  /** What attacks against it take (cover and concealment). */
  attackersTake: number;
  actions: ActionLimit | null;
  noReactions: boolean;
  /** 'none' = cannot leave its square; a number = its speed becomes that. */
  movement: 'none' | number | null;
  halfDealt: boolean;
  halfTaken: boolean;
  resistAll: number;
  /** The conditional lines ("+2 defenses vs ranged …"), once each. */
  notes: string[];
  /** Which conditions made each number, for the tooltips. */
  why: Record<'attack' | 'defenses' | 'ca' | 'against' | 'actions' | 'movement' | 'dealt' | 'damage', string[]>;
}

function ruleFor(cond: TrackedCondition): ConditionRule | null {
  if (cond.label === SECOND_WIND_LABEL) return SECOND_WIND_RULE;
  return CONDITION_RULES[cond.conditionId] ?? null;
}

/**
 * What the conditions on a row add up to. Free-text conditions carry no rule —
 * the DM wrote what they do — and a dying character counts as dying whether or
 * not anybody put the condition on the row, because the hit points say so.
 */
export function conditionEffects(c: Combatant, markPenaltyOfSource?: (sourceId: string) => number | null | undefined): ConditionEffects {
  const out: ConditionEffects = {
    attack: 0, defenses: 0, grantsCA: null, attackersTake: 0, actions: null, noReactions: false,
    movement: null, halfDealt: false, halfTaken: false, resistAll: 0, notes: [],
    why: { attack: [], defenses: [], ca: [], against: [], actions: [], movement: [], dealt: [], damage: [] },
  };
  const entries: Array<{ label: string; rule: ConditionRule }> = [];
  const seen = new Set<string>();
  for (const cond of c.conditions) {
    const rule = ruleFor(cond);
    // The same condition twice (two dazes from two powers) is still one daze — and dying beside
    // unconscious is one unconsciousness, not −10 to every defense.
    const k = cond.label === SECOND_WIND_LABEL ? 'secondWind' : (CONDITION_SAME_AS[cond.conditionId] ?? cond.conditionId);
    if (!rule || seen.has(k)) continue;
    seen.add(k);
    if (cond.conditionId === 'marked') {
      const n = markPenaltyNumber(cond.sourceId && markPenaltyOfSource ? markPenaltyOfSource(cond.sourceId) : null);
      entries.push({ label: cond.label.toLowerCase(), rule: { ...rule, when: [markReminderWords(n, 'its marker')] } });
      continue;
    }
    entries.push({ label: cond.label.toLowerCase(), rule });
  }
  if (isDying(c) && !seen.has('unconscious')) entries.push({ label: 'dying', rule: CONDITION_RULES.dying });

  const worst: Record<'cover' | 'concealment', { value: number; label: string } | null> = { cover: null, concealment: null };
  for (const { label, rule } of entries) {
    if (rule.attack) { out.attack += rule.attack; out.why.attack.push(label); }
    if (rule.defenses) { out.defenses += rule.defenses; out.why.defenses.push(label); }
    if (rule.grantsCA) {
      out.grantsCA = rule.grantsCA === 'all' || out.grantsCA === 'all' ? 'all' : 'melee';
      out.why.ca.push(label);
    }
    if (rule.against) {
      const w = worst[rule.against.kind];
      if (!w || rule.against.value < w.value) worst[rule.against.kind] = { value: rule.against.value, label };
    }
    if (rule.actions) {
      if (out.actions == null || ACTION_RANK.indexOf(rule.actions) < ACTION_RANK.indexOf(out.actions)) out.actions = rule.actions;
      out.why.actions.push(label);
    }
    if (rule.noReactions) out.noReactions = true;
    if (rule.noMove) { out.movement = 'none'; out.why.movement.push(label); }
    else if (rule.speed != null) {
      if (out.movement !== 'none') out.movement = out.movement == null ? rule.speed : Math.min(out.movement, rule.speed);
      out.why.movement.push(label);
    }
    if (rule.halfDealt) { out.halfDealt = true; out.why.dealt.push(label); }
    if (rule.halfTaken) { out.halfTaken = true; out.why.damage.push(label); }
    if (rule.resistAll) { out.resistAll = Math.max(out.resistAll, rule.resistAll); out.why.damage.push(label); }
    for (const w of rule.when ?? []) if (!out.notes.includes(w)) out.notes.push(w);
  }
  for (const w of [worst.cover, worst.concealment]) {
    if (!w) continue;
    out.attackersTake += w.value;
    out.why.against.push(w.label);
  }
  return out;
}

/** A defense as the row should print it: the typed number with the conditions applied. */
export function effectiveDefense(base: number | null, e: ConditionEffects): number | null {
  return base == null ? null : base + e.defenses;
}

function signedNum(n: number): string {
  return n >= 0 ? `+${n}` : `−${Math.abs(n)}`;
}

export interface EffectChip {
  key: string;
  text: string;
  /** 'bad' = worse for the creature, 'good' = better, 'info' = neither. */
  tone: 'bad' | 'good' | 'info';
  /** Which conditions it came from. */
  why: string;
}

/** The short chips the row prints under its defenses — numbers first, then what it may do. */
export function effectChips(e: ConditionEffects): EffectChip[] {
  const out: EffectChip[] = [];
  const why = (k: keyof ConditionEffects['why']): string => e.why[k].join(', ');
  if (e.attack) out.push({ key: 'attack', text: `Attacks ${signedNum(e.attack)}`, tone: e.attack < 0 ? 'bad' : 'good', why: why('attack') });
  if (e.defenses) out.push({ key: 'defenses', text: `Defenses ${signedNum(e.defenses)}`, tone: e.defenses < 0 ? 'bad' : 'good', why: why('defenses') });
  if (e.grantsCA === 'all') out.push({ key: 'ca', text: 'Grants CA (+2 to hit it)', tone: 'bad', why: why('ca') });
  else if (e.grantsCA === 'melee') out.push({ key: 'ca', text: 'Grants CA to melee', tone: 'bad', why: why('ca') });
  if (e.attackersTake) out.push({ key: 'against', text: `Attacks vs it ${signedNum(e.attackersTake)}`, tone: 'good', why: why('against') });
  if (e.actions === 'none') out.push({ key: 'actions', text: 'No actions', tone: 'bad', why: why('actions') });
  else if (e.actions === 'freeOnly') out.push({ key: 'actions', text: 'Free actions only', tone: 'bad', why: why('actions') });
  else if (e.actions === 'dominated') out.push({ key: 'actions', text: 'Dominator picks its action', tone: 'bad', why: why('actions') });
  else if (e.actions === 'one') out.push({ key: 'actions', text: e.noReactions ? 'One action, no OAs or immediates' : 'One action', tone: 'bad', why: why('actions') });
  if (e.movement === 'none') out.push({ key: 'movement', text: 'Can’t move', tone: 'bad', why: why('movement') });
  else if (typeof e.movement === 'number') out.push({ key: 'movement', text: `Speed ${e.movement}`, tone: 'bad', why: why('movement') });
  if (e.halfDealt) out.push({ key: 'dealt', text: 'Deals half damage', tone: 'bad', why: why('dealt') });
  if (e.halfTaken) out.push({ key: 'taken', text: 'Takes half damage', tone: 'good', why: why('damage') });
  if (e.resistAll) out.push({ key: 'resist', text: `Resist ${e.resistAll} all`, tone: 'good', why: why('damage') });
  e.notes.forEach((n, i) => out.push({ key: `note${i}`, text: n, tone: 'info', why: '' }));
  return out;
}

export interface TurnNotice {
  combatantId: string;
  combatantName: string;
  text: string;
}

/**
 * What the creature whose turn is starting may still do — read aloud at the
 * table before it acts, which is when a dazed ogre's one action matters. A
 * dying character gets nothing here: its death save prompt already says it.
 */
export function startOfTurnNotices(state: TrackerState, combatantId: string): TurnNotice[] {
  const c = state.combatants.find(x => x.id === combatantId);
  if (!c || isDead(c) || isDying(c)) return [];
  const e = conditionEffects(c);
  const parts: string[] = [];
  const labels: string[] = [];
  const from = (xs: string[]): void => { for (const x of xs) if (!labels.includes(x)) labels.push(x); };
  if (e.actions) {
    if (e.actions === 'none') parts.push('no actions this turn');
    else if (e.actions === 'freeOnly') parts.push('free actions only this turn');
    else if (e.actions === 'dominated') parts.push('its dominator chooses its one action');
    else parts.push(`one action this turn (a standard, a move or a minor)${e.noReactions ? ', and no immediate or opportunity actions' : ''}`);
    from(e.why.actions);
  }
  // A creature with no actions has nothing else worth saying on its turn.
  if (e.actions !== 'none' && e.actions !== 'freeOnly') {
    if (e.movement === 'none') { parts.push('cannot leave its square'); from(e.why.movement); }
    else if (typeof e.movement === 'number') { parts.push(`speed ${e.movement}`); from(e.why.movement); }
    if (e.attack) { parts.push(`attacks ${signedNum(e.attack)}`); from(e.why.attack); }
    if (e.halfDealt) { parts.push('its attacks deal half damage'); from(e.why.dealt); }
  }
  if (!parts.length) return [];
  return [{ combatantId: c.id, combatantName: c.name, text: `${labels.join(', ')}: ${parts.join('; ')}.` }];
}

// ───────────────────────── sharing the board as text ─────────────────────────

/**
 * The initiative order as plain text, for pasting into a group chat.
 *
 * Monsters give away nothing but bloodied — a table reading exact monster hit
 * points in Discord is a table the DM has stopped running. Characters show
 * their own numbers, because the players already know them.
 */
export function encounterAsText(state: TrackerState, conditionText: (c: TrackedCondition) => string = c => c.label): string {
  const order = orderedCombatants(state.combatants);
  if (order.length === 0) return 'Encounter Tracker — nobody in the order yet.';

  const lines: string[] = [];
  lines.push(state.started ? `Round ${state.round}` : 'Round — (not started)');

  order.forEach((c, i) => {
    const marker = c.id === state.activeId ? '>' : ' ';
    const init = c.initiative == null ? '--' : String(c.initiative);
    const bits: string[] = [];
    if (isDead(c)) bits.push('dead');
    else if (isDying(c)) bits.push('dying');
    else if (c.kind === 'pc') bits.push(c.maxHp > 0 ? `${c.hp}/${c.maxHp} HP${isBloodied(c) ? ', bloodied' : ''}` : 'HP not set');
    else bits.push(isBloodied(c) ? 'bloodied' : 'unbloodied');
    if (c.minion) bits.push('minion');
    if (c.tempHp > 0) bits.push(`${c.tempHp} temp`);
    const conds = c.conditions.map(conditionText).filter(Boolean);
    if (conds.length) bits.push(conds.join('; '));
    lines.push(`${marker} ${i + 1}. ${init.padStart(2, ' ')} ${c.name} — ${bits.join(' · ')}`);
  });

  return lines.join('\n');
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
function num(v: unknown, fallback: number | null): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

// ──────────────────────── Encounter Builder hand-off ────────────────────────

export interface EncounterDraft {
  name: string;
  rows: DraftRow[];
}

export interface DraftRow {
  name: string;
  level: number | null;
  qty: number;
  entryId: string;
  role: string;
  ally: boolean;
  /** The Monster Builder block a homebrew row carries ('' for compendium and custom rows). */
  monsterData: string;
  /** The two halves of `role`, kept apart for the stand-in a custom row is built from. */
  groupRole: string;
  combatRole: string;
}

/**
 * The Encounter Builder autosaves its working encounter to localStorage on
 * every edit, so the tracker can pull the roster without Firestore and without
 * a sign-in. SAVED encounters live in Firestore and are not read here.
 *
 * Names, quantities and entry ids come across, and a homebrew row's own block
 * (`monsterData`) with them — a Monster Builder monster has no compendium entry
 * to fetch, so without it the row arrived with no hit points and no powers.
 */
export function readEncounterDraft(raw: unknown): EncounterDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const roster = Array.isArray(o.roster) ? o.roster : [];
  const rows: DraftRow[] = roster
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map(r => ({
      name: str(r.name) || 'Monster',
      level: num(r.level, null),
      qty: Math.max(1, Math.min(40, num(r.qty, 1) ?? 1)),
      entryId: str(r.entryId),
      role: [str(r.groupRole), str(r.role)].filter(Boolean).join(' '),
      ally: r.ally === true,
      monsterData: str(r.monsterData),
      groupRole: str(r.groupRole),
      combatRole: str(r.role),
    }));
  if (rows.length === 0) return null;
  return { name: str(o.name) || 'Untitled Encounter', rows };
}

// ─────────────────── statblocks the compendium cannot give back ───────────────────

/**
 * Where the rows' own statblocks live: a homebrew monster's block, a stand-in
 * generated for a custom row. The compendium's monsters are fetched again by
 * entry id whenever a row is opened; these have nowhere to be fetched FROM, so
 * the tracker keeps them — in their own slot, outside the undo stack, so fifty
 * snapshots do not carry fifty copies of every block.
 */
export const TRACKER_BLOCKS_KEY = 'heroic4e_encounter_tracker_blocks_v1';

/**
 * A stable id for one block: the same JSON always lands on the same id, so two
 * imports of the same homebrew monster share one stored copy.
 */
export function localBlockId(json: string): string {
  // djb2, 32-bit — only has to tell blocks apart inside one browser's tracker.
  let h = 5381;
  for (let i = 0; i < json.length; i++) h = ((h << 5) + h + json.charCodeAt(i)) | 0;
  return `lb-${(h >>> 0).toString(36)}-${json.length.toString(36)}`;
}

/** Every block id the live board or any undo snapshot still points at. */
export function referencedBlockIds(doc: TrackerDoc): Set<string> {
  const out = new Set<string>();
  const scan = (s: TrackerState): void => { for (const c of s.combatants) if (c.blockId) out.add(c.blockId); };
  scan(doc.state);
  for (const h of doc.history) scan(h.state);
  return out;
}

/**
 * Drop the blocks nothing points at any more. A block an undo snapshot still
 * names is kept: Undo can bring its row back, and the row should come back
 * with its statblock.
 */
export function pruneBlocks<T>(blocks: Record<string, T>, doc: TrackerDoc): Record<string, T> {
  const keep = referencedBlockIds(doc);
  const out: Record<string, T> = {};
  for (const [id, b] of Object.entries(blocks)) if (keep.has(id)) out[id] = b;
  return out;
}

/**
 * Two ogres become "Ogre 1" and "Ogre 2"; a lone ogre stays "Ogre". Numbering
 * is what lets a DM at a physical table say which one is bloodied.
 */
export function expandDraftRow(row: DraftRow): string[] {
  if (row.qty <= 1) return [row.name];
  return Array.from({ length: row.qty }, (_, i) => `${row.name} ${i + 1}`);
}

/**
 * A parsed statblock, as much of it as a row needs. Structural on purpose:
 * the compendium loader, the saved-encounter resolver and the Monster Builder
 * all produce `Monster` from `@heroic4e/shared`, and this module stays
 * import-free so its tests run on a literal.
 */
export interface StatblockSeed {
  name: string;
  level?: number | null;
  role?: string;
  groupRole?: string;
  hp?: number;
  hpOverride?: number;
  ac?: number;
  acOverride?: number;
  fortitude?: number;
  fortOverride?: number;
  reflex?: number;
  refOverride?: number;
  will?: number;
  willOverride?: number;
  initiative?: number;
  initiativeOverride?: number;
  entryUuid?: string;
  powers?: Array<{ id?: string; name?: string; usage?: string; rechargeValue?: number }>;
}

/**
 * One row from one statblock — the single path every monster add goes
 * through, so a compendium search, a draft import and a saved encounter all
 * produce the same row.
 *
 * Minions are the reason this exists: they come out of the parser with the
 * hit points of the thing they imitate on some entries and 1 on others, and
 * the rule is simply one (MM p.7). The row keeps the flag as well as the
 * number, because the other half of the rule — a miss deals it no damage —
 * is something only the DM can enforce.
 */
export function combatantFromStatblock(
  m: StatblockSeed, index = 0, total = 1, patch: Partial<Combatant> = {},
): Combatant {
  const minion = (m.groupRole ?? '').toLowerCase() === 'minion';
  const hp = minion ? 1 : Math.max(0, Math.floor(m.hpOverride ?? m.hp ?? 0));
  const pick = (a?: number, b?: number): number | null => {
    const v = a ?? b;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  return makeCombatant({
    name: total > 1 ? `${m.name} ${index + 1}` : m.name,
    kind: 'monster',
    level: pick(m.level ?? undefined, undefined),
    role: [m.groupRole, m.role].filter(Boolean).join(' '),
    hp,
    maxHp: hp,
    minion,
    initiativeBonus: m.initiativeOverride ?? m.initiative ?? 0,
    ac: pick(m.acOverride, m.ac),
    fortitude: pick(m.fortOverride, m.fortitude),
    reflex: pick(m.refOverride, m.reflex),
    will: pick(m.willOverride, m.will),
    entryId: m.entryUuid ?? '',
    recharge: rechargeFromPowers(m.powers),
    ...patch,
  });
}

/** 0.8.367 (lane C): the mark penalty a row's marker gives — the row named as the condition's source, else the printed 2. */
export function markPenaltyOfSource(state: TrackerState, sourceId: string | null | undefined): number {
  return markPenaltyNumber(sourceId ? state.combatants.find(x => x.id === sourceId)?.markPenalty : null);
}
