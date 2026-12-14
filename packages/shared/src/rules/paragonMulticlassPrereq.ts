/**
 * 0.8.365: "paragon multiclassing as a <class>" (Sorcerous Power, Agile Brawler and nine more multiclass feats; Darkened
 * Soul writes "as assassin") and "paragon multiclassing in a <source> class" (Martial Archetype and its four features).
 * The printed list is a list of requirements: the character must have taken Paragon Multiclassing, as that class or as a
 * class of that power source.
 *
 * One reader for both checkers: the server's feat eligibility (services/builder.ts checkFeatEligibility) and the shared
 * prerequisite evaluator (interpreter/prereqs.ts) both call this, so the two cannot read the clause differently.
 */

export interface ParagonMulticlassFacts {
  /** The class the character paragon multiclasses as; '' when it does not; undefined when not known (not told). */
  paragonMulticlass?: string;
  /** That class's power source ('' or undefined = unknown). */
  paragonMulticlassSource?: string;
  /** Classes the character has a multiclass feat for (lowercase or not) — the old reading, used only when not told. */
  multiclassTargets?: readonly string[];
}

export type ParagonMulticlassVerdict = 'met' | 'unchecked' | { note: string } | null;

/**
 * Judge one prerequisite clause, lowercased with its trailing period removed. Judged against facts.paragonMulticlass
 * when known; 'unchecked' when it is not (or the class's power source is unknown); null when the clause is not this kind.
 */
export function judgeParagonMulticlassClause(lower: string, facts: ParagonMulticlassFacts | undefined): ParagonMulticlassVerdict {
  const m = lower.match(/^paragon multiclassing\s+(as|in)\s+(?:an?\s+)?([\w' -]+?)$/);
  if (!m) return null;
  const want = m[2].trim();
  const asClass = m[1] === 'as';
  const source = asClass ? null : (want.match(/^(\w+)\s+class$/)?.[1] ?? null);
  if (!asClass && !source) return 'unchecked';
  const article = (w: string) => (/^[aeiou]/.test(w) ? 'an' : 'a');
  const need = asClass ? `paragon multiclassing as ${article(want)} ${want}` : `paragon multiclassing in ${article(source!)} ${source} class`;
  if (facts?.paragonMulticlass === undefined) {
    // Not told: a matching multiclass feat is as far as the old reading went; never blocks on its own.
    if (asClass && facts?.multiclassTargets?.some(t => t.toLowerCase() === want)) return 'met';
    return 'unchecked';
  }
  const pmc = facts.paragonMulticlass.trim().toLowerCase();
  if (!pmc) return { note: `Requires ${need}` };
  if (asClass) return pmc === want ? 'met' : { note: `Requires ${need}` };
  const have = (facts.paragonMulticlassSource ?? '').trim().toLowerCase();
  if (!have) return 'unchecked';
  return have === source ? 'met' : { note: `Requires ${need}` };
}
