/**
 * 0.8.353 (lane O-MOVE-HEADS item 3 — O-CONJ-C's "the brain does not plan around 'shifting provokes'"): a one-square shift
 * the planner turns a step into is no free step when a card makes the shift provoke — the creature carries a `provokes`
 * condition on its shift (Viper's Strike's "from an ally of your choice", Weapon Master's Strike, Warning Strike, Bond of
 * Foresight, Disorienting Strike, Sly Gambit's half, Dragotha's Curse), an enemy holds Thug's Trick over a creature it flanks,
 * it stands in Realm of Battle's zone, or it shifts out of a Fanatical Aura it started its turn beside. The engine's own
 * reading answers (`actProvokedIds` with the shift), intersected with the enemies the brain already counts as able to take
 * an opportunity attack as it leaves the square (`threatsAt` — reach, sight, an opportunity action left). Read-only: a
 * shift's reading changes nothing on the state (only a stand-up spends a "once" condition).
 */
import type { Cell, Combatant, EncounterState } from '../combat/types.js';
import { Ctx } from '../combat/engine/ctx.js';
import { actProvokedIds } from '../combat/engine/provokingActs.js';
import { seededRng } from '../combat/rng.js';

/** Would `actor`'s shift from where it stands into `to` provoke an opportunity attack from one of `threats`? */
export function shiftProvokes1106(state: EncounterState, actor: Combatant, to: Cell, threats: readonly Combatant[]): boolean {
  if (!threats.length) return false;
  const watched = actor.conditions.some(x => x.kind === 'provokes')
    || Object.values(state.combatants).some(c => c.side !== actor.side && (c.conditions.some(x => x.kind === 'provokes' && !!x.data?.provokes?.holder) || !!c.passives?.provokeTraits?.length))
    || (state.zones ?? []).some(z => !!z.effects.shiftProvokes);
  if (!watched) return false;
  const ctx = new Ctx(state, seededRng(0, 'brain-shift'), -1);
  const ids = actProvokedIds(ctx, actor, ['shift'], [], to);
  return threats.some(e => ids.includes(e.id));
}
