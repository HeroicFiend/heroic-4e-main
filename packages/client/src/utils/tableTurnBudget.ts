/**
 * The campaign table's per-turn action budget (pure; VttPage holds the counters).
 *
 * 0.8.345 (JoGIqgb1Rqj2pxbdAtuR): one standard, one move and one minor action a turn (PHB p.267); a move
 * may be paid with the standard, a minor with the move or the standard; an action point adds a standard. Cards past
 * the budget ASK ("Use anyway") rather than refuse.
 *
 * 0.8.349 (owed from 0.8.345): token MOVEMENT counts too. A drag on the character's own turn opens a move action;
 * further drags continue that same move while the squares walked stay within the mode's speed; a drag past it (or
 * any drag after a card was used — a move action cannot be split around another action) opens a new move action,
 * which the standard pays for when the move is spent. A shift is its own move action. A charge drag costs nothing
 * here — the charge is a standard action, paid by the attack card that ends it.
 */

export type TurnActionKind = 'standard' | 'move' | 'minor';

export interface TurnBudgetUsed {
  standard: number;
  move: number;
  minor: number;
  /** Extra standard actions (an action point; 0.8.365 lane K2: a feature's "extra standard action"). */
  extraStandard: number;
  /** 0.8.365 (lane K2): extra move / minor actions a feature granted this turn ("you gain an extra move action"). */
  extraMove?: number;
  extraMinor?: number;
}

export interface TurnBudgetLeft { standard: number; move: number; minor: number }

export function budgetLeft(u: TurnBudgetUsed): TurnBudgetLeft {
  return {
    standard: 1 + u.extraStandard - u.standard,
    move: 1 + (u.extraMove ?? 0) - u.move,
    minor: 1 + (u.extraMinor ?? 0) - u.minor,
  };
}

export function budgetAffordable(u: TurnBudgetUsed, kind: TurnActionKind): boolean {
  const left = budgetLeft(u);
  if (kind === 'standard') return left.standard > 0;
  if (kind === 'move') return left.move > 0 || left.standard > 0;
  return left.minor > 0 || left.move > 0 || left.standard > 0;
}

/** Which bucket pays for an action of `kind` — a bigger action stands in when the card's own kind is spent. */
export function budgetPayer(u: TurnBudgetUsed, kind: TurnActionKind): TurnActionKind {
  const left = budgetLeft(u);
  if (kind === 'standard' || (kind === 'move' && left.move <= 0) || (kind === 'minor' && left.minor <= 0 && left.move <= 0)) return 'standard';
  if (kind === 'move' || (kind === 'minor' && left.minor <= 0)) return 'move';
  return 'minor';
}

/** The move action a drag continues: open while squares remain under the speed it was opened with. */
export interface MoveLeg { open: boolean; squares: number }

export const CLOSED_LEG: MoveLeg = { open: false, squares: 0 };

export type TableMoveMode = 'walk' | 'run' | 'shift' | 'crawl' | 'charge' | 'squeeze' | 'teleport' | 'forced' | 'granted' | string;

/** Modes a by-hand drag uses once, then the strip goes back to Walk. */
export function oneShotMoveMode(mode: TableMoveMode): boolean {
  return mode === 'teleport' || mode === 'forced' || mode === 'granted';
}

/**
 * 0.8.351 (V-CTABLE): a card that moves its USER — "You teleport 3 squares", "you can shift up to 2 squares", "You can
 * move your speed" — arms the table's next drag as that card's movement (free of the move action; the card paid). A
 * clause about the target or an ally is not the user's movement and arms nothing. Null when the card says neither.
 */
export function cardMoveGrant(text: string | null | undefined): { mode: 'teleport' | 'granted'; squares: number | 'speed' | null; shift: boolean } | null {
  const s = (text ?? '').replace(/\s+/g, ' ');
  // 0.8.353 (V-CTABLE2): also the imperative a Personal card prints ("Teleport up to 5 squares." — Fey Step).
  const m = /(?:^|[.;:,]\s*|,\s*(?:and|then)\s+|\band\s+)(?:you (?:can |may )?)?(teleport|shift|move)(?: up to)? (\d+ squares?|your speed|a number of squares equal to [^.,;]+)/i.exec(s);
  if (!m) return null;
  const mode = m[1].toLowerCase() === 'teleport' ? 'teleport' : 'granted';
  const n = /^(\d+)/.exec(m[2]);
  // 0.8.353 (V-CTABLE2): a granted SHIFT is told apart from a granted move (it provokes no opportunity attack).
  return { mode, squares: n ? parseInt(n[1], 10) : /your speed/i.test(m[2]) ? 'speed' : null, shift: m[1].toLowerCase() === 'shift' };
}

/**
 * What a drag of `squares` costs: `newMove` = it opens a new move action (pay 'move' from the budget); `leg` = the
 * leg to remember afterwards. `speed` = squares the mode allows (run +2, crawl/squeeze half, shift 1).
 */
export function dragMoveCost(leg: MoveLeg, squares: number, speed: number, mode: TableMoveMode): { newMove: boolean; leg: MoveLeg } {
  if (squares <= 0) return { newMove: false, leg };
  if (mode === 'charge') return { newMove: false, leg: CLOSED_LEG };
  // 0.8.351 (V-CTABLE — C-TABLE's owed item): movement that is not the character's own move action costs none of it.
  //  - teleport / granted: a card's own teleport or "you can shift / move N" — the card paid its action; the walk
  //    that was open is split by it, so the next drag opens a new move action;
  //  - forced: a pull, push or slide someone else's effect makes — no action of yours, and it does not split your move.
  if (mode === 'teleport' || mode === 'granted') return { newMove: false, leg: CLOSED_LEG };
  if (mode === 'forced') return { newMove: false, leg };
  if (mode === 'shift') return { newMove: true, leg: CLOSED_LEG };
  if (leg.open && leg.squares + squares <= Math.max(1, speed)) {
    return { newMove: false, leg: { open: true, squares: leg.squares + squares } };
  }
  return { newMove: true, leg: { open: true, squares } };
}
