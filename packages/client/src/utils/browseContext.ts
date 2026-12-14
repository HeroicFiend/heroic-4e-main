/**
 * Browse context: the filtered result set travels WITH you to entry pages,
 * so detail views stop being dead ends (IWS's biggest gap — a user asked
 * for prev/next arrows through the current result list).
 *
 * Written by the compendium list when a card is opened; read by the entry
 * page to render the prev/next bar. Lives in sessionStorage: survives
 * refresh and back/forward inside the tab, never leaks across tabs.
 */

export interface BrowseContext {
  /** Ordered entry ids of the browsed result set (grows as pages load). */
  ids: string[];
  /** Total matching the filter — "n of total" in the bar. */
  total: number;
  /** List URL (path + query) to return to, filter state intact. */
  listPath: string;
  /** Filter body + sort for fetching the next page past the loaded end. */
  body: Record<string, unknown>;
  /** Cursor for the next unloaded page, if any. */
  cursor: string | null;
  /** Active search query when the card was opened — the entry page uses it
   *  to highlight matched terms (parity with the split-pane modal). */
  highlightQuery?: string;
}

const KEY = 'h4e-browse-ctx';

export function saveBrowseContext(ctx: BrowseContext): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(ctx)); } catch { /* storage full/blocked — bar just won't show */ }
}

export function loadBrowseContext(): BrowseContext | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const ctx = JSON.parse(raw) as BrowseContext;
    return Array.isArray(ctx.ids) && ctx.ids.length > 0 ? ctx : null;
  } catch {
    return null;
  }
}
