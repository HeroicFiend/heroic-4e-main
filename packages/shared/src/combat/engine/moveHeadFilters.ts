/**
 * 0.8.351 (lane O-CONJ-C — O-SIGHT-OA's "14 unread monster interrupt heads"): the few movement facts a head names that no
 * filter carried, judged in one place (`triggers.ts filterOk` calls `moveHeadFilterOk`):
 *
 *  - `stepAway` — the STEP the subject is taking (`TriggerPayload.toPos`, the square it is stepping into) goes 'farther'
 *    from the owner than the square it leaves ("moves away from it" — Braxat Juvenile, Hound of Ill Omen, Hejkin Sparker)
 *    or to a square 'notAdjacent' to the owner ("an adjacent enemy … moves … to a square that is not adjacent to the
 *    dreadmount" — Hippogriff Dreadmount). Only a pass that knows the step answers it (the walk's leave pass).
 *  - `flankedByOwner` — the subject, where it stands as the event fires (the square it leaves, for a move), is flanked
 *    by the owner and one of its allies ("An enemy flanked by the sahuagin shifts", "when a flanked enemy shifts").
 *  - `teleportDeparture` — "teleports into or out of a square adjacent to the rust monster nightmare": OUT OF is answered
 *    at the teleport's DEPARTURE (`TriggerPayload.teleportDeparture`, fired before the creature leaves), INTO (from a
 *    square not beside the owner) as it arrives; no other head answers a departure.
 *  - `enterWithin` (read in `matches`): "enters a square within N squares of" — the landing within N instead of adjacent.
 */
import type { Combatant, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { TriggerPayload } from './triggers.js';
import { flanks, footprintDistance } from '../geometry.js';
import { canFlank } from '../conditions.js';
import { companionSpot } from '../companions.js';
import { moveHeadFilter1106Ok } from './moveHeadFilters1106.js';

const distanceFromCell = (c: Combatant, cell: { x: number; y: number }, size: number): number => footprintDistance(cell, size, c.pos, c.sizeCells);

export function moveHeadFilterOk(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload, subject: Combatant): boolean {
  // 0.8.353 (O-MOVE-HEADS): a shift step on the walk's step events, the flank / within-N / named heads.
  if (!moveHeadFilter1106Ok(ctx, owner, t, p, subject)) return false;
  const f = t.filter;
  // Only a teleport-adjacency head answers a teleport's departure.
  if (p.teleportDeparture && !f?.teleportDeparture) return false;
  if (!f) return true;
  if (f.teleportDeparture) {
    if (subject.id === owner.id || subject.side === owner.side || p.moveMode !== 'teleport' || !p.fromPos) return false;
    const fromNear = distanceFromCell(owner, p.fromPos, subject.sizeCells) <= 1;
    // OUT OF a square beside the owner: answered at the departure, before the creature leaves. INTO one (from a square
    // not beside it): answered as it arrives (the arrival pass, `moveEnd: 'all'`) — the owner's attack reaches it there,
    // and a teleport that fails then puts it back where it began.
    if (p.teleportDeparture) { if (!fromNear) return false; }
    else if (p.moveEnd !== 'all' || fromNear || distanceFromCell(owner, subject.pos, subject.sizeCells) > 1) return false;
  }
  if (f.stepAway) {
    if (!p.toPos) return false;
    const from = p.fromPos ?? subject.pos;
    const before = distanceFromCell(owner, from, subject.sizeCells);
    const after = distanceFromCell(owner, p.toPos, subject.sizeCells);
    if (f.stepAway === 'farther' ? after <= before : after <= 1) return false;
  }
  if (f.flankedByOwner) {
    const at = p.fromPos ? { ...subject, pos: { ...subject.pos, x: p.fromPos.x, y: p.fromPos.y } } : subject;
    // 0.8.366 (UGtxEUIl): the owner's partner in the flank must be able to attack (RC p.218 — not unconscious, dazed,
    // stunned, dominated, surprised, blinded, helpless), and an object never flanks.
    const flanked = ctx.living().some(a => a.id !== owner.id && a.side === owner.side && a.kind !== 'object' && canFlank(a) && flanks(owner, a, at));
    if (!flanked) return false;
  }
  if (f.notTeleport && p.moveMode === 'teleport') return false;
  if (f.endWithin != null && (subject.id === owner.id || distanceFromCell(owner, subject.pos, subject.sizeCells) > f.endWithin)) return false;
  if (f.flankingOwnersAlly) {
    const flanking = ctx.living().some(ally => ally.id !== owner.id && ally.side === owner.side
      && ctx.living().some(mate => mate.id !== subject.id && mate.side === subject.side && mate.kind !== 'object' && canFlank(mate) && flanks(subject, mate, ally)));
    if (!flanking) return false;
  }
  if (f.companionLeft) {
    const spot = companionSpot(ctx.s, owner.ownerId ?? owner.id);
    const start = subject.history.turnStartPos;
    if (!spot || !start) return false;
    const near = (at: { x: number; y: number }): boolean => spot.cells.some(c => footprintDistance(c, 1, at, subject.sizeCells) <= 1);
    if (!near(start) || near(subject.pos)) return false;
  }
  return true;
}
