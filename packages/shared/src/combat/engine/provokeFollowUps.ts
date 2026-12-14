/**
 * 0.8.351 (lane O-CONJ-A — ticket 9nSCH171vRGEqjICQaGR; owed from 0.8.348 F-CONJ): "THE TARGET TAKES ANY
 * ACTION THAT CAN PROVOKE OPPORTUNITY ATTACKS" — a follow-up an earlier hit unlocked against one creature (Fire Hawk:
 * "Until the start of your next turn, you can use the Fire Hawk Attack against the target"; Fire Hawk Attack, an
 * Opportunity Action, Ranged 10, Trigger "The target takes any action that can provoke opportunity attacks").
 *
 * The hit grants its user a trigger bound to the target (`grantTrigger` with `fromCard`: the child card's own trigger,
 * `enemyProvokes` with `filter.subjectId` = the target, `then.usePower` = the child) on the granting card's clock. This
 * module answers it at the SAME sites the opportunity attack is judged — a step out of a square, a ranged or an area
 * attack — through the same window, so the two never disagree about what provokes:
 *
 *  - a move provokes when it leaves a square some enemy of the mover threatens (`threatReason`, the opportunity attack's
 *    own provocation tests: reach over the square left, height, sight, "this movement does not provoke");
 *  - a ranged or an area attack provokes by its kind wherever the opportunity-attack site judges it does (not a close
 *    attack, not one a feat or the card exempts) — "can provoke": it is an action that provokes, whether or not anyone
 *    stands close enough to take the attack it offers.
 *
 * The holder answers with an opportunity action (one per creature's turn, never on its own turn, the allowance the
 * opportunity attack spends), within the card's own range and sight (`checkPowerUse`). A seat is asked through the
 * opportunity-attack window (`Decision.opportunityAttack` with `responsesOnly` when it has no opportunity attack of its
 * own there); the brain, an auto-reacting seat and a lapsed window take it.
 */
import type { Cell, Combatant, CombatantId, Decision, Effect, PowerDef, PowerId, ProvokeAct, ProvokeWhy, TriggerDef } from '../types.js';
import { provokeActWords } from './provokingActs.js';
import type { Ctx } from './ctx.js';
import { canTakeOpportunityAction } from '../conditions.js';
import { opportunityAllowanceKey } from './opportunity.js';
import { checkPowerUse } from './attack.js';
import { resolveUsePower } from './triggers.js';
import { opportunityAttackReason, threatReason } from './movement.js';
import { actsDuringTurn } from '../companions.js';

type Why = ProvokeWhy;

/** The granted provocation triggers `taker` holds against `mover` (Fire Hawk's, bound to its target). */
function grantsAgainst(taker: Combatant, mover: Combatant): TriggerDef[] {
  const out: TriggerDef[] = [];
  for (const inst of taker.conditions) {
    const t = inst.data?.trigger as TriggerDef | undefined;
    if (!t || t.when !== 'enemyProvokes' || t.actionCost !== 'opportunity' || !t.then?.usePower) continue;
    if (t.filter?.subjectId !== mover.id) continue;
    out.push(t);
  }
  return out;
}

/** Does the action provoke from anybody at all (see the module note)? */
export function actionProvokes(ctx: Ctx, mover: Combatant, why: Why, from: Cell): boolean {
  if (why !== 'move') return true;
  return ctx.living().some(e => e.id !== mover.id && e.side !== mover.side && e.kind !== 'object' && !e.stationary
    && threatReason(ctx, e, mover, why, from) === null);
}

/** Can `taker` spend an opportunity action against `mover` now (the taker's half of `opportunityAttackReason`)? */
function canAnswer(ctx: Ctx, taker: Combatant, mover: Combatant): boolean {
  if (taker.status.dead || taker.status.removed || mover.status.dead || mover.status.removed) return false;
  if (taker.id === mover.id || taker.kind === 'object') return false;
  if (ctx.turnId() === taker.id || (taker.companion?.sharedMovement && actsDuringTurn(ctx.s, taker, ctx.turnId()))) return false;
  if (!canTakeOpportunityAction(taker, mover.id, true)) return false;
  if (taker.actions.oaUsedThisTurnAgainst.includes(opportunityAllowanceKey(ctx.s, mover.id))) return false;
  return !!taker.status.alerted;
}

/**
 * The follow-up cards `taker` may answer `mover`'s provocation with (the card must be on its bar and unspent, and the use
 * against `mover` standing in `from` legal — range, sight, line of effect). The taker's own capacity is judged here; the
 * provocation itself is the caller's (`followUpTakers`, or the opportunity attack already offered).
 */
export function provokeFollowUps(ctx: Ctx, taker: Combatant, mover: Combatant, from: Cell = mover.pos): Array<{ powerId: PowerId; label: string }> {
  const grants = grantsAgainst(taker, mover);
  if (!grants.length || !canAnswer(ctx, taker, mover)) return [];
  const out: Array<{ powerId: PowerId; label: string }> = [];
  const stood = mover.pos;
  const moved = from.x !== stood.x || from.y !== stood.y;
  if (moved) mover.pos = { ...stood, x: from.x, y: from.y };
  try {
    for (const t of grants) {
      const card = resolveUsePower(taker, t.then.usePower);
      if (!card || out.some(o => o.powerId === card.id)) continue;
      const inst = taker.powers.find(p => p.def.id === card.id);
      if (inst && (inst.expended || (inst.usesLeft != null && inst.usesLeft <= 0))) continue;
      const check = checkPowerUse(ctx, taker, card, { free: true, targetIds: [mover.id], noProvoke: true, triggeringId: mover.id });
      if (!check.legal) continue;
      out.push({ powerId: card.id, label: card.name });
    }
  } finally {
    if (moved) mover.pos = stood;
  }
  return out;
}

/**
 * The creatures that answer `mover`'s provocation with a follow-up only — those with no opportunity attack of their own
 * here (`opportunityAttackReason` refuses them: out of reach, most often). A creature that does have its opportunity
 * attack is offered the follow-up in that same window (`provokeResponses`).
 */
export function followUpTakers(ctx: Ctx, mover: Combatant, why: Why, from: Cell, exceptIds?: readonly CombatantId[]): Combatant[] {
  const holders = ctx.living().filter(c => c.id !== mover.id && !exceptIds?.includes(c.id) && grantsAgainst(c, mover).length > 0);
  if (!holders.length || !actionProvokes(ctx, mover, why, from)) return [];
  return holders.filter(c => opportunityAttackReason(ctx, c, mover, why, from) !== null && provokeFollowUps(ctx, c, mover, from).length > 0);
}

/** A seat's window for a follow-up-only taker: the opportunity-attack window with only the cards, never the basic attack.
 *  `pending` is the walk a power's move parks behind it (as the opportunity attack's own window carries). */
export function followUpWindow(ctx: Ctx, taker: Combatant, mover: Combatant, why: Why, from: Cell, pending?: Extract<Decision, { kind: 'opportunityAttack' }>['pending'], act?: ProvokeAct): Decision {
  const options = provokeFollowUps(ctx, taker, mover, from);
  const decision: Decision = {
    id: ctx.nextId('dc'), kind: 'opportunityAttack', forId: taker.id, againstId: mover.id, provokedBy: why, ...(act ? { provokedAct: act } : {}), options, responsesOnly: true,
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'take', ...(pending ? { pending } : {}),
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  return decision;
}

/** Say the provocation a follow-up answers (the opportunity attack's own `OAProvoked` names a creature in reach). */
export function sayFollowUpProvoked(ctx: Ctx, taker: Combatant, mover: Combatant, why: Why, act?: ProvokeAct): void {
  const what = why === 'move' ? 'leaves a threatened square' : why === 'act' ? provokeActWords(act) : `makes a${why === 'area' ? 'n area' : ' ranged'} attack`;
  const cards = provokeFollowUps(ctx, taker, mover).map(o => o.label).join(' or ');
  ctx.note(`${mover.name} ${what} — ${taker.name} can answer with ${cards || 'a follow-up'}`, 'info');
}

/**
 * 0.8.351: the trigger the granting card's "you can use the X against the target" binds — the child card's own trigger,
 * pointed at the child (`then.usePower`) and labelled with it. Null (and the line says why) when the child is not on the
 * user's bar or prints a trigger the engine does not take.
 */
export function fromCardTrigger(actor: Combatant, e: Extract<Effect, { kind: 'grantTrigger' }>): { trigger: TriggerDef } | { why: string } {
  const name = (e.fromCard ?? '').trim();
  const card = name ? resolveUsePower(actor, name) : null;
  if (!card) return { why: `${name || 'the follow-up'} is not on ${actor.name}'s sheet — use it by hand` };
  const t = (card as PowerDef).trigger;
  if (!t || t.filter?.onlySubject !== 'target') return { why: `${card.name}'s trigger is not one the delve runs — use it by hand` };
  const { then: _then, ...rest } = t;
  void _then;
  return { trigger: { ...rest, then: { usePower: card.id }, label: card.name, feature: `${card.name}#follow-up` } };
}
