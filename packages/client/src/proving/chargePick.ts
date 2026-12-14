/**
 * 0.8.367 (lane C): the delve's charge chooser, shared — "Charge which enemy?" and "Charge with which attack?" — and the
 * squares a charge at an enemy can end on, as the engine rules them.
 *
 * A hero's drag in a delve (VttPage `provingCommitMove`) has asked which enemy since 0.8.314 and which attack since
 * 0.8.305. A monster the DM runs in a fight the TABLE runs (useTableEngine `moveCreature`) charged "the first enemy the
 * drag ends beside" with no question, and nobody could see where a charge may end. Both now call the same two choosers
 * here, and while a charge is armed the map lights the end squares (`chargeEndSquares`). The rules are the engine's:
 * every square and every target is a `propose()` of the real Charge command (RC p.240 — at least 2 squares, every square
 * closer, ending where the attack can be made; the engine finds the route to the square, `chargeRouteFor`).
 */

import type { Command, Legality } from '@heroic4e/shared/combat/types.js';
import { footprintDistance } from '@heroic4e/shared/combat/geometry.js';
import { cellBearing, isPrintedBasicAttack, type ChargeCandidate } from '../components/proving/engineUi.js';

export type ChargeCommand = Extract<Command, { type: 'Charge' }>;
type Cell = { x: number; y: number };
/** The engine's ruling on a command: the host's own `propose`, or a seat's preview intent. */
export type ChargeRule = (cmd: ChargeCommand) => Promise<Legality | null> | Legality | null;
/** The table's chooser (VttPage `provingConfirm`): resolves with the picked key, or 'cancel'. */
export type ChargeChoose = (title: string, sub: string | null, options: Array<{ key: string; label: string; primary?: boolean }>) => Promise<string>;

/** The squares within `reach` of a target's footprint (not inside it), for a charger of `actorSize` squares. */
export function chargeEndCandidates(target: { pos: Cell; sizeCells: number }, actorSize: number, reach: number): Cell[] {
  const out: Cell[] = [];
  const size = Math.max(1, actorSize);
  for (let y = target.pos.y - reach - (size - 1); y <= target.pos.y + target.sizeCells - 1 + reach; y++) {
    for (let x = target.pos.x - reach - (size - 1); x <= target.pos.x + target.sizeCells - 1 + reach; x++) {
      if (x < 0 || y < 0) continue;
      const d = footprintDistance({ x, y }, size, target.pos, target.sizeCells);
      if (d >= 1 && d <= reach) out.push({ x, y });
    }
  }
  return out;
}

/**
 * The squares a charge at `target` can end on now, each ruled by the engine: the Charge command is proposed with the
 * square as its whole path, and the engine judges the best route there (the same rule the drag's charge is judged by).
 */
export async function chargeEndSquares(rule: ChargeRule, actor: { id: string; sizeCells: number }, target: { id: string; pos: Cell; sizeCells: number }, reach = 1): Promise<Cell[]> {
  return (await chargeEndRuling(rule, actor, target, reach)).cells;
}

/** The same, with the engine's reasons for every square it refused (the line shown when nothing lights). */
export async function chargeEndRuling(rule: ChargeRule, actor: { id: string; sizeCells: number }, target: { id: string; pos: Cell; sizeCells: number }, reach = 1): Promise<{ cells: Cell[]; reasons: string[] }> {
  const cands = chargeEndCandidates(target, actor.sizeCells, reach);
  const ruled = await Promise.all(cands.map(async (c) => {
    try { return { c, leg: await rule({ type: 'Charge', actorId: actor.id, targetId: target.id, path: [c, c] }) }; } catch { return { c, leg: null }; }
  }));
  return {
    cells: ruled.filter(r => r.leg?.legal).map(r => r.c),
    reasons: ruled.flatMap(r => (r.leg && !r.leg.legal ? r.leg.reasons.slice(0, 1) : [])),
  };
}

/**
 * 0.8.367 (lane C follow-up): the one line said when an armed charge lights no square — the engine's own refusal, the
 * reason it gave most often across every square it ruled on (a slowed creature: its speed of 2 cannot reach), or null
 * when nothing was ruled (no enemy to charge).
 */
export function chargeNoneReason(reasons: readonly string[]): string | null {
  if (reasons.length === 0) return null;
  const count = new Map<string, number>();
  for (const r of reasons) count.set(r, (count.get(r) ?? 0) + 1);
  let best = reasons[0];
  for (const [r, n] of count) if (n > (count.get(best) ?? 0)) best = r;
  return best;
}

/** The squares of a straight walk from `from` to `to` (diagonal first, then straight), `from` itself left out. */
export function straightSteps(from: Cell, to: Cell): Cell[] {
  const out: Cell[] = [];
  let { x, y } = from;
  while (x !== to.x || y !== to.y) {
    x += Math.sign(to.x - x); y += Math.sign(to.y - y);
    out.push({ x, y });
    if (out.length > 200) break;
  }
  return out;
}

/**
 * 0.8.367 (lane C follow-up): when no square lights, the engine's reason for the nearest end square. A square the engine
 * finds no charge route to is refused in the words of the one-square path it was handed ("step 1 … one square at a
 * time"), which says nothing; so the nearest square is asked again with a straight walk there, and the engine answers
 * in its own words ("a charge moves up to your speed (2); the path costs 4") — the move's reason before the end attack's,
 * which is judged from a square the creature never reaches. Null when the engine allows that walk.
 */
export async function chargeRefusalLine(rule: ChargeRule, actor: { id: string; sizeCells: number; pos: Cell }, target: { id: string; pos: Cell; sizeCells: number }, reach = 1): Promise<string | null> {
  const cands = chargeEndCandidates(target, actor.sizeCells, reach)
    .map(c => ({ c, d: footprintDistance(actor.pos, actor.sizeCells, c, 1) }))
    .filter(x => x.d >= 2).sort((a, b) => a.d - b.d);
  const near = cands[0]?.c;
  if (!near) return null;
  try {
    const leg = await rule({ type: 'Charge', actorId: actor.id, targetId: target.id, path: straightSteps(actor.pos, near) });
    if (!leg || leg.legal) return null;
    // The move's own refusal first (its speed, its path): the attack at the end is judged from a square it never reaches.
    return leg.reasons.find(r => /speed/i.test(r)) ?? leg.reasons.find(r => /path|square/i.test(r)) ?? leg.reasons[0] ?? null;
  } catch { return null; }
}

/**
 * 0.8.367 (lane C follow-up): the enemies whose squares are ruled on when a charge is armed — every one at least 3
 * squares off (a charge moves 2 or more, every square closer, and ends beside it), nearest first, up to `max`. No speed cap here: the speed
 * a charge has NOW (slowed, a speed bonus, "+2 when you charge") is the engine's to count, square by square.
 */
export function chargeLitFoes<T extends { id: string }>(foes: readonly T[], distance: (f: T) => number, max: number): T[] {
  return foes.map(f => ({ f, d: distance(f) })).filter(x => x.d >= 3).sort((a, b) => a.d - b.d).slice(0, Math.max(0, max)).map(x => x.f);
}

/** Merge per-target square lists into one lit set (each square once). */
export function unionCells(lists: ReadonlyArray<ReadonlyArray<Cell>>): Cell[] {
  const seen = new Set<string>();
  const out: Cell[] = [];
  for (const l of lists) for (const c of l) { const k = `${c.x},${c.y}`; if (!seen.has(k)) { seen.add(k); out.push({ x: c.x, y: c.y }); } }
  return out;
}

/** "Charge which enemy?" — asked when more than one enemy the end square could attack takes the charge (0.8.314). Null = cancelled. */
export async function chooseChargeTarget<T extends { foe: ChargeCandidate }>(viable: readonly T[], from: Cell, choose: ChargeChoose): Promise<T | null> {
  if (viable.length === 0) return null;
  if (viable.length === 1) return viable[0];
  // Two of a kind on the board look identical in a list, so each option carries the way it lies from here.
  const pick = await choose('Charge which enemy?', 'The charge ends with an attack on the one you name.',
    [...viable.slice(0, 6).map((t, i) => ({ key: t.foe.id, label: `${t.foe.name} (${cellBearing(from, t.foe.pos)})`, ...(i === 0 ? { primary: true } : {}) })),
      { key: 'cancel', label: 'Cancel' }]);
  if (pick === 'cancel') return null;
  return viable.find(t => t.foe.id === pick) ?? viable[0];
}

/**
 * "Charge with which attack?" (0.8.305) — the engine names every card that can finish this charge from the square it lands
 * on, the melee basic attack first. Null = cancelled; `powerId` when one was picked; `note` when the one card is not the
 * basic attack (nothing else on screen says which).
 */
export async function chooseChargeAttack(options: ReadonlyArray<{ powerId: string; label: string }>, choose: ChargeChoose): Promise<{ powerId?: string; note?: string } | null> {
  if (options.length > 1) {
    const pick = await choose('Charge with which attack?', 'The charge ends with this attack, at +1 to hit.',
      [...options.slice(0, 6).map((o, i) => ({ key: o.powerId, label: o.label, ...(i === 0 ? { primary: true } : {}) })),
        { key: 'cancel', label: 'Cancel' }]);
    if (pick === 'cancel') return null;
    return { powerId: pick };
  }
  if (options.length === 1 && !isPrintedBasicAttack(options[0].label)) return { note: `Charging with ${options[0].label}.` };
  return {};
}
