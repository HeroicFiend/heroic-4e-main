/**
 * 0.8.351 (lane T-WALLS — owed by U-VERIFY-VTT item 12): does a card's use LAY something on the map — a zone, a wall or
 * a conjuration — whoever is in its area? Read from the compiled card's Effect (and its `before` list, made before the
 * attack rolls), never its Hit or Miss, which need a creature. The seat's template bar reads it (`ViewCombatant.powers[]
 * .laysArea`): a wall or zone attack card placed on empty squares is confirmed as "Place" rather than refused as
 * "Roll vs 0 targets" — the common case, a wall across a corridor where nobody stands.
 */
import type { Effect, PowerDef } from '../types.js';

const LAYS = new Set<Effect['kind']>(['zone', 'conjure']);

export function laysArea(def: Pick<PowerDef, 'effect' | 'before'>): boolean {
  return [...(def.before ?? []), ...(def.effect ?? [])].some(e => LAYS.has(e.kind));
}

/** The view row's field (absent when the card lays nothing). */
export function laysAreaView(def: Pick<PowerDef, 'effect' | 'before'>): { laysArea?: true } {
  return laysArea(def) ? { laysArea: true } : {};
}
