/**
 * 0.8.353 (lane T-ENGINE-MISC — a user's p78UA0lDPPa3VWSS5vHR, "I think the Freezing Cloud is not ending because G Wizz is
 * dead so it never reaches the 'end of his next turn'").
 *
 * RC p.226–227 (Durations): an effect that lasts until the end of a creature's next turn ends when that turn WOULD have
 * ended, whether or not the creature is still there to take it; a sustained effect its creator does not sustain ends at the
 * end of the creator's next turn. SB1 (ENGINE_SCHEMA 13) gave a fallen creature's slot in the order a silent pass for the
 * clocks measured against its turns (turns.ts `passTurnOfTheFallen`): conditions keyed to its turn, and its own zones and
 * conjurations "until the end of your next turn". The SUSTAIN clocks were left out — `endTurn`'s step 3 is the only place
 * they end, and a dead or removed creature never reaches `endTurn`. G Wizz's Freezing Cloud (the prod card prints "Sustain
 * Minor", so it compiled to a sustain zone) was made on his turn in round 2; he dropped later that round and died in round 3
 * before his slot came up; the zone stood, unsustained, to the end of the fight (rounds 3–7, five more creatures' turns in
 * it).
 *
 * `endUnsustainedOfTheFallen` is `endTurn` step 3 for a slot that passes: the creature's sustain zones, sustain
 * conjurations and the sustain-clocked conditions it owns end exactly when its real turn's end would have ended them (the
 * same tests, the same 'notSustained' reason). Nothing is sustained by the dead: the Sustain command needs a living actor.
 * A dying creature still takes its turns (death saves), so its zones follow those real turns through `endTurn` as before.
 */
import type { Combatant } from '../types.js';
import type { Ctx } from './ctx.js';
import { endCondition, endConjuration, endZone } from './effects.js';

/** End what `c` failed to sustain, as its passed turn's end. Returns how many effects ended (for the "is gone" note). */
export function endUnsustainedOfTheFallen(ctx: Ctx, c: Combatant): number {
  let ended = 0;
  for (const z of [...ctx.s.zones]) {
    if (z.ownerId !== c.id || z.duration.kind !== 'sustain') continue;
    if (z.duration.lastSustainedRound < ctx.s.round && z.createdRound < ctx.s.round) { endZone(ctx, z, 'notSustained'); ended += 1; }
  }
  for (const cj of [...ctx.s.conjurations]) {
    if (cj.ownerId !== c.id || cj.duration.kind !== 'sustain') continue;
    if (cj.duration.lastSustainedRound < ctx.s.round && ctx.s.round > 1) { endConjuration(ctx, cj, 'notSustained'); ended += 1; }
  }
  for (const other of ctx.living()) {
    for (const inst of [...other.conditions]) {
      if (!other.conditions.includes(inst)) continue;
      const d = inst.duration;
      if (d.kind === 'sustain' && d.ownerId === c.id && d.lastSustainedRound < ctx.s.round && (inst.appliedRound ?? 0) < ctx.s.round) {
        if (endCondition(ctx, other, inst.id, 'notSustained')) ended += 1;
      }
    }
  }
  return ended;
}
