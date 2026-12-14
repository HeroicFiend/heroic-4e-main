/**
 * Campaign-table initiative lifecycle reducers (pure; the doc is campaigns/{id}/encounter/current).
 *
 * (4hrKEeXigA2eIxN6VKwe): two mobs reduced to 0 stayed in the panel struck through after the fight,
 * and the next encounter's mobs never showed up — End only flipped `active` off and kept every row, Start and
 * Roll Initiative carried the old rows into the next fight, and placing a new encounter from the Encounter
 * panel put tokens on the map without adding them to the tracker.
 *
 * Now: End drops defeated non-PC rows and resets the per-encounter flags (delay, ready, surprise, immediate
 * action); a new start from an inactive tracker drops any defeated non-PC rows still there (campaigns already
 * stuck in that state) and rows whose token has left the map; a newly placed encounter's monsters join the
 * tracker (see newEncounterRows).
 */
import type { EncounterCombatant, EncounterState } from '@heroic4e/shared';

type Combatant = EncounterCombatant;

/** A row that the end of a fight clears: a defeated monster/NPC. A dying PC keeps its row (death saves). */
export function clearsAtEnd(c: Pick<Combatant, 'type' | 'isDefeated'>): boolean {
  return !!c.isDefeated && c.type !== 'pc';
}

/** Per-encounter flags reset on every row that survives the end of a fight. */
function resetEncounterFlags(c: Combatant): Combatant {
  return {
    ...c,
    isDelayed: false,
    isReadied: false,
    readiedTrigger: null,
    immediateUsedThisRound: false,
    surprised: false,
  };
}

/**
 * End: active off, the order cleared. 0.8.366 lane F2 (the verifier, on a user's 1lD3s05x table): End used to drop
 * only the defeated monsters and keep everyone else — the living monsters and every hero ("Kael 7 YOU") — so the rows
 * rode on to the next map and the next fight, for the DM and the players. A fight's order is that fight's: the next one
 * rolls its own. A dying hero keeps its row (its death saves).
 */
export function endEncounterPatch(cur: Pick<EncounterState, 'combatants'> | null): Partial<EncounterState> {
  const combatants = (cur?.combatants ?? []).filter(c => c.type === 'pc' && !!c.isDefeated).map(resetEncounterFlags);
  return {
    active: false,
    round: 0,
    turnIndex: 0,
    interruptingCombatantId: null,
    surpriseRound: false,
    combatants,
  };
}

/**
 * Rows a fresh fight should not inherit from an ENDED one: defeated monsters/NPCs, and monster/NPC rows linked
 * to a token that is no longer on the map. `tokenIds` = the ids on the map now (null = unknown → keep tokens).
 * An ACTIVE encounter is never pruned — the DM is mid-fight.
 */
export function pruneStaleRows(
  cur: Pick<EncounterState, 'active' | 'combatants'> | null,
  tokenIds: ReadonlySet<string> | null,
): Combatant[] {
  const rows = cur?.combatants ?? [];
  if (cur?.active) return [...rows];
  return rows.filter(c => {
    if (clearsAtEnd(c)) return false;
    if (c.type !== 'pc' && c.tokenId && tokenIds && !tokenIds.has(c.tokenId)) return false;
    return true;
  });
}

/** Start from the tracker's own button: the ended fight's leftovers do not carry into round 1. */
export function startEncounterPatch(
  cur: Pick<EncounterState, 'active' | 'combatants' | 'groupInitiative'> | null,
  tokenIds: ReadonlySet<string> | null = null,
): Partial<EncounterState> {
  return {
    active: true,
    round: 1,
    turnIndex: 0,
    combatants: pruneStaleRows(cur, tokenIds),
    groupInitiative: cur?.groupInitiative ?? false,
    interruptingCombatantId: null,
  };
}

/** A token the tracker can roll in. */
export interface RollableToken {
  id: string;
  name: string;
  currentHp?: number | null;
  maxHp?: number | null;
  initiativeModifier: number;
  /** Party side (a companion / ally from the Encounter Builder): rolls in as an NPC row players can read. */
  ally?: boolean;
}

/**
 * The rows a newly placed encounter adds: one per token not already in the tracker, initiative rolled with
 * `d20`. Allies join as visible NPC rows; enemies as hidden monster rows (players see the order, not the
 * numbers — InitiativeTracker masks them).
 */
export function newEncounterRows(
  existing: ReadonlyArray<Pick<Combatant, 'tokenId'>>,
  tokens: ReadonlyArray<RollableToken>,
  ownerId: string,
  d20: () => number,
  makeId: () => string,
): Combatant[] {
  const have = new Set(existing.map(c => c.tokenId).filter(Boolean));
  const rows: Combatant[] = [];
  for (const t of tokens) {
    if (have.has(t.id)) continue;
    have.add(t.id);
    rows.push({
      id: makeId(),
      name: t.name,
      type: t.ally ? 'npc' : 'monster',
      initiative: d20() + t.initiativeModifier,
      initiativeModifier: t.initiativeModifier,
      charId: null,
      tokenId: t.id,
      hp: t.currentHp ?? t.maxHp ?? null,
      maxHp: t.maxHp ?? null,
      conditions: [],
      isDelayed: false,
      isReadied: false,
      isHidden: !t.ally,
      isDefeated: false,
      immediateUsedThisRound: false,
      ownerId,
    });
  }
  return rows;
}

/**
 * 0.8.366 lane F2 (the verifier: "Remove Token mid-fight leaves its row"; a kobold whose token was removed was still
 * listed on the next two maps): the tracker without the rows of these tokens — a token removed, a map removed. The turn
 * stays with the creature whose turn it is (a row before it going moves the pointer back one). Null = nothing to drop.
 */
export function dropRowsForTokens(cur: Pick<EncounterState, 'combatants'> & { turnIndex?: number } | null, tokenIds: ReadonlySet<string>): Partial<EncounterState> | null {
  const rows = cur?.combatants ?? [];
  if (!rows.some(c => c.tokenId && tokenIds.has(c.tokenId))) return null;
  const turn = cur?.turnIndex ?? 0;
  const before = rows.slice(0, turn).filter(c => c.tokenId && tokenIds.has(c.tokenId)).length;
  const combatants = rows.filter(c => !(c.tokenId && tokenIds.has(c.tokenId)));
  return { combatants, turnIndex: Math.min(Math.max(0, turn - before), Math.max(0, combatants.length - 1)) };
}

/** lane F2: the table moved to another map — rows whose creature is not on it go (a row with no token stays). */
export function rowsOffMap(cur: Pick<EncounterState, 'combatants'> | null, onMapTokenIds: ReadonlySet<string>): Set<string> {
  return new Set((cur?.combatants ?? []).map(c => c.tokenId).filter((id): id is string => !!id && !onMapTokenIds.has(id)));
}

/** lane F2 (1lD3s05x's "enemies that had been marked as defeated" coming back): a creature that is down on the map — not
 *  a hero (a hero at 0 is dying, not defeated) — is not seated or rolled for in a later fight. */
export function downOnMap(t: { characterId?: string | null; currentHp?: number | null; maxHp?: number | null }): boolean {
  return !t.characterId && typeof t.currentHp === 'number' && t.currentHp <= 0 && (t.maxHp ?? 0) > 0;
}

/** Initiative order: count high to low, modifier breaks ties. */
export function byInitiative(a: Pick<Combatant, 'initiative' | 'initiativeModifier'>, b: Pick<Combatant, 'initiative' | 'initiativeModifier'>): number {
  if (b.initiative !== a.initiative) return b.initiative - a.initiative;
  return b.initiativeModifier - a.initiativeModifier;
}

/** HP step from the tracker's −/+ (or a typed delta) against the FRESH row — rapid clicks used to compute
 *  from the rendered value and overwrite each other. */
export function hpDeltaPatch(c: Pick<Combatant, 'hp'> & { maxHp?: number | null }, delta: number): Partial<Combatant> | null {
  if (c.hp == null) return null;
  // 0.8.366 lane F2: the tracker's + stops at the creature's maximum (it read 28/27); one already above it (set on the
  // token by a DM who wants more) is not brought down by a +.
  const raised = c.hp + delta;
  const hp = Math.max(0, delta > 0 && c.maxHp != null && c.maxHp > 0 ? Math.max(c.hp, Math.min(c.maxHp, raised)) : raised);
  return { hp, isDefeated: hp <= 0, ...(hp > 0 ? { deathSaveFails: 0 } : {}) };
}

/**
 * 0.8.365 (lane TA, seen at the 0.8.363 table: after a DM-run hero used second wind its strip read 28/35 and its
 * initiative row 20/35). A character's hit points were kept in three places — its live doc (what its strip and drawer
 * read), its token (copied from the live doc) and its initiative row (copied from the token by a separate write) — and
 * the row printed its own copy. The copy lagged, or stayed behind when its write did not land, and the row→live mirror
 * then treated the stale row as an edit. A row whose token belongs to a character now READS that token's number (the
 * live doc's), so the two can no longer disagree; the row's own copy is only what an edit in the tracker writes.
 */
export function rowsWithHeroHp<T extends { tokenId?: string | null; hp: number | null; maxHp: number | null }>(
  rows: readonly T[],
  heroHp: Readonly<Record<string, { hp: number; maxHp?: number | null }>> | null | undefined,
): T[] {
  if (!heroHp) return [...rows];
  return rows.map((c) => {
    const h = c.tokenId ? heroHp[c.tokenId] : undefined;
    return h && c.hp != null ? { ...c, hp: h.hp, maxHp: h.maxHp ?? c.maxHp } : c;
  });
}

/**
 * 0.8.365: the rows whose hit points an edit in the tracker changed since they were last seen, and that differ from
 * their token — the only ones the row→token mirror may carry. Before, every row that differed from its token was
 * carried on ANY change to the tracker, so a row a step behind its token (the hero's live doc already moved) was
 * written back over the newer number. `seen` is updated in place. `mirrored` holds the numbers the token→row mirror
 * itself wrote (by row id): that write landing is not an edit, even when the token has moved on again since.
 */
export function rowHpEdits(
  rows: ReadonlyArray<Pick<Combatant, 'id' | 'tokenId' | 'hp'>>,
  seen: Map<string, number | null>,
  tokenHp: (tokenId: string) => number | null | undefined,
  mirrored?: Map<string, number>,
): Array<{ id: string; tokenId: string; hp: number }> {
  const out: Array<{ id: string; tokenId: string; hp: number }> = [];
  const ids = new Set<string>();
  for (const c of rows) {
    ids.add(c.id);
    const had = seen.has(c.id);
    const before = seen.get(c.id);
    seen.set(c.id, c.hp ?? null);
    if (!had || before === c.hp || !c.tokenId || c.hp == null) continue;
    if (mirrored?.get(c.id) === c.hp) { mirrored.delete(c.id); continue; }
    const t = tokenHp(c.tokenId);
    if (t != null && t !== c.hp) out.push({ id: c.id, tokenId: c.tokenId, hp: c.hp });
  }
  for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
  return out;
}

/** True when every enemy row in an active fight is down — the tracker offers End.
 *  0.8.351 (V-CTABLE): NPC rows count by side. An NPC whose token is on the party's side (`alliedTokenIds`: an
 *  Encounter Builder ally rolled in as an NPC, a companion, a player-controlled token) is an ally and never a foe; any
 *  other NPC — a DM's custom NPC enemy, a tokenless NPC row — is a foe and must be down too. Before, every NPC row was
 *  ignored, so the bar offered End while a custom NPC enemy still stood. */
export function allEnemiesDown(
  cur: Pick<EncounterState, 'active' | 'combatants'> | null,
  alliedTokenIds?: Iterable<string> | null,
): boolean {
  if (!cur?.active) return false;
  const allied = new Set(alliedTokenIds ?? []);
  const foes = (cur.combatants ?? []).filter(c => c.type === 'monster'
    || (c.type === 'npc' && !(c.tokenId && allied.has(c.tokenId))));
  return foes.length > 0 && foes.every(c => c.isDefeated);
}

/** A tracker row as it was before a DM hand edit (HP typed or stepped, a condition toggled) — the VTT's Ctrl+Z writes
 *  it back (0.8.349, owed from 0.8.345: undo covered moves and removals only). */
export interface RowUndo {
  id: string;
  tokenId: string | null;
  hp: number | null;
  isDefeated: boolean;
  conditions: string[];
  deathSaveFails?: number;
}

/** The patch that puts a row back as `before` had it. */
export function rowRestorePatch(before: RowUndo): Partial<Combatant> {
  return {
    hp: before.hp,
    isDefeated: before.isDefeated,
    conditions: [...before.conditions],
    deathSaveFails: before.deathSaveFails ?? 0,
  };
}

/**
 * The patch for a newly placed encounter's rows (the Encounter panel's Start, an ally placed from the builder).
 *  - Mid-fight with enemies still standing: reinforcements — the rows join the running fight.
 *  - The tracker ended, OR still "active" with every monster down (the DM moved on without pressing End —
 *    a user's case): the old fight is closed first (endEncounterPatch: the defeated go, flags reset), rows whose
 *    token left the map go, and the new rows join a tracker that waits for Start / Roll Initiative.
 * Rows already in the tracker (same token) are not added twice. Null = nothing to write.
 */
export function placeEncounterPatch(
  cur: Pick<EncounterState, 'active' | 'combatants'> | null,
  rows: ReadonlyArray<Combatant>,
  tokenIds: ReadonlySet<string> | null,
  /** 0.8.351: tokens on the party's side — an NPC ally standing does not make the old fight "still running". */
  alliedTokenIds?: Iterable<string> | null,
): Partial<EncounterState> | null {
  const reinforcing = !!cur?.active && !allEnemiesDown(cur, alliedTokenIds);
  let base: Combatant[];
  let lifecycle: Partial<EncounterState> = {};
  if (reinforcing) {
    base = [...(cur?.combatants ?? [])];
  } else if (cur?.active) {
    lifecycle = endEncounterPatch(cur);
    base = pruneStaleRows({ active: false, combatants: lifecycle.combatants ?? [] }, tokenIds);
  } else {
    base = pruneStaleRows(cur, tokenIds);
  }
  const have = new Set(base.map(c => c.tokenId).filter(Boolean));
  const fresh = rows.filter(r => !r.tokenId || !have.has(r.tokenId));
  const unchanged = !cur?.active || reinforcing
    ? fresh.length === 0 && base.length === (cur?.combatants ?? []).length
    : false;
  if (unchanged) return null;
  return { ...lifecycle, combatants: [...base, ...fresh].sort(byInitiative) };
}

// ── 0.8.363 (tGwam74Z — "a player doesn't have the ability to end the turn"): one turn advance ───────────────
// The DM's Next and a player's End my turn are the same write: the turn pointer, the round, and a numbered record of the
// boundary just crossed. Neither touches the combatant list — a player may write this document only to end a turn that
// is theirs, and the rules (firestore.rules `endsOwnTurnOnly`) cannot read a list item by item, so they require the list
// unchanged. The per-turn flags the old Next reset in the list (the starting creature's immediate action, the surprised
// marks once the surprise round is over) are reset by the ONE DM tab that claims the boundary (`boundaryClaimPatch`),
// together with the condition expiry and the save prompts. A boundary crossed while no DM tab is open waits in
// `turnEnds` and is worked when one opens.

/** One crossed turn boundary: the end of `endedId`'s turn (null at the start of a fight) and the start of `startedId`'s. */
export interface TurnEnd {
  seq: number;
  endedId: string | null;
  endedRound: number;
  startedId: string | null;
  round: number;
  /** Who pressed it (uid). */
  by: string;
  /** The ended creature did not finish its turn but held it (`holdTurnPatch`): 'delay' splits the end of its turn. */
  held?: 'delay' | 'ready';
  /** 0.8.365: the started creature was delaying and its initiative came round first — it lost the delayed turn and
   *  takes this one, a new turn, at its old place (`advanceTurnPatch`, `delayLapsed`). */
  lostDelay?: true;
  /** 0.8.365 (lane TB): every row still marked delayed whose delayed turn is already lost, restated on each new entry, so
   *  the lapse outlives the record's window (`TURN_ENDS_KEPT`): with no DM tab open to take the mark off and more rows
   *  than the window holds, the `lostDelay` entry used to fall out of the list after 12 boundaries and the stale
   *  "Delayed" (and its Take my turn) came back. */
  lapsedDelays?: string[];
}
/** 0.8.365 (lane F — Rules Compendium 241, "Losing a Delayed Turn"): the one line said when a creature's initiative comes
 *  round before it takes its delayed turn. The table log, the player's turn message, and the delve engine's own note
 *  (engine/turns.ts `endDelay`) say it in these words. */
export function lostDelayLine(name: string): string {
  return `${name} did not take the delayed turn before their initiative came up again and lost it.`;
}
/** The delve engine's note of that line, with the creature's name (`lostDelayLine`). */
export const LOST_DELAY_NOTE = /^(.+) did not take the delayed turn before their initiative came up again and lost it\.$/;
/** The last delayed or readied row a member moved in the order (`returnFromDelayPatch` / `actOnReadiedPatch`); the
 *  rules read `from` and `to` to check that row alone moved. */
export interface HeldMove {
  id: string;
  kind: 'return' | 'act';
  from: number;
  to: number;
  /** `turnSeq` when it was pressed: a return's turn starts at the next boundary (`startsReturnedTurn`). */
  atSeq: number;
}
/** The encounter doc with the 0.8.363 turn record (absent on a document no 0.8.363 tab has advanced). */
export type TableEncounterState = EncounterState & {
  /** Bumped by every forward turn advance (and the start of a fight). */
  turnSeq?: number;
  /** The last few boundaries crossed, oldest first. */
  turnEnds?: TurnEnd[];
  /** The highest `seq` a DM tab has claimed and worked. */
  boundarySeq?: number;
  /**
   * When the turn now running started (ms since the epoch, the writer's clock; the rules hold a player's write to
   * within a minute of the server's). Stamped by every turn advance and the start of a fight; the Turn Timer on every
   * seat counts from it (utils/turnClock), and the Discord bot's turn pings read the same stamp.
   */
  turnStartedAt?: number;
  /** The `turnSeq` of this fight's first turn: names the fight (the DM tabs' zone-hit claims are per fight, utils/zoneClaims). */
  fightSeq?: number;
  /** The last delayed / readied row moved back into the order. */
  heldMove?: HeldMove | null;
};
/** Boundaries kept for a DM tab that opens late (a play-by-post table: several players' turns while the DM sleeps). */
export const TURN_ENDS_KEPT = 12;

function withTurnEnd(cur: TableEncounterState | null, end: Omit<TurnEnd, 'seq' | 'lapsedDelays'>): Pick<TableEncounterState, 'turnSeq' | 'turnEnds'> {
  const seq = (cur?.turnSeq ?? 0) + 1;
  const lapsed = (cur?.combatants ?? []).filter(c => c.isDelayed && delayLapsed(c, cur)).map(c => c.id);
  const turnEnds = [...(cur?.turnEnds ?? []), { ...end, seq, ...(lapsed.length ? { lapsedDelays: lapsed } : {}) }].slice(-TURN_ENDS_KEPT);
  return { turnSeq: seq, turnEnds };
}

/** The first turn of a fight as a boundary (no turn ended), so its start-of-turn work runs like every other. */
export function fightStartTurn(cur: TableEncounterState | null, next: Partial<EncounterState>, by: string, now: number = Date.now()): Pick<TableEncounterState, 'turnSeq' | 'turnEnds' | 'turnStartedAt' | 'fightSeq'> {
  const rows = next.combatants ?? cur?.combatants ?? [];
  const idx = next.turnIndex ?? 0;
  const first = withTurnEnd(cur, { endedId: null, endedRound: 0, startedId: rows[idx]?.id ?? null, round: next.round ?? 1, by });
  return { ...first, turnStartedAt: now, fightSeq: first.turnSeq };
}

/**
 * The next turn: skip the defeated (a dying PC keeps its turn — its death save) and the surprised during the surprise
 * round. 0.8.365 (Rules Compendium 241, "Losing a Delayed Turn": "If the creature doesn't take its delayed turn before
 * its initiative comes back up in the order, it loses the delayed turn, and its initiative remains where it was"): a
 * delayed row is no longer stepped over — reaching it, the creature loses the delayed turn and takes this one, and the
 * record says so (`lostDelay`). The row's mark is taken off by the DM tab that claims the boundary
 * (`boundaryClaimPatch`); until then every screen reads it through `delayHeld`. The list itself is not written (a
 * player's End my turn may not change it). One round more for each wrap past the top (the surprise round ending does
 * not count one); one round more for each wrap past the top (the surprise round ending does not count one). Null =
 * no fight to advance.
 */
export function advanceTurnPatch(cur: TableEncounterState | null, by: string, now: number = Date.now()): Partial<TableEncounterState> | null {
  if (!cur || !cur.active) return null;
  const { combatants = [], turnIndex = 0, round = 1 } = cur;
  if (combatants.length === 0) return null;
  const n = combatants.length;
  const inSurprise = !!cur.surpriseRound;
  let nextIdx = turnIndex;
  let nextRound = round;
  let wrapped = false;
  for (let i = 0; i < n; i++) {
    nextIdx += 1;
    if (nextIdx >= n) { nextIdx = 0; wrapped = true; }
    const c = combatants[nextIdx];
    if (c?.isDefeated && c?.type !== 'pc') continue;
    if (inSurprise && !wrapped && c?.surprised) continue;
    break;
  }
  if (wrapped && !inSurprise) nextRound += 1;
  const surpriseOver = inSurprise && wrapped;
  return {
    turnIndex: nextIdx,
    round: nextRound,
    interruptingCombatantId: null,
    ...(surpriseOver ? { surpriseRound: false } : {}),
    ...withTurnEnd(cur, {
      endedId: combatants[turnIndex]?.id ?? null, endedRound: round, startedId: combatants[nextIdx]?.id ?? null, round: nextRound, by,
      ...(combatants[nextIdx]?.isDelayed && nextIdx !== turnIndex ? { lostDelay: true as const } : {}),
    }),
    turnStartedAt: now,
  };
}

/** 0.8.365: the row is marked delayed but its initiative came round since it delayed (`lostDelay` after its last held
 *  delay in the record): the delayed turn is lost, the mark is stale until a DM tab clears it. */
export function delayLapsed(c: { id: string; isDelayed?: boolean | null }, cur: Pick<TableEncounterState, 'turnEnds'> | null): boolean {
  if (!c.isDelayed) return false;
  let lost = -1, held = -1;
  for (const e of cur?.turnEnds ?? []) {
    if ((e.startedId === c.id && e.lostDelay) || e.lapsedDelays?.includes(c.id)) lost = Math.max(lost, e.seq);
    if (e.endedId === c.id && e.held === 'delay') held = Math.max(held, e.seq);
  }
  return lost > held;
}
/** 0.8.365: the creature is still waiting with a delayed turn it may take (its row reads Delayed, "Take my turn"). */
export function delayHeld(c: { id: string; isDelayed?: boolean | null }, cur: Pick<TableEncounterState, 'turnEnds'> | null): boolean {
  return !!c.isDelayed && !delayLapsed(c, cur);
}

/**
 * 0.8.365 (Rules Compendium 241, "End of Turn when the Creature Delays": "effects that last until the end of the
 * creature's turn now end if they are beneficial to it and its allies … if the creature is weakened until the end of
 * its next turn, the weakened condition ends only after it acts"): of the effects the end of the delayer's turn would
 * end (`turnBoundary` end removals), which end the moment it delays. One on another creature: yes (what the delayer laid
 * — its stun on an enemy, its buff on an ally — the book's own example; 0.8.363). One on the delayer itself: only when
 * it helps it — a printed help (a defense bonus, concealment, insubstantial) or numbers that are all bonuses (a feature's
 * "+4 to AC until the end of your next turn", a resistance); a harmful one, or one the table cannot read, waits for the
 * delayed turn.
 */
const HELPS_CARRIER: ReadonlySet<string> = new Set(['powerDefBonus', 'secondWind', 'insubstantial', 'partialConcealment', 'totalConcealment', 'superiorCover', 'cover']);
export function helpsItsCarrier(e: { conditionId: string; bonuses?: Record<string, number> | null; resist?: unknown } | null | undefined): boolean {
  if (!e) return false;
  if (HELPS_CARRIER.has(e.conditionId)) return true;
  const nums = Object.values(e.bonuses ?? {}).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v !== 0);
  if (nums.some(v => v < 0)) return false;
  if (nums.length) return true;
  return !!e.resist && typeof e.resist === 'object' && Object.keys(e.resist as object).length > 0;
}
export function endsWhenDelaying(
  r: { tokenId: string; conditionId: string },
  delayerTokenId: string | null | undefined,
  entryOn: (tokenId: string, conditionId: string) => { conditionId: string; bonuses?: Record<string, number> | null; resist?: unknown } | undefined,
): boolean {
  return r.tokenId !== delayerTokenId || helpsItsCarrier(entryOn(r.tokenId, r.conditionId));
}

/**
 * A DM tab claims the boundaries no tab has worked yet. One write (a transaction) moves `boundarySeq` up to `turnSeq`
 * — the tab whose write lands works them, so two DM tabs (a co-DM's, the DM's phone) never both end a condition or both
 * ask for a save. The same write resets the flags a turn start resets: each started creature's immediate action, and
 * the surprised marks once the surprise round is over. Null = nothing to claim.
 */
export function boundaryClaimPatch(cur: TableEncounterState | null): { entries: TurnEnd[]; patch: Partial<TableEncounterState> } | null {
  if (!cur) return null;
  const seq = cur.turnSeq ?? 0;
  const done = cur.boundarySeq ?? 0;
  if (seq <= done) return null;
  const entries = (cur.turnEnds ?? []).filter(e => e.seq > done && e.seq <= seq).sort((a, b) => a.seq - b.seq);
  const started = new Set(entries.map(e => e.startedId).filter((x): x is string => !!x));
  const clearSurprise = !cur.surpriseRound && (cur.combatants ?? []).some(c => c.surprised);
  // A readied action not used by the creature's next turn is gone: "the creature can't use the readied action and
  // instead takes its next turn as normal" (Rules Compendium 247) — when a turn of its starts AFTER the one it readied on.
  const lastStart = new Map<string, number>();
  const lastReady = new Map<string, number>();
  for (const e of entries) {
    if (e.startedId) lastStart.set(e.startedId, e.seq);
    if (e.endedId && e.held === 'ready') lastReady.set(e.endedId, e.seq);
  }
  const readyLapses = (c: Combatant) => !!c.isReadied && lastStart.has(c.id) && (lastStart.get(c.id) ?? 0) > (lastReady.get(c.id) ?? 0);
  // 0.8.365: a delayed turn lost when the initiative came round — the stale mark comes off (`delayLapsed`).
  const delayLapses = (c: Combatant) => delayLapsed(c, cur);
  const needsRows = clearSurprise || (cur.combatants ?? []).some(c => (started.has(c.id) && c.immediateUsedThisRound) || readyLapses(c) || delayLapses(c));
  const patch: Partial<TableEncounterState> = { boundarySeq: seq };
  if (needsRows) {
    patch.combatants = (cur.combatants ?? []).map(c => ({
      ...c,
      ...(started.has(c.id) ? { immediateUsedThisRound: false } : {}),
      ...(readyLapses(c) ? { isReadied: false, readiedTrigger: null } : {}),
      ...(delayLapses(c) ? { isDelayed: false } : {}),
      ...(clearSurprise ? { surprised: false } : {}),
    }));
  }
  return { entries, patch };
}

// ── 0.8.363 (lane V1): Delay and Ready an action, by the creature whose turn it is (Rules Compendium 241, 247) ──────────
// Delay (a free action as the turn starts): the start of the turn has happened; the end is split — what it sustains and
// the effects of "until the end of its turn" that help it or its allies end now, its saving throws and the harmful ones
// when it takes the delayed turn. "After any turn has been completed, the creature can step back into the initiative
// order and take its turn. The creature's initiative changes to this new position." Ready (a standard action): the
// turn ends; "when the creature finishes the readied action, its place in the initiative order moves to directly
// before the creature or the event that triggered the readied action"; unused by its next turn, it is gone.
// Each is ONE write a player may make with no DM tab open (firestore.rules `holdsOwnTurnOnly`, `movesOwnHeldRow`): the
// one row changes, the rest of the order comes through as it was.

/** A readied action's trigger, as the row keeps it (the rules allow 200 characters). */
export function readiedTriggerText(s: string | null | undefined): string | null {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 200) : null;
}

/** The creature whose turn it is delays it or readies an action: its row is marked, and the turn passes as End my turn
 *  passes it. The boundary record says the turn was held. Null = no fight, or no other creature to pass to. */
export function holdTurnPatch(
  cur: TableEncounterState | null, kind: 'delay' | 'ready', by: string, trigger: string | null = null, now: number = Date.now(),
): Partial<TableEncounterState> | null {
  if (!cur?.active) return null;
  const rows = cur.combatants ?? [];
  const ti = cur.turnIndex ?? 0;
  const row = rows[ti];
  if (!row) return null;
  const marked: Combatant = kind === 'delay'
    ? { ...row, isDelayed: true, isReadied: false, readiedTrigger: null }
    : { ...row, isReadied: true, isDelayed: false, readiedTrigger: readiedTriggerText(trigger) };
  const combatants = rows.map((c, i) => (i === ti ? marked : c));
  const adv = advanceTurnPatch({ ...cur, combatants }, by, now);
  if (!adv || adv.turnIndex === ti) return null;
  const ends = [...(adv.turnEnds ?? [])];
  ends[ends.length - 1] = { ...ends[ends.length - 1], held: kind };
  return { ...adv, turnEnds: ends, combatants };
}

/** A delayed creature steps back into the order: directly after the creature whose turn it is, with that creature's
 *  initiative, so its turn comes when that turn is over. Null = not delayed, or it is its own turn. */
export function returnFromDelayPatch(cur: TableEncounterState | null, rowId: string): Partial<TableEncounterState> | null {
  return moveHeldRow(cur, rowId, 'return');
}

/** A readied creature's trigger came: it acts, and its place moves to directly before the creature whose turn it is
 *  (that turn goes on). Null = not readied, or it is its own turn. */
export function actOnReadiedPatch(cur: TableEncounterState | null, rowId: string): Partial<TableEncounterState> | null {
  return moveHeldRow(cur, rowId, 'act');
}

function moveHeldRow(cur: TableEncounterState | null, rowId: string, kind: HeldMove['kind']): Partial<TableEncounterState> | null {
  if (!cur?.active) return null;
  const rows = cur.combatants ?? [];
  const ti = cur.turnIndex ?? 0;
  const from = rows.findIndex(c => c.id === rowId);
  const current = rows[ti];
  if (from < 0 || from === ti || !current) return null;
  const row = rows[from];
  // 0.8.365: a delayed turn already lost (its initiative came round) cannot be taken.
  if (kind === 'return' ? !delayHeld(row, cur) : !row.isReadied) return null;
  const moved: Combatant = kind === 'return'
    ? { ...row, isDelayed: false, initiative: current.initiative }
    : { ...row, isReadied: false, readiedTrigger: null, initiative: current.initiative };
  const without = rows.filter((_, i) => i !== from);
  const curIdx = without.findIndex(c => c.id === current.id);
  const to = kind === 'return' ? curIdx + 1 : curIdx;
  without.splice(to, 0, moved);
  const turnIndex = without.findIndex(c => c.id === current.id);
  return { combatants: without, turnIndex, heldMove: { id: rowId, kind, from, to, atSeq: cur.turnSeq ?? 0 } };
}

/** The boundary that starts a delayed creature's turn after it stepped back in: its start of turn already happened when
 *  it delayed ("effects that are triggered by the start of the turn still take place — they can't be avoided by
 *  delaying"), so that work is not done again. */
export function startsReturnedTurn(entry: Pick<TurnEnd, 'seq' | 'startedId'>, cur: Pick<TableEncounterState, 'heldMove'> | null): boolean {
  const m = cur?.heldMove;
  return !!m && m.kind === 'return' && m.id === entry.startedId && entry.seq === m.atSeq + 1;
}

/** Whose turn it is, when `owns` says the row is this seat's — the End my turn gate (the rules check the same row). */
export function currentRowIfOwned<C extends Pick<Combatant, 'id'>>(
  cur: { active?: boolean; turnIndex?: number; combatants?: readonly C[] } | null,
  owns: (c: C) => boolean,
): C | null {
  if (!cur?.active) return null;
  const row = (cur.combatants ?? [])[cur.turnIndex ?? 0];
  return row && owns(row) ? row : null;
}
