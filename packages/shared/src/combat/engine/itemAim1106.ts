/**
 * 0.8.353 (lane O-ITEMS2) — how an item's granted use is aimed and with what.
 *
 * (1) PSYCHOKINETIC WEAPON. "Make a ranged basic attack using this weapon, even if it doesn't have the light thrown or the
 *     heavy thrown property. If the weapon doesn't have a range specified, its range is 5/10 for this attack. The weapon
 *     returns to your hand after the attack." The hero's ranged basic attack card, bound to the hand holding the item as if
 *     its weapon were thrown (`thrownAnywayView`): the weapon's own range when it prints one, else 5/10; the ranged basic
 *     attack's ability (Dexterity — the card does not grant the heavy thrown property) plus the weapon's proficiency and
 *     enhancement. The weapon coming back to the hand is what the engine assumes of every thrown weapon.
 *
 * (2) THE SECOND USE OF A TRIGGERED POWER (Twinned Spell: "You regain the use of and immediately use the triggering power").
 *     A single-target power used again is aimed by the seat (`askReuseTarget`): a `chooseEffect` window whose branches are
 *     the creatures the power can legally target now, the first use's target first (the engine's pick, so a timeout, the
 *     brain and a delve with automatic reactions aim as before). A blast or an area burst was already placed by the seat
 *     (effects.ts, the 0.8.318 granted-area window); a power with more than one target keeps the engine's aim (stated gap).
 */
import type { CombatantId, Combatant, Decision, Effect, PendingEffect, PowerDef, WeaponInfo } from '../types.js';
import { bindRangedBasic } from '../setup.js';
import type { Ctx } from './ctx.js';
import { checkPowerUse } from './attack.js';
import { concealmentOf } from '../conditions.js';
import { specialSenseSees } from '../geometry.js';
import { targetCannotSee } from '../modifiers.js';

type UsePowerEffect = Extract<Effect, { kind: 'usePower' }>;

/** (1) The ranged basic attack made with the item's weapon as if thrown (the hand holding it). */
export function thrownAnywayView(swinger: Combatant, power: PowerDef, hand: 'main' | 'offHand', spec: { range: number; long: number }): PowerDef {
  if (!power.weaponBound) return power;
  const held = hand === 'main' ? swinger.weapon : swinger.offHand;
  if (!held || held.shield) return power;
  const thrown: WeaponInfo = held.ranged ? held : { ...held, ranged: { normal: spec.range, long: spec.long } };
  const copy: PowerDef = { ...power };
  bindRangedBasic(copy, hand === 'main' ? thrown : swinger.weapon, hand === 'offHand' ? thrown : swinger.offHand, swinger.abilities, { prefer: hand, features: swinger.passives.features });
  // The hands' refusal ("needs a ranged or thrown weapon in hand") is the card's own rule, lifted by the item for this use.
  delete copy.weaponBound;
  return copy;
}

function seatOf(ctx: Ctx, c: Combatant): Combatant {
  return c.ownerId ? (ctx.maybe(c.ownerId) ?? c) : c;
}

/**
 * (2) Ask the swinger's seat which creature the reused power is aimed at. Returns the decision id when a window opened;
 * null when the engine aims as before (an automatic path, a power that is not single-target, one candidate or none).
 */
export function askReuseTarget(ctx: Ctx, actor: Combatant, swinger: Combatant, power: PowerDef, e: UsePowerEffect,
  env: { pausable?: boolean; chosenOption?: number | null; targetId?: CombatantId | null; attackId?: string; powerId?: string; powerName?: string; label?: string; where?: string },
  label: string, engineAim: CombatantId[] | undefined): string | null {
  if (e.aimAt || !env.pausable || env.chosenOption != null || ctx.s.options.autoPlayerReactions) return null;
  if (power.targets.count !== 'one' || !power.attack || (power.area.kind !== 'melee' && power.area.kind !== 'ranged')) return null;
  const seat = seatOf(ctx, swinger);
  if (!(seat.controller.startsWith('player:') || seat.controller === 'host')) return null;
  const legal = (c: Combatant): boolean => checkPowerUse(ctx, swinger, power, { free: true, targetIds: [c.id], noProvoke: true }).legal;
  const living = ctx.living().filter(c => c.id !== swinger.id && c.kind !== 'object');
  const first = engineAim?.[0] ? ctx.maybe(engineAim[0]) : null;
  const cands = living.filter(legal);
  if (cands.length < 2) return null;
  const dist = (c: Combatant): number => Math.max(Math.abs(c.pos.x - swinger.pos.x), Math.abs(c.pos.y - swinger.pos.y));
  cands.sort((a, b) => (a.id === first?.id ? -1 : b.id === first?.id ? 1 : 0) || (a.side === swinger.side ? 1 : 0) - (b.side === swinger.side ? 1 : 0) || dist(a) - dist(b) || a.id.localeCompare(b.id));
  const branches: Array<{ label: string; then: Effect[] }> = cands.map(c => ({
    label: `${c.name}${c.id === first?.id ? ' (the first use\'s target)' : c.side === swinger.side ? ' (your side)' : ''}`,
    // The branch names the card itself: the answer resumes without the trigger's env (`$triggering` would not resolve).
    then: [{ ...e, power: power.id, aimAt: c.id }],
  }));
  const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
  const id = ctx.nextId('dc');
  const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: (env.where ?? 'effect') as PendingEffect['where'], pausable: true };
  const decision: Decision = { id, kind: 'chooseEffect', forId: seat.id, reason: `${label}: ${power.name} again — at which target?`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return id;
}

/**
 * (3) GHOST DANCE WEAPON: "Whenever you make an attack with this weapon while you have total concealment, you gain a +2 item
 * bonus to all defenses until the start of your next turn." Total concealment from the attack's target(s), judged as the
 * attack's own rules judge it: hidden from it or invisible to it (unless its special senses see through), or a target that
 * cannot see the owner at all — totally obscured squares, darkness it has no darkvision for, no line of sight
 * (`targetCannotSee`). Every target must be so; with no target named, no.
 */
export function ownerTotallyConcealedFrom(ctx: Ctx, owner: Combatant, targetIds: readonly CombatantId[]): boolean {
  const targets = targetIds.map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && c.id !== owner.id);
  if (!targets.length) return false;
  const t = ctx.terrain();
  return targets.every(v => concealmentOf(owner, v, specialSenseSees(v, owner)) === 'total' || targetCannotSee(t, v, owner));
}
