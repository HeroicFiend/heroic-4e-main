/**
 * The Feats step remembers where the player was (QmCJr3ng: "If you switch from the feat list back to your
 * power list, the feat page goes back to its default settings so you have to go find that feat again"). The step is
 * unmounted when another step opens, so its search, category, letter, focused feat and scroll position live here, in
 * module memory for this tab, keyed by the character's draft id (a new character starts clean). Not persisted.
 */
export interface FeatListMemory {
  owner: string;
  search: string;
  category: string | null;
  letter: string | null;
  focusedId: string | null;
  /** How far the paginated list had loaded (the server's nextOffset). */
  loadedOffset: number;
  /** The feat list's own scroll (it scrolls inside the step on a wide screen) and the page's (it scrolls on a phone). */
  listScroll: number;
  pageScroll: number;
}

let memory: FeatListMemory | null = null;

export function rememberFeatList(m: FeatListMemory): void {
  memory = { ...m };
}

/** What was remembered for this character, or null. */
export function recallFeatList(owner: string): FeatListMemory | null {
  return memory && memory.owner === owner ? { ...memory } : null;
}

export function forgetFeatList(): void {
  memory = null;
}

/** How many more pages to fetch after the first so the remembered scroll position has rows under it (capped: a list
 *  scrolled through thousands of feats comes back to its first pages, not all of them). */
export function pagesToRestore(loadedOffset: number, pageSize: number, cap = 4): number {
  if (!(loadedOffset > pageSize) || !(pageSize > 0)) return 0;
  return Math.min(cap, Math.ceil(loadedOffset / pageSize) - 1);
}

/** The nearest ancestor that scrolls vertically (the page's own scroller on a phone layout). */
export function nearestScroller(el: Element | null | undefined): HTMLElement | null {
  let n = el?.parentElement ?? null;
  while (n) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
    n = n.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}
