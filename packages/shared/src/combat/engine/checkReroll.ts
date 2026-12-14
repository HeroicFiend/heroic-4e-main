/**
 * 0.8.351 (lane O-REROLL-B) — rerolls of a SKILL CHECK and of INITIATIVE.
 *
 * Skill checks. Every check the engine rolls goes through one path (`effects.ts skillRoll`: Hide, a feint's Bluff, an
 * escape, Stabilize and First Aid, a lock, a door, a trap, a power's printed check, the SkillCheck command). When the
 * caller knows the DC and the check FAILS, the roller's and its allies' answers are fired (`skillCheckFailed`, subject =
 * the roller, `skill` = the skill) — "You make an Arcana check and dislike the result. Effect: Reroll the Arcana check,
 * keeping the better of the two results" (Arcane Insight), "An ally fails a Bluff, a Diplomacy, or an Intimidate check.
 * Effect: The target rerolls the skill check and uses either result" (Empathic Read), Fated Action's "any single d20 roll
 * you make this turn". The answer (`Effect rerollCheck`) rolls the d20 again: 'second' keeps the new die, 'higher' the
 * better, with its bonus on the new roll. One reroll per check.
 *
 *   - Only a FAILED check with a known DC is answered: "dislike the result" of a check that already succeeded changes
 *     nothing the delve models, and a check without a DC (a jump's distance) has no failure to answer.
 *   - The answer is made at once, by the brain's rule, for every owner — a seat is not asked: a check is rolled inside a
 *     command (Hide, an escape) that cannot wait for a window. The rule: an answer is made only when its best die could
 *     reach the DC (20 + the check's bonus + the reroll's bonus); a reroll of a failed check can only help.
 *
 * Initiative. `Effect rerollInitiative` ("Each target can reroll his or her initiative but must use the second result" —
 * Spur to Action; "one ally within 5 squares of you can reroll his or her initiative" — Primal Instinct) is made while the
 * fight has not begun its first turn (the `startOfEncounter` answers, fired after initiative is rolled); the order is sorted
 * again. The rule, for every owner: 'higher' always; 'second' only on a die under 10. A pick of "one ally" takes the ally
 * whose die came in lowest. After the first turn has begun there is no initiative roll to answer (said in the log).
 *
 * Dice come from the one rng stream in the order shown; a replay draws the same.
 */
import type { Combatant, Command, Effect } from '../types.js';
import type { Ctx } from './ctx.js';
import { fireTriggers } from './triggers.js';
import { parkFailedCheck } from './checkWindow.js';
import { addCondition } from './effects.js';

export type CheckRerollSpec = Extract<Effect, { kind: 'rerollCheck' }>;

/**
 * A skill check that failed against `dc`: fire the answers, and roll again if one was made. Returns the check as it now
 * stands (the new die when rerolled).
 *
 * 0.8.353 (O-REROLL-D): a check a COMMAND rolled (`resume` = that command) asks a seat instead of answering for it — the
 * failed-check window (`checkWindow.ts`); `paused` is returned while it waits, and the command's rest runs when it is
 * answered. A check rolled inside anything else (a power's printed check, a fall) is answered by the rule, as before.
 */
export function answerFailedCheck(ctx: Ctx, c: Combatant, skill: string, natural: number, bonus: number, dc: number, purpose?: string, resume?: Command): { natural: number; total: number; rerolled: boolean; paused?: boolean } {
  const total = natural + bonus;
  if (total >= dc || natural === 20) return { natural, total, rerolled: false };
  const windowed = !!resume && !ctx.s.suspended;
  const outs = fireTriggers(ctx, { when: 'skillCheckFailed', subjectId: c.id, otherId: null, phase: 'reaction', skill, checkRoll: { bonus, dc, natural, ...(purpose ? { purpose } : {}) }, ...(windowed ? { pausable: true } : { brainAnswers: true }) });
  if (windowed && parkFailedCheck(ctx, outs, { actorId: c.id, command: resume!, skill, ...(purpose ? { purpose } : {}), natural, bonus, dc })) return { natural, total, rerolled: false, paused: true };
  const answer = outs.find(o => o.result === 'fired' && o.rerollCheck);
  if (!answer?.rerollCheck) return { natural, total, rerolled: false };
  return rerollFailedCheck(ctx, c, skill, natural, bonus, dc, purpose, answer.rerollCheck, answer.trigger.label);
}

/** The failed check's d20 rolled again for `label`'s answer: 'second' keeps the new die, 'higher' the better; the answer's
 *  bonus rides the new die. (0.8.353 O-REROLL-D: shared by the inline answer and the seat's window.) */
export function rerollFailedCheck(ctx: Ctx, c: Combatant, skill: string, natural: number, bonus: number, dc: number, purpose: string | undefined, spec: { keep: 'second' | 'higher'; bonus?: number; rolls?: number; dazedOnDoubles?: boolean }, label: string): { natural: number; total: number; rerolled: boolean } {
  // 0.8.353 (O-REROLL-D — Profound Flashback: "Reroll three d20s for the triggering roll, and use any result"): N dice, the
  // best kept; two showing the same number daze the roller until the end of its next turn.
  const drawn = Array.from({ length: Math.max(1, spec.rolls ?? 1) }, () => ctx.die(20));
  const second = Math.max(...drawn);
  if (spec.dazedOnDoubles && new Set(drawn).size < drawn.length) {
    addCondition(ctx, c, 'dazed', 'eont', { sourceId: c.id, sourceLabel: label });
    ctx.note(`${label}: two of the dice show the same number (${drawn.join(', ')}) — ${c.name} is dazed until the end of its next turn`, 'warn');
  }
  const kept = spec.keep === 'higher' ? Math.max(natural, second) : second;
  // 0.8.353 (O-REROLL-C — Boon of Kukulkan): a standing "+N to the reroll" of a skill check rides the new die too.
  const rider = checkRerollRiders(c);
  const add = (spec.bonus ?? 0) + rider.value;
  if (rider.value) ctx.note(`${rider.sources.join(', ')}: +${rider.value} to the reroll`, 'info');
  const newTotal = kept + bonus + (kept === second ? add : 0);
  ctx.emit({ type: 'RollMade', kind: 'skill', combatantId: c.id, expr: `1d20${bonus + add >= 0 ? '+' : ''}${bonus + add}`, breakdown: [{ label: 'd20 (reroll)', value: second, type: 'dice' }, { label: skill, value: bonus, type: 'flat' }, ...(add ? [{ label, value: add, type: 'power' as const }] : [])], natural: second, value: second + bonus + add, label: `${skill}${purpose ? ` (${purpose})` : ''} — reroll: ${label}`, dice: drawn });
  ctx.note(`${label}: ${c.name}'s ${skill} check rerolled ${natural} → ${second}${spec.keep === 'higher' ? ` (keeps ${kept})` : ''} — ${newTotal} vs DC ${dc}`, 'info');
  return { natural: kept, total: newTotal, rerolled: true };
}

/** 0.8.353 (O-REROLL-C): the owner's standing bonuses to a check's reroll (`Modifier.rerollChecks`) — one per bonus type
 *  (typed bonuses do not stack), untyped ones added. */
export function checkRerollRiders(c: Combatant): { value: number; sources: string[] } {
  const best = new Map<string, { value: number; source: string }>();
  let untyped = 0;
  const sources: string[] = [];
  for (const m of c.modifiers) {
    if (m.applies !== 'reroll' || !m.rerollChecks || m.predicate.kind !== 'always') continue;
    if (!m.type || m.type === 'untyped') { untyped += m.value; sources.push(m.source); continue; }
    const had = best.get(m.type);
    if (!had || m.value > had.value) best.set(m.type, { value: m.value, source: m.source });
  }
  for (const b of best.values()) sources.push(b.source);
  return { value: untyped + [...best.values()].reduce((n, b) => n + b.value, 0), sources };
}

/** Can an answer to this failed check change it (its best die reaches the DC)? */
export function checkRerollCanPass(spec: CheckRerollSpec, roll: { bonus: number; dc: number }): boolean {
  return 20 + roll.bonus + (spec.bonus ?? 0) >= roll.dc;
}

/** The brain's rule for an initiative reroll: 'higher' always; 'second' only on a die under 10. */
export function takesInitiativeReroll(keep: 'second' | 'higher', natural: number): boolean {
  return keep === 'higher' || natural < 10;
}
