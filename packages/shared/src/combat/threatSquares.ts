/**
 * 0.8.351 (lane O-ROUTE-UX; OWED-1105 item 9 — U-ROUTE's "Squares that are only threatened are not shaded"): the
 * squares a seat's hero would provoke an opportunity attack by LEAVING, as the engine itself judges it, for the view.
 *
 * The drawn-route panel already shows where THIS route provokes (the engine's `propose()` of the Move). What the seat
 * could not see before drawing was where the danger is: every square around a foe that a step out of would cost an
 * opportunity attack. This asks the engine's own provoke question — `opportunityAttackReason(…, 'move', from, planned)`,
 * the one `planMove` / `quietWalkRoute` ask for every step of a walk (reach and Threatening Reach, the height between
 * them, sight from the square left, an opportunity action already spent, not alerted, dazed, a "this movement does not
 * provoke" effect on the mover, a guardian conjuration's square) — for each square near each foe.
 *
 * Only what the seat may know: the foes in the side's own view (seen by the side and not hidden from every one of its
 * creatures — `view.ts`' own filter). A lurker the party cannot see threatens nothing on the map, though the engine will
 * still let it swing (the panel's Go answer and the walk itself are the engine's, unchanged).
 *
 * Read-only: a Ctx over the live state, as `propose()` makes one (no clone, nothing emitted to the record). Computed only
 * while one of the viewing side's creatures has the turn in a fight — the only time a drawn route is sent.
 */
import type { Cell, Combatant, CombatantId, EncounterState, Side } from './types.js';
import { Ctx } from './engine/ctx.js';
import { oaReach, opportunityAttackReason } from './engine/movement.js';
import { actProvokedIds } from './engine/provokingActs.js';
import { oaThroughCells } from './engine/conjurationBehaviours.js';
import { hiddenFromSide } from './conditions.js';
import { footprintCells, footprintDistance, isSolid } from './geometry.js';

export interface ThreatSquare { x: number; y: number; by: CombatantId[] }
/**
 * 0.8.353 (lane O-FLOW-UX2):
 *  - `cells` are SQUARES ON THE MAP, not the mover's origin squares: for a Large (or bigger) hero, each square of its
 *    footprint that is in the foe's opportunity reach when the footprint stands where leaving provokes — so a hero any
 *    part of which stands on a red square provokes by leaving (the whole footprint counts, as the engine's
 *    `footprintDistance` test does). A Medium hero's are its origin squares, as before.
 *  - `shiftCells`: the same for a SHIFT — a shift provokes only where a "provokes when it shifts" rule applies (a
 *    `provokes` condition on the mover, Realm of Battle's zone, Thug's Trick's flank: `actProvokedIds(…, ['shift'])`, the
 *    walk's own `shiftProvokers` test). Absent = a shift provokes from nowhere (the usual case).
 */
export interface ThreatMap { moverId: CombatantId; cells: ThreatSquare[]; shiftCells?: ThreatSquare[] }

/** The last answer, per state object and record position (view() is asked several times per state on a host). */
const kept = new WeakMap<EncounterState, { at: string; side: Side; out: ThreatMap | null }>();

/** The squares (the mover's origin square, as `Move.path` names them) whose leaving provokes, with who would swing. */
export function threatenedSquares(state: EncounterState, side: Side): ThreatMap | null {
  if (state.phase !== 'combat' && state.phase !== 'surprise') return null;
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] ?? null : null;
  const mover = turnId ? state.combatants[turnId] : null;
  if (!mover || mover.side !== side || mover.kind === 'object' || mover.status.dead || mover.status.removed) return null;
  const at = `${state.lastSeq}|${state.lastCmd}|${state.round}|${state.turnIndex}|${mover.pos.x},${mover.pos.y}|${mover.altitude ?? 0}`;
  const hit = kept.get(state);
  if (hit && hit.at === at && hit.side === side) return hit.out;
  let out: ThreatMap | null = null;
  try {
    out = compute(state, side, mover);
  } catch {
    out = null; // never let a preview question break the view
  }
  kept.set(state, { at, side, out });
  return out;
}

function compute(state: EncounterState, side: Side, mover: Combatant): ThreatMap {
  const ctx = new Ctx(state, { die: () => 1 }, state.lastCmd + 1);
  const t = ctx.terrain();
  const size = Math.max(1, mover.sizeCells ?? 1);
  const by = new Map<string, CombatantId[]>();
  const byShift = new Map<string, CombatantId[]>();
  const add = (m: Map<string, CombatantId[]>, k: string, id: CombatantId): void => {
    const list = m.get(k);
    if (!list) m.set(k, [id]); else if (!list.includes(id)) list.push(id);
  };
  // Who a shift out of `o` provokes ("provokes when it shifts"): the mover judged standing in `o`, as the walk judges it
  // standing in the square it leaves. Read-only for the 'shift' act (no once-only spend; that is 'standUp's).
  const shiftMemo = new Map<string, Set<CombatantId>>();
  const shiftProvokersAt = (o: Cell): Set<CombatantId> => {
    const k = `${o.x},${o.y}`;
    const hit = shiftMemo.get(k);
    if (hit) return hit;
    const stood = mover.pos;
    mover.pos = { ...stood, x: o.x, y: o.y };
    let ids: CombatantId[] = [];
    try { ids = actProvokedIds(ctx, mover, ['shift'], [], null); } finally { mover.pos = stood; }
    const out = new Set(ids);
    shiftMemo.set(k, out);
    return out;
  };
  const takers = ctx.living()
    .filter(c => c.side !== side && c.kind !== 'object' && !c.stationary
      && c.status.seenBy.includes(side) && !hiddenFromSide(state, c, side))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const taker of takers) {
    const r = oaReach(taker);
    const tSize = Math.max(1, taker.sizeCells ?? 1);
    const sites: Cell[] = [taker.pos, ...oaThroughCells(state, taker)];
    const seen = new Set<string>();
    const inSpace = (f: Cell): boolean => f.x >= taker.pos.x && f.x < taker.pos.x + tSize && f.y >= taker.pos.y && f.y < taker.pos.y + tSize;
    for (const o of sites) {
      for (let y = o.y - r - (size - 1); y <= o.y + (tSize - 1) + r; y++) {
        for (let x = o.x - r - (size - 1); x <= o.x + (tSize - 1) + r; x++) {
          const k = `${x},${y}`;
          if (seen.has(k)) continue;
          seen.add(k);
          if (isSolid(t, { x, y })) continue;
          // The foe's own space is never a square the hero leaves.
          if (inSpace({ x, y })) continue;
          if (opportunityAttackReason(ctx, taker, mover, 'move', { x, y, ...(mover.pos.elev != null ? { elev: mover.pos.elev } : {}) }, true) !== null) continue;
          const shifts = shiftProvokersAt({ x, y }).has(taker.id);
          // The squares the footprint standing at (x,y) covers within the foe's reach (from its own space or a site it
          // threatens through): a Medium hero's is (x,y) itself.
          const shown = size === 1 ? [{ x, y }] : footprintCells({ x, y }, size)
            .filter(f => !isSolid(t, f) && !inSpace(f) && sites.some(s => footprintDistance(f, 1, s, s === taker.pos ? tSize : 1) <= r));
          for (const f of shown.length ? shown : [{ x, y }]) {
            const fk = `${f.x},${f.y}`;
            add(by, fk, taker.id);
            if (shifts) add(byShift, fk, taker.id);
          }
        }
      }
    }
  }
  const list = (m: Map<string, CombatantId[]>): ThreatSquare[] => [...m.entries()].map(([k, ids]) => {
    const [x, y] = k.split(',').map(Number);
    return { x, y, by: ids };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  const shiftCells = list(byShift);
  return { moverId: mover.id, cells: list(by), ...(shiftCells.length ? { shiftCells } : {}) };
}
