/**
 * 0.8.351 (lane O-SIGHT-OA; owed since 0.8.318 round 4 and D-SIGHT 0.8.348 item 6) — the interrupt moments a move has
 * besides its walked steps: the END of a move, and a teleport's ARRIVAL.
 *
 * RC p.268 (Immediate Interrupt): "An immediate interrupt lets you jump in when a certain trigger condition arises,
 * acting before the trigger resolves." A walk's steps already have their passes (movement.ts `walkInterrupts`: the move
 * before its first step, each step out of a square, each step that lands). What had none:
 *  - "an enemy ENDS ITS MOVE adjacent to you" (`enemyEndsAdjacent`) and a finished move judged where it ended (`moved`
 *    with `filter.endAdjacent` / `endNotAdjacent`) — answered here as the move ends, before its record and its
 *    reactions (and before a charge's attack);
 *  - a TELEPORT, which has no step (RC p.148: the creature leaves its square and appears in the new one): its arrival is
 *    the one moment, so the arrival pass answers "an enemy teleports" (`moved`, mode teleport), "an enemy moves / teleports
 *    adjacent to you" (`enemyMovesAdjacent`) and "ends its move adjacent" alike, and the reactions to the arrival follow
 *    (`teleportArrivalReactions` — the teleport had fired only `moved`).
 * One grammar: the same events and filters the walked steps fire, only the moment differs (`TriggerPayload.moveEnd`).
 * A seat's interrupt opens a window the caller parks the move on (the Move command and a power's walk that can park);
 * where nothing can wait (`noSeatWindow`) the seat is told to use it by hand, as on a walked step.
 */
import type { Cell, CombatantId, Combatant, Decision } from '../types.js';
import type { Ctx } from './ctx.js';
import { fireTriggerPasses, fireTriggers, type TriggerOutcome, type TriggerPayload } from './triggers.js';
import { walkPassPayload } from './walkSeatAsks.js';

type MoveModeWord = TriggerPayload['moveMode'];
export type ReactionWindow = Extract<Decision, { kind: 'reaction' }>;

export interface EndPass {
  outs: TriggerOutcome[];
  /** A seat's window the pass opened (the caller parks the move on it, or leaves it to be answered after). */
  window: ReactionWindow | null;
  /** An automatic answer fired. */
  fired: boolean;
}

/** The interrupt pass as a move ENDS (`teleport`: as a teleport ARRIVES). `from` is where the move began. */
export function moveEndInterrupts(ctx: Ctx, mover: Combatant, from: Cell, mode: MoveModeWord, opts: { noSeatWindow: boolean; teleport?: boolean; movedBy?: CombatantId | null; forced?: boolean }): EndPass {
  const base = {
    subjectId: mover.id, otherId: null, phase: 'interrupt' as const, onlyImmediateInterrupts: true,
    fromPos: { x: from.x, y: from.y }, moveMode: mode ?? null, moveEnd: opts.teleport ? 'all' as const : 'only' as const,
    ...(opts.noSeatWindow ? { noSeatWindow: true } : {}),
    // 0.8.353 (T-LOE2, plan decision 10): a walk's end is one of its moments — a seat that let an earlier one go is not asked.
    ...(!opts.noSeatWindow && !opts.teleport ? walkPassPayload(mover) : {}),
    ...(opts.movedBy && opts.movedBy !== mover.id ? { movedBy: opts.movedBy } : {}),
    ...(opts.forced ? { forced: true } : {}),
  };
  const passes: TriggerPayload[] = [
    ...(opts.teleport ? [{ ...base, when: 'enemyMovesAdjacent' as const }] : []),
    { ...base, when: 'enemyEndsAdjacent' },
    { ...base, when: 'moved' },
  ];
  const outs = fireTriggerPasses(ctx, passes);
  const opened = outs.find(o => o.result === 'pending' && o.decisionId);
  const d = opened ? ctx.s.pendingDecisions.find(x => x.id === opened.decisionId) : undefined;
  return { outs, window: d && d.kind === 'reaction' ? d : null, fired: outs.some(o => o.result === 'fired') };
}

/** After the teleport's interrupts: the reactions to its arrival ("an enemy moves adjacent to you", "ends its move
 *  adjacent to you") — the walk fires them as its steps land and as it ends; the teleport fired only `moved`. */
export function teleportArrivalReactions(ctx: Ctx, mover: Combatant, from: Cell, how: { movedBy?: CombatantId | null; forced?: boolean } = {}): void {
  if (mover.status.dead || mover.status.removed) return;
  const base = {
    subjectId: mover.id, otherId: null, phase: 'reaction' as const, fromPos: { x: from.x, y: from.y }, moveMode: 'teleport' as const,
    ...(how.movedBy && how.movedBy !== mover.id ? { movedBy: how.movedBy } : {}), ...(how.forced ? { forced: true } : {}),
  };
  fireTriggers(ctx, { ...base, when: 'enemyMovesAdjacent' });
  fireTriggers(ctx, { ...base, when: 'enemyEndsAdjacent' });
}
