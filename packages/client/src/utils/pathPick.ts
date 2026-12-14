/**
 * Browse, then take, for paragon paths and epic destinies (n1WLpTbd: "every click automatically selects.
 * If you accidentally click on another option, you also lose all selected options of the previous selection").
 * A row click now only focuses the path (its card opens in the detail pane, as a feat's does); a Take button commits,
 * and swapping away from a path whose own choices are answered asks first (the site's confirm dialog). These helpers
 * are the pure part, shared by ParagonStep and EpicStep.
 */

/** How many answered choices the taken path's own tree holds: a resolvedChoices key names its source entry as its
 *  second ':' field (the same reading the store's pruneChoicesDescendedFrom uses on a path switch). */
export function filledPathChoices(
  resolved: Readonly<Record<string, unknown>> | null | undefined,
  bundleIds: Iterable<string>,
): number {
  const ids = new Set(bundleIds);
  if (!ids.size || !resolved) return 0;
  let n = 0;
  for (const [key, val] of Object.entries(resolved)) {
    if (val == null || val === '') continue;
    if (ids.has(key.split(':')[1] ?? '')) n++;
  }
  return n;
}

export type PathKind = 'paragon path' | 'epic destiny';

/** What the commit bar's button does for a focused row. */
export function pathCommitAction(focusedId: string, takenId: string | null | undefined): 'take' | 'replace' | 'taken' {
  if (takenId && focusedId === takenId) return 'taken';
  return takenId ? 'replace' : 'take';
}

/** The question asked before a swap (or a removal) would throw answered choices away; null when nothing would be lost. */
export function pathSwitchConfirm(
  kind: PathKind, fromName: string, toName: string | null, filled: number,
): { title: string; message: string; confirmLabel: string } | null {
  if (filled <= 0) return null;
  const lost = `${filled} choice${filled === 1 ? '' : 's'} you made for ${fromName}`;
  return toName
    ? {
      title: `Change ${kind}?`,
      message: `Taking ${toName} replaces ${fromName}, and the ${lost} will be cleared.`,
      confirmLabel: `Take ${toName}`,
    }
    : {
      title: `Remove ${kind}?`,
      message: `Removing ${fromName} clears the ${lost}.`,
      confirmLabel: 'Remove',
    };
}
