/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "'remove one tentacle' is the engine's pick (the last); the added tentacle's
 * square is the engine's pick"; the common brief's rule: a choice a power hands its user is the seat's). Tentacles of
 * Cryonax, Sustain Minor: "Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle to an unoccupied square within
 * 10 squares of you."
 *
 * A seat (a player's hero, player reactions not automatic) is asked through a `chooseEffect` window: which tentacle goes
 * (each one named with its square), or which square the new one stands in (the open squares within range, nearest an
 * enemy first, at most `ADD_CHOICES` of them). The window's default (a timeout, an automatic seat, the brain) is the
 * engine's old pick — the last tentacle; the square nearest an enemy — so a seat that does not answer gets what the engine
 * did before. Anyone else gets the engine's pick at once.
 */
import type { Cell, Combatant, Conjuration, Decision, Effect, PendingEffect } from '../types.js';
import type { Ctx } from './ctx.js';
import { endConjuration } from './effects.js';
import { addConjurationAt } from './conjurationBehaviours.js';
import { footprintDistance, parseKey } from '../geometry.js';

/** At most this many squares are offered for the added one. */
export const ADD_CHOICES = 8;

function asksSeat(ctx: Ctx, owner: Combatant): boolean {
  return (owner.controller.startsWith('player:') || owner.controller === 'host') && !ctx.s.options.autoPlayerReactions;
}

function open(ctx: Ctx, owner: Combatant, cj: Conjuration, reason: string, options: Array<{ label: string; then: Effect[] }>): void {
  const choose: Effect = { kind: 'choose', who: 'self', then: [], options };
  const pending: PendingEffect = { effect: choose, actorId: owner.id, targetId: owner.id, powerId: cj.sourcePowerId ?? '', powerName: cj.label, label: cj.label, where: 'effect', pausable: true };
  const decision: Decision = {
    id: ctx.nextId('dc'), kind: 'chooseEffect', forId: owner.id, reason,
    options: options.map((o, i) => ({ key: String(i), label: o.label })),
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
}

/** "On a 1, remove one tentacle": ask the seat which (the last first — the engine's old pick). True when asked. */
export function askRemoveOne(ctx: Ctx, owner: Combatant, cj: Conjuration, group: Conjuration[], rolled: number): boolean {
  if (!asksSeat(ctx, owner) || group.length < 2) return false;
  const enemies = ctx.living().filter(c => c.side !== owner.side && c.kind !== 'object');
  const near = (x: Conjuration): string => {
    if (!x.cells.length || !enemies.length) return '';
    const cell = parseKey(x.cells[0]);
    const e = [...enemies].sort((a, b) => footprintDistance(a.pos, a.sizeCells, cell, 1) - footprintDistance(b.pos, b.sizeCells, cell, 1))[0];
    const d = footprintDistance(e.pos, e.sizeCells, cell, 1);
    return d <= 1 ? `, beside ${e.name}` : `, ${d} squares from ${e.name}`;
  };
  const ordered = [...group].reverse();
  open(ctx, owner, cj, `${cj.label.replace(/\s+\d+$/, '')}: rolled ${rolled} — which one is removed?`,
    ordered.map(x => ({ label: `Remove ${x.label} (${x.cells[0] ?? '?'}${near(x)})`, then: [{ kind: 'conjurationGroupPick', op: 'remove', conjurationId: x.id }] })));
  return true;
}

/** "On a 6, add one tentacle to an unoccupied square within 10 squares of you": ask the seat where (nearest an enemy first —
 *  the engine's old pick). True when asked. */
export function askAddOne(ctx: Ctx, owner: Combatant, like: Conjuration, squares: Cell[], rolled?: number): boolean {
  if (!asksSeat(ctx, owner) || squares.length < 2) return false;
  const enemies = ctx.living().filter(c => c.side !== owner.side && c.kind !== 'object');
  const words = (s: Cell): string => {
    if (!enemies.length) return '';
    const e = [...enemies].sort((a, b) => footprintDistance(a.pos, a.sizeCells, s, 1) - footprintDistance(b.pos, b.sizeCells, s, 1))[0];
    const d = footprintDistance(e.pos, e.sizeCells, s, 1);
    return d <= 1 ? ` — beside ${e.name}` : ` — ${d} squares from ${e.name}`;
  };
  const base = like.label.replace(/\s+\d+$/, '');
  open(ctx, owner, like, `${base}: rolled ${rolled ?? 'high'} — where does the new one stand?`,
    squares.slice(0, ADD_CHOICES).map(s => ({ label: `Square ${s.x},${s.y}${words(s)}`, then: [{ kind: 'conjurationGroupPick', op: 'add', conjurationId: like.id, cell: { x: s.x, y: s.y } }] })));
  return true;
}

/** The `conjurationGroupPick` effect: the seat's answer. */
export function applyConjurationGroupPick(ctx: Ctx, e: Extract<Effect, { kind: 'conjurationGroupPick' }>): void {
  const cj = ctx.s.conjurations.find(x => x.id === e.conjurationId);
  if (e.op === 'remove') {
    if (!cj) return;
    ctx.note(`${cj.label} is removed`, 'info');
    endConjuration(ctx, cj, 'removed');
    return;
  }
  // 'add': the group member asked about may itself have ended meanwhile — any member of its group stands in.
  const owner = cj ? ctx.maybe(cj.ownerId) : null;
  if (!cj || !owner || !e.cell) return;
  const k = `${e.cell.x},${e.cell.y}`;
  const taken = ctx.s.conjurations.some(x => x.cells.includes(k)) || ctx.living().some(c => c.kind !== 'object' && footprintDistance(c.pos, c.sizeCells, e.cell!, 1) === 0);
  if (taken) { ctx.note(`${cj.label}: that square is no longer open`, 'warn'); return; }
  addConjurationAt(ctx, owner, cj, e.cell);
}
