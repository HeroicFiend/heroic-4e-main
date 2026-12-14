/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "Intellect Prism's +3 Perception while adjacent"; sight from a fragment for
 * opportunity attacks, "an enemy you can see" and targeting — `seesCreatureFromAnyEye` below).
 *
 *  - PERCEPTION: "While the prism is adjacent to you, you gain a +3 bonus to Perception checks" (Intellect Prism —
 *    `perceptionAdjacent`). `perceptionOf` is the creature's Perception with it: every place the engine reads Perception
 *    (a Hide's passive DC, a Search, a trap's passive notice) reads it through here.
 */
import type { Combatant, EncounterState } from '../types.js';
import { combatantsSee, footprintCells, footprintDistance, hasLineOfEffect, parseKey, type Terrain } from '../geometry.js';
import { seesCreature } from '../modifiers.js';
import { conjurationEyes } from './conjurationBehaviours.js';

/** The creature's Perception (its sheet number) with the bonus a conjuration beside it gives. */
export function perceptionOf(state: Pick<EncounterState, 'conjurations'>, c: Combatant): number {
  let bonus = 0;
  for (const cj of state.conjurations ?? []) {
    if (cj.ownerId !== c.id || !cj.perceptionAdjacent || !cj.cells.length) continue;
    if (footprintDistance(c.pos, c.sizeCells, parseKey(cj.cells[0]), 1) <= 1) bonus = Math.max(bonus, cj.perceptionAdjacent);
  }
  return c.perception + bonus;
}

/**
 * 0.8.353 (O-CONJ-D — owed from O-CONJ-B: "opportunity-attack sight, 'an enemy you can see' triggers and plain targeting stay
 * the owner's own square"): "You can see, hear, and use psion powers as if you were in your fragment's space" (Shaped
 * Consciousness; Manifest Dream Form: "You can see and hear as if you were in your dream form's square") — the owner SEES a
 * creature when it sees it from its own square or from any square it sees from (`conjurationEyes`, the owner standing in the
 * conjuration's square with its own senses and conditions). Read wherever the engine asks "can it see":
 *  - "an enemy you can see" trigger filters (`seesSubject`, `seesCounterpart`, triggers.ts);
 *  - the opportunity attack's sight test (movement.ts `threatReasonFrom`) — the attack itself is still made from the owner's
 *    square: reach, height and line of effect stay its own;
 *  - a card's "any enemy you can see" target line (attack.ts `planTargets`);
 *  - an attack's "cannot see the target" judgement (attack.ts `targetUnseen` and total concealment from obscured sight lines):
 *    a target the owner sees from the fragment is not unseen. Partial concealment (a lightly obscured square), line of
 *    effect and range stay the owner's own square for every power but those the card names (`originFor`, F-CONJ).
 */
export function seesCreatureFromAnyEye(state: Pick<EncounterState, 'conjurations'>, t: Terrain, viewer: Combatant, subject: Combatant): boolean {
  if (seesCreature(t, viewer, subject)) return true;
  return conjurationEyes(state, viewer).some(eye => seesCreature(t, eye, subject));
}

/** A ranged target's sight test (attack.ts `planTargets` / its refusal words): line of sight from the attacker's square, or
 *  sight from a square it sees from WITH line of effect from its own square (the attack is still made from there). */
export function seenForTargeting(state: Pick<EncounterState, 'conjurations'>, t: Terrain, actor: Combatant, c: Combatant): boolean {
  if (combatantsSee(t, actor, c)) return true;
  const eyes = conjurationEyes(state, actor);
  if (!eyes.length || !eyes.some(eye => combatantsSee(t, eye, c))) return false;
  return footprintCells(actor.pos, actor.sizeCells).some(a => hasLineOfEffect(t, a, c.pos, c.sizeCells));
}
