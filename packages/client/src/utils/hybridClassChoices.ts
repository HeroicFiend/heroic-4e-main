/** Check both halves: hybrid exclusions can be one-sided in the data.
 * hybridPairingOverride applies to POWER picks, not these prerequisites.
 */
export interface HybridClassOption {
  internalId: string;
  name: string;
  prereqs?: string | null;
}

function excludes(entry: HybridClassOption, otherId: string): boolean {
  return (entry.prereqs ?? '').split(/[,;]/).some(clause => clause.trim() === `!${otherId}`);
}

export function canSelectHybridClass(
  options: readonly HybridClassOption[],
  resolvedChoices: Readonly<Record<string, string>>,
  selectionKey: string,
  chosenId: string,
): boolean {
  const candidate = options.find(o => o.internalId === chosenId);
  // Missing metadata is different from a verified null prerequisite.
  if (!candidate || candidate.prereqs === undefined) return false;
  return Object.entries(resolvedChoices).every(([key, id]) => {
    if (key === selectionKey || !key.startsWith('Hybrid Class:') || !id) return true;
    if (id === chosenId) return false;
    const other = options.find(o => o.internalId === id);
    return !!other && other.prereqs !== undefined && !excludes(candidate, id) && !excludes(other, chosenId);
  });
}
