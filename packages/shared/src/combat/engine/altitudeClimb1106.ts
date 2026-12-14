/**
 * 0.8.353 (O-FLIGHT-C — tracker bmXShsZXljjaa9rPTTeO, room 2 round 3): "Brass Dragon
 * provoked Attack of Opportunity by flying up, but Core Shield Fighter can't take the attack because the Brass Dragon is out of
 * reach."
 *
 * The `ChangeAltitude` command provoked as it should (leaving a threatened square provokes, RC p.246/249) — and then climbed
 * at once: a seat's opportunity-attack window was left open while the dragon went up to 2, so when the fighter answered it
 * the dragon was out of reach ("the target is outside opportunity reach", refused three times). An opportunity attack
 * interrupts the move: it is made against the creature where it was, before it leaves.
 *
 * Now the climb waits on the seat's window: the command parks as a move suspension (`data.altitudeClimb`), the window is
 * answered with the creature still at its old height, and `resumeMove` → `resumeAltitudeClimb` makes the climb afterwards —
 * asking the takers not yet asked first (another seat's window parks it again), and not at all when the attack stopped the
 * movement (Combat Superiority) or left the creature unable to act.
 */
import type { CombatantId, Decision, SuspendedCommand } from '../types.js';
import type { Ctx } from './ctx.js';
import { altitudeOf, flySpeedOf, setAltitude } from './altitude.js';
import { haltHighFall } from './falling.js';
import { provokeOpportunityAttacks } from './movement.js';
import { checkEncounterEnd } from './turns.js';
import { canAct, dyingOut } from '../conditions.js';

interface AltitudeClimb { want: number; asked: CombatantId[] }

/** Park the climb on `d` (a seat's opportunity-attack window it provoked). */
export function parkAltitudeClimb(ctx: Ctx, actorId: CombatantId, want: number, d: Decision, asked: CombatantId[]): void {
  const climb: AltitudeClimb = { want, asked: [...asked] };
  ctx.s.suspended = { kind: 'move', command: { type: 'Move', actorId, path: [], mode: 'fly' }, stepIndex: 0, spent: 0, decisionId: d.id, data: { altitudeClimb: climb } };
  const c = ctx.maybe(actorId);
  if (c) ctx.note(`${c.name} waits for the opportunity attack before it ${want > altitudeOf(c) ? 'climbs' : 'comes down'}`, 'info');
}

/** The climb itself (the command's own tail). */
export function finishAltitudeChange(ctx: Ctx, actorId: CombatantId, want: number): void {
  const c = ctx.c(actorId);
  const now = altitudeOf(c);
  // 0.8.351 (O-FLIGHT): flying is what "expressly halts" a high-altitude fall (RC p.209; falling.ts).
  if (c.falling && flySpeedOf(c) > 0) haltHighFall(ctx, c, 'it flies');
  setAltitude(ctx, c, want, want > now ? 'flies up' : 'comes down');
  if (altitudeOf(c) > 0 && flySpeedOf(c) > 0) c.moveMode = 'fly';
  checkEncounterEnd(ctx);
}

/** `resumeMove`: the window the climb waited on is answered (and the attack, if taken, is over). True when it was one. */
export function resumeAltitudeClimb(ctx: Ctx, sus: Extract<SuspendedCommand, { kind: 'move' }>): boolean {
  const climb = sus.data?.altitudeClimb as AltitudeClimb | undefined;
  if (!climb) return false;
  ctx.s.suspended = null;
  const c = ctx.maybe(sus.command.actorId);
  if (!c) return true;
  if (sus.data?.stoppedMovement === true || c.status.dead || dyingOut(c) || !canAct(c)) {
    if (!c.status.dead) ctx.note(`${c.name} stays where it was (its climb was stopped)`, 'info');
    checkEncounterEnd(ctx);
    return true;
  }
  const oa = provokeOpportunityAttacks(ctx, c, 'move', null, undefined, climb.asked);
  if (oa.stopped || c.status.dead || dyingOut(c) || !canAct(c)) { checkEncounterEnd(ctx); return true; }
  if (oa.pending) { parkAltitudeClimb(ctx, c.id, climb.want, oa.pending, [...climb.asked, ...oa.asked]); return true; }
  finishAltitudeChange(ctx, c.id, climb.want);
  return true;
}
