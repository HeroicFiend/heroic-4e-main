/**
 * 0.8.353 (lane O-MOVE-HEADS — O-CONJ-C's and O-SIGHT-OA's by-hand movement heads): the movement facts the 1106 heads
 * name that no filter carried, judged in one place (`moveHeadFilters.ts moveHeadFilterOk` calls `moveHeadFilter1106Ok`
 * first). Readers: readers/moveHeads-1106.ts.
 *
 *  - A SHIFT is a move. RC p.314 (glossary "move", PHB3 p.222): "Any instance of movement, whether it is done willingly or
 *    unwillingly. Whenever a creature, an object, or an effect leaves a square to enter another, it is moving. Shifting,
 *    teleporting, and being pushed are all examples of moves." So a shift step answers the walk's step heads — "moves away
 *    from it", "leaves a square adjacent to …", "a marked enemy moves" (`enemyLeavesAdjacent`, `markedEnemyMoves`; fired
 *    on a shift step with `TriggerPayload.shiftStep`, engine/shiftMoves1106.ts) — EXCEPT:
 *      · an OPPORTUNITY action's head — RC p.249 (Shift): "No Opportunity Actions Triggered: Unless the description of an
 *        effect says otherwise, shifting doesn't trigger opportunity actions such as opportunity attacks." A head that
 *        names the shift itself ("shifts", "moves or shifts") is that description, and is read on its own shift event;
 *      · a head that says "without shifting" (`filter.notShift`);
 *      · a card that names the shift as a separate head ("moves or shifts", "shifts or …" — a sibling power of the same
 *        name, or an `also` head, on a shift event): the shift is answered there, never twice.
 *  - `flanksOwner`: the subject, where it stands (the square it landed on), flanks the owner with one of its allies.
 *  - `endBeyond`: the move ended more than N squares from the owner.
 *  - `nearNamedAlly`: the subject stands adjacent to an ally of the owner whose name holds the word.
 *  - `notIncludingNamed`: none of the attack's targets is a creature whose name holds the word.
 *  - `noMoveThisTurn`: the subject has moved no square this turn (its own or an effect's).
 *  - `leavesAura`: the step goes from within the owner's aura radius to beyond it (`toPos`).
 *  - `subjectNamed`: the subject's name (or its creature keywords) holds the word.
 */
import type { Combatant, TriggerDef, TriggerWhen } from '../types.js';
import type { Ctx } from './ctx.js';
import type { TriggerPayload } from './triggers.js';
import { adjacent, flanks, footprintDistance } from '../geometry.js';
import { canAct } from '../conditions.js';

const SHIFT_EVENTS: readonly TriggerWhen[] = ['markedEnemyShifts', 'enemyShiftsFrom'];

/** Does this trigger (or one of its heads) answer a shift on its own shift event? */
function answersShift(t: TriggerDef): boolean {
  const heads: Array<{ when: TriggerWhen; alsoWhen?: TriggerWhen; filter?: TriggerDef['filter'] }> = [t, ...(t.also ?? [])];
  return heads.some(h => SHIFT_EVENTS.includes(h.when) || (!!h.alsoWhen && SHIFT_EVENTS.includes(h.alsoWhen))
    || (h.when === 'moved' && !!h.filter?.moveMode?.includes('shift')));
}

/** The owner's other triggers of the same card (a split head's halves share the card's label). */
function siblingTriggers(owner: Combatant, t: TriggerDef): TriggerDef[] {
  const out: TriggerDef[] = [];
  for (const p of owner.powers ?? []) if (p.def.trigger && p.def.trigger !== t && p.def.trigger.label === t.label) out.push(p.def.trigger);
  for (const x of owner.passives?.triggers ?? []) if (x !== t && x.label === t.label) out.push(x);
  return out;
}

/** 0.8.353 (item 2): may this head answer a SHIFT step fired on a walk's step event? */
export function shiftStepAnswers(owner: Combatant, t: TriggerDef): boolean {
  if (t.when !== 'enemyLeavesAdjacent' && t.when !== 'markedEnemyMoves') return false;
  if (t.actionCost === 'opportunity' || t.filter?.notShift) return false;
  if (answersShift(t) || siblingTriggers(owner, t).some(answersShift)) return false;
  return true;
}

const dist = (a: { x: number; y: number }, aSize: number, b: Combatant): number => footprintDistance(a, aSize, b.pos, b.sizeCells);

export function moveHeadFilter1106Ok(ctx: Ctx, owner: Combatant, t: TriggerDef, p: TriggerPayload, subject: Combatant): boolean {
  if (p.shiftStep && !shiftStepAnswers(owner, t)) return false;
  const f = t.filter;
  if (!f) return true;
  if (f.flanksOwner) {
    if (subject.side === owner.side) return false;
    const flanking = ctx.living().some(mate => mate.id !== subject.id && mate.side === subject.side && mate.kind !== 'object'
      && canAct(mate) && flanks(subject, mate, owner));
    if (!flanking) return false;
  }
  if (f.subjectMarked && !subject.marks.markedBy) return false;
  // "an enemy within N squares of X shifts" read on the FINISHED shift (an immediate reaction — `withMoveTiming`): within N
  // where the shift began.
  if (f.leaveWithin != null && p.when === 'moved' && (!p.fromPos || dist(p.fromPos, subject.sizeCells, owner) > f.leaveWithin)) return false;
  if (f.endBeyond != null && dist(subject.pos, subject.sizeCells, owner) <= f.endBeyond) return false;
  if (f.nearNamedAlly) {
    const word = f.nearNamedAlly;
    const near = ctx.living().some(a => a.id !== owner.id && a.side === owner.side && a.name.toLowerCase().includes(word) && adjacent(a, subject));
    if (!near) return false;
  }
  if (f.notIncludingNamed) {
    const word = f.notIncludingNamed;
    if ((p.targetIds ?? []).some(id => (ctx.maybe(id)?.name ?? '').toLowerCase().includes(word))) return false;
  }
  if (f.noMoveThisTurn && ((subject.history.squaresMovedThisTurn ?? 0) > 0 || (subject.history.effectMovedSquaresThisTurn ?? 0) > 0)) return false;
  if (f.leavesAura != null) {
    if (!p.fromPos || !p.toPos) return false;
    if (dist(p.fromPos, subject.sizeCells, owner) > f.leavesAura || dist(p.toPos, subject.sizeCells, owner) <= f.leavesAura) return false;
  }
  if (f.subjectNamed) {
    const word = f.subjectNamed;
    const kw = (subject.creatureType ?? []).map(k => k.toLowerCase());
    if (!subject.name.toLowerCase().includes(word) && !kw.includes(word)) return false;
  }
  return true;
}
