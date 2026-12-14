/**
 * 0.8.353 (lane O-REROLL-D) — what a card does to ANOTHER card's attack reroll, or to its own reroll's dice, at the two
 * moments the roll reveal settles a reroll (`attack.ts`): the roller's own reroll at stage one, and the defender's FORCED
 * reroll at the hit stage.
 *
 *   own reroll (stage one)
 *     - Profound Flashback: "Reroll three d20s for the triggering roll, and use any result. If you roll the same number on
 *       any two dice, after you complete the action related to the triggering roll, you are dazed until the end of your
 *       next turn." — `rerollAttack.rolls` dice, the best kept; the daze waits for the attack to resolve
 *       (`pendingAfterAttack`);
 *     - Darren Gambler: "If the second result is less than the first, you grant combat advantage to all attackers until the
 *       end of your next turn." (its +2 is a `reroll` modifier, `grantedTriggers.rerollRiderBonus`) — the totals compared,
 *       the +2 counted on the second;
 *     - Imminent Luck: "Trigger: You use a power that gives you a reroll, and the reroll is lower than the original roll.
 *       Effect: You don't expend the use of the power that gave you the reroll." — the reroll card's use is handed back and
 *       Imminent Luck is spent (by the rule: a channel divinity for a card that would otherwise stay spent);
 *   forced reroll (hit stage)
 *     - Destiny Claimed: "You cannot be forced to reroll any roll." — the attacker's forced rerolls are refused (keeping the
 *       hit is the holder's call, and never worse for the hit than "two rolls, take the higher");
 *     - Triggered Chaos: "If the enemy's reroll is an even number, you can slide the enemy 1 square after the attack. If the
 *       enemy's reroll is an odd number, you can shift 1 square after the attack." — offered after the attack;
 *     - Plague of Chance: "When you use second chance and the rerolled attack roll misses, the attacker takes fire and
 *       necrotic damage equal to your level and cannot see you until the end of your next turn." — after the attack (the
 *       user invisible to that creature).
 * The card a rider names is found by its label ("second chance", "elven accuracy"). Every step is a function of the state
 * and the dice already drawn, so a replay walks it bit for bit.
 */
import type { Combatant, CombatantId, Effect, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { FrameOutcome } from './attack.js';
import { attackRerollDiceOf } from '../rerollCheckText.js';
import { addCondition } from './effects.js';
import { fireTriggers, handBackRollAnswer } from './triggers.js';

const named = (label: string, name: string): boolean => new RegExp(`^${name}\\b`, 'i').test(label.trim());

/** The trigger an answer came from, by its owner and label (a power's, a feature's, a grant's). */
function triggerOf(owner: Combatant | undefined, label: string): TriggerDef | null {
  if (!owner) return null;
  for (const p of owner.powers) if (p.def.trigger?.label === label) return p.def.trigger;
  for (const t of owner.passives.triggers) if (t.label === label) return t;
  for (const c of owner.conditions) { const t = c.data?.trigger as TriggerDef | undefined; if (t?.label === label) return t; }
  return null;
}

/** How many d20s the stage-one reroll rolls for this answer (1 = the usual). */
export function ownRerollDice(ctx: Ctx, reroller: Pick<FrameOutcome, 'ownerId' | 'label'>): { rolls: number; dazedOnDoubles: boolean } {
  return attackRerollDiceOf(triggerOf(ctx.maybe(reroller.ownerId) ?? undefined, reroller.label)) ?? { rolls: 1, dazedOnDoubles: false };
}

/** After the roller's own reroll has replaced the die (stage one). */
export function afterOwnReroll(ctx: Ctx, a: { actor: Combatant; reroller: Pick<FrameOutcome, 'ownerId' | 'label' | 'refund'>; attackId: string | null; drawn: number[]; dazedOnDoubles: boolean;
  before: { natural: number; total: number }; after: { natural: number; total: number } }): void {
  const owner = ctx.maybe(a.reroller.ownerId);
  // Profound Flashback: two of the dice alike — dazed once the attack has resolved.
  if (owner && a.dazedOnDoubles && new Set(a.drawn).size < a.drawn.length) {
    ctx.note(`${a.reroller.label}: two of the dice show the same number (${a.drawn.join(', ')}) — ${owner.name} is dazed after this attack, until the end of its next turn`, 'warn');
    if (a.attackId) (ctx.s.pendingAfterAttack ??= []).push({ attackId: a.attackId, ownerId: owner.id, targetId: owner.id, triggeringId: a.actor.id, label: `${a.reroller.label}: dazed`, effects: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' } as Effect] });
    else addCondition(ctx, owner, 'dazed', 'eont', { sourceId: owner.id, sourceLabel: a.reroller.label });
  }
  // Darren Gambler: the roller's own reroll came in lower.
  if (owner && owner.id === a.actor.id && (owner.passives.features ?? []).includes('darrenGambler') && a.after.total < a.before.total) {
    addCondition(ctx, owner, 'grantingAdvantage', 'eont', { sourceId: owner.id, sourceLabel: 'Darren Gambler' });
    ctx.note(`Darren Gambler: ${owner.name}'s reroll came in lower (${a.after.total} < ${a.before.total}) — it grants combat advantage to all attackers until the end of its next turn`, 'warn');
  }
  // Imminent Luck: the reroll's own die came in lower — the cards that answer `rerollLower` ("You don't expend the use of the
  // power that gave you the reroll") hand the reroll card's use back. Made by the rule (no window: the roll has settled).
  if (owner && a.after.natural < a.before.natural && a.reroller.refund?.expendedPowerId) {
    const outs = fireTriggers(ctx, { when: 'rerollLower', subjectId: owner.id, otherId: null, phase: 'reaction', brainAnswers: true, rerolledBy: { ownerId: owner.id, label: a.reroller.label } });
    const kept = outs.find(o => o.result === 'fired' && o.keepRerollUse);
    if (kept) handBackRollAnswer(ctx, owner.id, a.reroller.refund, `${kept.trigger.label}: the reroll came in lower (${a.after.natural} < ${a.before.natural})`);
  }
}

/** Destiny Claimed: the attacker refuses every forced reroll of its roll. True = refused (said in the log). */
export function refusesForcedReroll(ctx: Ctx, attacker: Combatant, outcomes: ReadonlyArray<Pick<FrameOutcome, 'rerollAttack' | 'label'>>): boolean {
  if (!(attacker.passives.features ?? []).includes('destinyClaimed')) return false;
  const forced = outcomes.filter(o => o.rerollAttack).map(o => o.label);
  if (!forced.length) return false;
  ctx.note(`Destiny Claimed: ${attacker.name} cannot be forced to reroll (${forced.join(', ')}) — the roll stands`, 'info');
  return true;
}

/** After a defender's forced reroll has been judged (hit stage): Triggered Chaos and Plague of Chance, after the attack. */
export function afterForcedReroll(ctx: Ctx, a: { attacker: Combatant; outcomes: ReadonlyArray<Pick<FrameOutcome, 'rerollAttack' | 'label' | 'ownerId'>>; natural: number; missed: boolean; attackId: string | null }): void {
  if (!a.attackId) return;
  for (const o of a.outcomes) {
    if (!o.rerollAttack || !named(o.label, 'second chance')) continue;
    const owner = ctx.maybe(o.ownerId);
    if (!owner || owner.side === a.attacker.side) continue;
    const feats = owner.passives.features ?? [];
    const queue = (ctx.s.pendingAfterAttack ??= []);
    if (feats.includes('triggeredChaos')) {
      const even = a.natural % 2 === 0;
      queue.push(even
        ? { attackId: a.attackId, ownerId: owner.id, targetId: a.attacker.id, triggeringId: a.attacker.id, label: 'Triggered Chaos: slide the enemy 1 square', text: `slide ${a.attacker.name} 1 square (the reroll was ${a.natural}, even)`, optional: true, effects: [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' } as Effect] }
        : { attackId: a.attackId, ownerId: owner.id, targetId: owner.id, triggeringId: a.attacker.id, label: 'Triggered Chaos: shift 1 square', text: `shift 1 square (the reroll was ${a.natural}, odd)`, optional: true, effects: [{ kind: 'shift', squares: 1, optional: true, who: 'self' } as Effect] });
    }
    if (feats.includes('plagueOfChance') && a.missed) {
      queue.push({ attackId: a.attackId, ownerId: owner.id, targetId: a.attacker.id, triggeringId: a.attacker.id, label: 'Plague of Chance', effects: [
        { kind: 'damage', damage: { dice: String(owner.level), type: ['fire', 'necrotic'], auto: true }, who: 'target' } as Effect,
        { kind: 'condition', condition: 'invisible', duration: 'eont', data: { vsWho: 'target' }, who: 'self' } as Effect,
      ] });
    }
  }
}

export type { CombatantId };
