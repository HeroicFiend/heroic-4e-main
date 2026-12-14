/**
 * 0.8.351 (lane O-CONJ-B — a user's psion): the sheet's attack bonus for an attack line a card prints but the sheet
 * never resolved. Static Mote prints no Attack line (its child Static Mote Attack does), Void Shard's Attack line lives
 * only on its Augment 1 tier — so the sheet's number for the card is null, and the follow-up the engine fires from the
 * parent's summary, or the augmented burst, rolled +0 ("no computed attack bonus").
 *
 * The sheet's bonus for "Intelligence vs. Reflex" is the same for every implement power of that ability on the sheet
 * (half level, the ability, the implement's enhancement, the feats and items that apply to implement attacks), less the
 * card's own printed +N. So the number is borrowed from a SIBLING the sheet did resolve: a power with the same attack
 * ability and the same implement/weapon keyword, its runtime-restored stamp riders taken out the way the seat's own
 * compile input takes them out, its inline bonus taken out and the asked line's put in. Null when no sibling qualifies
 * — the compiler then keeps its honest "no computed attack bonus" note.
 */
import type { VttPower } from '../composables/usePowerUsage.js';

const ABILITY = /^\s*(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)\b/i;
const INLINE = /^\s*[A-Za-z]+\s*([+-])\s*(\d+)\s+vs\b/i;

function inlineBonus(line: string): number {
  const m = INLINE.exec(line);
  return m ? (m[1] === '-' ? -1 : 1) * parseInt(m[2], 10) : 0;
}

function delivery(keywords: readonly string[]): 'implement' | 'weapon' | null {
  const k = keywords.map(x => x.toLowerCase());
  return k.includes('implement') ? 'implement' : k.includes('weapon') ? 'weapon' : null;
}

export function siblingAttackBonus(powers: readonly VttPower[], attackLine: string, keywords: readonly string[]): number | null {
  const ability = ABILITY.exec(attackLine)?.[1]?.toLowerCase();
  const via = delivery(keywords);
  if (!ability || !via) return null;
  const found: number[] = [];
  for (const p of powers) {
    if (p.computedAttackBonus == null || !p.attackLine) continue;
    if (ABILITY.exec(p.attackLine)?.[1]?.toLowerCase() !== ability) continue;
    if (delivery(p.keywords ?? []) !== via) continue;
    const restored = (p.bakedAttackRiders ?? []).filter(r => r.runtimeRestored).reduce((n, r) => n + r.value, 0);
    found.push(p.computedAttackBonus - restored - inlineBonus(p.attackLine));
  }
  if (!found.length) return null;
  // The most common value (a card-specific rider on one sibling does not decide it); ties go to the lowest.
  const counts = new Map<number, number>();
  for (const n of found) counts.set(n, (counts.get(n) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  return best + inlineBonus(attackLine);
}
