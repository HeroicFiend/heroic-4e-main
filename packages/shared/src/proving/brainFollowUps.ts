/**
 * 0.8.351 (lane O-CONJ-C — owed from O-CONJ-A: "the brain's route planning does not weigh Fire Hawk (it avoids OAs
 * only)"): a hero holding a follow-up against this creature (Fire Hawk's "Until the start of your next turn, you can use
 * the Fire Hawk Attack against the target" — a granted `enemyProvokes` opportunity trigger bound to it,
 * engine/provokeFollowUps.ts) answers ANY action of it that provokes, from up to the card's range. The brain's planning
 * reads it like a threatened square: leaving a square some enemy threatens (whatever that enemy's own opportunity
 * attack can do — the provocation is the act's, `threatReason`), or making a ranged or area attack anywhere, is a
 * provoked act when a holder could answer it from where it stands.
 */
import type { Cell, Combatant, EncounterState, TriggerDef } from '../combat/types.js';
import { chebyshev, combatantsSee, footprintDistance, type Terrain } from '../combat/geometry.js';
import { canTakeOpportunityAction } from '../combat/conditions.js';
import { oaReach } from '../combat/engine/movement.js';
import { seesCreature } from '../combat/modifiers.js';

/** The enemies of `actor` holding a live follow-up against it that could answer now (alerted, an opportunity action free
 *  against it this turn), with the follow-up card's reach in squares. */
export function followUpHolders(state: EncounterState, actor: Combatant): Array<{ holder: Combatant; range: number }> {
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] ?? actor.id : actor.id;
  const out: Array<{ holder: Combatant; range: number }> = [];
  for (const c of Object.values(state.combatants)) {
    if (c.side === actor.side || c.status.dead || c.status.removed || !c.status.alerted || c.id === turnId) continue;
    if (!canTakeOpportunityAction(c, actor.id, true) || c.actions.oaUsedThisTurnAgainst.includes(turnId)) continue;
    for (const inst of c.conditions) {
      const t = inst.data?.trigger as TriggerDef | undefined;
      if (!t || t.when !== 'enemyProvokes' || t.actionCost !== 'opportunity' || t.filter?.subjectId !== actor.id || !t.then?.usePower) continue;
      const card = c.powers.find(p => p.def.id === t.then.usePower || p.def.name === t.then.usePower);
      if (!card || card.expended) continue;
      const area = card.def.area;
      const range = area.kind === 'ranged' ? area.range : area.kind === 'melee' ? Math.max(1, area.reach) : 0;
      if (range > 0) out.push({ holder: c, range });
    }
  }
  return out;
}

/** Would `actor` acting at `sq` — leaving it (`move`) or attacking from it (`ranged`: a ranged or area attack) — set off
 *  a follow-up a holder could answer? */
export function followUpAt(state: EncounterState, t: Terrain, actor: Combatant, sq: Cell, why: 'move' | 'ranged', holders = followUpHolders(state, actor)): boolean {
  if (!holders.length) return false;
  const ghost = { ...actor, pos: { ...actor.pos, x: sq.x, y: sq.y } };
  if (why === 'move') {
    const provokes = Object.values(state.combatants).some(e => e.side !== actor.side && !e.status.dead && !e.status.removed && !e.stationary
      && e.kind !== 'object' && footprintDistance(sq, actor.sizeCells, e.pos, e.sizeCells) <= oaReach(e) && seesCreature(t, e, ghost));
    if (!provokes) return false;
  }
  return holders.some(({ holder, range }) => chebyshev(holder.pos, sq) <= range && combatantsSee(t, holder, ghost));
}
