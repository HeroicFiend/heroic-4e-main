/**
 * 0.8.353 — lane T-ALLYSHIFT (Nov 5, a party of four run from one seat).
 *
 *   fWUPGgSDiIzQrlbQuXwg  "Ardent Alacrity sent my party flying in random directions."  The card ("Each target can use a
 *                         free action either to shift 1 square or to move half his or her speed") compiled to a shift AND a
 *                         walk of every ally, both placed by the engine. Now one choice per ally, in turn, at the ally's
 *                         seat (shift / move / stay put), then that ally's square pick (`perTargetChoiceAsks`).
 *   xN7tLYiMkn63JwAEpy3P  "Battlebrain shifted without letting me pick the shift square … automatically move the character
 *                         to the NW". That was Blurred Step (battlemind feature, Free Action: "An adjacent enemy marked by
 *                         you shifts" → "You shift 1 square"), fired INSIDE the enemy's shift — a moment that cannot wait
 *                         for a seat — and aimed by the engine's away-from-enemies square, whose ties fall to the first
 *                         square in row-major order: up and to the left. Now the engine's square is a sensible one
 *                         (`sensibleMoveCell`: Blurred Step follows the enemy), and the log and the by-hand panel say the
 *                         square was the engine's (`engineSquareNotice`).
 *
 * The default square (`sensibleMoveCell`) is the engine's own answer wherever nobody is asked: the autopilot (automatic
 * player reactions), a brain-run ally or monster ally given a move by another creature's power, and a moment that cannot
 * pause. It is deterministic (replays) and never worse than staying put:
 *   - a move that SETS UP an attack (a granted "shift 2 squares and make a melee basic attack"), or one that answers an
 *     enemy's step (Blurred Step: the enemy's destination is known) closes on that enemy — beside it, flanking where it
 *     can — and is taken only when it ends nearer or beside it (a creature already beside it stays unless a flank is one
 *     move away);
 *   - any other granted move is DEFENSIVE: a creature beside an enemy steps to the square with the fewest adjacent
 *     enemies, then the farthest from them; one not beside an enemy stays where it is;
 *   - a WALK out of an enemy's reach provokes, so the engine never takes one (it stays); a shift does not provoke;
 *   - ties go to the square nearest the rest of the party, then the nearest to where it stands, then row-major.
 */
import type { Combatant, CombatantId, Effect, EffectWho } from '../types.js';
import type { Ctx } from './ctx.js';

type Cell = { x: number; y: number };

/**
 * "Each target can use a free action either to shift 1 square or to move half his or her speed" (Ardent Alacrity): a
 * per-target branch the TARGET picks whose branches are only that target's moves (or nothing). The Effect line runs it
 * target by target and waits on each target's window, as it does for a per-target move (grantedMoves.ts
 * `perTargetMoveAsks`); before, a branch window opened per target in one breath and the use did not wait.
 */
export function perTargetChoiceAsks(e: Effect): boolean {
  if (e.kind !== 'choose' || e.decider !== 'target' || !e.options?.length || e.perTarget || e.pinTargetId) return false;
  // Insightful Command's "either shift half your speed or gain +3 to all defenses" counts too: one branch is the target's move.
  return e.options.some(o => o.then.some(x => (x.kind === 'shift' || x.kind === 'move') && (x as { who?: EffectWho }).who === 'target'));
}

const cheb = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** Squares between a cell and a creature's footprint (0 = inside, 1 = adjacent). */
function gap(cell: Cell, c: Combatant, at?: Cell): number {
  const p = at ?? c.pos;
  const size = Math.max(1, c.sizeCells ?? 1);
  const dx = cell.x < p.x ? p.x - cell.x : cell.x > p.x + size - 1 ? cell.x - (p.x + size - 1) : 0;
  const dy = cell.y < p.y ? p.y - cell.y : cell.y > p.y + size - 1 ? cell.y - (p.y + size - 1) : 0;
  return Math.max(dx, dy);
}

export interface SensibleMoveOpts {
  mode: 'shift' | 'move' | 'fly' | 'teleport';
  /** The enemy the move is about (the triggering creature, else the card's target). */
  focusId?: CombatantId | null;
  /** Where the focus is going (an event fired before its step lands: Blurred Step's "an adjacent enemy … shifts"). */
  focusTo?: Cell | null;
  /** The move is followed by the mover's attack (a granted "shift 2 squares and make a melee basic attack"): it closes on
   *  the focus. */
  setsUpAttack?: boolean;
}

/**
 * The engine's square for a move nobody is asked about, among `candidates` (the legal squares; the mover's own may be
 * among them). Null = stay put.
 */
export function sensibleMoveCell(ctx: Ctx, mover: Combatant, candidates: readonly Cell[], opts: SensibleMoveOpts): Cell | null {
  const enemies = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object' && !c.status.dead && !c.status.removed);
  if (!enemies.length) return null;
  const allies = ctx.living().filter(c => c.side === mover.side && c.id !== mover.id && c.kind !== 'object' && !c.status.dead);
  const focus = opts.focusId ? enemies.find(e => e.id === opts.focusId) ?? null : null;
  const posOf = (e: Combatant): Cell => (focus && e.id === focus.id && opts.focusTo ? opts.focusTo : e.pos);
  const here: Cell = { x: mover.pos.x, y: mover.pos.y };
  const adjCount = (cell: Cell): number => enemies.filter(e => gap(cell, e, posOf(e)) <= 1).length;
  const nearest = (cell: Cell): number => enemies.reduce((m, e) => Math.min(m, gap(cell, e, posOf(e))), 99);
  const allyDist = (cell: Cell): number => allies.reduce((s, a) => s + cheb(cell, a.pos), 0);
  const flanks = (cell: Cell, e: Combatant): boolean => {
    const p = posOf(e);
    const size = Math.max(1, e.sizeCells ?? 1);
    // Opposite sides of the enemy's footprint (RC flanking, a single-square enemy and larger alike).
    return allies.some(a => gap(a.pos, e, p) === 1 && (
      (cell.x < p.x && a.pos.x > p.x + size - 1) || (cell.x > p.x + size - 1 && a.pos.x < p.x)
      || (cell.y < p.y && a.pos.y > p.y + size - 1) || (cell.y > p.y + size - 1 && a.pos.y < p.y)));
  };
  // Closing in: a move that sets up an attack, or one that follows an enemy's step. Anything else is defensive.
  const close = !!opts.setsUpAttack || !!opts.focusTo;
  const besideNow = adjCount(here) > 0;
  // A walk that leaves an enemy's reach provokes (a shift does not): the engine does not take one for the mover.
  if (opts.mode === 'move' && besideNow) return null;
  // Defensive and nobody beside it: nothing to step away from — it stays.
  if (!close && !besideNow) return null;
  type Scored = { cell: Cell; key: number[] };
  const score = (cell: Cell): number[] => {
    if (close) {
      const aim = focus ? [focus] : enemies;
      const beside = aim.filter(e => gap(cell, e, posOf(e)) <= 1);
      const s = beside.length ? (beside.some(e => flanks(cell, e)) ? 3 : 2) : 0;
      const d = aim.reduce((m, e) => Math.min(m, gap(cell, e, posOf(e))), 99);
      return [s, -d];
    }
    return [-adjCount(cell), nearest(cell)];
  };
  const better = (a: number[], b: number[]): number => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  const hereKey = score(here);
  let best: Scored | null = null;
  for (const cell of candidates) {
    if (cell.x === here.x && cell.y === here.y) continue;
    const key = score(cell);
    if (better(key, hereKey) <= 0) continue;
    const tie = [-allyDist(cell), -cheb(cell, here), -cell.y, -cell.x];
    const full = [...key, ...tie];
    if (!best || better(full, best.key) > 0) best = { cell, key: full };
  }
  return best ? best.cell : null;
}

/**
 * The engine aimed the move of a player's creature at a moment that could not wait for the seat (a trigger inside a running
 * move or attack). The log says so, and the by-hand panel names the square (a `NotAutomated` line), so the player knows the
 * square was not theirs and can put the token back by hand.
 */
export function engineSquareNotice(ctx: Ctx, mover: Combatant, label: string, to: Cell | null, powerId?: string): void {
  const what = to ? `moved ${mover.name} to (${to.x},${to.y})` : `left ${mover.name} where it stands`;
  ctx.note(`${label}: the engine ${what} — this moment could not wait for your pick`, 'info');
  ctx.emit({ type: 'NotAutomated', combatantId: mover.id, ...(powerId ? { powerId } : {}), where: 'trigger',
    text: `${label}: the engine picked ${mover.name}'s square (${to ? `to ${to.x},${to.y}` : 'it stayed put'}), not you — the move happened inside another creature's action, which cannot pause for a pick; move the token by hand if you wanted another square` });
}

/** A creature a player's seat runs (its owner's, for an owned creature). */
export function playerRun(ctx: Ctx, c: Combatant): boolean {
  const seat = c.ownerId ? (ctx.maybe(c.ownerId) ?? c) : c;
  return seat.controller.startsWith('player:') || seat.controller === 'host';
}

/**
 * The title of a per-target branch window ("Ardent Alacrity — Psionica"): with one seat running the whole party the
 * window must say whose free action it is. Only the per-target move choice (`perTargetChoiceAsks`) asked of a creature
 * other than the power's user; every other branch window keeps the power's name alone.
 */
export function choiceWindowReason(e: Effect, name: string, decider: Combatant, actor: Combatant): string {
  return perTargetChoiceAsks(e) && decider.id !== actor.id ? `${name} — ${decider.name}` : name;
}

/**
 * War Dance ("Each ally … within 5 squares of you can shift his or her speed as a free action"): one move effect, several
 * movers. A seat's window for one of them used to end the effect — the movers after it were never moved or asked. The
 * window now carries the rest (`moverIds`) at the head of its parked remainder, so they are asked (or placed) in turn once
 * it is answered.
 */
export function queueRemainingMovers(ctx: Ctx, pause: { decisionId: string }, e: Effect, remaining: CombatantId[]): { decisionId: string } {
  if (!remaining.length || (e.kind !== 'shift' && e.kind !== 'move' && e.kind !== 'teleport')) return pause;
  const d = ctx.s.pendingDecisions.find(x => x.id === pause.decisionId);
  const pending = d && 'pending' in d ? (d as { pending?: { rest?: Effect[] } }).pending : undefined;
  if (!pending) return pause;
  pending.rest = [{ ...e, moverIds: remaining } as Effect, ...(pending.rest ?? [])];
  return pause;
}
