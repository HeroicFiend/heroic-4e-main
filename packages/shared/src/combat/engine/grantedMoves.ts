/**
 * 0.8.351 — lane T-WARLORD-A (Nov 4 — Wolf Pack Tactics, Opening Shove, Battlefront Shift; plan decision 1):
 * a move or a shift a power GRANTS to another creature of the user's side is that creature's to aim. When its seat can be
 * asked (the use can pause; the creature is a player's — its owner's, for an owned creature; the delve asks its seats, or
 * it is a table game) the engine OFFERS the move as a destination pick, the creature's own square among the lit squares
 * (taking none of it), and never places it. Auto-placement stays only where nobody can be asked: a brain-run creature, a
 * delve with automatic player reactions, a list that cannot pause.
 *
 * Each function is called from one place in effects.ts / triggers.ts / attack.ts with a minimal edit.
 */
import type { Combatant, CombatantId, Effect, EffectWho, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { triggerTargetRules } from '../readers/warlordC-1106.js';

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/**
 * The seat that aims a move `actor`'s power grants `mover`, or null when the engine keeps its own square (the rule before
 * 0.8.351). Granted means: the mover is another creature of the actor's side, or the actor itself when a PICK of the card
 * chose it ("You or one ally in burst" — `pickedMover`). The actor's own unpicked move keeps the rules it has always had
 * (the S8a contract: asked when optional or when its seat may aim).
 *
 * Before 0.8.351 a creature a PICK chose was never asked for its square ("its seat already answered once" — S5's
 * contract), so "choose an ally … that ally shifts N" asked the user WHICH ally and then walked it to the engine's
 * away-from-enemies square — a user's fighter sent into the corner by Opening Shove. With one seat running the whole
 * party (or the ally's own seat) the square is a question the player is there to answer.
 */
export function grantedMoveSeat(ctx: Ctx, actor: Combatant, mover: Combatant, opts: { kind: 'shift' | 'move' | 'teleport'; pausable: boolean; picked: boolean }): CombatantId | null {
  if (opts.kind === 'teleport') return null; // the teleport has its own rule (teleportAimSeat, 0.8.348)
  if (!opts.pausable || mover.kind === 'object' || mover.side !== actor.side) return null;
  if (mover.id === actor.id && !opts.picked) return null;
  if (ctx.s.options.autoPlayerReactions && ctx.s.options.mode !== 'table') return null;
  const seat = mover.ownerId ? (ctx.maybe(mover.ownerId) ?? mover) : mover;
  return isPlayerControlled(seat) ? seat.id : null;
}

/**
 * "Before the attack, an ally adjacent to you or to the target can shift 1 square as a free action." (Wolf Pack Tactics):
 * the pick of WHICH ally happens before the attack, so a creature-pick window opened by a before-the-attack effect holds
 * the attack until it is answered (the general creature pick does not suspend — the gap-team-seats contract — because the
 * riders after it are about other creatures; here the attack itself is what comes after). Returns the window opened by
 * this effect for `forId`'s pick, if any.
 */
export function beforeAttackPickWindow(ctx: Ctx, openBefore: ReadonlySet<string>): string | null {
  const opened = ctx.s.pendingDecisions.find(d => !openBefore.has(d.id) && d.kind === 'chooseTarget' && !!d.pending);
  return opened ? opened.id : null;
}

/** A pick whose body is only an OPTIONAL move ("an ally … CAN shift 1 square") may choose nobody. */
export function pickOfOptionalMove(e: Effect): boolean {
  return (e.kind === 'shift' || e.kind === 'move') && !!e.optional;
}

/**
 * A triggered card whose Target line is a one-creature pick of the user's side ("Target: You or one ally in burst" —
 * Battlefront Shift; "One ally in burst") and whose event names no such creature (Battlefront Shift's "You roll
 * initiative" has nobody but the user; an enemy's event names an enemy): "the target" in its Effect line was nobody, so
 * the card was spent and did nothing. The pick is the card's: the seat chooses among the creatures the card's area or
 * range reaches, and the effects land on the one chosen (`choose.asTarget`). Returns the wrapped list, or null to keep
 * the list as it is.
 */
export function triggerTargetPick(owner: Combatant, power: PowerDef | null, against: Combatant | null, effects: Effect[]): Effect[] | null {
  if (!power || power.targets.count !== 'one') return null;
  const filter = power.targets.filter;
  if (filter !== 'ally' && filter !== 'allyOrSelf') return null;
  // "You AND one ally" (Call of the Vanguard) is two targets, not a pick of one — not this shape; left as it was.
  if (/^\s*you\s+and\b/i.test(power.targets.text ?? '')) return null;
  // 0.8.353 (T-WARLORD-C): the Target line's printed limits — "in burst" (line of effect), "other than the triggering ally",
  // "adjacent to the triggering enemy", "you can see" / "who can see you" (readers/warlordC-1106.ts, engine/pickRules1106.ts).
  const rules = triggerTargetRules(power.targets.text, power.area.kind);
  // The event already named a legal target: the response is aimed at it, as before — unless the card excludes that very
  // creature ("One ally other than the triggering ally": Healing Bond, Shared Momentum, Vital Summons).
  if (against && against.side === owner.side && (filter === 'allyOrSelf' || against.id !== owner.id) && !rules?.notTriggering) return null;
  if (!effects.some(e => (e as { who?: EffectWho }).who === 'target')) return null;
  const a = power.area;
  // A burst's own size is the reach of "in burst" (a blast's cells are not a radius — left as it was).
  const radius = a.kind === 'closeBurst' ? a.size
    : a.kind === 'ranged' ? a.range
    : a.kind === 'melee' ? a.reach
    : a.kind === 'personal' && /\badjacent to you\b/i.test(power.targets.text ?? '') ? 1 : null;
  if (radius == null || !Number.isFinite(radius) || radius < 1) return null;
  const who = `one${filter === 'allyOrSelf' ? 'AllyOrSelf' : 'Ally'}Within${radius}` as EffectWho;
  return [{ kind: 'choose', who, then: effects, asTarget: true, ...(rules ? { pickRules: rules } : {}) }];
}

/**
 * "You and each ally in the burst can shift 1 square" — a move the Effect line makes once per target. The per-target loop
 * never paused, so every mover was walked to the engine's square in one breath. A shift or a walk of "the target" asks
 * each mover's seat in turn (the use waits on one window at a time); every other per-target effect keeps the loop it had.
 */
export function perTargetMoveAsks(e: Effect): boolean {
  return (e.kind === 'shift' || e.kind === 'move') && (e as { who?: EffectWho }).who === 'target' && !(e as { route?: unknown[] }).route?.length;
}
