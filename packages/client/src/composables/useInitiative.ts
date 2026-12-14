/**
 * useInitiative — encounter/initiative tracker state.
 *
 * Reads and writes /campaigns/{campaignId}/encounter/current via onSnapshot.
 * Supports full 4e initiative: auto-roll, delay/ready, immediate interrupts/reactions,
 * group initiative mode, and real-time sync.
 */

import { ref, computed, readonly } from 'vue';
import { useDice3D } from './useDice3D.js';
import type { EncounterState, EncounterCombatant } from '@heroic4e/shared';
import { watchEncounter, mutateEncounter, claimEncounterBoundaries } from '../firebaseCampaigns.js';
import {
  endEncounterPatch, startEncounterPatch, pruneStaleRows, hpDeltaPatch, placeEncounterPatch, byInitiative as byInit,
  advanceTurnPatch, boundaryClaimPatch, currentRowIfOwned, fightStartTurn, dropRowsForTokens as dropRowsPatch, type TableEncounterState, type TurnEnd,
  holdTurnPatch, returnFromDelayPatch, actOnReadiedPatch,
} from '../utils/encounterLifecycle.js';
import { useAuthStore } from '../stores/auth.js';
import { useToast } from './useToast.js';
import { isPermissionDenied } from '../utils/vttPermissions.js';

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}


export function useInitiative(campaignId: string) {
  const animate3D = useDice3D();
  const auth = useAuthStore();
  const encounter = ref<EncounterState | null>(null);
  /** 0.8.365 (lane TB, qa8hyEIR): the encounter shown is the server's (false: this device's cached copy — a
   *  phone opened later, or offline — which the DM's screen must not work the fight from). */
  const live = ref(false);
  let unsub: (() => void) | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let restarts = 0;

  function start() {
    unsub?.();
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    unsub = watchEncounter(campaignId, (state) => {
      encounter.value = state;
      restarts = 0;
    }, {
      onSource: (fromCache) => { live.value = !fromCache; },
      // A listener that ends is never restarted by the SDK: the tracker froze where it was until a reload. Listen again
      // (a refused read right after a reload, a token refresh race), backing off.
      onEnded: () => {
        live.value = false;
        unsub = null;
        if (restarts >= 6) return;
        restarts += 1;
        restartTimer = setTimeout(() => { restartTimer = null; if (!unsub) start(); }, Math.min(30_000, 1500 * 2 ** restarts));
      },
    });
  }

  function stop() {
    unsub?.();
    unsub = null;
    live.value = false;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
  }

  // 0.8.349 (C-PERM): the encounter document is the DM's and co-DM's to write (firestore.rules). Its writers are
  // called fire-and-forget from the table (`void initiative.updateCombatant(…)`), so a refused or offline write is
  // said here once and never left as an unhandled rejection.
  const uid = (): string => auth.currentUser?.uid ?? '';
  function writeFailed(err: unknown): void {
    console.warn('[initiative] encounter write failed:', (err as { code?: string })?.code ?? err);
    useToast().error(isPermissionDenied(err)
      ? 'Only the DM can change the initiative tracker.'
      : 'The initiative tracker could not be updated — check your connection and try again.');
  }

  /** A plain patch rides the same queue as the transactions (C-TABLE) — a setDoc next to an in-flight transaction was
   *  itself a source of contention, and it could land BEFORE a mutation queued earlier. */
  async function write(patch: Partial<EncounterState>): Promise<boolean> {
    return mutate(() => patch);
  }

  /** Transactional read-modify-write against the FRESH doc — combatant-array
   *  mutations must never derive from the watcher-fed local ref (two quick
   *  adds, or Start right after an add, raced the echo and dropped
   *  combatants — multiplayer smoke, 2026-08-03). */
  async function mutate(mutator: (cur: EncounterState | null) => Partial<EncounterState> | null): Promise<boolean> {
    try { return await mutateEncounter(campaignId, uid(), mutator); } catch (err) { writeFailed(err); return false; }
  }

  const byInitiative = byInit;

  /** Token ids on the map now (VttPage supplies them) — Start / Roll Initiative from an ENDED tracker drop
   *  monster rows whose token has left the map. Null = unknown (keep them). */
  let mapTokenIds: (() => ReadonlySet<string> | null) | null = null;
  function setMapTokenSource(fn: (() => ReadonlySet<string> | null) | null): void { mapTokenIds = fn; }
  /** 0.8.351 (V-CTABLE): token ids on the party's side (allies, companions, player tokens) — a placed encounter reads
   *  "every enemy down" by side (allEnemiesDown), so a standing NPC ally does not keep the old fight running. */
  let alliedTokenIds: (() => Iterable<string> | null) | null = null;
  function setAlliedTokenSource(fn: (() => Iterable<string> | null) | null): void { alliedTokenIds = fn; }

  // ── Encounter lifecycle ───────────────────────────────────

  async function startEncounter() {
    const ids = mapTokenIds?.() ?? null;
    // 0.8.363: the first turn is a boundary too (its start-of-turn work runs like every other turn's).
    await mutate((cur) => { const p = startEncounterPatch(cur, ids); return { ...p, ...fightStartTurn(cur as TableEncounterState | null, p, uid()) }; });
  }

  /** End (4hrKEeXigA2eIxN6VKwe): defeated monsters/NPCs leave the list, per-encounter flags reset. 0.8.363:
   *  boundaries no DM tab has worked are dropped with the fight (the end of the encounter ends its own durations). */
  async function endEncounter() {
    await mutate((cur) => ({ ...endEncounterPatch(cur), boundarySeq: (cur as TableEncounterState | null)?.turnSeq ?? 0 } as Partial<EncounterState>));
  }

  /** Add several rows in ONE write (Roll all; a placed encounter with `newEncounter`) — one transaction instead of
   *  one per row. `newEncounter`: placeEncounterPatch — an ended (or every-monster-down) fight is closed and its
   *  leftovers shed first; mid-fight the rows join as reinforcements. */
  async function addCombatants(rows: EncounterCombatant[], opts: { newEncounter?: boolean } = {}) {
    const ids = mapTokenIds?.() ?? null;
    await mutate((cur) => {
      if (opts.newEncounter) return placeEncounterPatch(cur, rows, ids, alliedTokenIds?.() ?? null);
      const base = [...(cur?.combatants ?? [])];
      const have = new Set(base.map(c => c.tokenId).filter(Boolean));
      const fresh = rows.filter(r => !r.tokenId || !have.has(r.tokenId));
      if (fresh.length === 0) return null;
      return { combatants: [...base, ...fresh].sort(byInitiative) };
    });
  }

  /** −/+ and typed deltas against the FRESH row (rapid clicks used to overwrite each other). */
  async function adjustCombatantHp(id: string, delta: number) {
    await mutate((cur) => {
      const row = cur?.combatants?.find(c => c.id === id);
      const patch = row ? hpDeltaPatch(row, delta) : null;
      if (!patch) return null;
      return { combatants: (cur?.combatants ?? []).map(c => c.id === id ? { ...c, ...patch } : c) };
    });
  }

  /** Token HP → rows, every linked row in ONE write. The mirror watcher used to fire one transaction per
   *  combatant on every token change until the echo landed — the DM's own contention storm. */
  async function syncTokenHp(hpByToken: ReadonlyMap<string, number>) {
    if (hpByToken.size === 0) return;
    await mutate((cur) => {
      let changed = false;
      const combatants = (cur?.combatants ?? []).map(c => {
        if (!c.tokenId || c.hp == null || !hpByToken.has(c.tokenId)) return c;
        const hp = hpByToken.get(c.tokenId)!;
        if (hp === c.hp) return c;
        changed = true;
        return { ...c, hp, isDefeated: hp <= 0 };
      });
      return changed ? { combatants } : null;
    });
  }

  // ── Combatants ────────────────────────────────────────────

  async function addCombatant(partial: Omit<EncounterCombatant, 'id'>) {
    const newCombatant: EncounterCombatant = { ...partial, id: makeId() };
    await mutate((cur) => ({
      combatants: [...(cur?.combatants ?? []), newCombatant].sort(byInitiative),
    }));
  }

  async function removeCombatant(id: string) {
    await mutate((cur) => {
      const combatants = (cur?.combatants ?? []).filter(c => c.id !== id);
      const turnIndex = Math.min(cur?.turnIndex ?? 0, Math.max(0, combatants.length - 1));
      return { combatants, turnIndex };
    });
  }

  /** 0.8.366 lane F2: the rows of these tokens leave the tracker (Remove Token; the table moved to a map they are not on). */
  async function dropRowsForTokens(tokenIds: Iterable<string>): Promise<boolean> {
    const ids = new Set(tokenIds);
    if (!ids.size) return false;
    return mutate((cur) => dropRowsPatch(cur as Parameters<typeof dropRowsPatch>[0], ids));
  }

  async function updateCombatant(id: string, patch: Partial<EncounterCombatant>) {
    await mutate((cur) => ({
      combatants: (cur?.combatants ?? []).map(c => c.id === id ? { ...c, ...patch } : c),
    }));
  }

  async function reorderCombatants(combatants: EncounterCombatant[]) {
    await write({ combatants });
  }

  // ── Roll Initiative ───────────────────────────────────────

  /** "Orc 3" → "Orc": same-statblock monsters share a roll under group initiative. */
  const groupKey = (c: EncounterCombatant) => c.name.replace(/\s+\d+$/, '');

  /** Roll 1d20 + modifier for every combatant. Under group initiative
   *  (DMG option), non-PC combatants with the same base name share one
   *  roll so the whole group acts on a single count; PCs always roll
   *  individually. */
  async function rollInitiative() {
    // Raw d20s captured for the 3D dice (the maintainer: "rolling initiative
    // doesn't roll a die"). Reset INSIDE the mutator — transactions retry.
    const rawDice: number[] = [];
    const summary: Array<{ name: string; total: number }> = [];
    const ids = mapTokenIds?.() ?? null;
    await mutate((cur) => {
      rawDice.length = 0;
      summary.length = 0;
      const groupRolls = new Map<string, number>();
      // An ENDED fight's leftovers (defeated monsters, tokens gone from the map) do not roll into the next one.
      const rolled = pruneStaleRows(cur, ids).map(c => {
        let initiative: number;
        if (cur?.groupInitiative && c.type !== 'pc') {
          const key = groupKey(c);
          if (!groupRolls.has(key)) {
            const raw = Math.floor(Math.random() * 20) + 1;
            rawDice.push(raw);
            groupRolls.set(key, raw + c.initiativeModifier);
            summary.push({ name: key, total: raw + c.initiativeModifier });
          }
          initiative = groupRolls.get(key)!;
        } else {
          const raw = Math.floor(Math.random() * 20) + 1;
          rawDice.push(raw);
          initiative = raw + c.initiativeModifier;
          summary.push({ name: c.name, total: initiative });
        }
        return { ...c, initiative, immediateUsedThisRound: false };
      }).sort(byInitiative);
      // Surprise round (4e RAW): if anyone is marked surprised, play a
      // partial round first — surprised combatants are skipped and grant
      // CA; everyone else gets one standard action.
      const surpriseRound = rolled.some(c => c.surprised);
      let turnIndex = 0;
      if (surpriseRound) {
        const first = rolled.findIndex(c => !c.surprised && !c.isDefeated);
        turnIndex = Math.max(0, first);
      }
      const next = { combatants: rolled, turnIndex, round: 1, active: true, interruptingCombatantId: null, surpriseRound };
      return { ...next, ...fightStartTurn(cur as TableEncounterState | null, next, uid()) } as Partial<EncounterState>;
    });
    // Tumble the d20s that were just rolled (capped so a horde doesn't
    // fill the screen), with the top of the order as the caption.
    if (rawDice.length > 0) {
      const top = [...summary].sort((a, b) => b.total - a.total).slice(0, 4);
      void animate3D([{ sides: 20, values: rawDice.slice(0, 10) }], {
        card: {
          title: 'Initiative',
          lines: top.map(s => `${s.name}: ${s.total}`)
            .concat(summary.length > 4 ? [`…and ${summary.length - 4} more`] : []),
        },
      });
    }
  }

  // ── Turn management ───────────────────────────────────────

  const currentCombatant = computed(() => {
    if (!encounter.value?.active) return null;
    return encounter.value.combatants[encounter.value.turnIndex] ?? null;
  });

  /** True if an interrupt is currently being resolved. */
  const isInterrupting = computed(() => !!encounter.value?.interruptingCombatantId);

  /** The combatant currently resolving an interrupt, if any. */
  const interruptingCombatant = computed(() => {
    const id = encounter.value?.interruptingCombatantId;
    if (!id) return null;
    return encounter.value?.combatants.find(c => c.id === id) ?? null;
  });

  /**
   * The DM's Next. 0.8.363: the same write as a player's End my turn (utils/encounterLifecycle `advanceTurnPatch`), and
   * `expectSeq` — the turn the button was pressed on — guards the double advance: a Next pressed as a player's End my
   * turn lands finds the turn already moved and does nothing (it used to skip the next creature).
   */
  async function nextTurn(opts: { expectSeq?: number } = {}): Promise<'advanced' | 'stale' | 'failed'> {
    let stale = false;
    const ok = await mutate((cur) => {
      stale = false;
      const c = cur as TableEncounterState | null;
      if (opts.expectSeq != null && (c?.turnSeq ?? 0) !== opts.expectSeq) { stale = true; return null; }
      return advanceTurnPatch(c, uid()) as Partial<EncounterState> | null;
    });
    if (stale) return 'stale';
    return ok ? 'advanced' : 'failed';
  }

  /**
   * 0.8.363 (tGwam74Z): a player ends their own turn — the turn of a creature `owns` says is theirs (their hero,
   * a companion they run). Checked against the FRESH document, so a press that arrives after the DM's Next (or the
   * player's other device) finds the turn no longer theirs and writes nothing. The rules allow the write only to the
   * owner of the creature whose turn it is (firestore.rules `endsOwnTurnOnly`), with no DM tab needed.
   */
  async function endMyTurn(owns: (c: EncounterCombatant) => boolean): Promise<'advanced' | 'not-yours' | 'failed'> {
    let notMine = false;
    const ok = await mutate((cur) => {
      notMine = false;
      const c = cur as TableEncounterState | null;
      if (!currentRowIfOwned(c, owns)) { notMine = true; return null; }
      return advanceTurnPatch(c, uid()) as Partial<EncounterState> | null;
    });
    if (notMine) return 'not-yours';
    return ok ? 'advanced' : 'failed';
  }

  /**
   * 0.8.363: a DM tab claims the turn boundaries no tab has worked (`boundaryClaimPatch`) — in one transaction, so of two
   * DM tabs only one works each boundary (condition expiry, save prompts), whichever seat pressed. Null = nothing to work
   * here (another tab claimed it, or the write could not land — the next snapshot tries again).
   */
  async function claimTurnBoundaries(): Promise<TurnEnd[] | null> {
    return claimEncounterBoundaries(campaignId, uid(), (cur) => {
      const claim = boundaryClaimPatch(cur as TableEncounterState | null);
      return claim ? { patch: claim.patch as Partial<EncounterState>, result: claim.entries } : null;
    });
  }

  async function prevTurn() {
    await mutate((cur) => {
      if (!cur) return null;
      const { combatants = [], turnIndex = 0, round = 1 } = cur;
      if (combatants.length === 0) return null;
      const isFirstTurn = turnIndex <= 0;
      return {
        turnIndex: isFirstTurn ? combatants.length - 1 : turnIndex - 1,
        round: isFirstTurn ? Math.max(1, round - 1) : round,
        interruptingCombatantId: null,
        // 0.8.363: going back a turn gives that turn its time again (the Turn Timer counts from here).
        turnStartedAt: Date.now(),
      } as Partial<EncounterState>;
    });
  }

  async function setInitiative(id: string, initiative: number) {
    await mutate((cur) => ({
      combatants: (cur?.combatants ?? [])
        .map(c => c.id === id ? { ...c, initiative } : c)
        .sort(byInitiative),
    }));
  }

  // ── Delay / Ready ─────────────────────────────────────────
  // 0.8.363 (lane V1): one write each (utils/encounterLifecycle `holdTurnPatch`, `returnFromDelayPatch`,
  // `actOnReadiedPatch`) — the same for the DM's tracker and a player's own buttons (firestore.rules `holdsOwnTurnOnly`,
  // `movesOwnHeldRow`), so a player can delay, ready, step back in or act with no DM tab open.

  /** The creature whose turn it is delays or readies; `owns` = the seat's own rows (null = the DM, any row). */
  async function holdTurn(kind: 'delay' | 'ready', owns: ((c: EncounterCombatant) => boolean) | null, trigger: string | null = null): Promise<'held' | 'not-yours' | 'failed'> {
    let notMine = false;
    const ok = await mutate((cur) => {
      notMine = false;
      const c = cur as TableEncounterState | null;
      if (owns ? !currentRowIfOwned(c, owns) : !c?.active) { notMine = true; return null; }
      return holdTurnPatch(c, kind, uid(), trigger) as Partial<EncounterState> | null;
    });
    if (notMine) return 'not-yours';
    return ok ? 'held' : 'failed';
  }

  /** A delayed row steps back in (it goes next) / a readied row acts (it moves before the creature whose turn it is). */
  async function moveHeld(kind: 'return' | 'act', rowId: string): Promise<boolean> {
    let refused = false;
    const ok = await mutate((cur) => {
      const p = kind === 'return' ? returnFromDelayPatch(cur as TableEncounterState | null, rowId) : actOnReadiedPatch(cur as TableEncounterState | null, rowId);
      refused = !p;
      return p as Partial<EncounterState> | null;
    });
    return ok && !refused;
  }

  async function delayCombatant(id: string) {
    if (currentCombatant.value?.id === id) { await holdTurn('delay', c => c.id === id); return; }
    await updateCombatant(id, { isDelayed: true, isReadied: false });
  }

  async function readyCombatant(id: string, trigger?: string) {
    if (currentCombatant.value?.id === id) { await holdTurn('ready', c => c.id === id, trigger ?? null); return; }
    await updateCombatant(id, { isReadied: true, isDelayed: false, readiedTrigger: trigger ?? null });
  }

  async function unreadyCombatant(id: string) {
    await updateCombatant(id, { isReadied: false, readiedTrigger: null });
  }

  /** Resolve a readied action (Rules Compendium 247): the readied creature acts as a reaction to the trigger, then its
   *  place moves to directly before the triggering creature — the one whose turn it is; that turn goes on. */
  async function resolveReadied(combatantId: string) {
    await moveHeld('act', combatantId);
  }

  /** A delayed creature steps back in: directly after the creature whose turn it is (its turn comes next). */
  async function insertDelayed(combatantId: string) {
    await moveHeld('return', combatantId);
  }

  // ── Immediate Interrupts / Reactions ──────────────────────

  /** Pause the current turn for a combatant to resolve an immediate action. */
  async function triggerInterrupt(combatantId: string) {
    await write({ interruptingCombatantId: combatantId });
    // Mark that this combatant has used their immediate action this round
    await updateCombatant(combatantId, { immediateUsedThisRound: true });
  }

  /** Resolve the interrupt and resume normal initiative flow. */
  async function resolveInterrupt() {
    await write({ interruptingCombatantId: null });
  }

  // ── Group Initiative ──────────────────────────────────────

  async function toggleGroupInitiative(enabled: boolean) {
    await write({ groupInitiative: enabled });
  }

  // ── Mark Defeated ─────────────────────────────────────────

  async function markDefeated(id: string, defeated: boolean) {
    await updateCombatant(id, { isDefeated: defeated });
  }

  // ── Surprise ──────────────────────────────────────────────

  async function toggleSurprised(id: string, surprised: boolean) {
    await updateCombatant(id, { surprised });
  }

  return {
    encounter: readonly(encounter),
    live: readonly(live),
    currentCombatant,
    isInterrupting,
    interruptingCombatant,
    start,
    stop,
    startEncounter,
    endEncounter,
    setMapTokenSource,
    setAlliedTokenSource,
    addCombatant,
    addCombatants,
    adjustCombatantHp,
    syncTokenHp,
    removeCombatant,
    dropRowsForTokens,
    updateCombatant,
    reorderCombatants,
    rollInitiative,
    nextTurn,
    endMyTurn,
    claimTurnBoundaries,
    prevTurn,
    setInitiative,
    delayCombatant,
    readyCombatant,
    unreadyCombatant,
    resolveReadied,
    insertDelayed,
    holdTurn,
    moveHeld,
    triggerInterrupt,
    resolveInterrupt,
    toggleGroupInitiative,
    markDefeated,
    toggleSurprised,
  };
}
