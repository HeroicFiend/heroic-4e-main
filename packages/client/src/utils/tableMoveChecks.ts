/**
 * 0.8.353 (V-CTABLE2 — V-CTABLE's movement gaps at the by-hand campaign table). Pure.
 *
 * 0.8.351 armed a card's own movement ("You teleport 3 squares", "you can shift 2 squares", "You can move your speed")
 * as the next drag, free of the move action, and added Forced (pull/push/slide) to the strip. Three things stayed by
 * hand: the drag was never checked against the card's printed count, a forced drag was never checked against the
 * effect's count, and a card's granted SHIFT warned about opportunity attacks as a walk would.
 *
 *   cardMoveCheck   a drag armed by a card: squares moved ≤ the card's number (a teleport by straight-line squares, a
 *                   shift/move by the path's cost); "your speed" is the walker's speed; a card that names no number
 *                   is not checked (and says so).
 *   grantedProvokes a card's shift does not provoke; a card's move does (RC p.284); a teleport never does.
 *   forcedDragCheck a forced drag of a creature whose push / pull / slide THIS screen knows (the card resolved here, or
 *                   the DM's apply queued it): squares ≤ the count; a push ends farther from the one pushing by the
 *                   squares moved, a pull nearer by them (each square must move it away / toward — measured by the
 *                   two ends, the drag has no path). Unknown → not checked.
 */

export interface ArmedCardMove {
  mode: 'teleport' | 'granted';
  /** The card's number, "speed", or null when it prints none. */
  squares: number | 'speed' | null;
  /** A granted SHIFT (no opportunity attacks), not a move. */
  shift: boolean;
  source: string;
}

export interface Cell { x: number; y: number }

const cheb = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** The squares a card lets this drag go (null = the card names none). */
export function cardMoveLimit(a: ArmedCardMove, speed: number): number | null {
  if (a.squares === 'speed') return Math.max(1, speed);
  return typeof a.squares === 'number' ? a.squares : null;
}

export type MoveVerdict = { ok: true; note: string | null } | { ok: false; moved: number; limit: number; why: string };

/** Is this drag within the card's printed count? `measuredCost` = the path's cost for a walked shift/move (null: the
 *  straight-line squares). A teleport counts straight-line squares (it does not walk). */
export function cardMoveCheck(a: ArmedCardMove | null, from: Cell, to: Cell, speed: number, measuredCost: number | null = null): MoveVerdict {
  if (!a) return { ok: true, note: null };
  const limit = cardMoveLimit(a, speed);
  const moved = a.mode === 'teleport' ? cheb(from, to) : measuredCost ?? cheb(from, to);
  if (limit == null) return { ok: true, note: `${a.source} prints no number of squares — not checked` };
  if (moved <= limit) return { ok: true, note: null };
  const verb = a.mode === 'teleport' ? 'teleports' : a.shift ? 'shifts' : 'moves';
  return { ok: false, moved, limit, why: `${a.source} ${verb} you ${limit} square${limit === 1 ? '' : 's'}; that drag is ${moved}` };
}

/** Does a drag in this armed mode provoke opportunity attacks? A card's shift and a teleport do not; a card's move does. */
export function grantedProvokes(a: ArmedCardMove | null, mode: string): boolean {
  if (mode === 'teleport' || mode === 'forced' || mode === 'shift') return false;
  if (mode === 'granted') return !(a?.shift);
  return true;
}

export interface KnownForcedMove {
  type: 'push' | 'pull' | 'slide';
  distance: number;
  /** Where the creature doing the pushing / pulling stands (null: not on the map — the direction is not checked). */
  from: Cell | null;
  source?: string | null;
}

/** Is this forced drag within the push / pull / slide this screen knows? */
export function forcedDragCheck(f: KnownForcedMove | null | undefined, start: Cell, end: Cell): MoveVerdict {
  if (!f) return { ok: true, note: 'the push, pull or slide is not known on this screen — not checked' };
  const moved = cheb(start, end);
  if (moved > f.distance) return { ok: false, moved, limit: f.distance, why: `${f.type} ${f.distance}: that drag is ${moved} squares` };
  if (f.from && (f.type === 'push' || f.type === 'pull') && moved > 0) {
    const before = cheb(start, f.from);
    const after = cheb(end, f.from);
    if (f.type === 'push' && after - before !== moved) return { ok: false, moved, limit: f.distance, why: `a push moves the creature away from the pusher with every square (it ends ${after - before} farther after ${moved})` };
    if (f.type === 'pull' && before - after !== moved) return { ok: false, moved, limit: f.distance, why: `a pull moves the creature toward the puller with every square (it ends ${before - after} nearer after ${moved})` };
  }
  return { ok: true, note: null };
}
