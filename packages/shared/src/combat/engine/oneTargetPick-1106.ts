/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "Static Mote Augment 1: the one target is the engine's pick (the first enemy
 * hit), not the seat's"): "As above, and one target is pulled 1 square toward the center of the burst" (Static Mote Attack,
 * Augment 1 — `forcedMove.oneTarget`).
 *
 * For a seat (a player's hero, player reactions not automatic) whose use targets more than one enemy, the rider is not
 * applied at the first enemy hit: each enemy the use hits is collected on an after-attack entry
 * (`EncounterState.pendingAfterAttack`, the queue "after the attack" clauses already ride), and once every swing has landed
 * the seat picks which one moves — a `chooseEffect` window ("Pull Orc 2 1 square"), one option per enemy hit; one enemy
 * hit is moved without asking. The forced move keeps the use's square it is measured from (`EffectEnv.geoFrom` — the
 * mote's). Everyone else (the brain, an automatic seat, a single-target use) keeps O-CONJ-B's rule: the first enemy hit.
 */
import type { Cell, Combatant, CombatantId, Effect } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv, EffectPause } from './effects.js';
import { applyEffects } from './effects.js';

function seated(ctx: Ctx, actor: Combatant): boolean {
  const decider = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
  return (decider.controller.startsWith('player:') || decider.controller === 'host') && !ctx.s.options.autoPlayerReactions;
}

const keyOf = (index: number): string => `oneTarget:${index}`;

/** Collect `target` for the seat's pick instead of moving it now. True when deferred (the caller skips the rider). */
export function deferOneTargetPick(ctx: Ctx, actor: Combatant, targetIds: readonly CombatantId[], attackId: string | null, index: number,
  e: Extract<Effect, { kind: 'forcedMove' }>, target: Combatant, label: string, geoFrom: Cell | undefined): boolean {
  if (!attackId || !seated(ctx, actor)) return false;
  const enemies = targetIds.filter(id => { const c = ctx.maybe(id); return !!c && c.side !== actor.side; });
  if (enemies.length < 2) return false;
  const queue = (ctx.s.pendingAfterAttack ??= []);
  let entry = queue.find(x => x.attackId === attackId && x.text === keyOf(index));
  if (!entry) {
    entry = { attackId, ownerId: actor.id, targetId: null, triggeringId: null, label, text: keyOf(index), atEnd: true, effects: [{ kind: 'choose', who: 'self', then: [], options: [] }] };
    queue.push(entry);
  }
  const choose = entry.effects[0] as Extract<Effect, { kind: 'choose' }>;
  if (choose.options!.some(o => (o.then[0] as { id?: string }).id === target.id)) return true;
  const { oneTarget: _one, ...move } = e;
  void _one;
  const verb = e.move === 'pull' ? 'Pull' : e.move === 'push' ? 'Push' : 'Slide';
  choose.options!.push({ label: `${verb} ${target.name} ${e.squares} square${e.squares === 1 ? '' : 's'}`, then: [{ kind: 'onCreature', id: target.id, ...(geoFrom ? { geoFrom: { x: geoFrom.x, y: geoFrom.y } } : {}), then: [{ ...move, who: 'target' }] }] });
  return true;
}

/** The `onCreature` effect: its effects with that creature as "the target" (and the use's square, when it had one). */
export function applyOnCreature(ctx: Ctx, e: Extract<Effect, { kind: 'onCreature' }>, env: EffectEnv): EffectPause | null {
  const c = ctx.maybe(e.id);
  if (!c || c.status.dead || c.status.removed) return null;
  return applyEffects(ctx, e.then, { ...env, targetId: c.id, ...(e.geoFrom ? { geoFrom: e.geoFrom } : {}) });
}
