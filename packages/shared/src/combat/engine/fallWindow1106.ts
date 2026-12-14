/**
 * 0.8.353 (O-FLIGHT-C, plan decision 10) — a fall a SEAT is asked about.
 *
 * O-FLIGHT made the Acrobatics check against a fall automatically (free, only ever helps); O-FLIGHT-B's Buoyancy of Thought
 * told an asked seat to use it by hand, because a fall happens inside a move or a hit and the engine could not stop there.
 * Now, where the flow CAN wait, the landing waits for the seat (a `chooseEffect` window, so every client renders it):
 *
 *  - inside an effect list that can pause (an attack's hit riders — "knocked prone" in the air, a crash, a push into a pit;
 *    an Effect line that can pause): `applyEffect` runs the effect under `withFallParking(env.pausable)` and returns the
 *    window as the effect's pause, so the attack waits on it like any other rider window;
 *  - inside the seat's own Move command (a step into a pit — Hop Down): the walk parks on the window like an interrupt
 *    window of its own and goes on once it is answered (the prone the landing may bring ends it there, as before).
 *
 * The window is opened only when there is something to choose: the reduce-falling-damage check (trained in Acrobatics, or
 * Mighty Leap's Athletics), a fall guard card ready (Buoyancy of Thought — an immediate interrupt, never on its own turn),
 * or a Hop Down (a drop of 10 feet or less on its own move: "DC 15 … lands standing, and takes no falling damage").
 * The damage is rolled as it lands and shown; the first option (the default, a lapsed window, an automatic seat) is
 * everything the engine would have done on its own.
 *
 * Everywhere else — a fall at the end of a turn (a flight that ended, past an altitude limit), a high-altitude fall, an
 * effect from a trigger or a zone that cannot pause — the landing is made at once, as before: the Acrobatics check rolled
 * for a trained creature, Buoyancy of Thought said "by hand" for an asked seat.
 */
import type { Combatant, Decision, Duration, DurationShorthand, Effect, HeldLanding, PendingEffect } from '../types.js';
import type { Ctx } from './ctx.js';
import { addCondition } from './effects.js';
import { altitudeOf } from './altitude.js';
import { fallGuardReady, spendFallGuardVsProne } from './flightB1105.js';

let parkDepth = 0;
let parkAllowed = false;
let parkedId: string | null = null;

/** Run `fn` with falls allowed (or not) to wait for their seat; returns the window a fall opened inside it, if any. */
export function withFallParking<T>(allowed: boolean, fn: () => T): { value: T; parked: string | null } {
  const prevAllowed = parkAllowed;
  const prevParked = parkedId;
  parkAllowed = allowed;
  parkedId = null;
  parkDepth += 1;
  try {
    const value = fn();
    return { value, parked: parkedId };
  } finally {
    parkDepth -= 1;
    parkAllowed = prevAllowed;
    parkedId = prevParked;
  }
}

/** Can a fall landing here wait for its seat? */
export function fallMayWait(): boolean {
  return parkDepth > 0 && parkAllowed && parkedId == null;
}

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** A seat that would be asked about this creature's falls (a hero's own, its companion's owner's). */
export function fallSeat(ctx: Ctx, c: Combatant): Combatant | null {
  if (ctx.s.options.autoPlayerReactions) return null;
  const decider = c.ownerId ? (ctx.maybe(c.ownerId) ?? c) : c;
  return isPlayerControlled(decider) ? decider : null;
}

export interface FallChoices { hop: boolean; acrobatics: string | null; guard: string | null; guardReduce: number }

/**
 * Open the landing's window (when the flow can wait and the seat has something to choose). Returns the decision id, or
 * null — the caller lands it at once.
 */
export function openFallWindow(ctx: Ctx, c: Combatant, held: HeldLanding, ch: FallChoices): string | null {
  if (!fallMayWait() || held.damage <= 0) return null;
  const seat = fallSeat(ctx, c);
  if (!seat || (!ch.hop && !ch.acrobatics && !ch.guard)) return null;
  const landing = (o: { acrobatics?: boolean; guard?: boolean; hop?: boolean }): Effect[] => [{ kind: 'fallLanding', landing: held, ...o } as Effect];
  const options: Array<{ label: string; then: Effect[] }> = [];
  const sq = `${held.squares} square${held.squares === 1 ? '' : 's'}`;
  if (ch.hop) {
    options.push({ label: `Hop down (Acrobatics DC 15: land standing, no damage${ch.acrobatics ? `; on a failure ${ch.acrobatics} reduces the fall` : ''})`, then: landing({ hop: true, acrobatics: !!ch.acrobatics }) });
    options.push({ label: `Just drop (${held.damage} falling damage${ch.acrobatics ? `, ${ch.acrobatics} to reduce it` : ''})`, then: landing({ acrobatics: !!ch.acrobatics }) });
  } else {
    const both = ch.acrobatics && ch.guard;
    if (both) options.push({ label: `${ch.acrobatics} check and ${ch.guard} (−${ch.guardReduce}, and stay on your feet)`, then: landing({ acrobatics: true, guard: true }) });
    if (ch.acrobatics) options.push({ label: `${ch.acrobatics} check to reduce the damage (half the check comes off)`, then: landing({ acrobatics: true }) });
    if (ch.guard) options.push({ label: `Use ${ch.guard} (−${ch.guardReduce}, and stay on your feet — your immediate action)`, then: landing({ guard: true }) });
    options.push({ label: `Take the fall (${held.damage} damage)`, then: landing({}) });
  }
  const id = ctx.nextId('dc');
  const effect: Effect = { kind: 'choose', who: 'self', then: [], options };
  const pending: PendingEffect = { effect, actorId: c.id, targetId: c.id, label: 'Falling', powerName: 'Falling', where: 'effect' };
  const decision: Decision = {
    id, kind: 'chooseEffect', forId: seat.id,
    reason: `${c.name} falls ${sq} (${held.why}): ${held.damage} falling damage rolled — ${ch.hop ? 'hop down?' : 'reduce it?'}`,
    options: options.map((o, i) => ({ key: String(i), label: o.label })),
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  ctx.note(`${c.name}'s landing waits for ${seat.id === c.id ? 'its' : `${seat.name}'s`} answer (${held.damage} falling damage rolled)`, 'info');
  parkedId = id;
  return id;
}

// ── "An attack knocks you prone" (Buoyancy of Thought's other trigger) ────────────────────────────────────────────────

const declined = new Set<string>();

/** The seat declined its guard against this prone: the prone lands without asking (or noting) again. */
export function proneGuardDeclined(id: string): boolean {
  return declined.has(id);
}

/**
 * An attack would knock a seat's creature prone and it holds a fall guard card (Buoyancy of Thought: "you are not knocked
 * prone by the triggering attack"): where the flow can wait, a window — use the card (the prone never lands, so a flier
 * does not fall) or let it land. True = the window is open and the prone waits on the answer.
 */
export function askProneGuard(ctx: Ctx, c: Combatant, duration: Duration | DurationShorthand, opts: { sourceId: string | null; sourceLabel?: string; attackId?: string }): boolean {
  if (!fallMayWait() || c.conditions.some(x => x.kind === 'prone')) return false;
  const seat = fallSeat(ctx, c);
  const guard = seat ? fallGuardReady(ctx, c) : null;
  if (!seat || !guard) return false;
  const id = ctx.nextId('dc');
  const prone = { duration, sourceId: opts.sourceId, ...(opts.sourceLabel ? { sourceLabel: opts.sourceLabel } : {}), ...(opts.attackId ? { attackId: opts.attackId } : {}) };
  const options = [
    { label: `Use ${guard.name} (not knocked prone — your immediate action)`, then: [{ kind: 'proneGuard', combatantId: c.id, use: true } as Effect] },
    { label: `Let it knock ${c.id === seat.id ? 'you' : c.name} prone${altitudeOf(c) > 0 ? ' (and fall)' : ''}`, then: [{ kind: 'proneGuard', combatantId: c.id, use: false, prone } as Effect] },
  ];
  const effect: Effect = { kind: 'choose', who: 'self', then: [], options };
  const pending: PendingEffect = { effect, actorId: c.id, targetId: c.id, label: guard.name, powerName: guard.name, where: 'effect' };
  const decision: Decision = {
    id, kind: 'chooseEffect', forId: seat.id,
    reason: `${opts.sourceLabel ?? 'An attack'} would knock ${c.name} prone${altitudeOf(c) > 0 ? ` ${altitudeOf(c)} squares up (it would fall)` : ''} — use ${guard.name}?`,
    options: options.map((o, i) => ({ key: String(i), label: o.label })),
    ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending,
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
  parkedId = id;
  return true;
}

/** The seat's answer (`proneGuard` effect): spend the card, or lay the prone now (a flier then falls, landing at once). */
export function answerProneGuard(ctx: Ctx, c: Combatant, e: Extract<Effect, { kind: 'proneGuard' }>): void {
  if (e.use && spendFallGuardVsProne(ctx, c)) return;
  if (!e.prone) return;
  declined.add(c.id);
  try {
    addCondition(ctx, c, 'prone', e.prone.duration, { sourceId: e.prone.sourceId, ...(e.prone.sourceLabel ? { sourceLabel: e.prone.sourceLabel } : {}), ...(e.prone.attackId ? { attackId: e.prone.attackId } : {}) });
  } finally {
    declined.delete(c.id);
  }
}
