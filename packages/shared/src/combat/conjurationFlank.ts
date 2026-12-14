/**
 * 0.8.351 (lane O-CONJ-B — Manifest Dream Form: "Your dream form can flank with your allies, and you gain combat advantage
 * against any target your dream form is flanking"). Pure geometry over the state, read by `combatAdvantage`
 * (modifiers.ts, which sits below the engine): a conjuration that flanks (`Conjuration.flanks`) stands as one more flanker
 * for its owner's side, in its own square, with its owner's reach of 1 — and its OWNER has combat advantage against any
 * creature it flanks with one of the owner's allies, whatever kind of attack the owner makes.
 */
import type { Combatant, EncounterState } from './types.js';
import { distanceBetween, flanks, parseKey } from './geometry.js';

/** The flanking conjurations of `side`'s creatures, as one-square stand-ins of their owners. */
export function conjurationFlankers(state: Pick<EncounterState, 'conjurations' | 'combatants'>, side: Combatant['side']): Combatant[] {
  const out: Combatant[] = [];
  if (!state) return out;
  for (const cj of state.conjurations ?? []) {
    if (!cj.flanks || !cj.cells.length) continue;
    const owner = state.combatants[cj.ownerId];
    if (!owner || owner.side !== side || owner.status.dead || owner.status.removed) continue;
    const at = parseKey(cj.cells[0]);
    out.push({ ...owner, id: `${owner.id}::${cj.id}`, pos: { ...owner.pos, x: at.x, y: at.y, elev: 0 }, sizeCells: 1, altitude: 0, reach: 1 });
  }
  return out;
}

/**
 * "You gain combat advantage against any target your dream form is flanking": the reason, when one of the attacker's own
 * flanking conjurations stands opposite one of the attacker's allies (or the attacker) adjacent to the target. `canFlank`
 * is the flanker test the caller already uses (an ally that can act and make a melee attack within its reach).
 */
export function ownConjurationFlankReason(
  state: Pick<EncounterState, 'conjurations' | 'combatants'>,
  attacker: Combatant,
  target: Combatant,
  canFlankAlly: (ally: Combatant) => boolean,
): string | null {
  if (!state) return null;
  const mine = conjurationFlankers(state, attacker.side).filter(g => g.id.startsWith(`${attacker.id}::`));
  if (!mine.length) return null;
  for (const ghost of mine) {
    if (distanceBetween(ghost, target) > 1) continue;
    for (const ally of Object.values(state.combatants)) {
      if (ally.side !== attacker.side || ally.status.dead || ally.status.removed || ally.kind === 'object') continue;
      if (!canFlankAlly(ally)) continue;
      if (distanceBetween(ally, target) > Math.max(1, ally.reach)) continue;
      if (flanks(ghost, ally, target)) return `your conjuration flanks ${target.name} with ${ally.id === attacker.id ? 'you' : ally.name}`;
    }
  }
  return null;
}
