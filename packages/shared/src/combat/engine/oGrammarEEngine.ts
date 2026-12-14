/**
 * 0.8.353 — lane O-GRAMMAR-E (the Nov 6 everything release): the engine halves of the lane's items, in their own module so
 * triggers.ts / attack.ts / effects.ts change by a call each.
 *
 * Item 1 — the row bodies inside granted triggers. A table whose rows answer the TRIGGERING event (`RowAnswer`: total
 * concealment against that attack, a damage bonus on it, half or double damage, a critical hit made a normal hit) is rolled
 * where the trigger answers, before its effects are applied, so the answer can shape the event the way an interrupt's
 * `halveDamage` / `turnHitToMiss` does. The row's other effects (Dark Invocation's "you are weakened until the end of your next
 * turn") apply as any row's.
 */
import type { Combatant, Effect, RowAnswer, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { Cell } from '../types.js';
import { addCondition, applyEffect, endCondition, insideZone, zoneFilterMatches } from './effects.js';
import { footprintCells, keyOf } from '../geometry.js';
import { answerTableOf } from '../oGrammarE.js';
import { fireTriggers } from './triggers.js';

/** What a row answer does to the event, carried on the trigger's outcome (`TriggerOutcome.rowAnswer`) and the attack frame. */
export interface RowAnswerOutcome { double?: true; critToHit?: true; damageBonus?: number }

/**
 * Item 1: roll the answering table of a granted trigger (when it has one). Returns the response's effect list with that table
 * replaced by the rolled row's own effects, and the row's answer — or null when the response has no such table.
 */
export function rollRowAnswers(ctx: Ctx, owner: Combatant, trigger: TriggerDef): { effects: Effect[]; answer: RowAnswer | null } | null {
  const table = answerTableOf(trigger.then.effects);
  if (!table) return null;
  const sides = parseInt(table.die.replace(/^d/i, ''), 10) || 20;
  const v = ctx.die(sides);
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: `1d${sides}`, breakdown: [{ label: table.die, value: v, type: 'dice' }], value: v, label: trigger.label, dice: [v] });
  const row = table.rows.find(r => v >= r.min && v <= r.max) ?? null;
  ctx.note(row ? `${trigger.label} — ${table.die} rolled ${v}: ${row.text}` : `${trigger.label} — ${table.die} rolled ${v}: nothing happens`, 'info');
  const effects = (trigger.then.effects ?? []).flatMap(e => (e === table ? (row?.effects ?? []) : [e]));
  return { effects, answer: row?.answer ?? null };
}

/**
 * Item 1: what the rolled answer does now. Half damage rides the existing `halveDamage`; double damage, a crit made a hit and
 * a damage bonus ride `rowAnswer` (read by the attack's hit stage / the damage packet). Total concealment is the
 * `totallyConcealed` condition on the holder against that attacker alone, scoped to the attack (`data.attackScoped`) and
 * ended when the attack is resolved (`endAttackScoped`) — the turn's end is its backstop.
 */
export function foldRowAnswer(
  ctx: Ctx, owner: Combatant, answer: RowAnswer | null, attackerId: string | null | undefined, attackId: string | null | undefined, label: string,
  out: { halveDamage?: boolean; rowAnswer?: RowAnswerOutcome },
): void {
  if (!answer) return;
  if (answer.halveDamage) out.halveDamage = true;
  const ra: RowAnswerOutcome = {};
  if (answer.doubleDamage) ra.double = true;
  if (answer.critToHit) ra.critToHit = true;
  if (answer.damageBonus) ra.damageBonus = answer.damageBonus;
  if (Object.keys(ra).length) out.rowAnswer = ra;
  if (answer.totalConcealment && attackerId) {
    addCondition(ctx, owner, 'totallyConcealed', 'thisTurn', {
      sourceId: owner.id, sourceLabel: `${label} (against this attack)`,
      data: { vsId: attackerId, ...(attackId ? { attackScoped: attackId } : {}) },
    });
  }
}

/** Item 1: the conditions scoped to one attack end once it is resolved (Dark Invocation's total concealment). */
export function endAttackScoped(ctx: Ctx, attackId: string | null | undefined): void {
  if (!attackId) return;
  for (const c of ctx.living()) {
    for (const inst of [...c.conditions]) if (inst.data?.attackScoped === attackId) endCondition(ctx, c, inst.id, 'effect');
  }
}

/** Item 1: the pre-roll answers a swing keeps once its "when attacked" stage is over (the stage's outcomes are cleared). */
export function keepPreAnswers(frame: { outcomes: Array<{ rowAnswer?: RowAnswerOutcome }>; preDamageBonus?: number }): void {
  const bonus = frame.outcomes.reduce((n, o) => n + (o.rowAnswer?.damageBonus ?? 0), 0);
  if (bonus) frame.preDamageBonus = (frame.preDamageBonus ?? 0) + bonus;
}

/** Item 1 (Fey Invocation 1–2: "you take double damage"): the packet doubled before resistance, as half damage is halved. */
export function doubledPacket(input: { amount: number; components?: Array<{ amount: number; types: string[] }> }): { amount: number; components?: Array<{ amount: number; types: string[] }> } {
  return { amount: input.amount * 2, ...(input.components ? { components: input.components.map(c => ({ ...c, amount: c.amount * 2 })) } : {}) };
}

// ── Item 3: a creature's own step out of a zone ────────────────────────────────────────────────────────────────────

/**
 * Item 3: the zones a walking creature's step from `from` to `to` leaves (inside before, outside after), and what each does —
 * Shadow Mire's roll (`leaveHold`: at `min` or higher the step is refused, the move ends and the zone holds the creature for
 * the rest of its turn) and the "any creature that leaves the zone takes …" tables (`onLeave`). Returns 'held' when the step
 * must not be taken. Only the creature's own walk calls this; forced movement and teleports out of a zone are not hooked.
 */
export function leaveZoneStep(ctx: Ctx, mover: Combatant, from: Cell, to: Cell): 'held' | null {
  const before = new Set(footprintCells(from, mover.sizeCells).map(keyOf));
  const after = new Set(footprintCells(to, mover.sizeCells).map(keyOf));
  for (const z of ctx.s.zones) {
    const tables = [z.effects, ...(z.sides ?? [])].filter(t => t.leaveHold || t.onLeave?.length);
    if (!tables.length) continue;
    if (!insideZone(z, before, mover) || insideZone(z, after, mover)) continue;
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    for (const t of tables) {
      if (t.leaveHold && zoneFilterMatches(t, owner, mover)) {
        if (mover.conditions.some(c => c.data?.heldInZone === z.id)) {
          ctx.note(`${mover.name} cannot leave ${z.label} this turn`, 'info');
          return 'held';
        }
        const v = ctx.die(t.leaveHold.die);
        ctx.emit({ type: 'RollMade', kind: 'other', combatantId: mover.id, expr: `1d${t.leaveHold.die}`, breakdown: [{ label: `d${t.leaveHold.die}`, value: v, type: 'dice' }], value: v, label: `${z.label}: ${mover.name} tries to leave`, dice: [v] });
        if (v >= t.leaveHold.min) {
          addCondition(ctx, mover, 'custom', 'thisTurn', { sourceId: owner.id, sourceLabel: `${z.label} (held)`, data: { heldInZone: z.id, text: `held in ${z.label} this turn` } });
          ctx.note(`${z.label} — ${mover.name} rolled ${v}: it cannot leave the zone this turn, and its movement ends`, 'info');
          return 'held';
        }
        ctx.note(`${z.label} — ${mover.name} rolled ${v}: it leaves the zone`, 'info');
      }
      if (t.onLeave?.length && zoneFilterMatches(t, owner, mover, 'onLeave')) {
        for (const e of t.onLeave) applyEffect(ctx, e, { actorId: owner.id, targetId: mover.id, label: z.label, where: 'zone', attackKind: null });
      }
    }
  }
  return null;
}

/** Item 3 (Shade Twin: "Whenever the target takes damage from this effect, roll a d20. On a 10 or higher, the effect ends."): the
 *  die rolled after the echo landed; at `min` or higher every effect of the card the actor carries ends (the grant, the marker). */
export function echoEndRoll(ctx: Ctx, actor: Combatant, roll: { die: number; min: number }, label: string): void {
  const v = ctx.die(roll.die);
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: actor.id, expr: `1d${roll.die}`, breakdown: [{ label: `d${roll.die}`, value: v, type: 'dice' }], value: v, label: `${label}: does the effect end?`, dice: [v] });
  if (v < roll.min) { ctx.note(`${label} — d${roll.die} rolled ${v}: the effect goes on`, 'info'); return; }
  ctx.note(`${label} — d${roll.die} rolled ${v}: the effect ends`, 'info');
  for (const inst of [...actor.conditions]) {
    if (inst.data?.trigger?.label === label || (inst.sourceLabel ?? '').startsWith(label)) endCondition(ctx, actor, inst.id, 'effect');
  }
}

// ── Item 7: the qualifiers of "must be active" windows ───────────────────────────────────────────────────────────────

type WindowMarker = Combatant['conditions'][number];

/** Item 7: the open window markers on `user` that a use of `power` answers — the markers whose parent the child's requirement
 *  names (`self.powerActive`). */
function windowMarkersFor(user: Combatant, power: { requires?: unknown }): WindowMarker[] {
  const parents = new Set<string>();
  const walk = (p: unknown): void => {
    if (!p || typeof p !== 'object') return;
    const q = p as { kind?: string; power?: string; all?: unknown[]; any?: unknown[]; p?: unknown };
    if (q.kind === 'self.powerActive' && q.power) parents.add(q.power.trim().toLowerCase());
    for (const x of [...(q.all ?? []), ...(q.any ?? [])]) walk(x);
    if (q.p) walk(q.p);
  };
  walk(power.requires);
  if (!parents.size) return [];
  return user.conditions.filter(x => x.kind === 'custom' && !!x.data?.powerWindow && parents.has((x.sourceLabel ?? '').trim().toLowerCase()));
}

/** Item 7: a use of a window's child is recorded on the window (the round and the turn it was made in). */
export function noteWindowUse(ctx: Ctx, user: Combatant, power: { requires?: unknown }): void {
  for (const m of windowMarkersFor(user, power)) {
    const w = m.data!.powerWindow!;
    const who = ctx.turnId();
    w.uses = [...(w.uses ?? []), { round: ctx.s.round, turn: who ? `${ctx.s.round}:${who}` : null }];
  }
}


// ── Item 8: Sanctified Touch — a saving throw another granted ───────────────────────────────────────────────────────

/** Item 8: the `grantedSave` event — `saver` made a saving throw `granter` granted (a power's save, First Aid's grant-a-save). */
export function fireGrantedSave(ctx: Ctx, saver: Combatant, granter: Combatant, label: string): void {
  if (saver.status.dead || saver.status.removed) return;
  fireTriggers(ctx, { when: 'grantedSave', subjectId: saver.id, otherId: granter.id, effectSourceId: granter.id, effectLabel: label, phase: 'reaction' });
}
