/**
 * useCombatResources — 4e combat resource tracking.
 *
 * Manages healing surges, action points, defender marks, second wind,
 * and short/extended rest automation for a single character in the VTT.
 *
 * Syncs state to Firestore via the character live state document.
 */

import { ref, computed, type Ref } from 'vue';
import type { SavedBuild } from './useSaveLoad.js';
import type { ActiveCondition, ConditionDuration } from '../data/conditions4e.js';
import { judgeDeathSave, healCheckStabilizes, DEATH_SAVE_FAILURES_TO_DIE, type DeathSaveTrack, type DeathSaveResult } from '@heroic4e/shared/rules/deathSaves.js';

export interface CombatResourceState {
  currentHp: number;
  maxHp: number;
  tempHp: number;
  surgesRemaining: number;
  surgesPerDay: number;
  surgeValue: number;
  actionPoints: number;
  milestones: number;
  secondWindUsed: boolean;
  /** 0.8.351 (B-RULES2): `failures` since the last rest; `stabilized` by a DC 15 Heal check. `successes` unused (4e
   *  has no success track; old docs may carry one). */
  deathSaves: DeathSaveTrack;
  activeConditions: ActiveCondition[];
  markedBy: string | null;       // Name of the character marking this one
  markSource: string | null;     // Power/feature that created the mark
  /** Free-text table notes — lives with combat state because it changes
   *  during play (tracker wCNsmf0U: "most important thing any
   *  character sheet can have"). */
  notes?: string;
}

export function useCombatResources(
  build: Ref<SavedBuild | null>,
  /** Initial HP/surges from Firestore live state. If null, use defaults from build. */
  initialState: Ref<Partial<CombatResourceState> | null>,
) {
  // ── Core HP ───────────────────────────────────────────────

  const currentHp = ref(0);
  const maxHp = ref(0);
  const tempHp = ref(0);

  // ── Healing Surges ────────────────────────────────────────

  const surgesRemaining = ref(0);
  const surgesPerDay = ref(0);
  /** Builder-computed surge value (cachedStats) — feats/items like Belt of
   *  Vigor raise it above the floor(maxHp/4) fallback. */
  const surgeValueOverride = ref<number | null>(null);
  const surgeValue = computed(() => surgeValueOverride.value ?? Math.floor(maxHp.value / 4));

  // ── Action Points ─────────────────────────────────────────

  const actionPoints = ref(1);
  const milestones = ref(0);

  // ── Second Wind ───────────────────────────────────────────

  const secondWindUsed = ref(false);

  // ── Death Saves ───────────────────────────────────────────

  const deathSaves = ref<DeathSaveTrack>({ successes: 0, failures: 0 });

  // ── Conditions ────────────────────────────────────────────

  const activeConditions = ref<ActiveCondition[]>([]);

  // ── Mark ───────────────────────────────────────────────────

  const markedBy = ref<string | null>(null);
  const markSource = ref<string | null>(null);
  const notes = ref('');

  // ── Computed ──────────────────────────────────────────────

  const isBloodied = computed(() => currentHp.value > 0 && currentHp.value <= maxHp.value / 2);
  const isDying = computed(() => currentHp.value <= 0);
  /** 0.8.360: failed death saves that kill this character (the saved stamp's `deathSavesToDie`; the table page sets it). */
  const deathSavesToDie = ref(DEATH_SAVE_FAILURES_TO_DIE);
  const isDead = computed(() => deathSaves.value.failures >= deathSavesToDie.value);
  // 0.8.351 (B-RULES2): stabilized = a Heal check (DC 15) said so — never three 10+ saves (not a 4e rule).
  const isStabilized = computed(() => currentHp.value <= 0 && !!deathSaves.value.stabilized);
  const hpPercent = computed(() => maxHp.value > 0 ? Math.max(0, (currentHp.value / maxHp.value) * 100) : 0);

  const conditionIds = computed(() => activeConditions.value.map(c => c.conditionId));

  // ── Initialize from build + live state ────────────────────

  function initialize(): void {
    const b = build.value;
    const s = initialState.value;

    // Defaults from build (approximate — full computation needs builder store)
    const baseHp = s?.maxHp ?? 0;
    maxHp.value = baseHp || (s?.maxHp ?? 30); // fallback
    currentHp.value = s?.currentHp ?? maxHp.value;
    tempHp.value = s?.tempHp ?? 0;
    surgesPerDay.value = s?.surgesPerDay ?? 8;
    surgesRemaining.value = s?.surgesRemaining ?? surgesPerDay.value;
    actionPoints.value = s?.actionPoints ?? 1;
    milestones.value = s?.milestones ?? 0;
    secondWindUsed.value = s?.secondWindUsed ?? false;
    deathSaves.value = s?.deathSaves ?? { successes: 0, failures: 0 };
    activeConditions.value = s?.activeConditions ?? [];
    markedBy.value = s?.markedBy ?? null;
    markSource.value = s?.markSource ?? null;
    notes.value = s?.notes ?? '';
  }

  // ── HP Operations ─────────────────────────────────────────

  function applyDamage(amount: number): void {
    if (amount <= 0) return;

    let remaining = amount;

    // Temp HP absorbs first
    if (tempHp.value > 0) {
      const absorbed = Math.min(tempHp.value, remaining);
      tempHp.value -= absorbed;
      remaining -= absorbed;
    }

    currentHp.value -= remaining;

    // 0.8.351 (B-RULES2): failed death saves stand until a rest (Dying and Death: "three times before … a short or
    // an extended rest"), so falling again does not wipe them; real damage ends a stabilize.
    if (remaining > 0 && deathSaves.value.stabilized) {
      deathSaves.value = { ...deathSaves.value, stabilized: false };
    }
  }

  function applyHealing(amount: number): void {
    if (amount <= 0) return;
    // Healing the Dying: a dying character counts as having 0 hit points, then regains the healing.
    const from = Math.max(0, currentHp.value);
    // Can't heal above max
    currentHp.value = Math.min(maxHp.value, from + amount);
    // Conscious again: the stabilized mark goes; failed death saves stand until a rest (0.8.351, B-RULES2).
    if (currentHp.value > 0 && deathSaves.value.stabilized) {
      deathSaves.value = { ...deathSaves.value, stabilized: false };
    }
  }

  function setTempHp(amount: number): void {
    // Temp HP don't stack — take the higher value
    tempHp.value = Math.max(tempHp.value, amount);
  }

  // ── Healing Surges ────────────────────────────────────────

  /** Spend one healing surge (+ optional bonus HP from the healing power,
   *  e.g. Healing Word's extra 1d6). Returns HP healed (0 if none left). */
  function spendSurge(bonusHp = 0): number {
    if (surgesRemaining.value <= 0) return 0;
    surgesRemaining.value--;
    const healed = surgeValue.value + Math.max(0, bonusHp);
    applyHealing(healed);
    return healed;
  }

  /** Second Wind: standard action, spend 1 surge, heal surge value, +2 all defenses until next turn. */
  function secondWind(): boolean {
    if (secondWindUsed.value || surgesRemaining.value <= 0) return false;
    secondWindUsed.value = true;
    spendSurge();
    // Add +2 defenses condition (lasts until start of next turn)
    addCondition('secondWind', { type: 'untilStartOfNextTurn', whose: 'self' }, 'Second Wind');
    return true;
  }

  // ── Action Points ─────────────────────────────────────────

  function spendActionPoint(): boolean {
    if (actionPoints.value <= 0) return false;
    actionPoints.value--;
    return true;
  }

  function grantMilestone(): void {
    milestones.value++;
    actionPoints.value++;
  }

  // ── Death Saves ───────────────────────────────────────────

  /**
   * Roll a death saving throw (0.8.351, B-RULES2 — the 4e rule, shared rules/deathSaves): 9 or lower is a failure and
   * the third one before a rest kills; 10–19 changes nothing; 20+ spends a healing surge if one is left (hit points
   * count from 0) and wakes the character — with no surge, nothing happens. A stabilized character makes none.
   * @param preRolled Use an externally-rolled d20 (e.g. the shared dice log's roll) so the broadcast number and the
   *  applied number agree.
   */
  function rollDeathSave(preRolled?: number): {
    roll: number; result: DeathSaveResult | 'stable' | 'notDying' | 'dead'; failures: number; surgeSpent: boolean; dead: boolean;
    /** @deprecated always false from 0.8.351 — a death save never stabilizes. */
    stabilized: boolean;
  } {
    const roll = preRolled ?? Math.floor(Math.random() * 20) + 1;
    // 0.8.353 (T-RULES2): only the dying roll one. A character already dead (three failures) or up again changes nothing —
    // before, a stray roll on a dead character counted a fourth failure, and one on a conscious character a failure.
    if (deathSaves.value.failures >= deathSavesToDie.value) {
      return { roll, result: 'dead', failures: deathSaves.value.failures, surgeSpent: false, dead: true, stabilized: false };
    }
    if (currentHp.value > 0) {
      return { roll, result: 'notDying', failures: deathSaves.value.failures, surgeSpent: false, dead: false, stabilized: false };
    }
    if (deathSaves.value.stabilized) {
      return { roll, result: 'stable', failures: deathSaves.value.failures, surgeSpent: false, dead: false, stabilized: false };
    }
    const j = judgeDeathSave(roll, deathSaves.value.failures, deathSavesToDie.value);
    let surgeSpent = false;
    if (j.result === 'fail') {
      deathSaves.value = { ...deathSaves.value, successes: 0, failures: j.failures };
    } else if (j.result === 'surge' && surgesRemaining.value > 0) {
      spendSurge();
      surgeSpent = true;
    }
    return { roll, result: j.result, failures: j.failures, surgeSpent, dead: j.dead, stabilized: false };
  }

  /** A Heal check (DC 15) made by hand stabilizes a dying character. False (nothing changed) otherwise. */
  function stabilize(healTotal: number): boolean {
    if (currentHp.value > 0 || deathSaves.value.failures >= deathSavesToDie.value || deathSaves.value.stabilized) return false;
    if (!healCheckStabilizes(healTotal)) return false;
    deathSaves.value = { ...deathSaves.value, successes: 0, stabilized: true };
    return true;
  }

  function unstabilize(): void {
    if (deathSaves.value.stabilized) deathSaves.value = { ...deathSaves.value, stabilized: false };
  }

  // ── Conditions ────────────────────────────────────────────

  function addCondition(conditionId: string, duration: ConditionDuration, source: string): void {
    // Don't duplicate the same condition from the same source
    const existing = activeConditions.value.find(c => c.conditionId === conditionId && c.source === source);
    if (existing) return;
    activeConditions.value.push({ conditionId, duration, source });
  }

  function removeCondition(conditionId: string, source?: string): void {
    if (source) {
      activeConditions.value = activeConditions.value.filter(
        c => !(c.conditionId === conditionId && c.source === source),
      );
    } else {
      activeConditions.value = activeConditions.value.filter(c => c.conditionId !== conditionId);
    }
  }

  function hasCondition(conditionId: string): boolean {
    return activeConditions.value.some(c => c.conditionId === conditionId);
  }

  /** Process save-ends conditions at end of turn. Returns conditions that were saved against. */
  function processSaveEnds(): Array<{ conditionId: string; roll: number; saved: boolean }> {
    const results: Array<{ conditionId: string; roll: number; saved: boolean }> = [];

    for (const cond of [...activeConditions.value]) {
      if (cond.duration.type === 'saveEnds') {
        const roll = Math.floor(Math.random() * 20) + 1;
        const saved = roll >= 10;
        results.push({ conditionId: cond.conditionId, roll, saved });
        if (saved) {
          removeCondition(cond.conditionId, cond.source);
        }
      }
    }

    return results;
  }

  // ── Marks ─────────────────────────────────────────────────

  function markTarget(markerName: string, source: string): void {
    // 4e: most recent mark supersedes previous
    markedBy.value = markerName;
    markSource.value = source;
  }

  function removeMark(): void {
    markedBy.value = null;
    markSource.value = null;
  }

  // ── Rests ─────────────────────────────────────────────────

  function shortRest(surgesToSpend: number): void {
    // Spend surges (each heals surge value)
    for (let i = 0; i < surgesToSpend && surgesRemaining.value > 0; i++) {
      spendSurge();
    }
    // Refresh second wind
    secondWindUsed.value = false;
    // 0.8.351 (B-RULES2): failed death saves count only until a short or an extended rest.
    if (deathSaves.value.failures > 0 || deathSaves.value.successes > 0) {
      deathSaves.value = { successes: 0, failures: 0, ...(deathSaves.value.stabilized ? { stabilized: true } : {}) };
    }
    // Encounter powers refresh (handled by usePowerUsage.shortRest())
    // Conditions that last "encounter" are removed
    activeConditions.value = activeConditions.value.filter(c => c.duration.type !== 'encounter');
  }

  function extendedRest(): void {
    // Full HP restore
    currentHp.value = maxHp.value;
    tempHp.value = 0;
    // Full surge restore
    surgesRemaining.value = surgesPerDay.value;
    // Reset AP
    actionPoints.value = 1;
    milestones.value = 0;
    // Reset second wind
    secondWindUsed.value = false;
    // Reset death saves
    deathSaves.value = { successes: 0, failures: 0 };
    // Clear all conditions
    activeConditions.value = [];
    markedBy.value = null;
    markSource.value = null;
    // All powers refresh (handled by usePowerUsage.extendedRest())
  }

  // ── Snapshot for Firestore sync ───────────────────────────

  function getState(): CombatResourceState {
    return {
      currentHp: currentHp.value,
      maxHp: maxHp.value,
      tempHp: tempHp.value,
      surgesRemaining: surgesRemaining.value,
      surgesPerDay: surgesPerDay.value,
      surgeValue: surgeValue.value,
      actionPoints: actionPoints.value,
      milestones: milestones.value,
      secondWindUsed: secondWindUsed.value,
      deathSaves: { ...deathSaves.value },
      activeConditions: [...activeConditions.value],
      markedBy: markedBy.value,
      markSource: markSource.value,
      notes: notes.value,
    };
  }

  return {
    // State
    currentHp,
    maxHp,
    tempHp,
    surgesRemaining,
    surgesPerDay,
    surgeValue,
    surgeValueOverride,
    actionPoints,
    milestones,
    secondWindUsed,
    deathSaves,
    activeConditions,
    markedBy,
    notes,
    markSource,

    // Computed
    isBloodied,
    isDying,
    isDead,
    deathSavesToDie,
    isStabilized,
    hpPercent,
    conditionIds,

    // Actions
    initialize,
    applyDamage,
    applyHealing,
    setTempHp,
    spendSurge,
    secondWind,
    spendActionPoint,
    grantMilestone,
    rollDeathSave,
    stabilize,
    unstabilize,
    addCondition,
    removeCondition,
    hasCondition,
    processSaveEnds,
    markTarget,
    removeMark,
    shortRest,
    extendedRest,
    getState,
  };
}
