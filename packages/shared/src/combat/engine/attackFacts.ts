/**
 * Update 2 (Track G, G-a): an attack's facts, by attack id.
 *
 * The swing's own events (hit, crit, miss) carry what the attack was made with. What the attack CAUSES does not:
 * a push resolved after the seat picks a square, the creature that drops from its damage, the bloodying. Those
 * events carry the attack's id, and this is where the id is turned back into the facts — a short ring in the state
 * (a later command may be the one that resolves the push), newest last.
 */
import type { AttackFacts, EncounterState } from '../types.js';

/** How many attacks are remembered. A turn's worth and more; old ones fall off the front. */
export const ATTACK_FACTS_KEPT = 12;

/** Record (or refresh) the facts of the attack `id`. */
export function rememberAttackFacts(s: EncounterState, id: string | null | undefined, facts: AttackFacts): void {
  if (!id) return;
  const kept = (s.attackFacts ?? []).filter(x => x.id !== id);
  kept.push({ id, ...facts });
  s.attackFacts = kept.slice(-ATTACK_FACTS_KEPT);
}

/** The facts of the attack `id`, or null (an attack older than the ring, or damage that is not an attack's). */
export function attackFactsOf(s: EncounterState, id: string | null | undefined): AttackFacts | null {
  if (!id) return null;
  const hit = (s.attackFacts ?? []).find(x => x.id === id);
  if (!hit) return null;
  const { id: _id, ...facts } = hit;
  return facts;
}
