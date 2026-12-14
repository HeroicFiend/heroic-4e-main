/**
 * useLiveState — composable for real-time character session state.
 *
 * Reads/writes the /characters/{charId}/live/current Firestore document.
 * Uses onSnapshot for real-time sync between devices/DM.
 *
 * Concurrency: every mutation is a pure reducer (shared/rules/liveState) that
 * commit() re-runs against a FRESH transaction read — so two writers (player
 * phone + DM screen) can't clobber each other's changes. Offline, transactions
 * can't run; commit() falls back to an optimistic queued write computed from
 * the local snapshot (single-writer by definition while offline), which syncs
 * on reconnect.
 *
 * Lifecycle: call startSession(charId) to subscribe, stopSession() to unsubscribe.
 */

import { ref, computed, readonly } from 'vue';
import {
  doc, getDoc, setDoc, updateDoc, onSnapshot, serverTimestamp, runTransaction,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import type { CharacterLiveState } from '@heroic4e/shared';
import { normalizeMiscDefense } from '@heroic4e/shared/combat/miscModifiers.js';
import {
  applyDamage as reduceDamage,
  applyHealing as reduceHealing,
  setHpDirect,
  spendSurge,
  adjustSurgesUsed as reduceAdjustSurges,
  addMilestone as reduceAddMilestone,
  removeMilestone as reduceRemoveMilestone,
  spendActionPoint as reduceSpendAp,
  setActionPoints as reduceSetAp,
  extendedRestPatch,
  shortRestPatch,
  resyncFromBuild,
  surgeValueOf,
  startEncounter as reduceStartEncounter,
  endEncounter as reduceEndEncounter,
  startTurn as reduceStartTurn,
  endTurn as reduceEndTurn,
  useAction as reduceUseAction,
  restoreAction as reduceRestoreAction,
  setConditionDuration as reduceSetDuration,
  setRegeneration as reduceSetRegen,
  toggleItemEffect as reduceToggleItemEffect,
  addCustomEffect as reduceAddCustomEffect,
  removeCustomEffect as reduceRemoveCustomEffect,
  addDisease as reduceAddDisease,
  removeDisease as reduceRemoveDisease,
  setDiseaseStage as reduceSetDiseaseStage,
  actionKindForPower,
  type ActionKind,
  type DurationTag,
  type CustomEffect,
  type TrackedDisease,
} from '@heroic4e/shared/rules/liveState.js';
import { clearPowerUses, pressPowerUse } from '@heroic4e/shared/rules/powerUses.js';
import {
  deathSaveRollPatch, deathSaveFailurePatch, stabilizePatch, unstabilizePatch, deathSavesToDieOf, type DeathSaveJudgement,
} from '@heroic4e/shared/rules/deathSaves.js';

const LIVE_DOC = (charId: string) => `characters/${charId}/live/current`;

// Module-level state so multiple components share the same live session
const activeCharId = ref<string | null>(null);
const liveState = ref<CharacterLiveState | null>(null);
const sessionLoading = ref(false);
const sessionError = ref<string | null>(null);
const hasPendingWrites = ref(false);
let unsubscribe: Unsubscribe | null = null;

type Reduce = (s: CharacterLiveState) => Partial<CharacterLiveState> | null;

export function useLiveState() {
  const store = useBuilderV3Store();

  // ── Internal helpers ──────────────────────────────────────

  async function initializeLiveDoc(charId: string): Promise<void> {
    const db = getDb();
    const ref2 = doc(db, LIVE_DOC(charId));
    const snap = await getDoc(ref2);

    if (snap.exists()) {
      // Doc was bootstrapped from an older build — re-sync cached maxima so
      // leveling/retraining since then is reflected (current HP moves by the
      // same delta, matching how 4e leveling works). No-op when unchanged or
      // when the build store isn't hydrated yet.
      const patch = resyncFromBuild(snap.data() as CharacterLiveState, {
        maxHp: store.hp,
        maxSurges: store.surges,
        surgeValue: store.surgeValue,
      });
      if (patch) {
        const uid = (await import('../firebase.js')).useFirebaseAuth().currentUser.value?.uid ?? '';
        await updateDoc(ref2, {
          ...patch,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        } as Record<string, unknown>);
      }
      return;
    }

    // Bootstrap from current build stats
    const uid = (await import('../firebase.js')).useFirebaseAuth().currentUser.value?.uid ?? '';
    const initial: CharacterLiveState = {
      currentHp: store.hp ?? 0,
      maxHp: store.hp ?? 0,
      tempHp: 0,
      surgesUsed: 0,
      maxSurges: store.surges ?? 0,
      surgeValue: store.surgeValue ?? Math.floor((store.hp ?? 0) / 4),
      actionPoints: 1,
      milestones: 0,
      conditions: [],
      ongoingDamage: [],
      powersUsed: {},
      itemsUsed: {},
      deathSaves: { successes: 0, failures: 0 },
      notes: '',
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    };
    await setDoc(ref2, initial);
  }

  /** Optimistic queued write from the local snapshot — offline path only
   *  (updateDoc queues through dropouts; transactions cannot). */
  async function writeUpdate(charId: string, patch: Partial<CharacterLiveState>): Promise<void> {
    const db = getDb();
    const docRef = doc(db, LIVE_DOC(charId));
    const uid = (await import('../firebase.js')).useFirebaseAuth().currentUser.value?.uid ?? '';
    hasPendingWrites.value = true;
    try {
      await updateDoc(docRef, {
        ...patch,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      } as Record<string, unknown>);
    } finally {
      hasPendingWrites.value = false;
    }
  }

  /** Run a reducer against FRESH doc state inside a transaction (online), or
   *  against the local snapshot as a queued write (offline / tx failure). */
  async function commit(reduce: Reduce): Promise<void> {
    const charId = activeCharId.value;
    if (!charId || !liveState.value) return;

    // Offline: transactions require the server; queue an optimistic write.
    // 0.8.353 (B-RULES4, found by the death-save probe): NOT awaited — a queued write's promise settles only when the
    // server acknowledges it, so offline every caller waited until reconnect: the snapshot showed the new state at once,
    // but a death save's outcome line, a stabilize line and anything else after the `await` never appeared.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const patch = reduce(liveState.value);
      if (patch) void writeUpdate(charId, patch).catch((e) => { console.warn('[live] queued write failed:', e); });
      return;
    }

    const db = getDb();
    const docRef = doc(db, LIVE_DOC(charId));
    const uid = (await import('../firebase.js')).useFirebaseAuth().currentUser.value?.uid ?? '';
    hasPendingWrites.value = true;
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists()) return;
        const patch = reduce(snap.data() as CharacterLiveState);
        if (!patch) return;
        tx.update(docRef, {
          ...patch,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        } as Record<string, unknown>);
      });
    } catch {
      // Connection dropped mid-flight (navigator.onLine lags reality) —
      // fall back to the queued optimistic write rather than losing the tap (not awaited: see the offline path above).
      const patch = reduce(liveState.value);
      if (patch) void writeUpdate(charId, patch).catch((e) => { console.warn('[live] queued write failed:', e); });
    } finally {
      hasPendingWrites.value = false;
    }
  }

  // ── Public API ────────────────────────────────────────────

  async function startSession(charId: string): Promise<void> {
    if (activeCharId.value === charId) return;
    stopSession();

    activeCharId.value = charId;
    sessionLoading.value = true;
    sessionError.value = null;

    try {
      const db = getDb();
      await initializeLiveDoc(charId);
      const docRef = doc(db, LIVE_DOC(charId));
      unsubscribe = onSnapshot(docRef, (snap) => {
        if (snap.exists()) {
          liveState.value = snap.data() as CharacterLiveState;
          // Bridge synced item-effect toggles into the builder store so its
          // recompute reflects them (session-only; saved character untouched).
          store.setSessionEffectOverrides(liveState.value.itemEffectOverrides ?? {});
        }
        sessionLoading.value = false;
      }, (err) => {
        sessionError.value = err.message;
        sessionLoading.value = false;
      });
    } catch (err) {
      sessionError.value = (err as Error).message;
      sessionLoading.value = false;
    }
  }

  function stopSession(): void {
    unsubscribe?.();
    unsubscribe = null;
    activeCharId.value = null;
    liveState.value = null;
    sessionLoading.value = false;
    sessionError.value = null;
    // Drop session overrides so the saved character's own toggles resume.
    store.setSessionEffectOverrides({});
  }

  // ── HP management ─────────────────────────────────────────

  /** Direct HP entry (corrections). Clamped to [0, maxHp]. */
  async function setHp(value: number): Promise<void> {
    await commit(s => setHpDirect(s, value));
  }

  /** Table notes — the live-state doc has carried a notes field since its
   *  first write; this is the first surface that edits it (
   *  tracker wCNsmf0U). */
  async function setNotes(value: string): Promise<void> {
    await commit(() => ({ notes: value.slice(0, 20_000) }));
  }

  /** Damage: temp HP absorbs first (PHB 293), remainder comes off real HP. */
  async function applyDamage(amount: number): Promise<void> {
    await commit(s => reduceDamage(s, amount));
  }

  /** Healing: raises real HP only, clamped to max. Never touches temp HP. */
  async function applyHealing(amount: number): Promise<void> {
    await commit(s => reduceHealing(s, amount));
  }

  async function setTempHp(value: number): Promise<void> {
    await commit(() => ({ tempHp: Math.max(0, value) }));
  }

  /** Spend a surge and heal surge value (+extraHp). */
  async function spendHealingSurge(extraHp = 0): Promise<void> {
    await commit(s => spendSurge(s, { heal: true, extraHp }));
  }

  /** Spend a surge with no healing — powers that burn a surge for an effect. */
  async function spendSurgeWithoutHealing(): Promise<void> {
    await commit(s => spendSurge(s, { heal: false }));
  }

  /** Correction stepper on surges used (+1 mark spent / −1 undo). */
  async function adjustSurgesUsed(delta: number): Promise<void> {
    await commit(s => reduceAdjustSurges(s, delta));
  }

  // ── Power usage ───────────────────────────────────────────

  async function togglePowerUsed(powerId: string): Promise<void> {
    await commit(s => {
      const used = { ...s.powersUsed };
      if (used[powerId]) delete used[powerId];
      else used[powerId] = true;
      return { powersUsed: used };
    });
  }

  /** 0.8.351: a card with more than one use per encounter (Improved Pact Weapon's second use, Power
   *  Strike, Inspiring Word) — each press spends one; it reads used when the last goes (shared/rules/powerUses). */
  async function pressPowerUsed(powerId: string, maxUses: number): Promise<void> {
    if (maxUses <= 1) return togglePowerUsed(powerId);
    await commit(s => pressPowerUse(s, powerId, maxUses));
  }

  /**
   * 0.8.353 (O-ITEMS2 — lIaMPYTEGukkq3SOTukQ): the plain (non-session) sheet's item cards. Read the
   * character's live doc without starting a session (no session overrides, no turn engine) — the item use marks the
   * table and the session sheet keep (`powersUsed`, `powerUsesSpent`) and the milestones the item daily allowance counts.
   * The callback gets null while the doc does not exist yet.
   */
  function watchOutsideSession(charId: string, cb: (data: Pick<CharacterLiveState, 'powersUsed' | 'milestones'> & { powerUsesSpent?: Record<string, number> } | null) => void): Unsubscribe {
    return onSnapshot(doc(getDb(), LIVE_DOC(charId)), snap => {
      if (!snap.exists()) { cb(null); return; }
      const d = snap.data() as CharacterLiveState;
      cb({ powersUsed: { ...(d.powersUsed ?? {}) }, milestones: d.milestones ?? 0, ...(d.powerUsesSpent ? { powerUsesSpent: { ...d.powerUsesSpent } } : {}) });
    }, () => cb(null));
  }

  /** 0.8.353 (O-ITEMS2): mark (or un-mark) one card used in the live doc from the plain sheet — the same entry the table and
   *  the session sheet read. Creates the live doc from the build first when it does not exist yet. */
  async function toggleUsedOutsideSession(charId: string, powerId: string): Promise<void> {
    if (activeCharId.value === charId) { await togglePowerUsed(powerId); return; }
    await initializeLiveDoc(charId);
    const db = getDb();
    const ref2 = doc(db, LIVE_DOC(charId));
    const uid = (await import('../firebase.js')).useFirebaseAuth().currentUser.value?.uid ?? '';
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref2);
      const d = (snap.data() ?? {}) as CharacterLiveState;
      const used = { ...(d.powersUsed ?? {}) };
      if (used[powerId]) delete used[powerId]; else used[powerId] = true;
      tx.update(ref2, { powersUsed: used, updatedAt: serverTimestamp(), updatedBy: uid } as Record<string, unknown>);
    });
  }

  async function toggleItemUsed(itemId: string): Promise<void> {
    await commit(s => {
      const used = { ...s.itemsUsed };
      if (used[itemId]) delete used[itemId];
      else used[itemId] = true;
      return { itemsUsed: used };
    });
  }

  /** Flip a situational item Property-effect for the session (syncs to all
   *  viewers). `key` = `${itemId}:${effectId}`; `builderDefault` seeds the
   *  first flip's direction when no override exists yet. */
  async function toggleItemEffect(key: string, builderDefault: boolean): Promise<void> {
    await commit(s => {
      const cur = s.itemEffectOverrides ?? {};
      const effective = key in cur ? cur[key] : builderDefault;
      return reduceToggleItemEffect(s, key, !effective);
    });
  }

  // ── Custom timed effects (turn engine v2) ────────────────

  /** Add a free-text timed effect. Id is generated here (reducers stay pure). */
  async function addCustomEffect(
    label: string,
    duration: CustomEffect['duration'],
    note?: string,
  ): Promise<void> {
    const id = `ce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    await commit(s => reduceAddCustomEffect(s, { id, label, duration, ...(note ? { note } : {}) }));
  }

  async function removeCustomEffect(id: string): Promise<void> {
    await commit(s => reduceRemoveCustomEffect(s, id));
  }

  // ── Diseases ──────────────────────────────────────────────

  /** Contract a disease. Id is generated here (reducers stay pure). */
  async function addDisease(disease: Omit<TrackedDisease, 'id'>): Promise<void> {
    const id = `dz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    await commit(s => reduceAddDisease(s, { ...disease, id }));
  }

  async function removeDisease(id: string): Promise<void> {
    await commit(s => reduceRemoveDisease(s, id));
  }

  /** Step a disease along its track (extended-rest Endurance check result,
   *  or a Cure Disease ritual). */
  async function setDiseaseStage(id: string, stage: number): Promise<void> {
    await commit(s => reduceSetDiseaseStage(s, id, stage));
  }

  // ── Conditions ────────────────────────────────────────────

  async function addCondition(conditionId: string): Promise<void> {
    await commit(s => {
      if (s.conditions.includes(conditionId)) return null;
      // Ongoing damage is save-ends by definition (RC p.220) — pre-mark it so
      // the roll-save button is there without an extra tap.
      const saveEnds = conditionId.startsWith('ongoing-')
        ? [...(s.saveEnds ?? []), conditionId]
        : (s.saveEnds ?? []);
      // Second wind's +2 lasts until the start of your next turn — pre-tag it
      // so the turn engine removes it automatically.
      const durations = { ...(s.conditionDurations ?? {}) };
      if (conditionId === 'second-wind-defense') durations[conditionId] = 'startOfMyNextTurn';
      return {
        conditions: [...s.conditions, conditionId],
        saveEnds,
        conditionDurations: durations,
      };
    });
  }

  async function removeCondition(conditionId: string): Promise<void> {
    await commit(s => {
      const durations = { ...(s.conditionDurations ?? {}) };
      delete durations[conditionId];
      return {
        conditions: s.conditions.filter(c => c !== conditionId),
        saveEnds: (s.saveEnds ?? []).filter(c => c !== conditionId),
        conditionDurations: durations,
      };
    });
  }

  async function clearConditions(): Promise<void> {
    await commit(() => ({ conditions: [], saveEnds: [], conditionDurations: {} }));
  }

  /** Mark/unmark a condition as "save ends" (saving throw at end of turn). */
  async function toggleSaveEnds(conditionId: string): Promise<void> {
    await commit(s => {
      const current = s.saveEnds ?? [];
      return {
        saveEnds: current.includes(conditionId)
          ? current.filter(c => c !== conditionId)
          : [...current, conditionId],
      };
    });
  }

  /** Roll a saving throw (d20, 10+ succeeds — RC p.244) for a save-ends
   *  condition. On success the condition is removed. Returns the roll so the
   *  UI can show it. */
  async function rollSave(conditionId: string): Promise<{ roll: number; saved: boolean }> {
    const roll = 1 + Math.floor(Math.random() * 20);
    const saved = roll >= 10;
    if (saved) await removeCondition(conditionId);
    return { roll, saved };
  }

  // ── Action points & milestones ────────────────────────────

  /** Spend an AP. Spending has no milestone side effect — milestones are
   *  earned from encounters (every 2), and each milestone GRANTS an AP. */
  async function spendActionPoint(): Promise<void> {
    await commit(s => reduceSpendAp(s));
  }

  /** Milestone reached: +1 milestone, +1 action point (PHB 259). */
  async function addMilestone(): Promise<void> {
    await commit(s => reduceAddMilestone(s));
  }

  /** Undo a milestone: takes back the AP it granted (floored at 0). */
  async function removeMilestone(): Promise<void> {
    await commit(s => reduceRemoveMilestone(s));
  }

  /** Direct AP override for table corrections. */
  async function setActionPoints(value: number): Promise<void> {
    await commit(s => reduceSetAp(s, value));
  }

  // ── Rest actions ──────────────────────────────────────────

  async function shortRest(surgesSpent = 0): Promise<void> {
    // Encounter-power clearing is targeted by the ShortRestModal via
    // clearEncounterPowers — this only handles surges + healing.
    await commit(s => shortRestPatch(s, surgesSpent));
  }

  async function clearEncounterPowers(encounterPowerIds: string[]): Promise<void> {
    // 0.8.351: a card's partly spent uses go back too (`powerUsesSpent`).
    await commit(s => clearPowerUses(s, encounterPowerIds));
  }

  async function extendedRest(): Promise<void> {
    // PHB 263: full HP/surges, all conditions cleared, AP resets to exactly 1.
    await commit(s => extendedRestPatch(s));
  }

  // ── Death saves ───────────────────────────────────────────

  // 0.8.351 (B-RULES2): the 4e rule (shared rules/deathSaves). 9 or lower fails (three before a rest = dead),
  // 10–19 changes nothing, 20+ spends a surge if one is left; a DC 15 Heal check stabilizes. Before, three "successes"
  // stabilized and spent a surge at 1 HP — not a 4e rule.

  /** 0.8.360: how many failed death saves kill this character — four for Former Gladiator, Wandering Mercenary,
   *  Never Surrender to Darkness and Death's Brink Armor (the builder's 'Death Saves Count'); three otherwise. */
  const deathSavesToDie = computed(() => deathSavesToDieOf(store.stats.get('Death Saves Count')));

  /** A death save the player rolled (d20 + any bonus): applies the outcome and returns it for the caller's line. */
  async function rollDeathSave(total: number): Promise<{ judgement: DeathSaveJudgement | null; surgeSpent: boolean }> {
    let out: { judgement: DeathSaveJudgement | null; surgeSpent: boolean } = { judgement: null, surgeSpent: false };
    await commit(s => {
      const r = deathSaveRollPatch(s, total, deathSavesToDie.value);
      out = { judgement: r.judgement, surgeSpent: r.surgeSpent };
      return r.patch;
    });
    return out;
  }

  async function addDeathSaveFailure(): Promise<void> {
    await commit(s => deathSaveFailurePatch(s, deathSavesToDie.value));
  }

  /** A Heal check (DC 15) made by hand. Returns false (nothing written) under 15 or when not dying. */
  async function stabilize(healTotal: number): Promise<boolean> {
    let ok = false;
    await commit(s => {
      const p = stabilizePatch(s, healTotal, deathSavesToDie.value);
      ok = !!p;
      return p;
    });
    return ok;
  }

  async function unstabilize(): Promise<void> {
    await commit(s => unstabilizePatch(s));
  }

  // ── Ongoing damage ────────────────────────────────────────

  async function addOngoingDamage(amount: number, type: string): Promise<void> {
    await commit(s => ({
      ongoingDamage: [...s.ongoingDamage, { amount, type }],
    }));
  }

  async function removeOngoingDamage(index: number): Promise<void> {
    await commit(s => ({
      ongoingDamage: s.ongoingDamage.filter((_, i) => i !== index),
    }));
  }

  // ── Turn engine ───────────────────────────────────────────

  async function startEncounter(): Promise<void> {
    await commit(s => reduceStartEncounter(s));
  }

  async function endEncounter(): Promise<void> {
    await commit(s => reduceEndEncounter(s));
  }

  async function startTurn(): Promise<void> {
    await commit(s => reduceStartTurn(s));
  }

  async function endTurn(): Promise<void> {
    await commit(s => reduceEndTurn(s));
  }

  async function useAction(kind: ActionKind): Promise<void> {
    await commit(s => reduceUseAction(s, kind));
  }

  async function restoreAction(kind: ActionKind): Promise<void> {
    await commit(s => reduceRestoreAction(s, kind));
  }

  /** Mark the chip a power spends when used (no-op outside encounters). */
  async function markActionForPower(actionType: string | null | undefined): Promise<void> {
    const kind = actionKindForPower(actionType);
    if (kind) await useAction(kind);
  }

  async function setConditionDuration(conditionId: string, tag: DurationTag | null): Promise<void> {
    await commit(s => reduceSetDuration(s, conditionId, tag));
  }

  async function setRegeneration(regen: { amount: number; whileBloodiedOnly: boolean } | null): Promise<void> {
    await commit(s => reduceSetRegen(s, regen));
  }

  // ── Temp resistances / vulnerabilities ────────────────────

  async function addTempResistance(type: string, amount: number, kind: 'resist' | 'vulnerable'): Promise<void> {
    await commit(s => ({
      tempResistances: [...(s.tempResistances ?? []), { type, amount, kind }],
    }));
  }

  async function removeTempResistance(index: number): Promise<void> {
    await commit(s => ({
      tempResistances: (s.tempResistances ?? []).filter((_, i) => i !== index),
    }));
  }

  // ── 0.8.351 (F-MISC): the standing misc number on each defence (DM fiat) ──

  /** Replace the whole set (a 0 clears that defence; all zeros clears the field to null). */
  async function setMiscDefense(values: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>>): Promise<void> {
    const kept = normalizeMiscDefense(values);
    await commit(() => ({ miscDefense: Object.keys(kept).length ? kept : null }));
  }

  // ── Notes ─────────────────────────────────────────────────

  async function updateNotes(notes: string): Promise<void> {
    await commit(() => ({ notes }));
  }

  // ── Computed helpers ──────────────────────────────────────

  const hpPercent = computed(() => {
    const s = liveState.value;
    if (!s || s.maxHp === 0) return 100;
    return Math.round((s.currentHp / s.maxHp) * 100);
  });

  const hpColor = computed(() => {
    const pct = hpPercent.value;
    if (pct > 50) return 'var(--power-at-will)';   // green
    if (pct > 25) return 'var(--accent-gold)';       // yellow
    return 'var(--power-encounter)';                 // red
  });

  const isBloodied = computed(() =>
    liveState.value ? liveState.value.conditions.includes('bloodied') : false,
  );

  const isDying = computed(() =>
    liveState.value ? liveState.value.conditions.includes('dying') : false,
  );
  /** 0.8.351 (B-RULES2): dying but stabilized by a Heal check — no death saves until damaged. */
  const isStabilized = computed(() => !!(liveState.value && isDying.value && liveState.value.deathSaves?.stabilized));

  const surgesRemaining = computed(() => {
    const s = liveState.value;
    if (!s) return 0;
    return s.maxSurges - s.surgesUsed;
  });

  /** Surge value: cached from the build, else PHB base ¼ max HP. */
  const surgeValue = computed(() => {
    const s = liveState.value;
    if (!s) return 0;
    return surgeValueOf(s);
  });

  return {
    setNotes,
    // State
    liveState: readonly(liveState),
    activeCharId: readonly(activeCharId),
    sessionLoading: readonly(sessionLoading),
    sessionError: readonly(sessionError),
    hasPendingWrites: readonly(hasPendingWrites),

    // Computed
    hpPercent,
    hpColor,
    isBloodied,
    isDying,
    surgesRemaining,
    surgeValue,

    // Session lifecycle
    startSession,
    stopSession,

    // HP
    setHp,
    applyDamage,
    applyHealing,
    setTempHp,
    spendHealingSurge,
    spendSurgeWithoutHealing,
    adjustSurgesUsed,

    // Powers
    togglePowerUsed,
    pressPowerUsed,
    watchOutsideSession,
    toggleUsedOutsideSession,
    toggleItemUsed,
    toggleItemEffect,

    // Conditions
    addCondition,
    removeCondition,
    addCustomEffect,
    removeCustomEffect,
    clearConditions,
    toggleSaveEnds,
    rollSave,

    // Diseases
    addDisease,
    removeDisease,
    setDiseaseStage,

    // Action points & milestones
    spendActionPoint,
    addMilestone,
    removeMilestone,
    setActionPoints,

    // Rests
    shortRest,
    clearEncounterPowers,
    extendedRest,

    // Death saves
    deathSavesToDie,
    rollDeathSave,
    addDeathSaveFailure,
    stabilize,
    unstabilize,
    isStabilized,

    // Ongoing damage
    addOngoingDamage,
    removeOngoingDamage,

    // Temp resistances
    addTempResistance,
    setMiscDefense,
    removeTempResistance,

    // Turn engine
    startEncounter,
    endEncounter,
    startTurn,
    endTurn,
    useAction,
    restoreAction,
    markActionForPower,
    setConditionDuration,
    setRegeneration,

    // Notes
    updateNotes,
  };
}
