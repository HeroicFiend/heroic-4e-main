/**
 * Typed bonus stacking engine.
 *
 * D&D 4e rule: typed bonuses of the same type do NOT stack — only
 * the highest applies. Untyped bonuses always stack. This prevents
 * inflated totals from naive additive math.
 *
 * Example: Two feat bonuses to AC (+1 and +2) → total +2, not +3.
 *          Enhancement +2 weapon + Enhancement +1 weapon → +2.
 *          Untyped +1 + Untyped +1 → +2 (untyped always stacks).
 */

import type { TypedBonus, ResolvedBonuses } from './types.js';
import { STACKING_BONUS_TYPES } from './constants.js';

/**
 * Resolve a set of typed bonuses through 4e stacking rules.
 *
 * For each bonus type:
 * - If the type stacks (untyped): all bonuses contribute
 * - If the type doesn't stack: only the highest value applies
 *
 * Conditional bonuses (those with a `conditional` string) are included
 * in resolution but should be toggled on/off by the UI layer.
 *
 * @param bonuses - All typed bonuses from all sources
 * @param activeConditions - Set of currently active conditions (e.g., "bloodied")
 *                           If omitted, only unconditional bonuses are resolved.
 * @returns Resolved totals with active and suppressed breakdowns
 */
export function resolveTypedBonuses(
  bonuses: TypedBonus[],
  activeConditions?: Set<string>,
): ResolvedBonuses {
  // Filter to applicable bonuses (unconditional + active conditional).
  //
  // Compound conditionals split on ';' and require EVERY part active — the
  // statadd handler joins wearing + not-wearing into one string
  // ("wearing:armor:cloth; not-wearing:armor:shield", Arid Desert), and the
  // old exact-string has() could never match those, so every compound-
  // conditional bonus in the data was silently dead in the stacking path
  // while revalidateWearingConditions (which checks the parts separately)
  // let it survive in the pool (Berserker Arid Desert: +3 AC
  // worked unarmored via its single-part rule but died under cloth).
  // Narrative parts ("against poison") are never in activeConditions, so
  // they still deactivate the bonus — reminder-only semantics preserved.
  const applicable = bonuses.filter(b => {
    if (!b.conditional) return true;
    if (!activeConditions) return false;
    return b.conditional.split(';').map(s => s.trim()).filter(Boolean)
      .every(part => activeConditions.has(part));
  });

  // Group by bonus type
  const byType = new Map<string, TypedBonus[]>();
  for (const bonus of applicable) {
    const list = byType.get(bonus.type) || [];
    list.push(bonus);
    byType.set(bonus.type, list);
  }

  const active: TypedBonus[] = [];
  const suppressed: TypedBonus[] = [];

  for (const [type, typeBonuses] of byType) {
    if (STACKING_BONUS_TYPES.has(type)) {
      // Stacking type (untyped): all contribute
      active.push(...typeBonuses);
    } else if (type === 'ability') {
      // Ability-type bonuses: "higher of two ability modifiers" (from XML type="Ability").
      // Defense ability mods (e.g., STR+CON for Fort) must take the single highest,
      // even if one is negative. Never sum them.
      typeBonuses.sort((a, b) => b.value - a.value);
      active.push(typeBonuses[0]);
      suppressed.push(...typeBonuses.slice(1));
    } else {
      // Non-stacking: find highest positive and lowest negative separately
      // Bonuses (positive values)
      const positives = typeBonuses.filter(b => b.value > 0);
      const negatives = typeBonuses.filter(b => b.value < 0);
      const zeros = typeBonuses.filter(b => b.value === 0);

      if (positives.length > 0) {
        // Sort descending, take highest
        positives.sort((a, b) => b.value - a.value);
        active.push(positives[0]);
        suppressed.push(...positives.slice(1));
      }

      if (negatives.length > 0) {
        // For penalties (negative values), take the worst (most negative)
        negatives.sort((a, b) => a.value - b.value);
        active.push(negatives[0]);
        suppressed.push(...negatives.slice(1));
      }

      // Zero-value bonuses are suppressed (they don't contribute)
      suppressed.push(...zeros);
    }
  }

  const total = active.reduce((sum, b) => sum + b.value, 0);

  return { total, active, suppressed };
}

/**
 * Generate a human-readable explanation of bonus stacking.
 *
 * Example output:
 *   "+2 enhancement (Longsword +2) — suppresses +1 enhancement (Longsword +1)"
 *   "+1 feat (Weapon Focus) + +1 untyped (Ranger's Quarry) = +2"
 */
export function explainBonusStack(resolved: ResolvedBonuses): string {
  if (resolved.active.length === 0) return 'No bonuses';

  const parts: string[] = [];
  for (const b of resolved.active) {
    const sign = b.value >= 0 ? '+' : '';
    parts.push(`${sign}${b.value} ${b.type} (${b.source})`);
  }

  let result = parts.join(' + ');

  if (resolved.suppressed.length > 0) {
    const suppParts = resolved.suppressed.map(b => {
      const sign = b.value >= 0 ? '+' : '';
      return `${sign}${b.value} ${b.type} (${b.source})`;
    });
    result += ` — suppresses ${suppParts.join(', ')}`;
  }

  return result;
}

/** Create a typed bonus. Convenience function. */
export function createBonus(
  value: number,
  type: TypedBonus['type'],
  source: string,
  conditional?: string,
): TypedBonus {
  return { value, type, source, conditional: conditional ?? null };
}

/** RC27-28/314: resolved game effects (unlike raw builder contribution rows)
 * can identify a named game element via stackingKey. Untyped bonuses and penalties from that same
 * element do not stack; distinct penalties stack regardless of bonus type.
 * Positive typed bonuses still use the shared typed-stacking authority. */
export function resolveNamedEffectBonuses(bonuses: TypedBonus[]): ResolvedBonuses {
  const ordinary:TypedBonus[]=[],sameSource=new Map<string,TypedBonus>(),penalties=new Map<string,TypedBonus>(),suppressed:TypedBonus[]=[];
  for(const [index,b] of bonuses.entries()){
    const key=b.stackingKey?.trim().toLowerCase()||`independent:${index}`;
    if(b.value>=0 && b.type!=='untyped'){ordinary.push(b);continue;}
    const pool=b.value<0?penalties:sameSource,old=pool.get(key);
    if(!old){pool.set(key,b);continue;}
    const stronger=b.value<0?b.value<old.value:b.value>old.value;
    if(stronger){suppressed.push(old);pool.set(key,b);}else suppressed.push(b);
  }
  const resolved=resolveTypedBonuses([...ordinary,...sameSource.values()]);
  const active=[...resolved.active,...penalties.values()];
  return {total:active.reduce((n,b)=>n+b.value,0),active,suppressed:[...resolved.suppressed,...suppressed]};
}
