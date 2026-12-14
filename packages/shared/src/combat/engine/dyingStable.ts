/**
 * 0.8.351 (T-RULES; RvySxgftasNTOHPjU8r7 — "Doesn't seem like 'stabilize' actually works on dying characters").
 *
 * Stabilizing the dying, read from the Heal skill's First Aid (prod glossary "Heal"; the engine's FirstAid cites RC p.145):
 *   "Stabilize the Dying (DC 15): If the subject is dying, the subject stops making death saving throws until it takes
 *    damage. Being stabilized does not change the subject's current hit point total."
 * and "Healing the Dying" (PHB p.295, RC p.261): a stabilized character who receives no healing regains hit points after
 * an extended rest; any healing counts from 0 and wakes it.
 *
 * The engine already kept the state (`status.stable`: `endOfTurnSaves` skips the death save, `applyDamage` clears it). What
 * the record of a user's run showed was the rest of it: the stabilize worked (Heal 24, `Stabilized`, no death save on the
 * fighter's next turn), but nothing on the table said so between the check and that turn — a failed check said nothing at
 * all, and damage that ended the stable state said nothing either. The one path both verbs and the by-hand effect share:
 */
import type { Combatant, CombatantId } from '../types.js';
import type { Ctx } from './ctx.js';

/** First Aid: the DC of the Heal check that stabilizes a dying creature. */
export const STABILIZE_DC = 15;

/** Why `target` cannot be stabilized now, or null when it can. */
export function whyCannotStabilize(target: Combatant): string | null {
  if (target.status.dead || target.status.removed) return `${target.name} is beyond first aid`;
  if (!target.status.dying) return `${target.name} is not dying`;
  if (target.status.stable) return `${target.name} is already stable`;
  return null;
}

/** Mark a dying creature stable and say so. `byId`: who stabilized it (null — a power or an effect with no user). */
export function stabilizeDying(ctx: Ctx, target: Combatant, byId: CombatantId | null): boolean {
  const why = whyCannotStabilize(target);
  if (why) { ctx.note(why, 'info'); return false; }
  target.status.stable = true;
  ctx.emit({ type: 'Stabilized', combatantId: target.id, byId });
  ctx.note(`${target.name} makes no more death saving throws until it takes damage (still ${target.status.dyingConscious ? 'dying' : 'unconscious'} at ${target.hp} hit points until healed)`, 'good');
  return true;
}

/** A Heal check to stabilize that fell short: the standard action is spent and nothing else happens (First Aid). */
export function stabilizeFailed(ctx: Ctx, healer: Combatant, target: Combatant, total: number): void {
  ctx.note(`${healer.name}'s Heal check does not stabilize ${target.name} (Heal ${total} vs DC ${STABILIZE_DC}) — ${target.name} still makes death saving throws`, 'warn');
}

/** Damage ended a stable creature's respite: it makes death saving throws again. Called after `DamageApplied`. */
export function stableLost(ctx: Ctx, target: Combatant): void {
  if (target.status.dead || !target.status.dying) return;
  ctx.note(`${target.name} takes damage and is no longer stable — death saving throws resume`, 'bad');
}
