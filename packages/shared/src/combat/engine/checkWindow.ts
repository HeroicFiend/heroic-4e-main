/**
 * 0.8.353 (lane O-REROLL-D) — the failed-check WINDOW: a seat answers the rerolls of its own (or an ally's) failed skill
 * check, through the same `reaction` windows the attack-roll and saving-throw rerolls use.
 *
 * Until now (0.8.351, O-REROLL-B) every check reroll was made by the brain's rule for every owner — a check is rolled
 * inside a command (a lock, a trap, Hide, an escape) that could not wait for an answer. A card whose reroll has a price
 * (an encounter power spent, "doing so expends fade away", "end this effect … to reroll") cannot be taken for a player
 * that way. Now a check a COMMAND rolls is parked like a failed end-of-turn save (`SuspendedCommand 'save'`, 0.8.330):
 *
 *   - `answerFailedCheck` (checkReroll.ts) is given the command that rolled the check. It fires the answers with the
 *     window allowed (`pausable`): an automatic owner (a brain, an `auto` card) answers inline as before; a seat's card
 *     opens its window (`reaction`, the check on it as `checkRoll` for the banner);
 *   - with a window open and no inline answer, the command parks (`SuspendedCommand 'check'`, `parkFailedCheck`) — the
 *     command returns there; an inline answer that rerolled settles the check at once and the windows are withdrawn (one
 *     reroll per check, the rule since 0.8.351);
 *   - the seat's answer (`resolveReactionDecision` → `noteCheckAnswer`) is kept on the parked check — the first reroll
 *     stands; a second answer is handed back (`refundAnsweredResponse`);
 *   - when the last window is answered or lapses (`resumeIfSuspended` → `resumeCheck`), the check is rolled again if an
 *     answer was made, and the command's rest runs with the check as it then stands (`settle`, commands.ts
 *     `settleCheckCommand`).
 *
 * What still answers by the rule: a check rolled anywhere else — a power's printed check, a fall's Acrobatics, a card's
 * "make a Stealth check to become hidden" — and a check rolled while another window is already open (nothing can park
 * twice). A replay walks the same record: the windows are decisions, the answers commands, the dice the one rng stream.
 */
import type { CheckRollShown, Combatant, Command, Decision, DecisionId, Effect, SuspendedCommand, TriggerDef, WindowRollAnswer } from '../types.js';
import type { Ctx } from './ctx.js';
import type { TriggerOutcome, TriggerPayload } from './triggers.js';
import { refundAnsweredResponse } from './triggers.js';
import { rerollFailedCheck } from './checkReroll.js';
import { trainedIn } from './falling.js';
import { distanceBetween } from '../geometry.js';

type CheckSus = Extract<SuspendedCommand, { kind: 'check' }>;
type WindowDecision = Extract<Decision, { kind: 'reaction' | 'attackRoll' | 'attackHit' }>;

/** The check as a seat's window shows it (`WindowDecisionBase.checkRoll`); null when the event is not a failed check. */
export function checkRollShown(p: TriggerPayload): CheckRollShown | null {
  if (p.when !== 'skillCheckFailed' || !p.checkRoll || p.checkRoll.natural == null || !p.skill) return null;
  const { natural, bonus, dc, purpose } = p.checkRoll;
  return { skill: p.skill, natural, total: natural + bonus, dc, ...(purpose ? { purpose } : {}) };
}

/** What a card does to a failed check (the window button's words): a reroll, with its own bonus. */
export function checkAnswerOf(t: TriggerDef): WindowRollAnswer | null {
  for (const e of t.then.effects ?? []) {
    if (e.kind === 'rerollCheck') return { reroll: true, ...(e.bonus ? { add: e.bonus } : {}) };
    if (e.kind === 'rollTwice') return { reroll: true };
  }
  return null;
}

/**
 * After the failed check's answers were fired with the window allowed: park the command when a seat's window is open and
 * nothing inline rerolled the check. True = parked (the command returns and resumes in `resumeCheck`). With an inline
 * reroll the open windows are withdrawn — the check has had its one reroll.
 */
export function parkFailedCheck(ctx: Ctx, outs: TriggerOutcome[], check: Omit<CheckSus, 'kind' | 'decisionId' | 'decisionIds'>): boolean {
  const pending = [...new Set(outs.filter(o => o.result === 'pending' && o.decisionId).map(o => o.decisionId!))];
  if (!pending.length) return false;
  if (outs.some(o => o.result === 'fired' && o.rerollCheck)) {
    for (const id of pending) withdrawWindow(ctx, id);
    return false;
  }
  ctx.s.suspended = { kind: 'check', decisionId: pending[0], decisionIds: pending, ...check };
  return true;
}

function withdrawWindow(ctx: Ctx, id: DecisionId): void {
  const d = ctx.s.pendingDecisions.find(x => x.id === id);
  if (!d) return;
  ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== id);
  ctx.emit({ type: 'DecisionResolved', decisionId: id, kind: d.kind, choice: 'decline' });
}

/** A seat answered a failed-check window: the first reroll stands on the parked check; another answer is handed back. */
export function noteCheckAnswer(ctx: Ctx, decision: WindowDecision, outcome: TriggerOutcome, owner: Combatant, label: string): void {
  const sus = ctx.s.suspended;
  if (sus?.kind !== 'check' || !sus.decisionIds.includes(decision.id) || !outcome.rerollCheck) return;
  if (!sus.reroll) { sus.reroll = { ...outcome.rerollCheck, by: label }; return; }
  if (outcome.refund) {
    refundAnsweredResponse(ctx, owner, outcome.refund);
    ctx.note(`${label}: not needed — ${sus.reroll.by} already rerolls this check`, 'info');
  }
}

/** Every window the parked check opened is answered: roll it again if an answer was made, then the command's rest. */
export function resumeCheck(ctx: Ctx, sus: CheckSus, settle: (ctx: Ctx, cmd: Command, natural: number, total: number, dc: number) => void): void {
  ctx.s.suspended = null;
  const c = ctx.maybe(sus.actorId);
  let natural = sus.natural;
  let total = sus.natural + sus.bonus;
  if (c && sus.reroll) {
    const r = rerollFailedCheck(ctx, c, sus.skill, sus.natural, sus.bonus, sus.dc, sus.purpose, sus.reroll, sus.reroll.by);
    natural = r.natural;
    total = r.total;
  }
  if (!c || c.status.dead || c.status.removed) return;
  settle(ctx, sus.command, natural, total, sus.dc);
}

// ── The heads and answers of the check rerolls (0.8.353, O-REROLL-D) ─────────────────────────────────────────────────

/** The check filters: the owner trained in the check's skill, the check's purpose, the die's ceiling. True = passes. */
export function checkFilterOk(ctx: Ctx, owner: Combatant, f: NonNullable<TriggerDef['filter']>, p: TriggerPayload): boolean {
  if (f.skillTrainedByOwner && !(p.skill && trainedIn(owner, p.skill))) return false;
  if (f.checkPurpose?.length) {
    const purpose = (p.checkRoll?.purpose ?? '').toLowerCase();
    if (!f.checkPurpose.some(w => purpose === w || purpose.startsWith(`${w}:`) || purpose.startsWith(`${w} `))) return false;
  }
  if (f.allyWithFeature && alliesWithFeature(ctx, owner, f.allyWithFeature.feature, f.allyWithFeature.within) === 0) return false;
  if (f.naturalAtMost != null) {
    const natural = p.checkRoll?.natural ?? p.saveRoll?.natural ?? p.window?.natural ?? p.rollNatural ?? null;
    if (natural == null || natural > f.naturalAtMost) return false;
  }
  return true;
}

const nameOf = (d: { name: string }): string => d.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();

/** A trigger that expends another power answers only while one of those powers is unexpended. */
export function expendsReady(owner: Combatant, t: TriggerDef): boolean {
  if (!t.expends?.length) return true;
  return owner.powers.some(x => !x.expended && t.expends!.includes(nameOf(x.def)));
}

/** The answer was made: the power it costs is expended. */
export function spendExpends(ctx: Ctx, owner: Combatant, t: TriggerDef): void {
  if (!t.expends?.length) return;
  const inst = owner.powers.find(x => !x.expended && t.expends!.includes(nameOf(x.def)));
  if (!inst) return;
  inst.expended = true;
  ctx.emit({ type: 'PowerExpended', combatantId: owner.id, powerId: inst.def.id, powerName: inst.def.name });
  ctx.note(`${owner.name} expends ${inst.def.name} (${t.label})`, 'info');
}

/** What a `rerollCheck` answer does, as it is made: its bonus (Silent Shadows' +1 per ally carrying the feat, capped). */
export function checkRerollOutcome(ctx: Ctx, owner: Combatant, e: Extract<Effect, { kind: 'rerollCheck' }>): NonNullable<TriggerOutcome['rerollCheck']> {
  let bonus = e.bonus ?? 0;
  if (e.bonusPerAlly) {
    const { feature, within, max } = e.bonusPerAlly;
    const n = ctx.living().filter(a => a.id !== owner.id && a.side === owner.side && a.kind !== 'object' && (a.passives.features ?? []).includes(feature) && distanceBetween(a, owner) <= within).length;
    bonus += Math.min(max, n);
  }
  return { keep: e.keep, ...(bonus ? { bonus } : {}), ...(e.rolls && e.rolls > 1 ? { rolls: e.rolls } : {}), ...(e.dazedOnDoubles ? { dazedOnDoubles: true } : {}) };
}

/** Silent Shadows' head: "you are within 5 squares of an ally that also has this feat". */
export function alliesWithFeature(ctx: Ctx, owner: Combatant, feature: string, within: number): number {
  return ctx.living().filter(a => a.id !== owner.id && a.side === owner.side && (a.passives.features ?? []).includes(feature) && distanceBetween(a, owner) <= within).length;
}
