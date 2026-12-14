/**
 * 0.8.353 (T-TARGET — 3Nz2LHGDRanB1AD3kLCs, Split the Tree): the Targets panel's side of a counted pick.
 *
 * The engine refuses a pick that breaks the card's count or its "within N squares of each other" rule; the panel says so
 * BEFORE the roll. `pickRuleMarks` names, per picked creature, why it cannot stand in this pick (the extra picks past the
 * count, a pick too far from the others); `litForPick` narrows the lit (legal) creatures to the ones that may still join
 * the pick — once the first target is chosen only creatures within N squares of it stay lit.
 */
import { mutualPickAllows, mutualPickProblem, type PickCreature } from '@heroic4e/shared/combat/readers/targetCount-1106.js';

export interface PickRuleTargets {
  count?: 'one' | 'two' | 'three' | 'each' | number;
  mutual?: { within: number; chain?: boolean };
}

export function maxTargetsOf(t: PickRuleTargets | null | undefined): number | null {
  const c = t?.count;
  return typeof c === 'number' ? c : c === 'two' ? 2 : c === 'three' ? 3 : c === 'each' ? null : 1;
}

/** Per picked id: why it is not a legal part of this pick (absent = fine). Picks are judged in the order made. */
export function pickRuleMarks(selectedIds: readonly string[], creatures: readonly PickCreature[], targets: PickRuleTargets | null | undefined, powerName: string): Record<string, string> {
  const out: Record<string, string> = {};
  const max = maxTargetsOf(targets);
  const kept: PickCreature[] = [];
  for (const id of selectedIds) {
    const c = creatures.find(x => x.id === id);
    if (!c) continue;
    if (max != null && kept.length >= max) { out[id] = `${powerName} takes ${max} target${max === 1 ? '' : 's'}.`; continue; }
    if (targets?.mutual && !mutualPickAllows(kept, c, targets.mutual)) {
      out[id] = mutualPickProblem([...kept, c], targets.mutual, powerName) ?? `${c.name} is too far from the other targets.`;
      continue;
    }
    kept.push(c);
  }
  return out;
}

/** The lit (legal) creatures, narrowed to those that may still join the current pick under the distance rule (the count
 *  itself is the panel's "takes N targets" gate, not an unlit creature). */
export function litForPick(legalIds: readonly string[], selectedIds: readonly string[], creatures: readonly PickCreature[], targets: PickRuleTargets | null | undefined): string[] {
  if (!targets?.mutual) return [...legalIds];
  // Only the picks that themselves stand in the pick narrow it (a mark from `pickRuleMarks` does not).
  const marks = pickRuleMarks(selectedIds, creatures, targets, '');
  const picked = selectedIds.filter(id => !marks[id]).map(id => creatures.find(c => c.id === id)).filter((c): c is PickCreature => !!c);
  return legalIds.filter(id => {
    if (picked.some(p => p.id === id)) return true;
    const c = creatures.find(x => x.id === id);
    return !c || !targets?.mutual || mutualPickAllows(picked, c, targets.mutual);
  });
}

/** 0.8.353 (U-VERIFY-DELVE): `ids` in the order the seat picked them (`tapOrder`, the selection's own insertion order);
 *  an id the selection does not list keeps its place after the ordered ones. The pick rules read this order. */
export function inTapOrder(ids: readonly string[], tapOrder: readonly string[]): string[] {
  const at = (id: string): number => { const i = tapOrder.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return [...ids].map((id, i) => ({ id, i })).sort((a, b) => (at(a.id) - at(b.id)) || (a.i - b.i)).map(x => x.id);
}
