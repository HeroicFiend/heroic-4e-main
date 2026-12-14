/**
 * 0.8.353 (lane T-LOE2 — O-CONJ-C's and O-SIGHT-OA's by-hand items, plan decision 10): a seat's window on a STAND-UP and on
 * a teleport's DEPARTURE now parks what it interrupts.
 *
 *  - THE STAND-UP (RC p.268: an immediate interrupt, and an opportunity attack, act before the action resolves). A creature
 *    under "provokes opportunity attacks whenever it stands up" (Conquering Blow, Keep It Down — O-CONJ-C's `provokes`
 *    condition) that stands up draws the opportunity attacks of the creatures the condition names; "when an adjacent enemy
 *    uses the stand up action" (Aspect of Moradin) is an interrupt on it. O-CONJ-C made both: a brain's or an auto seat's
 *    answer comes before the creature is up, but a SEAT's window had nothing to park on (the stand-up is one step), so it
 *    stayed open and its attack landed after the creature was up (no prone combat advantage), and a seat's interrupt was
 *    told to use it by hand. Now the StandUp command parks on the seat's window (a `trigger` suspension — the union already
 *    has the kind, so no new state shape): the attack (or the interrupt) is made while the creature is still prone, then
 *    the next taker is asked, then the interrupt pass, then the creature stands — unless an answer left it unable to.
 *  - A TELEPORT'S DEPARTURE ("teleports into or out of a square adjacent to …; the teleport fails" — O-CONJ-C's departure
 *    pass, actMoments.ts `teleportDepartureFails`). A seat's interrupt there was told to use it by hand. The Move command's
 *    teleport now parks on it (a `move` suspension, `data.teleportDeparture`) and so does an Effect line's teleport that can
 *    pause (`PendingMove.teleportDeparture` on the window); an answer that stops the movement makes the teleport fail.
 *
 * Where nothing can wait (auto reactions, a use still running, another suspension already parked) the old inline paths
 * stand: the stand-up's seat window is answered after it, the departure's seat interrupt is noted as by hand.
 */
import type { Cell, Combatant, CombatantId, SuspendedCommand } from '../types.js';
import type { Ctx } from './ctx.js';
import { fireTriggers, type TriggerOutcome } from './triggers.js';
import { canAct, dyingOut } from '../conditions.js';
import { endCondition } from './effects.js';
import { actProvokedIds } from './provokingActs.js';
import { teleportProvokes1106 } from './provokingActs1106.js';
import { provokeOpportunityAttacks } from './movement.js';
import { frameRunning } from './attack.js';

type TriggerSus = Extract<SuspendedCommand, { kind: 'trigger' }>;
type StandUpStage = 'provoke' | 'interrupt' | 'finish';
interface StandUpPark { id: CombatantId; stage: StandUpStage; asked: CombatantId[] }

/** Can this command wait for a seat's answer here? */
export function actMomentCanPark(ctx: Ctx): boolean {
  return !ctx.s.options.autoPlayerReactions && !ctx.s.suspended && !frameRunning();
}

/** The stand-up, from `stage`: the opportunity attacks it provokes, its interrupt pass, then the creature stands. */
export function runStandUp(ctx: Ctx, c: Combatant, stage: StandUpStage = 'provoke', asked: CombatantId[] = []): void {
  const exploring = ctx.s.phase === 'exploration';
  if (stage === 'provoke' && !exploring) {
    const ids = actProvokedIds(ctx, c, ['standUp']);
    for (let guard = 0; ids.length && guard < 32; guard++) {
      const park = actMomentCanPark(ctx);
      const sus: TriggerSus = { kind: 'trigger', decisionId: '', data: { standUp: { id: c.id, stage: 'provoke', asked: [...asked] } satisfies StandUpPark } };
      const prov = provokeOpportunityAttacks(ctx, c, 'act', c.pos, ids, asked, park ? () => { sus.data = { standUp: { id: c.id, stage: 'provoke', asked: [...asked] } }; return sus; } : undefined, 'standUp');
      asked.push(...prov.asked);
      // A brain's or an auto seat's attack paused on a window of its own (the creature's own interrupt against it): the
      // stand-up waits behind it (`resumeActMoment` from the attack's end).
      if (prov.paused) { if (sus.data) (sus.data.standUp as StandUpPark).asked = [...asked]; return; }
      if (c.status.dead || dyingOut(c)) return;
      if (!prov.pending || !prov.asked.length) break;
      if (park) {
        ctx.s.suspended = { kind: 'trigger', decisionId: prov.pending.id, data: { standUp: { id: c.id, stage: 'provoke', asked: [...asked] } satisfies StandUpPark } };
        return;
      }
    }
    stage = 'interrupt';
  }
  if (stage === 'provoke') stage = 'interrupt';
  if (stage === 'interrupt' && !exploring) {
    // 0.8.351 (O-CONJ-C, actMoments.ts): "when an adjacent enemy uses the stand up action" answers before it stands.
    const park = actMomentCanPark(ctx);
    const outs = fireTriggers(ctx, { when: 'enemyStandsAdjacent', subjectId: c.id, otherId: null, phase: 'interrupt', onlyImmediateInterrupts: true, ...(park ? {} : { noSeatWindow: true }) });
    const window = park ? pendingWindowOf(ctx, outs) : null;
    if (window) {
      ctx.s.suspended = { kind: 'trigger', decisionId: window, data: { standUp: { id: c.id, stage: 'finish', asked: [...asked] } satisfies StandUpPark } };
      return;
    }
  }
  finishStandUp(ctx, c);
}

/** The creature stands — unless what answered the stand-up left it unable to (dead, dying, unable to act, "cannot stand"). */
function finishStandUp(ctx: Ctx, c: Combatant): void {
  if (ctx.s.phase !== 'exploration') {
    if (c.status.dead || dyingOut(c) || !canAct(c)) return;
    const barred = c.conditions.some(x => x.kind === 'restricted' && (x.data?.forbids ?? []).includes('standUp'));
    if (barred) { ctx.note(`${c.name} cannot stand up now`, 'info'); return; }
  }
  for (const inst of c.conditions.filter(x => x.kind === 'prone')) endCondition(ctx, c, inst.id, 'stoodUp');
  ctx.emit({ type: 'StoodUp', combatantId: c.id });
  fireTriggers(ctx, { when: 'enemyStandsAdjacent', subjectId: c.id, otherId: null, phase: 'reaction' });
}

/** The id of a seat's window a pass opened, if any. */
function pendingWindowOf(ctx: Ctx, outs: readonly TriggerOutcome[]): string | null {
  const opened = outs.find(o => o.result === 'pending' && o.decisionId);
  return opened && ctx.s.pendingDecisions.some(d => d.id === opened.decisionId) ? opened.decisionId! : null;
}

/** Is this suspension a parked act moment (a stand-up)? */
export function isActMoment(sus: SuspendedCommand | null | undefined): sus is TriggerSus {
  return !!sus && sus.kind === 'trigger' && !!sus.data?.standUp;
}

/** The seat answered (or the attack that waited on it finished): the stand-up goes on from where it parked. */
export function resumeActMoment(ctx: Ctx, sus: TriggerSus): void {
  if (ctx.s.suspended === sus) ctx.s.suspended = null;
  const park = sus.data?.standUp as StandUpPark | undefined;
  const c = park ? ctx.maybe(park.id) : null;
  if (!park || !c || c.status.removed) return;
  // Another window the same moment opened (a second seat beside it) is still open: the stand-up waits for it.
  runStandUp(ctx, c, park.stage, [...park.asked]);
}

/** Where a teleport is going: a seat's window on its departure (`teleportDeparture` heads) opened by this pass, parked by the
 *  caller; the outcomes of the automatic answers. */
export function teleportDeparturePass(ctx: Ctx, mover: Combatant, from: Cell, to: Cell, movedBy: CombatantId | null | undefined, canPark: boolean): { fails: boolean; window: string | null } {
  if (ctx.s.phase === 'exploration' || mover.status.dead) return { fails: false, window: null };
  // 0.8.353 (O-MOVE-HEADS — Disorienting Strike: "… provoke opportunity attacks from you when shifting or teleporting"): the
  // creature's own teleport provokes from the square it leaves, before it goes; dropped or stopped, it does not go. (The Move
  // command and an Effect line's teleport both come through this pass since T-LOE2; the check used to sit in teleportDepartureFails.)
  if (teleportProvokes1106(ctx, mover, movedBy)) { ctx.note(`${mover.name}'s teleport does not happen`, 'warn'); return { fails: true, window: null }; }
  const outs = fireTriggers(ctx, {
    when: 'moved', subjectId: mover.id, otherId: null, phase: 'interrupt', onlyImmediateInterrupts: true, ...(canPark ? {} : { noSeatWindow: true }),
    fromPos: { x: from.x, y: from.y }, toPos: { x: to.x, y: to.y }, moveMode: 'teleport', teleportDeparture: true,
    ...(movedBy && movedBy !== mover.id ? { movedBy } : {}),
  });
  const fails = outs.some(o => o.stopMovement) || mover.status.dead || dyingOut(mover);
  if (fails) { ctx.note(`${mover.name}'s teleport fails`, 'warn'); return { fails: true, window: null }; }
  return { fails: false, window: canPark ? pendingWindowOf(ctx, outs) : null };
}
