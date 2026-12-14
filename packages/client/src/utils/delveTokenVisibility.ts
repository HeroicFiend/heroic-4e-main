/**
 * 0.8.349 (lane D-TELE) — what a delve's map and tracker show of a creature, read from the engine.
 *
 * Every seat of a delve is a party seat and shares the party's view (`view(state, 'party')`). Hidden is per observer
 * since 0.8.331 (`hiddenFrom`; `status.hidden` = hidden from AT LEAST ONE creature of another side), so the page asks the
 * side-wide question the view itself asks (`hiddenFromSide`): a creature is kept from the party only when no living party
 * creature sees it. A hero hidden from one goblin is still the party's own hero — drawn, named and tracked for every
 * seat; the encounter doc used to copy `status.hidden` straight into `isHidden`, which masked that hero as "???" for the
 * other players and dropped it from the table-mode strip. An enemy that hid from every hero (or was never seen) is the
 * reverse: the view leaves it out, and now its token and its tracker row do too.
 */
import { hiddenFromSide } from '@heroic4e/shared/combat/conditions.js';
import type { Combatant } from '@heroic4e/shared/combat/types.js';

/** Is this creature kept from the party's seats? Never for the party's own creatures. */
export function hiddenFromParty(state: { combatants: Record<string, Combatant> }, c: Combatant): boolean {
  if (c.side === 'party') return false;
  return !c.status.seenBy.includes('party') || hiddenFromSide(state, c, 'party');
}

/** The fields of a token the engine mirror owns that a session echo can drag away from what the mirror last wrote. */
export interface MirroredTokenFields { x?: number; y?: number; hidden?: boolean }

/**
 * What a token has drifted from the mirror's last patch (null = nothing): its square and its hidden flag. A late
 * echo of an older token write (the session listener applies every snapshot it did not suppress) can put a hero back on
 * a square it left, or an enemy back under `hidden: true`, while the engine — and the mirror's signature for that token —
 * has not changed, so the mirror never wrote it again (D-TELE: the hero's token jumped back to a square from the walk
 * three seconds after a teleport, in a user's own dungeon).
 */
export function tokenDrift(token: MirroredTokenFields, patch: MirroredTokenFields): MirroredTokenFields | null {
  const out: MirroredTokenFields = {};
  if (patch.x != null && token.x !== patch.x) out.x = patch.x;
  if (patch.y != null && token.y !== patch.y) out.y = patch.y;
  if (patch.hidden != null && !!token.hidden !== patch.hidden) out.hidden = patch.hidden;
  return Object.keys(out).length ? out : null;
}
