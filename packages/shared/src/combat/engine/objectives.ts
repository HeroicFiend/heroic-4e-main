/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10 — "The objective room gets a Use action (lever/altar/chest) → treasure roll +
 * board points + a legend note").
 *
 * A delve's OBJECTIVE is an engine object (`EncounterObject`, `data.objective` = its kind: 'altar' | 'prisoner' |
 * 'chest' | 'lever') laid on one square of the objective room. `UseObject` is an exploration action: a conscious party
 * member on or next to the object's square uses it, once per run. The engine records it (`ObjectUsed`, and
 * `data.used` on the object), so the use replays with the run and the server can credit the board from the replayed
 * state (`objectiveUsedOf`). What the use gives — the treasure, rolled from the seed with the delve's chest model, and the
 * board points — is the delve's (client `buildDelve`, shared `rankScoreOf`); the engine only says it happened.
 */
import type { CombatantId, EncounterObject, EncounterState, ObjectId } from '../types.js';
import type { Ctx } from './ctx.js';
import { dyingOut, has } from '../conditions.js';

export type ObjectiveKind = 'altar' | 'prisoner' | 'chest' | 'lever';

/** The object is a delve objective (and which kind). */
export function objectiveKindOf(o: EncounterObject | undefined | null): ObjectiveKind | null {
  const k = o?.data?.objective;
  return k === 'altar' || k === 'prisoner' || k === 'chest' || k === 'lever' ? k : null;
}

/** Was the run's objective used? (The replayed state is the record.) */
export function objectiveUsedOf(state: EncounterState): boolean {
  return Object.values(state.objects).some(o => objectiveKindOf(o) && o.data?.used === true);
}

/** Why `actorId` cannot use `objectId` now; empty when it can. */
export function useObjectRefusals(ctx: Ctx, actorId: CombatantId, objectId: ObjectId): string[] {
  const c = ctx.maybe(actorId);
  if (!c) return ['no such combatant'];
  const o = ctx.s.objects[objectId];
  if (!o || !objectiveKindOf(o) || o.destroyed) return ['nothing there to use'];
  const reasons: string[] = [];
  if (o.data?.used === true) reasons.push(`${o.label} has already been used`);
  if (c.side !== 'party' || c.kind === 'object') reasons.push('only the party can use it');
  if (dyingOut(c) || has(c, 'unconscious') || c.status.dead) reasons.push(`${c.name} is not conscious`);
  if (ctx.s.phase !== 'exploration') reasons.push('not during a fight — use it while exploring');
  const near = o.cells.some(cell => {
    for (let dy = 0; dy < c.sizeCells; dy++) for (let dx = 0; dx < c.sizeCells; dx++) {
      if (Math.max(Math.abs(cell.x - (c.pos.x + dx)), Math.abs(cell.y - (c.pos.y + dy))) <= 1) return true;
    }
    return false;
  });
  if (!near) reasons.push(`${o.label} is out of reach — stand on or next to it`);
  return reasons;
}

/** Use it: the record says who, and the object is spent. */
export function useObject(ctx: Ctx, actorId: CombatantId, objectId: ObjectId): void {
  const o = ctx.s.objects[objectId];
  o.data = { ...(o.data ?? {}), used: true, usedBy: actorId };
  ctx.emit({ type: 'ObjectUsed', objectId, byId: actorId, kind: objectiveKindOf(o) ?? 'altar' });
}
