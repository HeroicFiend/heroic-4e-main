/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS leftover "staff bonus baked at Start"): a superior implement's own properties as
 * engine modifiers that follow the implement in hand.
 *
 * What was found: 0.8.351 called the Guardian staff's Energized "verified end to end", but its test fed the SHEET's workup
 * (powerMath `implementPropertyDamageTerms`) into the delve card. The delve seat's cards are built by usePowerUsage, whose
 * damage line never adds a superior implement's properties, and the builder keeps their rules out of the stamped riders
 * (equipment-rules.ts `itemCardStatName`: type "Superior Implement" is the wield-properties channel's only). So in the
 * delve a Force Orb through a Guardian staff at 5th level rolled 2d8+4 where the sheet says 2d8+6 — the bonus was not
 * baked at Start; it was never there. Only Accurate reached the seat (heroSetup, 0.8.290), as a modifier on every
 * implement attack whatever implement was in hand.
 *
 * Now the seat lays one modifier per property, each gated on an implement power made THROUGH this item
 * (`{ kind: 'implementName' }` — the implement in hand is this item): a swap to another implement mid-fight drops it, a
 * swap back brings it back. Same rule and numbers as the sheet's workup (powerMath.ts):
 *   Accurate      +1 to attack rolls
 *   Unerring      +1 to attack rolls against Reflex   (Undeniable: Will, Unstoppable: Fortitude)
 *   Deadly        +1/+2/+3 to damage rolls by tier
 *   Energized (t) +2/+3/+4 to damage rolls with powers of keyword t
 * The property's own `requires` (Superior Implement Training (<item>)) is the caller's gate, as it was for Accurate.
 */
import type { Modifier, Predicate } from './types.js';

const VS: Record<string, 'ref' | 'will' | 'fort'> = { unerring: 'ref', undeniable: 'will', unstoppable: 'fort' };

function tierIndex(level: number): number {
  return level >= 21 ? 2 : level >= 11 ? 1 : 0;
}

/** The modifiers a superior implement's printed properties give, gated on attacks made through it. */
export function superiorImplementModifiers(item: string, properties: readonly string[], level: number): Modifier[] {
  const through: Predicate[] = [{ kind: 'implement' }, { kind: 'implementName', any: [item] }];
  const gate = (extra?: Predicate): Predicate => ({ kind: 'and', all: extra ? [...through, extra] : through });
  const out: Modifier[] = [];
  const tier = tierIndex(level);
  for (const raw of properties) {
    const p = raw.trim().toLowerCase();
    if (p === 'accurate') out.push({ source: `${item} (Accurate)`, applies: 'attack', type: 'item', value: 1, predicate: gate() });
    else if (VS[p]) out.push({ source: `${item} (${raw.trim()})`, applies: 'attack', type: 'untyped', value: 1, predicate: gate({ kind: 'vsDefense', any: [VS[p]] }) });
    else if (p === 'deadly') out.push({ source: `${item} (Deadly)`, applies: 'damage', type: 'untyped', value: tier + 1, predicate: gate() });
    else {
      const m = /^energized \(([a-z]+)\)$/.exec(p);
      if (m) out.push({ source: `${item} (Energized ${m[1]})`, applies: 'damage', type: 'untyped', value: tier + 2, predicate: gate({ kind: 'keyword', any: [m[1]] }) });
    }
  }
  return out;
}
