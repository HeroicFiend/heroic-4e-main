/**
 * 0.8.353 (lane T-LOE2 — T-LOE's not-reached item): Combat Agility's own shift.
 *
 * Combat Agility (prod af84e350-…, ID_FMP_POWER_10469): "Trigger: An enemy adjacent to you takes an action that provokes an
 * opportunity attack. Effect: After the triggering enemy completes the action, you shift a number of squares equal to your
 * Dexterity modifier. You must end the shift closer to the target than you were when you began the shift. Then make the
 * following attack." The card compiles to a `before` shift (`towardTarget`) and a melee attack, made once the provoking
 * action is over (movement.ts `drainAfterActions`).
 *
 * The seat IS offered the shift (a `moveDestination` window of the squares closer to the enemy) whenever one of those
 * squares lets the attack follow. When none does, the use went ahead anyway — the power was used, "has nowhere to shift"
 * and the attack lost — or was refused with the attack's own words ("out of reach (reach 1, distance 3)"), which never said
 * that the SHIFT was what fell short. Now, before the response is made, the squares the card's shift can reach are judged:
 * none from which the enemy is in the attack's reach and line of effect (meleeLine.ts) → the response is not made, and the
 * log says why in the card's terms.
 */
import type { Combatant, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { footprintDistance, withinReach } from '../geometry.js';
import { meleeLineOfEffect } from '../meleeLine.js';
import { moveCandidates, resolveSquares } from './effects.js';

/** Why the response cannot be made once its provoking action is over (null = it can: in reach now, or a square of its own
 *  before-the-attack shift puts the enemy in reach). Only cards with a self shift or move before a melee attack are judged. */
export function afterActionResponseRefusal(ctx: Ctx, owner: Combatant, card: PowerDef, enemy: Combatant): string | null {
  if (card.area.kind !== 'melee' || !card.attack) return null;
  const before = (card.before ?? []).find(e => (e.kind === 'shift' || e.kind === 'move') && (!e.who || e.who === 'self'));
  if (!before || (before.kind !== 'shift' && before.kind !== 'move')) return null;
  const t = ctx.terrain();
  const reach = Math.max(1, card.area.reach ?? 1, card.area.weapon ? owner.reach ?? 1 : 1);
  if (withinReach(owner, enemy, reach) && meleeLineOfEffect(t, owner.pos, owner.sizeCells, enemy.pos, enemy.sizeCells)) return null;
  const mode: 'shift' | 'move' | 'fly' = before.kind === 'shift' ? 'shift' : before.mode === 'fly' ? 'fly' : 'move';
  const n = resolveSquares(ctx, owner, owner, before, mode);
  const away = footprintDistance(owner.pos, owner.sizeCells, enemy.pos, enemy.sizeCells);
  const verb = before.kind === 'shift' ? 'shift' : 'move';
  if (n <= 0) return `${card.name}: ${owner.name} has no squares to ${verb}, and ${enemy.name} is ${away} squares away — it is not made`;
  const squares = moveCandidates(ctx, owner, mode, n, before.destination, enemy, null);
  const fromSome = squares.some(c => (c.x !== owner.pos.x || c.y !== owner.pos.y)
    && footprintDistance(c, owner.sizeCells, enemy.pos, enemy.sizeCells) <= reach
    && meleeLineOfEffect(t, c, owner.sizeCells, enemy.pos, enemy.sizeCells));
  if (fromSome) return null;
  return `${card.name}: no square ${owner.name} can ${verb} to (${n} square${n === 1 ? '' : 's'}${before.destination === 'towardTarget' ? ', ending closer' : ''}) puts ${enemy.name} within reach — it is ${away} squares away, so it is not made`;
}
