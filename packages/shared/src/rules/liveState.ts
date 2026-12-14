/**
 * Pure state-transition functions for character live-session state.
 *
 * Each function takes the current CharacterLiveState and returns a partial
 * patch to write (Firestore updateDoc semantics), or null when the action is
 * a no-op. No I/O here — useLiveState wraps these with Firestore plumbing,
 * which keeps the 4e rules testable without a database.
 *
 * Rules references: PHB 293 (temp HP), PHB 291 (healing surges),
 * PHB 259 (action points), PHB 286-287 (milestones), RC 172 (dying).
 */

import type { CharacterLiveState } from '../types.js';
import { keepConsumedMarks } from './itemDailyBudget.js';

export type LivePatch = Partial<CharacterLiveState> | null;

/** Surge value: cached from the build when available, else PHB base ¼ max HP. */
export function surgeValueOf(state: CharacterLiveState): number {
  return state.surgeValue ?? Math.floor(state.maxHp / 4);
}

/** Recompute the auto-managed conditions (bloodied, dying) for a given HP.
 *  Preserves every manually-applied condition and their order. */
export function autoConditions(conditions: string[], currentHp: number, maxHp: number): string[] {
  const next = conditions.filter(c => c !== 'bloodied' && c !== 'dying');
  if (currentHp <= Math.floor(maxHp / 2)) next.push('bloodied');
  if (currentHp <= 0) next.push('dying');
  return next;
}

/** Damage: temporary HP absorbs first (PHB 293), the remainder comes off
 *  real HP (floored at 0 — dying takes over from there). */
export function applyDamage(state: CharacterLiveState, amount: number): LivePatch {
  if (amount <= 0) return null;
  const absorbed = Math.min(state.tempHp, amount);
  const tempHp = state.tempHp - absorbed;
  const currentHp = Math.max(0, state.currentHp - (amount - absorbed));
  // 0.8.351 (B-RULES2): a stabilized dying character who takes damage makes death saves again (Heal skill text).
  const unstable = amount > absorbed && state.deathSaves?.stabilized
    ? { deathSaves: { ...state.deathSaves, stabilized: false } } : {};
  return {
    tempHp,
    currentHp,
    conditions: autoConditions(state.conditions, currentHp, state.maxHp),
    ...unstable,
  };
}

/** Healing: raises real HP only, clamped to max. Temp HP is its own pool and
 *  is never touched by healing — and never lets HP sit above max. */
export function applyHealing(state: CharacterLiveState, amount: number): LivePatch {
  if (amount <= 0) return null;
  const currentHp = Math.min(state.maxHp, state.currentHp + amount);
  // 0.8.351 (B-RULES2): conscious again — the stabilized mark goes; failed death saves stand until a rest.
  const awake = currentHp > 0 && state.deathSaves?.stabilized
    ? { deathSaves: { ...state.deathSaves, stabilized: false } } : {};
  return {
    currentHp,
    conditions: autoConditions(state.conditions, currentHp, state.maxHp),
    ...awake,
  };
}

/** Direct HP entry (corrections). Clamped to [0, maxHp]. */
export function setHpDirect(state: CharacterLiveState, value: number): LivePatch {
  const currentHp = Math.max(0, Math.min(value, state.maxHp));
  return {
    currentHp,
    conditions: autoConditions(state.conditions, currentHp, state.maxHp),
  };
}

/** Spend a healing surge. `heal: false` covers powers that burn a surge for a
 *  non-healing effect. `extraHp` is added on top of surge value when healing
 *  (e.g. a leader power's bonus dice, entered manually). */
export function spendSurge(
  state: CharacterLiveState,
  opts: { heal: boolean; extraHp?: number },
): LivePatch {
  if (state.surgesUsed >= state.maxSurges) return null;
  const patch: Partial<CharacterLiveState> = { surgesUsed: state.surgesUsed + 1 };
  if (opts.heal) {
    const healed = applyHealing(state, surgeValueOf(state) + (opts.extraHp ?? 0));
    if (healed) Object.assign(patch, healed);
  }
  return patch;
}

/** Manual correction stepper on surges used. Clamped to [0, maxSurges]. */
export function adjustSurgesUsed(state: CharacterLiveState, delta: number): LivePatch {
  const surgesUsed = Math.max(0, Math.min(state.maxSurges, state.surgesUsed + delta));
  if (surgesUsed === state.surgesUsed) return null;
  return { surgesUsed };
}

/** Milestone reached (every 2 encounters, PHB 259): grants an action point. */
export function addMilestone(state: CharacterLiveState): LivePatch {
  return {
    milestones: state.milestones + 1,
    actionPoints: state.actionPoints + 1,
  };
}

/** Undo a milestone (correction): removes the action point it granted,
 *  floored at 0 in case the AP was already spent. */
export function removeMilestone(state: CharacterLiveState): LivePatch {
  if (state.milestones <= 0) return null;
  return {
    milestones: state.milestones - 1,
    actionPoints: Math.max(0, state.actionPoints - 1),
  };
}

/** Spend an action point. Spending has no milestone side effect — milestones
 *  are earned from encounters, never from spending. */
export function spendActionPoint(state: CharacterLiveState): LivePatch {
  if (state.actionPoints <= 0) return null;
  return { actionPoints: state.actionPoints - 1 };
}

/** Direct AP entry (corrections). Floored at 0. */
export function setActionPoints(state: CharacterLiveState, value: number): LivePatch {
  const actionPoints = Math.max(0, Math.floor(value));
  if (!Number.isFinite(actionPoints) || actionPoints === state.actionPoints) return null;
  return { actionPoints };
}

/** Toggle a situational item Property-effect on/off for this session, keyed
 *  `${itemId}:${effectId}`. `enabled` sets the override explicitly; passing
 *  undefined flips the current effective value (needs the builder default so
 *  the first flip goes the intuitive direction). Overrides sync to viewers
 *  and clear on an extended rest. */
export function toggleItemEffect(
  state: CharacterLiveState,
  key: string,
  enabled: boolean,
): LivePatch {
  const current = state.itemEffectOverrides ?? {};
  if (current[key] === enabled) return null;
  return { itemEffectOverrides: { ...current, [key]: enabled } };
}

// ── Diseases (DMG p.49: the disease track) ──────────────────
// Diseases deliberately survive extendedRestPatch — an extended rest is when
// the Endurance check happens, moving the stage up or down, not a cure.

export type TrackedDisease = NonNullable<CharacterLiveState['diseases']>[number];

/** Contract a disease. The caller supplies the id (reducers stay pure).
 *  No-op on duplicate id or blank name. Stage clamps into [0, maxStage]. */
export function addDisease(state: CharacterLiveState, disease: TrackedDisease): LivePatch {
  const list = state.diseases ?? [];
  if (!disease.name.trim() || list.some(d => d.id === disease.id)) return null;
  const maxStage = Math.max(1, Math.floor(disease.maxStage));
  const stage = Math.min(Math.max(1, Math.floor(disease.stage)), maxStage);
  return { diseases: [...list, { ...disease, name: disease.name.trim().slice(0, 80), stage, maxStage }] };
}

export function removeDisease(state: CharacterLiveState, id: string): LivePatch {
  const list = state.diseases ?? [];
  if (!list.some(d => d.id === id)) return null;
  return { diseases: list.filter(d => d.id !== id) };
}

/** Move a disease along its track (the extended-rest Endurance check, or a
 *  Cure Disease ritual). Clamped to [0, maxStage]; stage 0 = cured. */
export function setDiseaseStage(state: CharacterLiveState, id: string, stage: number): LivePatch {
  const list = state.diseases ?? [];
  const d = list.find(x => x.id === id);
  if (!d) return null;
  const next = Math.min(Math.max(0, Math.floor(stage)), d.maxStage);
  if (!Number.isFinite(next) || next === d.stage) return null;
  return { diseases: list.map(x => (x.id === id ? { ...x, stage: next } : x)) };
}

/** Extended rest (PHB 263): full HP, surges back, action points reset to
 *  exactly 1, milestones cleared, all conditions and per-day usage cleared.
 *  Diseases persist (their Endurance check is part of the rest, handled by
 *  the rest UI via setDiseaseStage). */
export function extendedRestPatch(state: CharacterLiveState): Partial<CharacterLiveState> {
  return {
    currentHp: state.maxHp,
    tempHp: 0,
    surgesUsed: 0,
    actionPoints: 1,
    milestones: 0,
    conditions: [],
    saveEnds: [],
    conditionDurations: {},
    customEffects: [],
    turnState: null,
    ongoingDamage: [],
    tempResistances: [],
    // 0.8.353 (O-ITEMS2): a drunk potion is gone — a consumable stack's marks (`consumed:<row>`) survive the rest, as they
    // do at the campaign table (usePowerUsage.extendedRest); every other use comes back.
    powersUsed: keepConsumedMarks(state.powersUsed),
    powerUsesSpent: keepConsumedMarks(state.powerUsesSpent),
    itemsUsed: {},
    itemEffectOverrides: {},
    deathSaves: { successes: 0, failures: 0 },
  };
}

/** Short rest: spend N surges, heal N × surge value. Power resets are
 *  handled separately (the modal clears encounter-tagged ids). */
export function shortRestPatch(state: CharacterLiveState, surgesSpent: number): LivePatch {
  const spend = Math.max(0, Math.min(surgesSpent, state.maxSurges - state.surgesUsed));
  // 0.8.351 (B-RULES2): failed death saves count only "before … a short or an extended rest" (Dying and Death).
  const ds = state.deathSaves;
  const clearFails = ds && (ds.failures > 0 || ds.successes > 0)
    ? { deathSaves: { successes: 0, failures: 0, ...(ds.stabilized ? { stabilized: true } : {}) } } : {};
  if (spend === 0) return Object.keys(clearFails).length ? clearFails : null;
  const healed = applyHealing(state, spend * surgeValueOf(state));
  return {
    surgesUsed: state.surgesUsed + spend,
    ...(healed ?? {}),
    ...clearFails,
    ...(healed?.deathSaves ? { deathSaves: { successes: 0, failures: 0 } } : {}),
  };

}

// ── Turn engine (PHB 267: the combat round; RC 194: durations) ──

export type ActionKind = 'standard' | 'move' | 'minor' | 'immediate';
export type DurationTag = 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter';

const FRESH_ACTIONS = { standard: true, move: true, minor: true, immediate: true };

export function startEncounter(state: CharacterLiveState): LivePatch {
  if (state.turnState?.inEncounter) return null;
  return { turnState: { inEncounter: true, round: 1, actions: { ...FRESH_ACTIONS } } };
}

/** Remove the given condition ids plus their saveEnds/duration bookkeeping. */
function expireConditions(state: CharacterLiveState, ids: string[]): Partial<CharacterLiveState> {
  if (ids.length === 0) return {};
  const gone = new Set(ids);
  const durations = { ...(state.conditionDurations ?? {}) };
  for (const id of ids) delete durations[id];
  return {
    conditions: state.conditions.filter(c => !gone.has(c)),
    saveEnds: (state.saveEnds ?? []).filter(c => !gone.has(c)),
    conditionDurations: durations,
  };
}

/** Condition ids carrying the given duration tag (active conditions only). */
export function conditionsWithDuration(state: CharacterLiveState, tag: DurationTag): string[] {
  const durations = state.conditionDurations ?? {};
  return state.conditions.filter(c => durations[c] === tag);
}

// ── Custom timed effects (turn engine v2) ───────────────────
// Free-text table effects with the same turn-relative expiry the condition
// tags use, or 'manual'. Pure add/remove; expiry is woven into the SAME
// startTurn/endTurn/endEncounter cycle (not a parallel one).

export type CustomEffect = NonNullable<CharacterLiveState['customEffects']>[number];

/** Add a custom effect. The caller supplies the id (reducers stay pure —
 *  no clock/random in shared rules). No-op if the id already exists. */
export function addCustomEffect(state: CharacterLiveState, effect: CustomEffect): LivePatch {
  const list = state.customEffects ?? [];
  if (!effect.label.trim() || list.some(e => e.id === effect.id)) return null;
  return { customEffects: [...list, { ...effect, label: effect.label.trim().slice(0, 80) }] };
}

export function removeCustomEffect(state: CharacterLiveState, id: string): LivePatch {
  const list = state.customEffects ?? [];
  if (!list.some(e => e.id === id)) return null;
  return { customEffects: list.filter(e => e.id !== id) };
}

/** customEffects with the given duration removed — {} when nothing expires. */
function expireCustomEffects(
  state: CharacterLiveState,
  tag: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter',
): Partial<CharacterLiveState> {
  const list = state.customEffects ?? [];
  const keep = list.filter(e => e.duration !== tag);
  return keep.length === list.length ? {} : { customEffects: keep };
}

/** Labels of custom effects that would expire on the given boundary —
 *  surfaced in the start/end-turn prompt panels alongside conditions. */
export function customEffectsWithDuration(
  state: CharacterLiveState,
  tag: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter',
): CustomEffect[] {
  return (state.customEffects ?? []).filter(e => e.duration === tag);
}

/** End of the encounter: turn tracking stops, encounter-duration conditions
 *  and custom effects expire. Temp resistances persist (a potion can outlast
 *  the fight). */
export function endEncounter(state: CharacterLiveState): LivePatch {
  if (!state.turnState) return null;
  return {
    turnState: null,
    ...expireConditions(state, conditionsWithDuration(state, 'encounter')),
    ...expireCustomEffects(state, 'encounter'),
  };
}

/** Start of your turn: start-of-turn conditions + custom effects expire,
 *  action chips refresh. Ongoing damage and regeneration are applied
 *  separately by the UI (each individually confirmable) via
 *  applyDamage/applyHealing. */
export function startTurn(state: CharacterLiveState): LivePatch {
  if (!state.turnState?.inEncounter) return null;
  return {
    turnState: { ...state.turnState, actions: { ...FRESH_ACTIONS } },
    ...expireConditions(state, conditionsWithDuration(state, 'startOfMyNextTurn')),
    ...expireCustomEffects(state, 'startOfMyNextTurn'),
  };
}

/** End of your turn: end-of-turn conditions + custom effects expire, the
 *  round advances. Save-ends rolls are individual (rollSave) and happen
 *  before this. */
export function endTurn(state: CharacterLiveState): LivePatch {
  if (!state.turnState?.inEncounter) return null;
  return {
    turnState: { ...state.turnState, round: state.turnState.round + 1 },
    ...expireConditions(state, conditionsWithDuration(state, 'endOfMyNextTurn')),
    ...expireCustomEffects(state, 'endOfMyNextTurn'),
  };
}

export function useAction(state: CharacterLiveState, kind: ActionKind): LivePatch {
  if (!state.turnState?.inEncounter || !state.turnState.actions[kind]) return null;
  return { turnState: { ...state.turnState, actions: { ...state.turnState.actions, [kind]: false } } };
}

export function restoreAction(state: CharacterLiveState, kind: ActionKind): LivePatch {
  if (!state.turnState?.inEncounter || state.turnState.actions[kind]) return null;
  return { turnState: { ...state.turnState, actions: { ...state.turnState.actions, [kind]: true } } };
}

/** Set (or clear, with null) a condition's turn-relative duration tag. */
export function setConditionDuration(
  state: CharacterLiveState,
  conditionId: string,
  tag: DurationTag | null,
): LivePatch {
  const durations = { ...(state.conditionDurations ?? {}) };
  if (tag === null) {
    if (!(conditionId in durations)) return null;
    delete durations[conditionId];
  } else {
    if (durations[conditionId] === tag) return null;
    durations[conditionId] = tag;
  }
  return { conditionDurations: durations };
}

export function setRegeneration(
  state: CharacterLiveState,
  regen: { amount: number; whileBloodiedOnly: boolean } | null,
): LivePatch {
  if (regen && (!Number.isFinite(regen.amount) || regen.amount <= 0)) return null;
  return { regeneration: regen };
}

/** Whether regeneration applies right now (RC 195: regen needs HP > 0;
 *  while-bloodied variants also need bloodied). */
export function regenApplies(state: CharacterLiveState): boolean {
  const r = state.regeneration;
  if (!r || r.amount <= 0) return false;
  if (state.currentHp <= 0) return false;
  if (r.whileBloodiedOnly && state.currentHp > Math.floor(state.maxHp / 2)) return false;
  return true;
}

/** Map a power's action type text to the chip it spends (null = spends none). */
export function actionKindForPower(actionType: string | null | undefined): ActionKind | null {
  const t = (actionType ?? '').toLowerCase();
  if (t.startsWith('standard')) return 'standard';
  if (t.startsWith('move')) return 'move';
  if (t.startsWith('minor')) return 'minor';
  if (t.startsWith('imm')) return 'immediate'; // Immediate Interrupt / Reaction / "Imm."
  return null; // Free, No Action, Opportunity, unknown
}

/**
 * Re-sync cached build maxima into a live doc when the build has changed
 * since the doc was created (leveling, retraining, item swaps).
 *
 * - maxHp rises by Δ → currentHp rises by the same Δ (how 4e leveling works).
 * - maxHp falls → currentHp clamps to the new max.
 * - Always clamps currentHp ≤ maxHp, which also self-heals docs left with
 *   overheal by the old `maxHp + tempHp` clamp bug.
 * - surgesUsed clamps to the new maxSurges when the max shrank.
 * - Skips entirely (returns null) when the build numbers are absent/invalid —
 *   an unhydrated store must never zero out a live doc.
 */
export function resyncFromBuild(
  state: CharacterLiveState,
  build: { maxHp: number | null | undefined; maxSurges: number | null | undefined; surgeValue?: number | null },
): LivePatch {
  if (typeof build.maxHp !== 'number' || build.maxHp <= 0) return null;
  if (typeof build.maxSurges !== 'number' || build.maxSurges < 0) return null;

  const patch: Partial<CharacterLiveState> = {};

  if (build.maxHp !== state.maxHp) {
    const delta = build.maxHp - state.maxHp;
    patch.maxHp = build.maxHp;
    patch.currentHp = delta > 0
      ? state.currentHp + delta
      : Math.min(state.currentHp, build.maxHp);
  }

  // Overheal self-repair, independent of whether max changed
  const effectiveMax = patch.maxHp ?? state.maxHp;
  const effectiveCurrent = patch.currentHp ?? state.currentHp;
  if (effectiveCurrent > effectiveMax) patch.currentHp = effectiveMax;

  if (build.maxSurges !== state.maxSurges) {
    patch.maxSurges = build.maxSurges;
    if (state.surgesUsed > build.maxSurges) patch.surgesUsed = build.maxSurges;
  }

  if (typeof build.surgeValue === 'number' && build.surgeValue > 0 && build.surgeValue !== state.surgeValue) {
    patch.surgeValue = build.surgeValue;
  }

  if (Object.keys(patch).length === 0) return null;

  // HP or max changed → bloodied/dying thresholds may have moved
  if (patch.currentHp !== undefined || patch.maxHp !== undefined) {
    patch.conditions = autoConditions(
      state.conditions,
      patch.currentHp ?? state.currentHp,
      patch.maxHp ?? state.maxHp,
    );
  }
  return patch;
}
