/**
 * 0.8.353 (B-HBW3; T-CORE's 0.8.351 by-hand line — "Homebrew pack options carry no book, so the 'Homebrew: <pack>'
 * switch does not narrow a choice list"): a homebrew pack's entries offered as the options of a builder choice (a
 * class feature's "choose one" from the pack's own ids, a pack's hybrid halves in the Hybrid class's picks) carry their
 * pack's pseudo-source as their book — the same "Homebrew: <pack>" name the Sources modal switches — so the choice
 * picker's Sources filter (utils/choiceSourceFilter.ts) narrows them like an official option: hidden while the pack
 * is switched off, with the same "N more options … Show them" line, a pick already made kept and labelled, and a
 * required list the filter would empty listed whole.
 *
 * Pure: the composable (useBuilderHomebrew) hands in the bridge's list items.
 */

/** A bridge list item, as much of it as these helpers read. */
export interface PackListItem {
  internalId?: unknown;
  name: string;
  sourceBook?: string | null;
  sourceInternalId?: string;
  printPrereqs?: string | null;
}

/** The "Homebrew: <pack>" book of a pack entry (null for anything else — an official row keeps its own book). */
export function packOptionBook(item: { sourceBook?: string | null }): string | null {
  const b = typeof item.sourceBook === 'string' ? item.sourceBook.trim() : '';
  return b.startsWith('Homebrew: ') ? b : null;
}

/** A pack entry as a choice option: answered by its ORIGINAL id when part-imported (0.8.342), booked by its pack. */
export function packChoiceOption(item: PackListItem, internalId: string, type?: string): {
  internalId: string; name: string; elementType?: string; sourceBook: string | null;
} {
  return {
    internalId: item.sourceInternalId || internalId,
    name: item.name,
    ...(type ? { elementType: type } : {}),
    sourceBook: packOptionBook(item),
  };
}

/** The pack hybrid halves the Hybrid class's two picks offer. Before 0.8.353 a half from a pack switched off in
 *  Sources was dropped outright; it is now offered with its book, so the picker's filter hides it with the count and
 *  "Show them" like the Dragon halves (and keeps it when it is already the pick). */
export function packHybridHalfOptions(
  classItems: readonly PackListItem[],
  isHalf: (item: PackListItem) => boolean,
  isSuppressed: (internalId: string) => boolean,
): Array<{ internalId: string; name: string; prereqs: string | null; sourceBook: string | null }> {
  return classItems
    .filter(it => isHalf(it) && typeof it.internalId === 'string' && !isSuppressed(it.internalId))
    .map(it => ({ internalId: it.internalId as string, name: it.name, prereqs: it.printPrereqs ?? null, sourceBook: packOptionBook(it) }));
}
