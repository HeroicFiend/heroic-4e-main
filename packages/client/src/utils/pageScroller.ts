/**
 * Update 2 (D4): the element that scrolls a page of the site.
 *
 * The layout has two shapes (layouts/AppLayout.vue). On a desktop or a tablet the page column (`.page-content`) is as
 * tall as the screen and scrolls. On a phone that column is as tall as its content and its PARENT (`.app-main`)
 * scrolls. Code that asked for `.page-content` by name was right on a desktop and silently wrong on a phone: the
 * compendium list never loaded past its first pages there (its "near the end" watcher watched an element that never
 * scrolls), "back to top" never appeared, and going back from an entry returned to the top of the list.
 *
 * `pickScroller` is the rule (pure, tested); `pageScroller` applies it to the document.
 */

export interface ScrollCandidate<T> {
  el: T;
  /** The element's computed `overflow-y`. */
  overflowY: string;
}

/** The first candidate that scrolls its content (`overflow-y: auto | scroll`), else null. */
export function pickScroller<T>(candidates: ReadonlyArray<ScrollCandidate<T> | null | undefined>): T | null {
  for (const c of candidates) {
    if (c && (c.overflowY === 'auto' || c.overflowY === 'scroll')) return c.el;
  }
  return null;
}

/** The page's scrolling element right now (it changes when the window crosses the phone breakpoint). */
export function pageScroller(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const cand = (sel: string): ScrollCandidate<HTMLElement> | null => {
    const el = document.querySelector<HTMLElement>(sel);
    return el ? { el, overflowY: getComputedStyle(el).overflowY } : null;
  };
  return pickScroller([cand('.page-content'), cand('.app-main')]) ?? (document.scrollingElement as HTMLElement | null);
}
