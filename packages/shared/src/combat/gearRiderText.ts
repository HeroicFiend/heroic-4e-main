/**
 * 0.8.353 (O-GEAR2): a "next attack" item card's riders on THAT attack (weaponItemLines.ts `riders`), read through the one
 * effect grammar and laid on the card's retype (`RetypeScope.onHit` / `hitOrMiss`; engine/gearRiders.ts applies them).
 *
 *   Frost Gauntlets   "On a hit, the target is also slowed until the end of your next turn."
 *   Storm Gauntlets   "On a hit, deal an extra 1d6 thunder damage."
 *   Caustic Gauntlets "Hit or miss, creatures adjacent to the target of the attack take 1d6 acid damage."
 *   Holy Gauntlets    "On a hit, deal an extra 1d6 radiant damage." (only when the power deals damage)
 *   Coercive Gauntlet "If the attack is successful, you slide the target 3 squares."
 *
 * A rider is laid only when the grammar reads ALL of it, into effects about the attack's target or the creatures around it;
 * anything else stays the card's by-hand note, word for word as before.
 */
import { parseEffectText } from './effectText.js';
import type { Effect, EffectWho } from './types.js';

const RIDER_KINDS = new Set<Effect['kind']>(['condition', 'damage', 'forcedMove', 'ongoing']);
const RIDER_WHO = new Set<EffectWho | undefined>([undefined, 'target', 'eachCreatureAdjacentToTarget']);

function readable(effects: Effect[]): boolean {
  return effects.length > 0 && effects.every(e => RIDER_KINDS.has(e.kind) && RIDER_WHO.has((e as { who?: EffectWho }).who));
}

/**
 * Read each rider and lay it on the card's "next" retype. Returns the notes for the riders left by hand (the printed
 * sentence, with the 0.8.351 suffix), so the card's by-hand list keeps saying what is not done.
 */
export function attachNextAttackRiders(effects: Effect[], riders: ReadonlyArray<{ on: 'hit' | 'any'; sentence: string; printed: string }>): string[] {
  const notes: string[] = [];
  if (!riders.length) return notes;
  const retype = effects.find((e): e is Extract<Effect, { kind: 'damageRetype' }> => e.kind === 'damageRetype' && !!e.scope?.next);
  for (const r of riders) {
    const parsed = retype ? parseEffectText(r.sentence, {}) : null;
    if (!retype || !parsed || parsed.notAutomated.length || !readable(parsed.effects)) {
      notes.push(`${r.printed.replace(/\.$/, '')} (rides the attack the retype covers — by hand)`);
      continue;
    }
    const scope = { ...(retype.scope ?? {}) };
    if (r.on === 'hit') scope.onHit = [...(scope.onHit ?? []), ...parsed.effects];
    else scope.hitOrMiss = [...(scope.hitOrMiss ?? []), ...parsed.effects];
    retype.scope = scope;
  }
  return notes;
}
