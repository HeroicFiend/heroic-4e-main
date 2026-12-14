/**
 * 0.8.351 (O-REROLL-A) — the granted-trigger model.
 *
 * A granted trigger is a `TriggerDef` an effect hands a creature for a while (`Effect grantTrigger`, carried as a `custom`
 * condition whose `data.trigger` `triggers.ts allTriggers` offers like a feature's). Before this build such a grant had a
 * clock and the trigger's own budget words and nothing else, so "you can reroll ONE attack roll before …" answered every
 * miss until its clock ran out, and "your NEXT attack roll …" was never let go. One shape now says how a grant is spent
 * (`GrantUse` on the effect, `GrantedTriggerState` on the condition):
 *
 *   once      answers until used (`count` times) — the answer spends it (`spendGrant`), a needless answer the roll's
 *             settlement hands back is restored (`handBackGrant`);
 *   standing  answers every matching event until its clock ends — the record grows, nothing is spent;
 *   nextRoll  the NEXT matching attack roll spends it, answered or not (`passNextRollGrants`, called by attack.ts once the
 *             roll's stage one has settled): `spentBy 'miss'` — the next roll that misses as it stands (the one its window
 *             was offered on); `spentBy 'anyRoll'` — the next roll at all (a hit spends it too).
 *
 * A spent grant answers nothing more at once (`grantLive`) and its condition is ended at the next sweep
 * (`sweepSpentGrants`: after the roll's settlement, and before each later trigger pass) with the reason `spent` (used) or
 * `passed` (let go). Everything here is a function of the engine state and the commands, so a replay walks the same
 * record (`GrantedTriggerState.log`) bit for bit; the dice it draws are the reroll's own, in the order shown.
 *
 * Also here: `rerollRiderBonus` — the standing bonuses one card adds to ANOTHER card's reroll (Wild Elf Luck's +1d4 on
 * elven accuracy, Bowstring of Accuracy, Boon of Kukulkan, Fluttering Leaf Style's Nimble Strike line): `Modifier`s with
 * `applies 'reroll'` on the owner, read when the reroll is answered.
 */

import type { Combatant, CombatantId, ConditionInstance, EffectInstanceId, GrantUse, GrantedTriggerState, Modifier, PowerDef, Predicate } from '../types.js';
import type { Ctx } from './ctx.js';
import { endCondition } from './effects.js';

/** The state a fresh grant starts with. */
export function grantStateOf(use: GrantUse, grantedBy: CombatantId | null): GrantedTriggerState {
  return {
    uses: use.uses,
    ...(use.count != null ? { count: use.count } : {}),
    ...(use.uses === 'nextRoll' ? { spentBy: use.spentBy ?? 'miss' } : {}),
    ...(use.uses === 'once' ? { left: Math.max(1, use.count ?? 1) } : {}),
    ...(grantedBy ? { grantedBy } : {}),
    log: [],
  };
}

/** Does this condition's grant still answer? (Every grant without a spend rule does, as before.) */
export function grantLive(inst: ConditionInstance): boolean {
  return !inst.data?.grant?.spent;
}

function grantOn(holder: Combatant | undefined, id: EffectInstanceId): ConditionInstance | undefined {
  return holder?.conditions.find(c => c.id === id && !!c.data?.grant);
}

/** An answer of the holder's grant was made: record it, and spend what the rule says. */
export function spendGrant(ctx: Ctx, holder: Combatant, id: EffectInstanceId, attackId?: string): void {
  const inst = grantOn(holder, id);
  const g = inst?.data?.grant;
  if (!inst || !g) return;
  g.log.push({ how: 'used', round: ctx.s.round, ...(attackId ? { attackId } : {}) });
  if (g.uses === 'once') {
    g.left = Math.max(0, (g.left ?? 1) - 1);
    if (g.left === 0) g.spent = true;
  } else if (g.uses === 'nextRoll') g.spent = true;
}

/** The roll's settlement found the answer needless and handed it back: the grant is as it was before it. */
export function handBackGrant(ctx: Ctx, holderId: CombatantId, id: EffectInstanceId): void {
  const inst = grantOn(ctx.maybe(holderId) ?? undefined, id);
  const g = inst?.data?.grant;
  if (!inst || !g) return;
  const last = g.log[g.log.length - 1];
  if (!last || last.how !== 'used') return;
  g.log.push({ how: 'handedBack', round: ctx.s.round, ...(last.attackId ? { attackId: last.attackId } : {}) });
  if (g.uses === 'once') g.left = (g.left ?? 0) + 1;
  if (g.uses !== 'standing') g.spent = false;
}

/** A next-roll grant the roll reached and the holder did not answer: let go. */
export function passGrant(ctx: Ctx, holder: Combatant, inst: ConditionInstance, attackId?: string): void {
  const g = inst.data?.grant;
  if (!g || g.spent) return;
  g.log.push({ how: 'passed', round: ctx.s.round, ...(attackId ? { attackId } : {}) });
  g.spent = true;
  ctx.note(`${inst.sourceLabel ?? 'grant'}: ${holder.name} let it pass — it was for the next roll`, 'info');
}

/** Every live next-roll grant on the board, with its holder — the candidates `passNextRollGrants` checks. */
export function nextRollGrants(ctx: Ctx): Array<{ holder: Combatant; inst: ConditionInstance }> {
  const out: Array<{ holder: Combatant; inst: ConditionInstance }> = [];
  for (const holder of ctx.living()) for (const inst of holder.conditions) {
    const g = inst.data?.grant;
    if (g && g.uses === 'nextRoll' && !g.spent && inst.data?.trigger) out.push({ holder, inst });
  }
  return out;
}

/** End the conditions of spent grants. `busy` keeps a grant whose last use belongs to an attack still being settled (its
 *  answer may yet be handed back). */
export function sweepSpentGrants(ctx: Ctx, busy?: (attackId: string) => boolean): void {
  for (const holder of ctx.living()) for (const inst of [...holder.conditions]) {
    const g = inst.data?.grant;
    if (!g?.spent) continue;
    const last = g.log[g.log.length - 1];
    if (last?.attackId && busy?.(last.attackId)) continue;
    endCondition(ctx, holder, inst.id, last?.how === 'passed' ? 'passed' : 'spent');
  }
}

/** The standing bonuses the owner's other cards add to THIS reroll: flat `value`s and `dice` of the owner's `reroll`
 *  modifiers whose `rerollBy` names the answering card and `rerolledPower` the rerolled attack's power (each absent =
 *  any), and whose predicate holds as the reroll is made. Typed bonuses of one type do not stack (the highest counts). */
export function rerollRiderBonus(owner: Combatant, rerollLabel: string, rolledPower: PowerDef | null, holds: (p: Predicate) => boolean): { flat: number; dice: string[]; labels: string[] } {
  const name = (s: string): string => s.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
  const card = name(rerollLabel);
  const power = rolledPower ? name(rolledPower.name) : '';
  const byType = new Map<string, Modifier>();
  const out = { flat: 0, dice: [] as string[], labels: [] as string[] };
  for (const m of owner.modifiers) {
    if (m.applies !== 'reroll') continue;
    if (m.rerollBy?.length && !m.rerollBy.some(n => card === n || card.startsWith(`${n}:`) || card.startsWith(`${n} `))) continue;
    if (m.rerolledPower?.length && !m.rerolledPower.some(n => power === n || power.startsWith(`${n} `))) continue;
    if (!holds(m.predicate)) continue;
    if (m.type !== 'untyped' && !m.dice) {
      const had = byType.get(m.type);
      if (had && had.value >= m.value) continue;
      if (had) { out.flat -= had.value; out.labels = out.labels.filter(l => l !== had.source); }
      byType.set(m.type, m);
    }
    out.flat += m.value;
    if (m.dice) out.dice.push(m.dice);
    out.labels.push(m.source);
  }
  return out;
}
