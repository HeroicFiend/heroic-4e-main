/**
 * 0.8.353 (lane T-FIGHTER15 — a user's bUzuAMIr7LobPZU4Lo8V, Storm of Blows: "After the attack, you can shift 1 square and
 * repeat the attack against another creature within reach. You can then shift 1 square and repeat the attack against a third
 * creature within reach. After the final attack, you can shift 1 square.").
 *
 * A `$this` repeat carrying `chainPick` is aimed at a creature THIS USE has not attacked yet: the first use's target(s) and
 * every earlier repeat's are left out (the chain's own record, `CombatantHistory.chainTargets`, keyed by the first use's attack
 * id). The candidates are the creatures the card can legally reach from where the user stands now — after the shift the line
 * made before the repeat. The user's seat picks (a `chooseEffect` window whose branches pin the creature, `aimAt`, plus "No
 * attack"; a branch names the card itself — the answer resumes without the use's env, where `$this` would not resolve); the
 * brain, a delve with automatic reactions and a timeout take the first branch — the nearest enemy. With nobody left to
 * attack, the repeat is not made and the log says so. The repeat makes the attack only (`attackOnly`: its Effect line, the
 * shifts and the repeats, is the first use's) and spends nothing (`prepaid`: the card was spent by the first use).
 */
import type { CombatantId, Combatant, Decision, Effect, PendingEffect, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { checkPowerUse } from './attack.js';

type UsePowerEffect = Extract<Effect, { kind: 'usePower' }>;

export type ChainStep = { ask: string } | { aim: CombatantId } | { skip: true };

const isPlayerControlled = (c: Combatant): boolean => c.controller.startsWith('player:') || c.controller === 'host';

function seatOf(ctx: Ctx, c: Combatant): Combatant {
  return c.ownerId ? (ctx.maybe(c.ownerId) ?? c) : c;
}

/** The creatures this use has attacked so far (its first target(s) and every repeat's). */
function attackedSoFar(swinger: Combatant, env: { attackId?: string; targetId?: CombatantId | null; powerTargetIds?: CombatantId[] | null }): Set<CombatantId> {
  const out = new Set<CombatantId>([...(env.powerTargetIds ?? []), ...(env.targetId ? [env.targetId] : [])]);
  const mark = swinger.history.chainTargets;
  if (mark && env.attackId && mark.attackId === env.attackId) for (const id of mark.ids) out.add(id);
  return out;
}

function remember(swinger: Combatant, attackId: string | undefined, id: CombatantId, first: readonly CombatantId[]): void {
  if (!attackId) return;
  const mark = swinger.history.chainTargets;
  const ids = mark && mark.attackId === attackId ? mark.ids : [...first];
  swinger.history.chainTargets = { attackId, ids: ids.includes(id) ? [...ids] : [...ids, id] };
}

/**
 * One step of a chained repeat: aim it (the seat's pinned pick, or the only / the engine's candidate), ask the seat, or skip.
 */
export function chainRepeatStep(ctx: Ctx, actor: Combatant, swinger: Combatant, power: PowerDef, e: UsePowerEffect,
  env: { pausable?: boolean; chosenOption?: number | null; targetId?: CombatantId | null; powerTargetIds?: CombatantId[] | null; attackId?: string; powerId?: string; powerName?: string; label?: string; where?: string },
  label: string): ChainStep {
  const first = [...(env.powerTargetIds ?? []), ...(env.targetId ? [env.targetId] : [])];
  if (e.aimAt) {
    const c = ctx.maybe(e.aimAt);
    if (!c || c.status.dead) { ctx.note(`${label}: ${c?.name ?? 'that creature'} is gone — the attack is not repeated`, 'info'); return { skip: true }; }
    remember(swinger, env.attackId, c.id, first);
    return { aim: c.id };
  }
  const done = attackedSoFar(swinger, env);
  const side = e.chainPick?.side ?? 'creature';
  const legal = (c: Combatant): boolean => checkPowerUse(ctx, swinger, power, { free: true, targetIds: [c.id], noProvoke: true, repeat: true }).legal;
  const dist = (c: Combatant): number => Math.max(Math.abs(c.pos.x - swinger.pos.x), Math.abs(c.pos.y - swinger.pos.y));
  const cands = ctx.living()
    .filter(c => c.id !== swinger.id && c.kind !== 'object' && !c.status.dead && !done.has(c.id) && (side === 'creature' || c.side !== swinger.side))
    .filter(legal)
    .sort((a, b) => (a.side === swinger.side ? 1 : 0) - (b.side === swinger.side ? 1 : 0) || dist(a) - dist(b) || a.id.localeCompare(b.id));
  if (!cands.length) {
    ctx.note(`${label}: no other ${side} within reach — the attack is not repeated`, 'info');
    return { skip: true };
  }
  const seat = seatOf(ctx, swinger);
  const asks = !!env.pausable && env.chosenOption == null && !ctx.s.options.autoPlayerReactions && isPlayerControlled(seat);
  // The automatic paths take the first branch: the nearest enemy (an ally only when no enemy can be reached).
  if (!asks) {
    if (cands[0].side === swinger.side) { ctx.note(`${label}: only ${swinger.name}'s own side is within reach — the attack is not repeated`, 'info'); return { skip: true }; }
    remember(swinger, env.attackId, cands[0].id, first);
    return { aim: cands[0].id };
  }
  const branches: Array<{ label: string; then: Effect[] }> = [
    ...cands.map(c => ({ label: `${c.name}${c.side === swinger.side ? ' (your side)' : ''}`, then: [{ ...e, power: power.id, aimAt: c.id }] as Effect[] })),
    { label: 'No attack', then: [] },
  ];
  const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
  const id = ctx.nextId('dc');
  const pending: PendingEffect = { effect: choose, actorId: actor.id, targetId: env.targetId ?? null, ...(env.attackId ? { attackId: env.attackId } : {}), ...(env.powerId ? { powerId: env.powerId } : {}), ...(env.powerName ? { powerName: env.powerName } : {}), ...(env.label ? { label: env.label } : {}), where: (env.where ?? 'effect') as PendingEffect['where'], pausable: true };
  const decision: Decision = { id, kind: 'chooseEffect', forId: seat.id, reason: `${label}: repeat the attack against which creature?`, options: branches.map((o, i) => ({ key: String(i), label: o.label })), ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return { ask: id };
}
