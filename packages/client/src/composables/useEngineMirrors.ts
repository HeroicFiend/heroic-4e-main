/**
 * useEngineMirrors — engine state → the surfaces the VTT already renders.
 *
 * The engine is the truth; everything below is a projection the host
 * writes so the existing renderer, tracker, sheets and log keep working
 * unchanged (Phase 5 will read the view directly):
 *
 *   tokens        position, HP, hidden (= unseen by the party), conditions,
 *                 marks — session token docs + the local store
 *   doors         open/closed/locked → map runtime (every client re-renders)
 *   traps         revealed / sprung → map runtime
 *   live docs     hp/temp/surges/AP/milestones/conditions/powers/death saves
 *                 on each hero's CLONE (the sheet is read-only in a delve)
 *   encounter doc order/turn/round from the party view (InitiativeTracker)
 *   combat log    one `power` entry per attack + notes, DM math private
 *
 * Every mirror is diffed on a signature so nothing rewrites unchanged docs.
 */

import { CONDITION_LABELS, immediateSpent, conditionTag } from '@heroic4e/shared/combat/conditions.js';
import { durationLabel } from '@heroic4e/shared/combat/durations.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';
import { combatLogFromEvents, combatLogFromEventsSafely, holdOpenAttacks } from '@heroic4e/shared/combat/logEntries.js';
import type { Combatant, ConditionInstance, EncounterEvent, EncounterState } from '@heroic4e/shared/combat/types.js';
import type { EncounterCombatant, EncounterState as EncounterDoc } from '@heroic4e/shared';
import type { MapToken } from '../engine/types.js';
import { updateCharacterLiveState, updateEncounter } from '../firebaseCampaigns.js';
import { hiddenFromParty, tokenDrift } from '../utils/delveTokenVisibility.js';
import { trackerConditionNames } from '../utils/conditionDisplayName.js';
import { trackerOrder } from '../proving/ownedCompanionSeat.js';
import { markPenaltyOfFlags } from '../utils/markPenalty.js';

export interface EngineMirrorDeps {
  campaignId: string;
  uid: () => string;
  tokens: () => MapToken[];
  pushTokenMove: (id: string, x: number, y: number) => Promise<void>;
  pushTokenUpdate: (id: string, patch: Partial<MapToken>) => Promise<void>;
  rebuildTokens: () => void;
  doors: () => Array<{ id: string; state: string; isLocked?: boolean }>;
  /** SB1: the map's door for an engine door whose id the map does not carry (matched by geometry). */
  localDoorIdFor?: (engineDoor: EncounterState['battlefield']['doors'][number]) => string | null;
  setDoor: (id: string, patch: { state?: 'open' | 'closed'; isLocked?: boolean }) => void;
  traps: () => Array<{ id: string; revealed?: boolean; sprung?: boolean; proving?: { disarmed?: boolean } }>;
  setTrap: (id: string, patch: { revealed?: boolean; sprung?: boolean; disarmed?: boolean }) => void;
  persistRuntime: () => void;
  recordLog: (entry: Parameters<typeof combatLogFromEvents>[0] extends never ? never : ReturnType<typeof combatLogFromEvents>[number]['entry'], dmPrivate: ReturnType<typeof combatLogFromEvents>[number]['dmPrivate']) => Promise<void>;
  /** Owner uid of a hero token (kept on the token doc). */
  ownerOf: (combatantId: string) => string | null;
  /** F-TABLE (0.8.348): leave every token's `hidden` flag alone (a campaign table: that flag is the DM's, and the
   *  engine's sight does not drive the players' map there yet). Absent/false = the delve's rule. */
  keepTokenHidden?: () => boolean;
  /** 0.8.367 (lane S): a token for a creature a Summoning power made mid-fight (proving/companionTokens
   *  summonedCreatureToken) — the engine adds it as a combatant and the board had none. `ownerUid`: the summoner's seat. */
  spawnSummonToken?: (c: Combatant, ownerUid: string) => void;
  /** 0.8.367 (lane S): its token leaves when the creature does (destroyed at 0 hit points, dismissed, the fight's end). */
  removeSummonToken?: (id: string) => void;
}

function durationFor(c: ConditionInstance): { type: string; whose?: string; count?: number } {
  switch (c.duration.kind) {
    case 'saveEnds': return { type: 'saveEnds' };
    case 'untilEndOfOwnerNextTurn': return { type: 'untilEndOfNextTurn', whose: 'owner' };
    case 'untilStartOfOwnerNextTurn': return { type: 'untilStartOfNextTurn', whose: 'owner' };
    case 'untilEndOfTargetNextTurn': return { type: 'untilEndOfNextTurn', whose: 'self' };
    case 'untilEndOfThisTurn': return { type: 'untilEndOfTurn' };
    case 'rounds': return { type: 'rounds', count: c.duration.remaining };
    case 'untilEndOfEncounter': case 'stance': case 'sustain': case 'permanent': case 'whileAdjacent': case 'whileGrabbed':
    default: return { type: 'encounter' };
  }
}

const TOKEN_CONDITIONS = new Set(['blinded', 'dazed', 'deafened', 'dominated', 'dying', 'grabbed', 'helpless', 'immobilized', 'marked', 'petrified', 'prone', 'restrained', 'slowed', 'stunned', 'surprised', 'unconscious', 'weakened', 'ongoing', 'insubstantial', 'invisible', 'hidden', 'concealed', 'flying', 'grantingAdvantage', 'totalDefense', 'secondWindDefense']);

export function useEngineMirrors(deps: EngineMirrorDeps) {
  const tokenSig = new Map<string, string>();
  const liveSig = new Map<string, string>();
  const liveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let doorSig = '';
  let localDoorSig = '';
  let trapSig = '';
  let encSig = '';
  let generation = 0;
  /** What each attack said about itself, kept ACROSS applied batches: an opportunity
   *  attack declared while the mover is still stepping can resolve in the next one, and
   *  its continuation entry has no `OATaken` and no `AttackDeclared` of its own to read
   *  ("Opportunity attack: " lost, the power named by its id). Cleared with the encounter. */
  const attackFacts = new Map<string, { opportunity?: boolean; powerName?: string }>();
  /** 0.8.317: events waiting on an attack still paused on a window — its parts, and whatever came after its
   *  first resolved swing — in the order they happened (`holdOpenAttacks`), so a two-swing card split by a
   *  reroll window is ONE log entry and nothing it caused is logged ahead of it. Cleared with the encounter.
   *  They ride the tab's session too: a host that reloads while a window is open still logs the attack's
   *  first half; a tab that hands the lease to another writes them out as they stand (`flushHeld`). */
  const heldKey = `h4e-log-held-${deps.campaignId}`;
  const heldEvents: EncounterEvent[] = [];
  /** Log stamps set aside, by event `seq`, for what waits: the moment it happened here. A flush (`flushHeld`)
   *  files those lines THERE — a late flush from a throttled old tab used to stamp them at flush time, after
   *  the new host's lines. A normal release does not need them (it lands in its own, later, batch). */
  const heldSlots = new Map<number, number>();
  restoreHeld();
  function restoreHeld(): void {
    try {
      const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(heldKey) : null;
      const saved: unknown = raw ? JSON.parse(raw) : null;
      const doc = saved as { events?: unknown; slots?: unknown } | null;
      if (Array.isArray(doc?.events)) heldEvents.push(...doc.events as EncounterEvent[]);
      if (Array.isArray(doc?.slots)) for (const [seq, ts] of doc.slots as Array<[number, number]>) heldSlots.set(seq, ts);
    } catch { /* a corrupt slot holds nothing */ }
  }
  function persistHeld(): void {
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (heldEvents.length) sessionStorage.setItem(heldKey, JSON.stringify({ events: heldEvents, slots: [...heldSlots] }));
      else sessionStorage.removeItem(heldKey);
    } catch { /* storage refused: the hold still works in memory */ }
  }
  const tokenWrites = new Map<string, Promise<void>>();
  const liveWrites = new Map<string, Promise<void>>();

  // Preserve write order per surface/hero. A pending old HP patch must land
  // before a newer one; reset invalidates queued work, not already sent I/O.
  function enqueue(writes: Map<string, Promise<void>>, id: string, work: () => Promise<void>): void {
    const epoch = generation;
    const next = (writes.get(id) ?? Promise.resolve()).then(async () => {
      if (epoch === generation) await work();
    }).catch(() => { /* individual writers invalidate their failed signature */ });
    writes.set(id, next);
    void next.then(() => { if (writes.get(id) === next) writes.delete(id); });
  }

  // ── Tokens ───────────────────────────────────────────────────────────

  /**
   * 0.8.354 (gHvMLTF6veC4YAFGjcww; shared/combat/squeezeSpace1110.ts): a squeezing creature stands in a space
   * one size smaller, and is drawn in it. In the reported run the Id Fiend was a 2×2 token laid over two squares of rock, and the camel of
   * AEUsXlGG a 2×2 token over two other monsters, while the squeezed body was one square. The size is written only for
   * a creature whose FULL size is more than one square (the only ones a squeeze narrows), so a hero's token is never
   * resized; it goes back to the full size when the squeeze ends.
   */
  function squeezedTokenSize(c: Combatant): Partial<MapToken> {
    const full = c.squeezedFrom ?? c.sizeCells;
    if (full <= 1) return {};
    const byCells: Record<number, MapToken['size']> = { 1: 'medium', 2: 'large', 3: 'huge', 4: 'gargantuan' };
    const size = byCells[c.sizeCells];
    return size ? { size } : {};
  }

  function markSource(label: string | undefined, marker: string): string {
    return label && label.startsWith(marker) ? label : marker;
  }

  function tokenPatchFor(c: Combatant, state: EncounterState): Partial<MapToken> {
    const nameOf = (id: string): string => state.combatants[id]?.name ?? id;
    // 0.8.366 (Enr252Ol): a mark whose marker gives more than the printed -2 (Mark of Warding: -3) carries the
    // number the engine rolls with, so the table's words say it (utils/markPenalty). Absent at 2 (never undefined).
    const deeperMark = (markerId: string): { markPenalty?: number } => {
      const n = markPenaltyOfFlags(state.combatants[markerId]?.passives.features);
      return n !== 2 ? { markPenalty: n } : {};
    };
    const conditions = c.conditions
      .filter(x => TOKEN_CONDITIONS.has(x.kind))
      .map(x => ({
        conditionId: x.kind === 'ongoing' ? 'ongoing' : x.kind,
        duration: durationFor(x),
        // 0.8.367 (lane C fix round): a mark's source is its marker and the feature's printed name, as the engine now
        // labels it ("Tor (Combat Challenge)", conditions.markSourceLabel) — never the raw key ("Marked by aegisShielding");
        // a mark labelled before that says its marker.
        source: x.kind === 'marked' && x.sourceId ? markSource(x.sourceLabel, nameOf(x.sourceId)) : x.sourceLabel ?? (x.sourceId ? nameOf(x.sourceId) : 'engine'),
        ...(x.kind === 'marked' && x.sourceId ? { markerName: nameOf(x.sourceId), ...deeperMark(x.sourceId) } : {}),
      }));
    // 0.8.351 (V-TABLE-B): a table condition the engine does not play rode in as a NOTED chip — the token keeps its badge.
    for (const x of c.conditions) {
      const id = x.kind === 'custom' ? x.data?.tableCarry : undefined;
      if (id && !conditions.some(k => k.conditionId === id)) conditions.push({ conditionId: id, duration: durationFor(x), source: 'noted from the table' });
    }
    if (c.marks.markedBy && !conditions.some(k => k.conditionId === 'marked')) {
      conditions.push({ conditionId: 'marked', duration: { type: 'encounter' }, source: nameOf(c.marks.markedBy), markerName: nameOf(c.marks.markedBy), ...deeperMark(c.marks.markedBy) });
    }
    if (c.status.dying && !conditions.some(k => k.conditionId === 'dying')) conditions.push({ conditionId: 'dying', duration: { type: 'encounter' }, source: 'engine' });
    // 0.8.351 (T-RULES; RvySxgftasNTOHPjU8r7): a stabilized dying creature carries the "stabilized" chip beside
    // "dying" — the token looked the same after a successful stabilize, so the party read it as having done nothing.
    if (c.status.dying && c.status.stable) {
      const at = conditions.findIndex(k => k.conditionId === 'dying');
      conditions.splice(at + 1, 0, { conditionId: 'stabilized', duration: { type: 'encounter' }, source: 'engine' });
    }
    // 0.8.351 (O-TRAITS): a revenant dying but conscious (Unnatural Vitality) carries "conscious" beside "dying".
    if (c.status.dying && c.status.dyingConscious) {
      const at = conditions.findIndex(k => k.conditionId === 'dying');
      conditions.splice(at + 1, 0, { conditionId: 'consciousDying', duration: { type: 'encounter' }, source: 'Unnatural Vitality' });
    }
    // 0.8.349 (D-TELE): kept from the party only when no party creature sees it (`hiddenFromParty`) — never seen, or hidden
    // from every hero; an enemy hidden from one hero but seen by another stays on the map, as it stays in the view.
    const enemyUnseen = c.side === 'enemy' && hiddenFromParty(state, c);
    return {
      x: c.pos.x, y: c.pos.y,
      currentHp: Math.max(c.status.dead ? 0 : c.hp, c.status.dead ? 0 : Math.min(c.hp, c.hp)),
      maxHp: c.maxHp,
      // 0.8.363 (liqqmrZq): the token's bar shows temporary hit points.
      tempHp: Math.max(0, c.tempHp ?? 0),
      // F-TABLE: at a campaign table the DM owns `hidden`; D-TELE: when written it is always a boolean, because the
      // drift check below compares it (an absent key is skipped there).
      ...(deps.keepTokenHidden?.() ? {} : { hidden: enemyUnseen || !!c.status.removed }),
      elevation: c.pos.elev,
      // 0.8.317 (round 2): how far up it is flying or hovering — the token's "↑N" badge. Never undefined (Firestore).
      altitude: Math.max(0, c.altitude ?? 0),
      activeConditions: conditions,
      statusEffects: conditions.map(k => k.conditionId) as unknown as MapToken['statusEffects'],
      markedBy: c.marks.markedBy ? nameOf(c.marks.markedBy) : null,
      markSource: c.marks.feature ?? null,
      ...squeezedTokenSize(c),
    };
  }

  /** The last x,y this mirror wrote per token (see `moved` below). */
  const lastPos = new Map<string, string>();
  /** The last patch this mirror put on each token, and the signature of the newest write queued for it. */
  const lastPatch = new Map<string, Partial<MapToken>>();
  const queuedSig = new Map<string, string>();

  /** One token's write, in order behind its earlier ones. 0.8.349 (D-TELE): a queue that has fallen behind writes the
   *  NEWEST patch — a write overtaken by a newer one before its turn came is dropped. Each write waits for the one before
   *  it to be acknowledged, so a 25-square walk queued 25 squares that went out one round trip apart, seconds after the
   *  walk had ended, and each landed in the session doc as a stale square — on the host too, whose listener applies any
   *  echo it does not suppress (the hero's token sat on a square of the walk three seconds after a teleport). */
  function queueTokenWrite(id: string, patch: Partial<MapToken>, sig: string): void {
    // Against the square this mirror last wrote, not the token's local x/y: a
    // drag parks the token on the drop square before the engine rules, so
    // comparing with the token saw no move, wrote no x/y, and the server echo
    // of the rest of the patch snapped the token back to the stale doc square
    // (every later drag then failed "path must move one square at a time").
    const posKey = `${patch.x},${patch.y}`;
    const { x: _x, y: _y, ...rest } = patch;
    const epoch = generation;
    queuedSig.set(id, sig);
    enqueue(tokenWrites, id, async () => {
      if (queuedSig.get(id) !== sig) return; // a newer patch is queued behind this one
      // Compare with the last successful position, including a previous
      // queued write, so a failed move is retried even if newer HP arrived.
      const move = lastPos.get(id) !== posKey
        ? deps.pushTokenMove(id, patch.x!, patch.y!).then(() => {
          if (epoch === generation) lastPos.set(id, posKey);
        }) : Promise.resolve();
      const results = await Promise.allSettled([move, deps.pushTokenUpdate(id, rest)]);
      if (results.some(r => r.status === 'rejected') && epoch === generation && tokenSig.get(id) === sig) {
        tokenSig.delete(id); // Same authoritative state must be eligible to retry.
      }
    });
  }

  /** 0.8.367 (lane S): the summons this mirror asked a token for, and the ones whose token it took away. */
  const summonSpawned = new Set<string>();
  const summonCleared = new Set<string>();
  /** Every summoned creature standing in the fight has a token; one that is gone has none (any batch: a creature the
   *  engine adds mid-fight need not be in the batch's changed set, and this costs one pass over the combatants). */
  function mirrorSummons(state: EncounterState, tokens: MapToken[]): boolean {
    if (!deps.spawnSummonToken) return false;
    let touched = false;
    for (const c of Object.values(state.combatants)) {
      if (c.companion?.kind !== 'summon' || !c.ownerId || c.kind === 'object') continue;
      const gone = c.status.removed || c.status.dead;
      const tok = tokens.find(t => t.id === c.id);
      if (!gone && !tok && !summonSpawned.has(c.id) && c.status.away == null) {
        summonSpawned.add(c.id);
        deps.spawnSummonToken(c, deps.ownerOf(c.ownerId) ?? deps.uid());
        touched = true;
      } else if (gone && tok && !summonCleared.has(c.id) && deps.removeSummonToken) {
        summonCleared.add(c.id);
        lastPatch.delete(c.id); tokenSig.delete(c.id);
        deps.removeSummonToken(c.id);
        touched = true;
      }
    }
    return touched;
  }

  function mirrorTokens(state: EncounterState, changed: Set<string>): void {
    const tokens = deps.tokens();
    let touched = mirrorSummons(state, tokens);
    for (const id of changed) {
      const c = state.combatants[id];
      if (!c || c.kind === 'object') continue;
      // 0.8.351 (V-TABLE-B): a creature seated away on another floor is that floor's token — the engine's square for it
      // is stale, and the table moves it there freely. Nothing is written until it is back on the fight's floor.
      if (c.status.away != null) { lastPatch.delete(id); tokenSig.delete(id); continue; }
      const tok = tokens.find(t => t.id === id);
      if (!tok || summonCleared.has(id)) continue;
      const patch = tokenPatchFor(c, state);
      const sig = JSON.stringify(patch);
      if (tokenSig.get(id) === sig) continue;
      tokenSig.set(id, sig);
      Object.assign(tok, patch);
      touched = true;
      lastPatch.set(id, patch);
      queueTokenWrite(id, patch, sig);
    }
    // Every party token, changed or not: a stale session echo can drag a hero's
    // token back to an old square while the engine has moved on, and a drag
    // from that square is refused ("path must move one square at a time",
    // 2026-09-02). The engine's square is the truth; re-assert it each tick.
    for (const c of Object.values(state.combatants)) {
      if (c.side !== 'party' || c.kind === 'object' || c.status.removed) continue;
      const tok = tokens.find(t => t.id === c.id);
      if (!tok || (tok.x === c.pos.x && tok.y === c.pos.y)) continue;
      tok.x = c.pos.x; tok.y = c.pos.y;
      touched = true;
      lastPos.set(c.id, `${c.pos.x},${c.pos.y}`);
      void deps.pushTokenMove(c.id, c.pos.x, c.pos.y).catch(() => { /* next tick retries */ });
    }
    // 0.8.349 (D-TELE, 85114FjKwyEp3VtD4ouQ): every creature token the mirror has written, changed or not —
    // a late session echo can put an enemy back under `hidden: true` (or on a square it left) while the engine, and so
    // this mirror's signature for it, has not changed: the token stayed off the map, and out of every tap, until that
    // enemy's own patch next changed. The mirror's last patch is the truth; put back what drifted and write it again.
    for (const [id, patch] of lastPatch) {
      if (changed.has(id)) continue;
      const c = state.combatants[id];
      if (!c || c.kind === 'object' || c.status.away != null) continue;
      const tok = tokens.find(t => t.id === id);
      if (!tok) continue;
      const drift = tokenDrift(tok, patch);
      if (!drift) continue;
      Object.assign(tok, drift);
      touched = true;
      if (drift.x != null || drift.y != null) lastPos.delete(id); // the doc may hold the stale square: write it again
      queueTokenWrite(id, patch, tokenSig.get(id) ?? JSON.stringify(patch));
    }
    // Objects the map shows as tokens (the Ward-stone).
    //
    // pass69 (object targets, 0tzBnRmYuL6SP9RaR7eQ "the ward stone heals itself"): the
    // ENGINE'S COMBATANT ROW is an object's hit points. `createEncounter` now seats every
    // object that declares them, `applyDamage` moves that row, and the object record is
    // written from it — so this mirror reads the row first and treats `state.objects` as
    // the fallback for an object with no row. Before, the mirror copied the object
    // record's untouched number back over the token on the pass after every hit, and on
    // screen that read as the stone healing itself.
    for (const o of Object.values(state.objects)) {
      if (o.kind !== 'ward') continue;
      const tok = tokens.find(t => t.id === o.id);
      if (!tok) continue;
      const row = state.combatants[o.id];
      const gone = !!o.destroyed || !!row?.status.removed;
      const hpNow = row && row.kind === 'object' ? row.hp : (o.hp ?? tok.currentHp ?? 1);
      const patch: Partial<MapToken> = { currentHp: gone ? 0 : hpNow, hidden: o.hidden };
      const sig = JSON.stringify(patch);
      if (tokenSig.get(o.id) === sig) continue;
      tokenSig.set(o.id, sig);
      Object.assign(tok, patch);
      touched = true;
      void deps.pushTokenUpdate(o.id, patch).catch(() => { /* retry on next diff */ });
    }
    // Turret traps (Session F): engine objects with a token on the map. The
    // generator ships the token hidden so the finale's turret never shows
    // through the fog; it appears once the party has seen it and goes
    // again when it is broken or disarmed (its attacker `removed`). It
    // never moves, so no x/y.
    for (const o of Object.values(state.objects)) {
      if (o.trap?.trigger !== 'initiative') continue;
      const tok = tokens.find(t => t.id === o.id);
      if (!tok) continue;
      const c = state.combatants[o.id];
      const seen = !!c?.status.seenBy.includes('party');
      // pass69 (ay6jCbEucil62Z7dQ8tH): a turret keeps its hit points on the object record
      // and `SetHp` writes the combatant; the engine now writes one through to the other,
      // so either number is the same number. Read the record, which a turret has always
      // owned, and take the combatant only if the record somehow has none.
      const patch: Partial<MapToken> = {
        currentHp: o.destroyed ? 0 : (o.hp ?? c?.hp ?? tok.currentHp ?? 1),
        maxHp: o.maxHp ?? tok.maxHp,
        hidden: !seen || !!o.destroyed || !!c?.status.removed,
      };
      const sig = JSON.stringify(patch);
      if (tokenSig.get(o.id) === sig) continue;
      tokenSig.set(o.id, sig);
      Object.assign(tok, patch);
      touched = true;
      void deps.pushTokenUpdate(o.id, patch).catch(() => { /* retry on next diff */ });
    }
    if (touched) deps.rebuildTokens();
  }

  // ── Doors and traps ──────────────────────────────────────────────────

  function mirrorDoors(state: EncounterState): void {
    const sig = state.battlefield.doors.map(d => `${d.id}:${d.state}`).join('|');
    const local = deps.doors();
    // SB1 (XUv5ExwwX93OAZm7mV8G): the engine's signature alone let a door drift — after a quick open/close/open
    // the runtime echo of the CLOSE landed last and put the map's door back to closed while the engine's list
    // had not changed since the mirror last ran, so the mirror stayed silent: the badge read OPEN for a door the
    // engine had open ("the door is already open" four times) and the drag preview saw a wall. Compare what the
    // map shows too, not only what the engine last said.
    const localSig = local.map(d => `${d.id}:${d.state}:${d.isLocked ? 'L' : ''}`).join('|');
    if (sig === doorSig && localSig === localDoorSig) return;
    doorSig = sig;
    localDoorSig = localSig;
    let touched = false;
    for (const d of state.battlefield.doors) {
      const m = local.find(x => x.id === d.id) ?? (() => { const lid = deps.localDoorIdFor?.(d); return lid ? local.find(x => x.id === lid) : undefined; })();
      if (!m) continue;
      const wantState = d.state === 'open' ? 'open' : 'closed';
      const wantLocked = d.state === 'locked';
      if (m.state !== wantState || !!m.isLocked !== wantLocked) {
        deps.setDoor(m.id, { state: wantState, isLocked: wantLocked });
        touched = true;
      }
    }
    if (touched) deps.persistRuntime();
  }

  function mirrorTraps(state: EncounterState): void {
    const traps = Object.values(state.objects).filter(o => o.kind === 'trap');
    const sig = traps.map(o => `${o.id}:${o.hidden ? 'h' : 'v'}:${o.trap?.armed ? 'a' : 'x'}`).join('|');
    if (sig === trapSig) return;
    trapSig = sig;
    let touched = false;
    const local = deps.traps();
    for (const o of traps) {
      const m = local.find(x => x.id === o.id);
      if (!m) continue;
      const revealed = !o.hidden;
      const sprung = !o.trap?.armed;
      if (!!m.revealed !== revealed || !!m.sprung !== sprung) {
        deps.setTrap(o.id, { revealed: revealed || !!m.revealed, sprung: sprung || !!m.sprung });
        touched = true;
      }
    }
    if (touched) deps.persistRuntime();
  }

  // ── Clone live docs ──────────────────────────────────────────────────

  function livePatchFor(c: Combatant): Record<string, unknown> {
    const powersUsed: Record<string, boolean> = {};
    for (const p of c.powers) if (p.expended) powersUsed[p.def.id] = true;
    // 0.8.331 (tkcI0L0puFQabJEx7g7t #1): a form is not tagged "stance" (`conditionTag`: Wild Shape is "beast form").
    // 0.8.351 (V-TABLE-B): a NOTED chip carried in from the table goes back under the table's own id.
    const kinds = c.conditions.filter(x => x.kind !== 'ongoing').map(x => (x.kind === 'custom' && x.data?.tableCarry ? x.data.tableCarry : conditionTag(x)));
    const saveEnds = c.conditions.filter(x => x.duration.kind === 'saveEnds').map(x => x.kind);
    const potions = (c.consumables ?? []).filter(x => x.kind === 'potionHealing').reduce((s, x) => s + x.uses, 0);
    return {
      currentHp: c.hp,
      maxHp: c.maxHp,
      tempHp: c.tempHp,
      surgesUsed: Math.max(0, c.surgesPerDay - c.surges),
      maxSurges: c.surgesPerDay,
      surgeValue: c.surgeValue,
      actionPoints: c.actions.actionPoints,
      milestones: c.usage.milestones,
      conditions: [...new Set(kinds)],
      saveEnds,
      ongoingDamage: c.conditions.filter(x => x.kind === 'ongoing').map(x => ({ amount: x.data?.amount ?? 0, type: x.data?.damageType ?? 'untyped' })),
      powersUsed,
      // 0.8.351 (B-RULES2): `stabilized` is what the HP drawer reads; `successes: 3` kept for older readers.
      deathSaves: { successes: c.status.stable ? 3 : 0, failures: c.status.deathFailures, ...(c.status.stable ? { stabilized: true } : {}) },
      secondWindUsed: c.history.secondWindUsed,
      provingPotions: potions,
      engine: true,
    };
  }

  function mirrorLiveDocs(state: EncounterState, changed: Set<string>): void {
    for (const id of changed) {
      const c = state.combatants[id];
      if (!c || c.kind !== 'pc' || !c.characterId) continue;
      const patch = livePatchFor(c);
      const sig = JSON.stringify(patch);
      if (liveSig.get(id) === sig) continue;
      liveSig.set(id, sig);
      const charId = c.characterId;
      const t = liveTimers.get(id);
      if (t) clearTimeout(t);
      liveTimers.set(id, setTimeout(() => {
        liveTimers.delete(id);
        const epoch = generation;
        enqueue(liveWrites, id, async () => {
          try {
            await updateCharacterLiveState(charId, patch, deps.uid());
          } catch (e) {
            if (epoch === generation && liveSig.get(id) === sig) liveSig.delete(id);
            console.warn('[engine-mirror] live doc', charId, e);
          }
        });
      }, 350));
    }
  }

  // ── Encounter doc (the tracker) ──────────────────────────────────────

  function mirrorEncounter(state: EncounterState): void {
    const v = engineView(state, 'party');
    const inCombat = v.phase === 'combat' || v.phase === 'surprise';
    // 0.8.362 (E2, MZCJpKoo): a companion that acts on its owner's turn ("its initiative is the same as yours")
    // sits right after its owner at the owner's count, not on a turn of its own at its own roll.
    const tracked = trackerOrder(v.order, v.combatants);
    const order = tracked.order;
    const byId = new Map(v.combatants.map(c => [c.id, c]));
    const combatants: EncounterCombatant[] = order.map(id => {
      const c = byId.get(id);
      const raw = state.combatants[id];
      const party = c?.side === 'party';
      return {
        id,
        name: c?.name ?? raw?.name ?? id,
        type: c?.kind === 'pc' ? 'pc' : 'monster',
        initiative: tracked.initiative[id] ?? c?.initiative ?? state.initiative[id] ?? 0,
        initiativeModifier: raw?.initiativeBonus ?? 0,
        charId: c?.characterId ?? null,
        tokenId: id,
        hp: party ? (c?.hp ?? null) : null,
        maxHp: party ? (c?.maxHp ?? null) : null,
        // 0.8.353 (P-PRINT3): display names, not the engine's kinds ("CUSTOM · DEFENSEBONUS" beside a stance); a 4e
        // condition stays its id, and a stance's own benefits fold into the stance's chip (utils/conditionDisplayName).
        conditions: [...trackerConditionNames(c?.conditions ?? [], x => raw?.conditions.find(r => r.id === x.id)?.duration.kind === 'stance'),
          // 0.8.351 (T-RULES): the tracker row says a dying creature is stable, as its token does.
          ...(c?.status.dying && c.status.stable ? ['stabilized'] : []),
          // 0.8.351 (O-TRAITS): and conscious, for a revenant (Unnatural Vitality).
          ...(c?.status.dying && c.status.dyingConscious ? ['consciousDying'] : [])],
        isDelayed: !!raw?.actions.delaying,
        isReadied: !!raw?.actions.readied,
        // 0.8.349 (D-TELE): masked only when the party as a whole cannot see it — `status.hidden` is "hidden from at least
        // one creature", and copied here it turned a hero hidden from one goblin into "???" for the other seats.
        isHidden: raw ? hiddenFromParty(state, raw) : false,
        isDefeated: !!c?.status.dead || c?.wound === 'dead',
        // Phase 3 (PHB p.268): spent until the creature's own next turn starts, not until the round turns.
        immediateUsedThisRound: !!raw && immediateSpent(raw),
        ownerId: deps.ownerOf(id) ?? '',
        ...(raw?.status.deathFailures ? { deathSaveFails: raw.status.deathFailures } : {}),
      };
    });
    const turnIndex = v.turnId ? Math.max(0, order.indexOf(v.turnId)) : 0;
    const patch: Partial<EncounterDoc> = {
      active: inCombat,
      round: v.round,
      turnIndex,
      combatants,
      groupInitiative: false,
      interruptingCombatantId: null,
      surpriseRound: v.phase === 'surprise',
    };
    const sig = JSON.stringify(patch);
    if (sig === encSig) return;
    encSig = sig;
    void updateEncounter(deps.campaignId, deps.uid(), patch).catch((e) => console.warn('[engine-mirror] encounter doc', e?.code ?? e));
  }

  // ── Combat log ───────────────────────────────────────────────────────

  // 0.8.314 (Discord: "the last attack that cleared a room could be the rest of the
  // missing log entries"). `record()` stamped every row of a batch with its own `Date.now()`, and a batch is
  // written in one synchronous loop — so the swing that clears a room, the deaths, "Room cleared!" and
  // "Encounter cleared!" all carried the SAME millisecond. The feed reads `orderBy('ts','desc')` with a page
  // limit, and Firestore auto-ids are random, so ties come back in arbitrary order and a tie that straddles
  // the page boundary loses rows outright. The engine and the projection put the attack before the clear
  // (fix-0.8.314-room-clearing-attack-row.test.ts); the stamp now carries that order too.
  /** The last state the log was projected against: names and sides for `flushHeld`, when no engine is left. */
  let lastLogState: EncounterState | null = null;
  let lastLogTs = 0;

  function mirrorLog(state: EncounterState, events: EncounterEvent[]): void {
    lastLogState = state;
    if (!events.length && !heldEvents.length) return;
    // An attack paused on a window waits here for the batch that finishes it — and so does whatever followed
    // its first swing — then folds in whole, in order (holdOpenAttacks).
    const now = holdOpenAttacks(state, events, heldEvents);
    if (!now.length) return;
    // A projection that throws costs only the attack or event it could not read, never the whole batch.
    const drafts = combatLogFromEventsSafely(
      state, now, { side: 'party', attackFacts },
      (e) => console.warn('[engine-mirror] log mapping failed', e),
    );
    const base = Math.max(Date.now(), lastLogTs + 1);
    drafts.forEach((d, i) => {
      void deps.recordLog({ ...d.entry, ts: base + i }, d.dmPrivate).catch(() => { /* log failures never block play */ });
    });
    if (drafts.length) lastLogTs = base + drafts.length - 1;
  }

  /** The host calls this with every applied result. */
  function apply(events: EncounterEvent[], state: EncounterState, changed: Set<string>): void {
    try { mirrorTokens(state, changed); } catch (e) { console.warn('[engine-mirror] tokens', e); }
    try { mirrorDoors(state); } catch (e) { console.warn('[engine-mirror] doors', e); }
    try { mirrorTraps(state); } catch (e) { console.warn('[engine-mirror] traps', e); }
    try { mirrorLiveDocs(state, changed); } catch (e) { console.warn('[engine-mirror] live docs', e); }
    try { mirrorEncounter(state); } catch (e) { console.warn('[engine-mirror] encounter', e); }
    try { mirrorLog(state, events); } catch (e) { console.warn('[engine-mirror] log', e); }
    reserveHeldSlots();
    persistHeld();
  }

  /** A stamp for every newly held event, taken NOW (the moment it happened) and kept off the next batch's range;
   *  the slots of events no longer held are dropped. */
  function reserveHeldSlots(): void {
    const held = new Set(heldEvents.map(e => e.seq));
    for (const seq of [...heldSlots.keys()]) if (!held.has(seq)) heldSlots.delete(seq);
    for (const e of heldEvents) {
      if (heldSlots.has(e.seq)) continue;
      lastLogTs = Math.max(Date.now(), lastLogTs + 1);
      heldSlots.set(e.seq, lastLogTs);
    }
  }

  /**
   * Write out whatever waits here, as it stands, stamped where it happened (`heldSlots`). Called when this tab
   * hands the lease on, when the run stops being active, and when the table is left (unmount, pagehide) — the
   * tab that takes the table over starts with nothing held, so an attack paused on a window logs the part it
   * had reached here and the new host logs the rest: two lines for that one attack, as before 0.8.317, but
   * nothing lost, and nothing filed after lines that came later. Best effort on pagehide: a write the closing
   * page never finishes is lost.
   */
  function flushHeld(): void {
    if (!heldEvents.length || !lastLogState) return;
    const events = heldEvents.splice(0, heldEvents.length);
    const slots = events.map(e => heldSlots.get(e.seq)).filter((x): x is number => x != null).sort((a, b) => a - b);
    heldSlots.clear();
    try {
      const drafts = combatLogFromEventsSafely(lastLogState, events, { side: 'party', attackFacts },
        (e) => console.warn('[engine-mirror] log flush mapping failed', e));
      const base = Math.max(Date.now(), lastLogTs + 1);
      drafts.forEach((d, i) => {
        const ts = slots[i] ?? base + i;
        void deps.recordLog({ ...d.entry, ts }, d.dmPrivate).catch(() => { /* log failures never block play */ });
        if (ts > lastLogTs) lastLogTs = ts;
      });
    } catch (e) { console.warn('[engine-mirror] log flush', e); }
    persistHeld();
  }

  function reset(): void {
    generation += 1;
    tokenSig.clear(); lastPos.clear(); lastPatch.clear(); queuedSig.clear(); liveSig.clear(); attackFacts.clear(); heldEvents.length = 0; heldSlots.clear(); persistHeld(); doorSig = ''; trapSig = ''; encSig = ''; summonSpawned.clear(); summonCleared.clear();
    for (const t of liveTimers.values()) clearTimeout(t);
    liveTimers.clear();
  }

  /**
   * 0.8.366 (fix lane F1): before the End's write-back — drop every token / live-doc write still queued or waiting on its
   * debounce, and wait for the ones already sent. A mirror write that landed AFTER the write-back put the fight's badges,
   * its mark and its conditions back on the tokens and the sheets (the order was a race).
   */
  async function quiesce(): Promise<void> {
    generation += 1;
    for (const t of liveTimers.values()) clearTimeout(t);
    liveTimers.clear();
    await Promise.allSettled([...tokenWrites.values(), ...liveWrites.values()]);
  }

  return { apply, reset, flushHeld, mirrorTokens, mirrorEncounter, quiesce };
}
