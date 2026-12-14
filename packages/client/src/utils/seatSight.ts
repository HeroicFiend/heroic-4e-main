/**
 * 0.8.353 (V-SIGHT-SEAT2; OWED-0.8.351-after "V-SIGHT-SEAT") — what ONE seat sees of an engine fight, part two.
 *
 * V-SIGHT-SEAT (0.8.351) gave each seat at an engine-run TABLE its own fog (its own creatures' sight) and kept an enemy
 * that is Stealth-hidden from every one of the seat's creatures off that seat's map; V-TABLE-B kept the table seat's
 * explored trail per player (`seatFog/{uid}`) and unnamed a Stealth-hidden enemy in the feed and the log. Left open:
 *
 *  1. A multi-player DELVE kept the party-wide fog for every seat. `delveFogIsPerSeat`: a delve whose party has heroes
 *     on more than one seat shades each seat by its own creatures' sight. A party run from one seat (every party hero is
 *     this seat's — a user's way) keeps the party-wide fog exactly as before.
 *  2. Names: an enemy the seat has never had in its own sight was still named in the feed, the banners, the log and the
 *     tracker whenever ANOTHER seat's hero saw it. `seatSightedIds` keeps, per seat, the enemies that have stood on a
 *     square the seat's own fog lit (sticky: once seen it keeps its name, as the engine's `seenBy` is sticky for a side);
 *     `seatUnnamedIds` = the Stealth-hidden ones ∪ those never sighted (only while the seat has its own fog). The DM of a
 *     table (`seesAll`) names everything.
 *  3. A DM's fog brush during a table run is a delta (`BrushOp`) every player folds into their own kept trail: a reveal
 *     adds the squares, a hide takes them out (`applyBrushOps`). The fog doc carries the last few ops; a seat applies the
 *     ones newer than the seq it last applied (kept beside its trail), so a seat that reloads, or was away, catches up.
 *  4. The DM's "see as <player>" (`seeAsContext`): that player's creatures, judged as that player's seat.
 *
 * Pure: no Vue, no store, no Firestore.
 */
import type { CombatantId, PlayerView, ViewCombatant } from '@heroic4e/shared/combat/types.js';
import type { SeatContext } from './seatVisibility.js';

type SightView = Pick<PlayerView, 'combatants'>;

/** A party creature some seat plays (a human seat: the host's own, or a player's) — not the brain's. */
function seatPlayed(c: Pick<ViewCombatant, 'controller'>): boolean {
  return c.controller === 'host' || (typeof c.controller === 'string' && c.controller.startsWith('player:'));
}

/**
 * A delve shades this seat by its OWN creatures' sight when the party has a hero (or companion) another seat plays.
 * False with no view, for a seat with no creature of its own (a spectator keeps the party's fog), and for a seat that
 * plays every seat-played party creature (one player running the whole party: the party-wide fog, unchanged). The dead
 * count: a fallen hero's seat is still a seat, so the fog does not flip back to party-wide mid-run.
 */
export function delveFogIsPerSeat(view: SightView | null, mine: ReadonlySet<CombatantId>): boolean {
  if (!view || !mine.size) return false;
  const party = view.combatants.filter(c => c.side === 'party' && c.kind !== 'object' && seatPlayed(c));
  if (!party.some(c => mine.has(c.id))) return false;
  return party.some(c => !mine.has(c.id));
}

/** The squares a creature covers (its size from the view). */
export function footprint(c: Pick<ViewCombatant, 'pos'> & { sizeCells?: number }): string[] {
  const n = Math.max(1, c.sizeCells ?? 1);
  const out: string[] = [];
  for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) out.push(`${c.pos.x + dx},${c.pos.y + dy}`);
  return out;
}

/** The sides this seat is on (its own creatures'); a seat with none is the party's. */
function seatSides(view: SightView, mine: ReadonlySet<CombatantId>): Set<string> {
  const sides = new Set(view.combatants.filter(c => mine.has(c.id)).map(c => c.side as string));
  if (!sides.size) sides.add('party');
  return sides;
}

/**
 * The creatures of another side this seat has had in its own sight: `seen` plus every one standing (any square of it)
 * on a square the seat's fog lights now (`visible`), unless it is kept from the seat (`kept`: Stealth-hidden from all of
 * the seat's creatures). Returns `seen` itself when nothing new was sighted (callers compare by reference).
 */
export function seatSightedIds(view: SightView | null, visible: ReadonlySet<string>, kept: ReadonlySet<string>,
  mine: ReadonlySet<CombatantId>, seen: ReadonlySet<string>): ReadonlySet<string> {
  if (!view || !visible.size) return seen;
  const sides = seatSides(view, mine);
  let out: Set<string> | null = null;
  for (const c of view.combatants) {
    if (sides.has(c.side) || mine.has(c.id) || seen.has(c.id) || kept.has(c.id)) continue;
    if (!footprint(c as ViewCombatant & { sizeCells?: number }).some(k => visible.has(k))) continue;
    (out ??= new Set(seen)).add(c.id);
  }
  return out ?? seen;
}

/** An attack this seat's own creature was the target of names its attacker for that seat (you know what hit you),
 *  unless the attacker is kept from the seat (Stealth: the engine's own answer). Returns the ids to add. */
export function sightedByAttack(attackerId: string | null | undefined, targetIds: readonly string[] | null | undefined,
  mine: ReadonlySet<CombatantId>, kept: ReadonlySet<string>): string[] {
  if (!attackerId || mine.has(attackerId) || kept.has(attackerId)) return [];
  return (targetIds ?? []).some(t => mine.has(t)) ? [attackerId] : [];
}

/**
 * The creatures this seat is not told the name of: the ones kept from it (`kept`, `seatHiddenIds`), and — while the seat
 * has its own fog (`ownFog`) — every creature of another side it has never sighted. The DM / host of a table
 * (`seesAll`) names everything; the seat's own side is always named.
 */
export function seatUnnamedIds(args: { view: SightView | null; kept: ReadonlySet<string>; seen: ReadonlySet<string>;
  mine: ReadonlySet<CombatantId>; ownFog: boolean; seesAll: boolean }): Set<string> {
  const out = new Set<string>();
  if (args.seesAll) return out;
  for (const id of args.kept) out.add(id);
  if (!args.ownFog || !args.view) return out;
  const sides = seatSides(args.view, args.mine);
  for (const c of args.view.combatants) {
    if (sides.has(c.side) || args.mine.has(c.id) || args.seen.has(c.id)) continue;
    out.add(c.id);
  }
  return out;
}

/**
 * The names a seat's free text is masked by: the unnamed creatures' names, minus any name a creature this seat DOES
 * name also bears (two "Kobold Skirmisher"s, one in sight: the name tells the seat nothing new, and masking it would
 * unname the one it sees). Longest first, so "Kobold Archer" goes before "Kobold".
 */
export function seatMaskNames(view: Pick<PlayerView, 'combatants'> | null, unnamed: ReadonlySet<string>,
  nameOfId?: (id: string) => string | null | undefined): string[] {
  if (!unnamed.size) return [];
  const byId = new Map((view?.combatants ?? []).map(c => [c.id, c.name] as const));
  const named = new Set((view?.combatants ?? []).filter(c => !unnamed.has(c.id)).map(c => c.name));
  const names = [...unnamed].map(id => byId.get(id) ?? nameOfId?.(id) ?? '')
    .filter(n => !!n && n.trim().length > 1 && !named.has(n));
  return [...new Set(names)].sort((a, b) => b.length - a.length);
}

// ── The DM's brush as a delta (a table run with the engine) ───────────────────────────────────────────────────────

/** One brush action of a DM during a table run: the squares revealed and/or hidden, in the order they were made. */
export interface BrushOp {
  /** Increasing across the run (ms clock + tie-break); a seat applies the ops above the seq it last applied. */
  seq: number;
  reveal?: string;
  hide?: string;
}
/** The fog doc's field: the run the ops belong to and the last few of them. */
export interface SeatBrush { runId: string; ops: BrushOp[] }

/** How many ops the fog doc keeps (a seat away for longer catches up from the DM's revealed squares, not the trail). */
export const BRUSH_OPS_KEPT = 12;

/** The squares as the fog doc writes them ("x,y;x,y"), and back. */
export function brushCells(cells: Iterable<string>): string { return [...cells].join(';'); }
export function readBrushCells(s: string | null | undefined): string[] {
  return (s ?? '').split(';').filter(c => /^-?\d+,-?\d+$/.test(c));
}

/** The doc's ops with one more on the end (a new run starts the list again), the oldest dropped past the cap. */
export function appendBrushOp(prev: SeatBrush | null | undefined, runId: string, op: Omit<BrushOp, 'seq'>, now: number): SeatBrush {
  const ops = prev && prev.runId === runId ? [...prev.ops] : [];
  const last = ops.length ? ops[ops.length - 1].seq : 0;
  const seq = Math.max(now, last + 1);
  ops.push({ seq, ...(op.reveal ? { reveal: op.reveal } : {}), ...(op.hide ? { hide: op.hide } : {}) });
  return { runId, ops: ops.slice(-BRUSH_OPS_KEPT) };
}

/**
 * Fold the ops newer than `since` into a seat's trail (in place): a reveal adds its squares, a hide takes them out.
 * Returns the seq now applied and whether the trail changed. Ops at or below `since` are already in the trail.
 */
export function applyBrushOps(trail: Set<string>, ops: readonly BrushOp[] | null | undefined, since: number): { seq: number; changed: boolean; removed: string[]; added: string[] } {
  let seq = since;
  /** Each square an op touched, and whether the trail had it before the replay (the net change is reported). */
  const before = new Map<string, boolean>();
  const touch = (k: string): void => { if (!before.has(k)) before.set(k, trail.has(k)); };
  for (const op of [...(ops ?? [])].sort((a, b) => a.seq - b.seq)) {
    if (!(op.seq > since)) continue;
    for (const k of readBrushCells(op.reveal)) { touch(k); trail.add(k); }
    for (const k of readBrushCells(op.hide)) { touch(k); trail.delete(k); }
    seq = Math.max(seq, op.seq);
  }
  const removed: string[] = [];
  const added: string[] = [];
  for (const [k, had] of before) {
    const has = trail.has(k);
    if (had && !has) removed.push(k);
    else if (!had && has) added.push(k);
  }
  return { seq, changed: removed.length > 0 || added.length > 0, removed, added };
}

// ── The DM's "see as <player>" ─────────────────────────────────────────────────────────────────────────────────────

/** The players a DM can see the fight as: every seat that plays a creature in the view (`player:<uid>`), by uid. */
export function seeAsSeats(view: SightView | null): Array<{ uid: string; ids: string[]; names: string[] }> {
  const by = new Map<string, { uid: string; ids: string[]; names: string[] }>();
  for (const c of view?.combatants ?? []) {
    if (typeof c.controller !== 'string' || !c.controller.startsWith('player:')) continue;
    const uid = c.controller.slice('player:'.length);
    const row = by.get(uid) ?? { uid, ids: [], names: [] };
    row.ids.push(c.id);
    if (c.kind === 'pc') row.names.push(c.name);
    by.set(uid, row);
  }
  return [...by.values()].map(r => ({ ...r, names: r.names.length ? r.names : r.ids.length ? [view!.combatants.find(c => c.id === r.ids[0])!.name] : [] }));
}

/** The seat context a DM previews as that player: the player's own creatures, no DM sight. */
export function seeAsContext(view: SeatContext['view'], uid: string): SeatContext {
  const mine = new Set((view?.combatants ?? []).filter(c => c.controller === `player:${uid}`).map(c => c.id));
  return { view, mine, seesAll: false };
}
