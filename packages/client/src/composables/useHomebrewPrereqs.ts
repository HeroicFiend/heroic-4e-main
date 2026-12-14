/**
 * Homebrew prerequisites, enforced.
 *
 * Official feats come back from /api/builder/feats already carrying
 * `eligible` / `eligibilityNote` / `eligibilityConfidence`, and the row greys
 * itself from those. Homebrew feats are merged in on the CLIENT, after that
 * answer, by `homebrewToListItem` — which never set `eligible`. So a homebrew
 * feat's printed prerequisites were decoration: shown under the row, enforced
 * by nothing. A user's Quillfolk-only feats were takeable by a dwarf.
 *
 * This composable stamps the same three fields onto homebrew rows, using the
 * shared printed-prerequisite evaluator (packages/shared/src/rules/prereqText)
 * that the server's race branch now also consults. One grammar, two callers.
 *
 * The character's own race and class names are always part of the vocabulary,
 * and the pack's races/classes are added on top — that is what lets a clause
 * naming a HOMEBREW race ("Upland Quillfolk") read as a real miss on a dwarf
 * rather than an unreadable clause that waves the feat through.
 */

import type { useBuilderV3Store } from '../stores/builder-v3.js';
import {
  evaluatePrintedPrereqs,
  type PrereqCharacter,
  type PrereqVocabulary,
} from '@heroic4e/shared/rules/prereqText.js';
import { countsAsDisplayName } from '../utils/countsAs.js';

type Store = ReturnType<typeof useBuilderV3Store>;

/** A row as the pickers hold it — only the fields this reads. */
export interface PrereqStampable {
  id: string;
  name: string;
  printPrereqs?: string | null;
  eligible?: boolean;
  eligibilityNote?: string;
  eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
}

/** Is this a client-merged homebrew row (the server never judged it)? */
export function isHomebrewRow(row: { id?: string | null }): boolean {
  return typeof row.id === 'string' && row.id.startsWith('homebrew:');
}

/** The character, as the printed-prerequisite grammar asks about it. */
export function prereqCharacterFrom(store: Store): PrereqCharacter {
  const granted = [...store.grantedNames].filter(Boolean);
  // CountsAsRace grants (Revenant past life, Mul heritage) satisfy race
  // clauses — the engine grants ID_INTERNAL_COUNTSASRACE_<RACE> and the name
  // map resolves them, exactly as the server ctx builder does.
  // 0.8.347: a homebrew race's or class's "Counts As" mints the same grants; the name comes from the id when the
  // official map has none (utils/countsAs).
  const countsAsRaces = [...(store.grantedIds ?? [])]
    .filter((id: string) => id.startsWith('ID_INTERNAL_COUNTSASRACE_'))
    .map((id: string) => countsAsDisplayName(id, store.nameMap))
    .filter((n): n is string => !!n);
  const countsAsClasses = [...(store.grantedIds ?? [])]
    .filter((id: string) => id.startsWith('ID_INTERNAL_COUNTSASCLASS_'))
    .map((id: string) => countsAsDisplayName(id, store.nameMap))
    .filter((n): n is string => !!n);
  return {
    level: store.level,
    raceNames: [store.raceName ?? '', ...countsAsRaces].filter(Boolean),
    classNames: [
      (store.className ?? '').replace(/^Hybrid /i, ''),
      ...(store.hybridClassNames ?? []),
      ...countsAsClasses,
    ].filter(Boolean),
    // The path/destiny names arrive as ordinary grants; they are also in
    // featureNames, which is harmless — a name met twice is met once.
    pathNames: granted,
    abilities: { ...(store.totalAbilities ?? {}) } as Record<string, number>,
    trainedSkills: [...new Set([...store.trainedSkillNames, ...(store.trainedSkillSet as Set<string>)])],
    // Granted IDS ride along beside the names: a .part's `<Prereqs>` holds
    // CBLoader internal ids, and the homebrew resolve layer aliases every
    // imported entry under its original id, so "ID_SAMPLE_RACE_1" is answerable.
    featureNames: [
      ...granted,
      ...store.selectedFeatList.map(f => f.name),
      ...[...(store.grantedIds ?? [])],
    ],
  };
}

/**
 * Stamp `eligible` / `eligibilityNote` / `eligibilityConfidence` onto the
 * homebrew rows of a merged list. Official rows are returned untouched — the
 * server already judged those and its machine-readable `prereqs` column is a
 * better source than the printed line.
 *
 * `vocabulary` should carry the subscribed packs' race/class names so a clause
 * naming one reads as a real miss.
 */
/**
 * 0.8.347 (LBfYWOB1vtCekiS0AseJ — "doesn't post them under the proper heading"): a homebrew paragon path
 * whose printed prerequisites name the character's class (or a class it counts as) is grouped with the class's own
 * paths and wears the class badge, the way the server marks official ones with `matchesClass`. Official rows and rows
 * already judged are returned untouched.
 */
export function stampHomebrewClassMatch<T extends PrereqStampable & { matchesClass?: boolean | null }>(
  rows: T[],
  store: Store,
): T[] {
  const names = (prereqCharacterFrom(store).classNames ?? []).map(n => n.toLowerCase()).filter(Boolean);
  if (names.length === 0) return rows;
  return rows.map(row => {
    if (!isHomebrewRow(row) || row.matchesClass != null) return row;
    const printed = (row.printPrereqs ?? '').toLowerCase();
    return { ...row, matchesClass: names.some(n => printed.includes(n)) };
  });
}

export function stampHomebrewPrereqs<T extends PrereqStampable>(
  rows: T[],
  store: Store,
  vocabulary: PrereqVocabulary = {},
): T[] {
  const char = prereqCharacterFrom(store);
  return rows.map(row => {
    if (!isHomebrewRow(row)) return row;
    if (row.eligible !== undefined) return row;
    const verdict = evaluatePrintedPrereqs(row.printPrereqs, char, vocabulary);
    return {
      ...row,
      eligible: verdict.eligible,
      // Never `undefined` in a field a payload might carry — spread-omit.
      ...(verdict.reasons.length ? { eligibilityNote: verdict.reasons.join('; ') } : {}),
      ...(verdict.unchecked.length && verdict.eligible
        ? { eligibilityNote: `Couldn't verify: ${verdict.unchecked.join('; ')}` }
        : {}),
      eligibilityConfidence: verdict.confidence,
    };
  });
}
