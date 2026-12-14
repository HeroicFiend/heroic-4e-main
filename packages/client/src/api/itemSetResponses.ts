import type { ItemSetsData } from '@heroic4e/shared/interpreter';

  // JSON object key order and SQL benefit row order are not semantics.
  // Rule-node arrays remain ordered: their evaluation order can matter.
const canonicalValue = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonicalValue)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonicalValue(item)]))
      : value;
const itemSetSignature = (set: ItemSetsData['sets'][number]) => JSON.stringify(canonicalValue({
    ...set, benefits: set.benefits.map(benefit => JSON.stringify(canonicalValue(benefit))).sort(),
  }));

/** Combine complete endpoint responses without duplicating a shared set's benefits. */
export function mergeItemSetResponses(chunks: ItemSetsData[]): ItemSetsData {
  const membership: ItemSetsData['membership'] = {};
  const sets = new Map<string, ItemSetsData['sets'][number]>();
  for (const data of chunks) {
    if (!data?.membership || typeof data.membership !== 'object' || Array.isArray(data.membership) || !Array.isArray(data.sets)) throw new Error('Malformed item sets');
    for (const [id, setId] of Object.entries(data.membership)) {
      if (typeof setId !== 'string' || (membership[id] !== undefined && membership[id] !== setId)) throw new Error('Inconsistent item set membership');
      membership[id] = setId;
    }
    for (const set of data.sets) {
      if (typeof set?.setInternalId !== 'string' || !Array.isArray(set.benefits)) throw new Error('Malformed item set');
      const prior = sets.get(set.setInternalId);
      if (prior && itemSetSignature(prior) !== itemSetSignature(set)) throw new Error('Inconsistent item set across batches');
      sets.set(set.setInternalId, set);
    }
  }
  return structuredClone({ membership, sets: [...sets.values()] });
}
