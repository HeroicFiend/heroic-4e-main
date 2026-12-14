/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "the tentacles' grab is the warlock's, not the tentacle's"): a grab a
 * CONJURATION makes. Tentacles of Cryonax Secondary Power, made through a tentacle: "Hit: 3d6 + Charisma modifier cold
 * damage, the tentacle pulls the target 1 square, and the target is grabbed (save ends). Each Failed Saving Throw: 5 cold
 * damage." (`grab.heldBy: 'conjuration'`, readers/conjurationLeftovers-1106.ts).
 *
 * The grab is held from the conjuration's square (the use's `EffectEnv.geoFrom`): its reach is measured from there, the
 * warlock does not hold it (moving away, being dazed or stunned, or grabbing something else does not end it), it ends
 * when the tentacle ends or when the grabbed creature is moved out of the tentacle's reach, and on a save (its printed
 * clock). The escape is the usual one (against the warlock's defenses, the grab's `sourceId`).
 */
import type { Combatant, Conjuration, Duration, DurationShorthand, Effect } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv } from './effects.js';
import { addCondition, endCondition } from './effects.js';
import { footprintDistance, keyOf, parseKey } from '../geometry.js';

/** The conjuration a use made from `env.geoFrom` stands on (the actor's own). */
export function conjurationAtUse(ctx: Ctx, actor: Combatant, env: Pick<EffectEnv, 'geoFrom'>): Conjuration | null {
  if (!env.geoFrom) return null;
  const k = keyOf(env.geoFrom);
  return ctx.s.conjurations.find(c => c.ownerId === actor.id && c.cells.includes(k)) ?? null;
}

/** Make the grab from the conjuration's square. False when the use was not made through a conjuration of the actor's (the
 *  caller then grabs as the actor, as before). */
export function grabByConjuration(ctx: Ctx, actor: Combatant, target: Combatant, e: Extract<Effect, { kind: 'grab' }>, env: EffectEnv, label: string, reach: number): boolean {
  const cj = conjurationAtUse(ctx, actor, env);
  if (!cj) return false;
  const cell = parseKey(cj.cells[0]);
  if (footprintDistance(target.pos, target.sizeCells, cell, 1) > reach) {
    ctx.note(`${target.name} is beyond ${cj.label}'s reach — no grab`, 'info');
    return true;
  }
  const until: Duration | DurationShorthand = e.until ?? 'saveEnds';
  const held = addCondition(ctx, target, 'grabbed', until, { sourceId: actor.id, sourceLabel: label, data: { grabRange: reach, heldByConjurationId: cj.id, ...(e.escapeVs ? { escapeVs: { ...e.escapeVs } } : {}) }, attackId: env.attackId });
  if (held) {
    ctx.note(`${cj.label} holds ${target.name}`, 'info');
    ctx.emit({ type: 'Grabbed', targetId: target.id, byId: actor.id });
  }
  return true;
}

/** A conjuration ended: the grabs it held end. */
export function releaseConjurationGrabs(ctx: Ctx, cj: Conjuration): void {
  for (const c of ctx.living()) {
    for (const inst of c.conditions.filter(x => x.kind === 'grabbed' && x.data?.heldByConjurationId === cj.id)) endCondition(ctx, c, inst.id, 'sourceDown');
  }
}

/** After movement: a creature a conjuration holds that is now out of its reach is free. */
export function checkConjurationGrabs(ctx: Ctx): void {
  for (const c of ctx.living()) {
    for (const inst of c.conditions.filter(x => x.kind === 'grabbed' && x.data?.heldByConjurationId)) {
      const cj = ctx.s.conjurations.find(x => x.id === inst.data!.heldByConjurationId);
      if (!cj || !cj.cells.length) { endCondition(ctx, c, inst.id, 'sourceDown'); continue; }
      const reach = inst.data?.grabRange ?? 1;
      if (footprintDistance(c.pos, c.sizeCells, parseKey(cj.cells[0]), 1) > reach) endCondition(ctx, c, inst.id, 'grabberMoved');
    }
  }
}
