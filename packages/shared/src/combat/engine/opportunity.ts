import type { CombatantId, EncounterState } from '../types.js';

/** The active turn owns the opportunity-action allowance, including actions granted to another creature. */
export function opportunityAllowanceKey(state: EncounterState, provokingId: CombatantId): CombatantId {
  return state.turnIndex >= 0 ? state.order[state.turnIndex] ?? provokingId : provokingId;
}
